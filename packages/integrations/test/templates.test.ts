import { beforeEach, describe, expect, it } from 'vitest';
import { ensureReferenceData, fillTemplate, pushOrder, unknownTemplateFields } from '@bluven/core';
import { as, resetDb, testDb } from '../../core/test/helpers';
import { makeWorld, orderAt, type World } from '../../core/test/setup-order';
import { createEmailTemplate, deleteEmailTemplate, listEmailTemplates, setOwnSignature, templateFromLetter, templatesForOrder, updateEmailTemplate } from '../src';

const db = testDb();
let w: World;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

const input = { name: 'Site visit', subject: 'Your site visit at {{address}}', body: 'Hi {{first_name}},\n\nI will come by on [day].\n\n{{my_first_name}}', isActive: true, sortOrder: 5 };

describe('ready-made e-mail texts', () => {
  it('fills in what it knows and leaves the rest for the person sending to see', () => {
    expect(fillTemplate('Hi {{first_name}}, about {{ Address }}: {{unknown}} {{my_name}}', { first_name: 'Jane', address: '12 Sample St', my_name: '' })).toBe('Hi Jane, about 12 Sample St: {{unknown}} {{my_name}}');
    expect(unknownTemplateFields('{{first_name}} {{firstname}} {{ two words }} {{ORDER_NO}}')).toEqual(['firstname', 'two words']);
    // Names every object has are not fields: they are refused when a template is saved, and left as written when one is filled.
    expect(unknownTemplateFields('{{constructor}} {{__proto__}} {{toString}} {{first_name}}')).toEqual(['constructor', '__proto__', 'toString']);
    expect(fillTemplate('{{constructor}} {{__proto__}} {{valueOf}} {{first_name}}', { first_name: 'Jane' })).toBe('{{constructor}} {{__proto__}} {{valueOf}} Jane');
  });

  it('come with a few to start from, filled in for the order and the person writing', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const texts = await templatesForOrder(as(w.sam, w.clock), orderId);
    expect(texts.map((t) => t.name)).toEqual(['First contact', 'Ask for the bill and photos', 'Follow up on a quote', 'Going ahead: deposit and next steps']);
    expect(texts[0]!.body).toContain('Hi Jane,');
    expect(texts[0]!.body).toContain('about solar for 12 Sample St, Parramatta NSW 2150.');
    expect(texts[0]!.body).toContain('Regards,\nSam\nBluven');
    expect(texts.every((t) => !/\{\{/.test(t.subject + t.body))).toBe(true);

    // Only the people who write to this customer get them.
    await expect(templatesForOrder(as(w.alex, w.clock), orderId)).rejects.toThrow('Order not found.');
    const ready = await orderAt(w, 'READY', { firstName: 'Pia', phone: '0400 111 222', email: 'pia@example.com', address: '3 Push St' });
    await pushOrder(as(w.sam, w.clock), { orderId: ready.orderId });
    // Operations write to the customer as well from the push on, and sign with their own name. Finance does not write.
    const theirs = await templatesForOrder(as(w.ops, w.clock), ready.orderId);
    expect(theirs.map((t) => t.name)).toEqual(texts.map((t) => t.name));
    expect(theirs[0]!.body).toMatch(/^Hi Pia,[\s\S]*Regards,\nOlly\nBluven$/);
    expect(await templatesForOrder(as(w.fin, w.clock), ready.orderId)).toEqual([]);
  });

  it('do not end with the writer’s name for somebody whose signature follows', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await setOwnSignature(as(w.sam, w.clock), { html: '<p>Sam Sales</p><p>Bluven</p>' });
    const first = (await templatesForOrder(as(w.sam, w.clock), orderId))[0]!;
    expect(first.body).toContain('Hi Jane,');
    expect(first.body.endsWith('A photo is fine.\n\nRegards,')).toBe(true);
    // Each person's own: the manager, who has no signature, still gets the name.
    expect((await templatesForOrder(as(w.manager, w.clock), orderId))[0]!.body).toMatch(/Regards,\n\S+\nBluven$/);
    await setOwnSignature(as(w.sam, w.clock), { html: '' });
    expect((await templatesForOrder(as(w.sam, w.clock), orderId))[0]!.body).toContain('Regards,\nSam\nBluven');
  });

  it('are maintained by managers, and a misspelt field is caught before it reaches a customer', async () => {
    const manager = as(w.manager, w.clock);
    await expect(createEmailTemplate(as(w.sam, w.clock), input)).rejects.toThrow('not allowed');
    await expect(listEmailTemplates(as(w.sam, w.clock))).rejects.toThrow('not allowed');
    await expect(createEmailTemplate(manager, { ...input, name: ' ', body: '' })).rejects.toMatchObject({ fieldErrors: { name: expect.any(String), body: expect.any(String) } });
    await expect(createEmailTemplate(manager, { ...input, body: 'Hi {{firstname}}' })).rejects.toMatchObject({ fieldErrors: { body: expect.stringContaining('“{{firstname}}” is not a field') } });
    await expect(createEmailTemplate(manager, { ...input, subject: 'For {{customer}}' })).rejects.toMatchObject({ fieldErrors: { subject: expect.stringContaining('{{first_name}}') } });

    const { id } = await createEmailTemplate(manager, input);
    expect((await listEmailTemplates(manager)).map((t) => t.name)).toEqual(['Site visit', 'First contact', 'Ask for the bill and photos', 'Follow up on a quote', 'Going ahead: deposit and next steps']);
    const { orderId } = await orderAt(w, 'OPENED');
    const mine = (await templatesForOrder(as(w.sam, w.clock), orderId))[0]!;
    expect(mine).toMatchObject({ name: 'Site visit', subject: 'Your site visit at 12 Sample St, Parramatta NSW 2150', body: 'Hi Jane,\n\nI will come by on [day].\n\nSam' });

    // Hidden: still there for managers, no longer offered.
    await updateEmailTemplate(manager, { id, ...input, isActive: false });
    expect((await templatesForOrder(as(w.sam, w.clock), orderId)).map((t) => t.name)).not.toContain('Site visit');
    expect((await listEmailTemplates(manager)).find((t) => t.id === id)!.isActive).toBe(false);
    await deleteEmailTemplate(manager, { id });
    await expect(updateEmailTemplate(manager, { id, ...input })).rejects.toThrow('Text not found.');
    expect((await db.auditLog.findMany({ where: { entityType: 'EmailTemplate', entityId: id }, orderBy: { at: 'asc' } })).map((a) => a.action)).toEqual(['mail.template_create', 'mail.template_update', 'mail.template_delete']);
  });

  it('can be each person’s own, which nobody else sees or changes', async () => {
    const sam = as(w.sam, w.clock);
    const alex = as(w.alex, w.clock);
    const { orderId } = await orderAt(w, 'OPENED');
    const shared = await listEmailTemplates(as(w.manager, w.clock));
    expect(await listEmailTemplates(sam, 'OWN')).toEqual([]);
    const { id } = await createEmailTemplate(sam, { ...input, sortOrder: 900 }, 'OWN');
    // A name is taken on one shelf only: by the same person.
    await expect(createEmailTemplate(sam, { ...input, name: 'site VISIT' }, 'OWN')).rejects.toMatchObject({ fieldErrors: { name: expect.stringContaining('You have a template with this name.') } });
    await createEmailTemplate(alex, input, 'OWN');
    await createEmailTemplate(as(w.manager, w.clock), input);

    // In a letter their own come first, whatever their place in the order.
    expect((await templatesForOrder(sam, orderId)).map((t) => [t.name, t.own])).toEqual([['Site visit', true], ['Site visit', false], ...shared.map((t) => [t.name, false])]);
    expect((await listEmailTemplates(sam, 'OWN')).map((t) => t.id)).toEqual([id]);
    // The managers' page holds everybody's and nobody's own.
    expect((await listEmailTemplates(as(w.manager, w.clock))).filter((t) => t.name === 'Site visit')).toHaveLength(1);
    await expect(updateEmailTemplate(alex, { id, ...input, name: 'Mine now' }, 'OWN')).rejects.toMatchObject({ code: 'not_found' });
    await deleteEmailTemplate(as(w.manager, w.clock), { id });
    await deleteEmailTemplate(alex, { id }, 'OWN');
    expect(await db.emailTemplate.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'Site visit', ownerId: w.sam.id });
    // Nor does a salesperson reach one of everybody's through their own shelf.
    await expect(updateEmailTemplate(sam, { id: shared[0]!.id, ...input, name: 'Changed' }, 'OWN')).rejects.toMatchObject({ code: 'not_found' });
    await expect(createEmailTemplate(as(w.fin, w.clock), input, 'OWN')).rejects.toMatchObject({ code: 'forbidden' });

    await updateEmailTemplate(sam, { id, ...input, name: 'Visit on site' }, 'OWN');
    expect((await templatesForOrder(sam, orderId))[0]).toMatchObject({ name: 'Visit on site', own: true });
    await deleteEmailTemplate(sam, { id }, 'OWN');
    expect(await listEmailTemplates(sam, 'OWN')).toEqual([]);
    expect(await listEmailTemplates(alex, 'OWN')).toHaveLength(1);
  });

  it('can be made from a letter that was written, with what it says of the customer as fields', async () => {
    const sam = as(w.sam, w.clock);
    const { orderId } = await orderAt(w, 'OPENED');
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    const bodyHtml = `<p>Hi Jane,</p><p>I will be at 12 Sample St, Parramatta NSW 2150 on Friday for ${order.orderNo}. Ask for Jane Smith at the gate.</p><p>Regards,<br>Sam</p>`;
    expect(await templateFromLetter(sam, { orderId }, { subject: 'Re: Your visit, Jane', bodyHtml })).toEqual({
      subject: 'Your visit, {{first_name}}',
      body: 'Hi {{first_name}},\n\nI will be at {{address}} on Friday for {{order_no}}. Ask for {{full_name}} at the gate.\n\nRegards,\n{{my_first_name}}',
      left: null,
    });
    // Nothing is kept by asking for it.
    expect(await listEmailTemplates(sam, 'OWN')).toEqual([]);
    // A name that still stands in the middle of a sentence is pointed out, not guessed at.
    expect(await templateFromLetter(sam, { orderId }, { subject: 'Hello', bodyHtml: '<p>Hello Jane,</p><p>this is what Jane asked about.</p>' })).toMatchObject({ body: 'Hello {{first_name}},\n\nthis is what Jane asked about.', left: 'Jane' });
    // The signature is put under every letter anyway.
    await setOwnSignature(sam, { html: '<p>Sam Sales</p><p>Bluven</p>' });
    for (const signed of ['<p>Sam Sales<br>Bluven</p>', '<p>Sam Sales</p><p></p><p>Bluven</p>']) expect((await templateFromLetter(sam, { orderId }, { subject: 'Hello', bodyHtml: `<p>Hi Jane,</p><p>See you.</p>${signed}` })).body).toBe('Hi {{first_name}},\n\nSee you.');
    await expect(templateFromLetter(sam, { orderId }, { subject: 'Hello', bodyHtml: '<p></p>' })).rejects.toMatchObject({ code: 'validation' });
    await expect(templateFromLetter(as(w.alex, w.clock), { orderId }, { subject: 'Hello', bodyHtml })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('do not come back after a manager removed them', async () => {
    const manager = as(w.manager, w.clock);
    for (const t of await listEmailTemplates(manager)) await deleteEmailTemplate(manager, { id: t.id });
    await ensureReferenceData(db);
    expect(await listEmailTemplates(manager)).toEqual([]);
    // Somebody’s own do not count as the ones to start from: a system without those gets them.
    await resetDb();
    w = await makeWorld();
    await db.emailTemplate.deleteMany({});
    await db.setting.deleteMany({ where: { key: { contains: 'emplate' } } });
    await createEmailTemplate(as(w.sam, w.clock), input, 'OWN');
    await ensureReferenceData(db);
    expect(await listEmailTemplates(as(w.manager, w.clock))).toHaveLength(4);
  });
});
