// Mail to the after-sales address: it opens a request, whoever wrote it, and is answered from there.
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addCustomerContact, allowSender, closeRequest, createRequest, dismissSender, getOrderTimeline, getRequest, listRequests, matchRequest, passRequest, resetConfigCache, setRequestOrder, suggestCustomers, systemCtx, uploadDocument, type Ctx } from '@bluven/core';
import { as, docType, makeUser, pdf, resetDb, stream, testDb, type TestUser } from '../../core/test/helpers';
import { makeWorld, orderAt, type Upto, type World } from '../../core/test/setup-order';
import { FakeMail, SAM_MAIL, numbering, who } from './fake-mail';
import {
  addSenderToCustomer,
  assignEmailToOrder,
  checkSender,
  connectMailbox,
  getCustomerMail,
  getOrderMail,
  getOwnMailbox,
  getRequestMail,
  isAutomatic,
  isMachineMail,
  openEmailAttachment,
  openEmailHtml,
  readWebsiteMail,
  requestSender,
  sendOrderEmail,
  sendRequestEmail,
  setSupportAddress,
  syncMailbox,
  websiteMailKind,
} from '../src';

const db = testDb();
const SUPPORT = 'support@bluven.example';
const JANE = who('jane@example.com', 'Jane Smith');
const TINA = who('tina@elsewhere.example', 'Tina Taylor');

let w: World;
let ctx: Ctx;
let sue: TestUser;
let mail: FakeMail;

/** An order of Jane Smith's, taken as far as said. */
async function job(upto: Upto, over: Record<string, unknown> = {}): Promise<{ orderId: string; customerId: string }> {
  const { orderId } = await orderAt(w, upto, over);
  return { orderId, customerId: (await db.order.findUniqueOrThrow({ where: { id: orderId } })).customerId };
}
const minutesAgo = (n: number): Date => new Date(w.clock.current.getTime() - n * 60_000);

/** A mailbox of its own for after-sales, unless the test says otherwise. */
function box(address: string, aliases: string[] = [], accountId = 'acc_support'): FakeMail {
  const fake = new FakeMail(() => w.clock.current);
  fake.account = { accountId, primaryAddress: address, addresses: [address, ...aliases], displayName: '' };
  return fake;
}

async function connect(user: TestUser, fake: FakeMail) {
  const fetchImpl = (async () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'Bearer' })) as unknown as typeof fetch;
  await connectMailbox(as(user, w.clock), { code: 'code-1' }, { fetchImpl, apiWithToken: () => fake });
}
const run = async (fake = mail) => syncMailbox(ctx, (await db.emailAccount.findFirstOrThrow({ where: { address: fake.account.primaryAddress } })).id, fake, { maxCalls: 200 });
const requests = () => db.serviceRequest.findMany({ orderBy: { requestNo: 'asc' }, select: { id: true, requestNo: true, state: true, subject: true, contactName: true, contactEmail: true, customerId: true, orderId: true } });
const notices = () => db.notification.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { userId: true, type: true, title: true, emailStatus: true } });

beforeAll(() => {
  process.env.ZOHO_CLIENT_ID = '1000.CLIENT';
  process.env.ZOHO_CLIENT_SECRET = 'client-secret-for-tests';
  process.env.APP_URL = 'https://crm.bluven.example';
  process.env.MAIL_FROM = 'Bluven CRM <notices@mailer.example>';
  resetConfigCache();
});

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  ctx = systemCtx(db, 'Mail', w.clock.now);
  sue = await makeUser(['SUPPORT'], 'Sue Support');
  numbering.last = 0;
  mail = box(SUPPORT);
});

describe('which mail is mail to after-sales', () => {
  it('is all of it in a mailbox that is called support@ and belongs to somebody in after-sales', async () => {
    await connect(sue, mail);
    expect(await getOwnMailbox(as(sue))).toMatchObject({ address: SUPPORT, supportAddress: SUPPORT });
  });

  it('is what the owner says it is otherwise, and only while they do after-sales', async () => {
    const own = box('sue@bluven.example', ['after.sales@bluven.example'], 'acc_sue');
    await connect(sue, own);
    expect((await getOwnMailbox(as(sue)))!.supportAddress).toBe('after.sales@bluven.example');
    await db.emailAccount.deleteMany({});
    await connect(sue, box('sue@bluven.example', [], 'acc_sue'));
    expect((await getOwnMailbox(as(sue)))!.supportAddress).toBeNull();
    await connect(w.sam, box(SAM_MAIL, [], 'acc_sam'));

    const set = (mode: string, address?: string) => setSupportAddress(as(sue, w.clock), { mode, address });
    await expect(set('address', 'support')).rejects.toMatchObject({ fieldErrors: { address: 'Enter one e-mail address.' } });
    await expect(set('address', SAM_MAIL)).rejects.toThrow('This is Sam Sales’s own address.');
    await expect(set('some')).rejects.toThrow('Choose one of the three.');
    expect(await set('address', ' Support@Bluven.example ')).toEqual({ address: SUPPORT });
    expect(await getOwnMailbox(as(sue))).toMatchObject({ address: 'sue@bluven.example', supportAddress: SUPPORT });
    expect(await set('all')).toEqual({ address: 'sue@bluven.example' });
    expect(await set('none')).toEqual({ address: null });
    expect((await db.auditLog.findMany({ where: { action: 'mail.support_address' }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })).map((a) => a.summary)).toEqual([
      'Sue Support set the after-sales address of the mailbox sue@bluven.example: support@bluven.example',
      'Sue Support set the after-sales address of the mailbox sue@bluven.example: sue@bluven.example',
      'Sue Support switched off after-sales mail in the mailbox sue@bluven.example',
    ]);
    await expect(setSupportAddress(as(w.sam), { mode: 'all' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setSupportAddress(as(w.manager), { mode: 'all' })).rejects.toThrow('No mailbox is connected.');

    // A salesperson who no longer does after-sales as well keeps the mailbox, and it is read like any other.
    await set('address', SUPPORT);
    await db.user.update({ where: { id: sue.id }, data: { roles: ['SALES'] } });
    expect((await getOwnMailbox(as({ ...sue, roles: ['SALES'] })))!.supportAddress).toBeNull();
  });

  it('is told by the address it was sent to when the mailbox is not only for after-sales', async () => {
    const own = box('sue@bluven.example', [], 'acc_sue');
    await connect(sue, own);
    await setSupportAddress(as(sue, w.clock), { mode: 'address', address: SUPPORT });
    own.add({ from: TINA, to: [who('sue@bluven.example')], subject: 'Lunch on Friday?' });
    own.add({ from: TINA, to: [who(SUPPORT)], subject: 'Battery is beeping', time: minutesAgo(5) });
    own.add({ from: who('olaf@elsewhere.example', 'Olaf'), to: [who('sue@bluven.example')], cc: [who(SUPPORT)], subject: 'Copy to you', time: minutesAgo(4) });
    await run(own);
    expect((await requests()).map((r) => r.subject).sort()).toEqual(['Battery is beeping', 'Copy to you']);
  });
});

describe('a customer writes to after-sales', () => {
  it('opens a request on the customer and their order, and tells after-sales in the CRM', async () => {
    const { orderId, customerId } = await job('ACCEPTED');
    await connect(sue, mail);
    await db.notification.deleteMany({});
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'Re: Fwd: No power', html: '<p>The inverter shows a red light.</p>' });
    expect(await run()).toMatchObject({ stored: 1 });

    const [r] = await requests();
    expect(r).toEqual({ id: expect.any(String), requestNo: 'SR-2026-00001', state: 'OPEN', subject: 'No power', contactName: 'Jane Smith', contactEmail: 'jane@example.com', customerId, orderId });
    expect(await notices()).toEqual([{ userId: sue.id, type: 'support.new', title: 'New request SR-2026-00001 from Jane Smith', emailStatus: 'NONE' }]);
    const stored = await db.emailMessage.findFirstOrThrow({ where: { requestId: r!.id } });
    expect(stored).toMatchObject({ customerId, orderId, opsSide: true, unknownSender: null });
    // After-sales and operations read it, on the request and on the order. The salesperson does not: the order has left them.
    expect((await getRequestMail(as(sue), r!.id)).map((m) => [m.subject, m.request?.requestNo])).toEqual([['Re: Fwd: No power', 'SR-2026-00001']]);
    expect((await getOrderMail(as(w.ops), orderId)).emails).toHaveLength(1);
    expect((await getOrderMail(as(w.sam), orderId)).emails).toHaveLength(0);
    expect((await getOrderTimeline(as(w.sam), orderId)).some((a) => a.summary.includes('No power'))).toBe(false);
    expect((await getOrderTimeline(as(sue), orderId)).map((a) => a.summary)).toContain('Email from Jane Smith: Re: Fwd: No power');

    // The next message goes into the same request, whether it answers the first or not.
    w.clock.advanceMinutes(10);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'And the app is offline' });
    await run();
    expect(await requests()).toHaveLength(1);
    expect((await notices()).at(-1)).toMatchObject({ type: 'support.message', title: 'Request SR-2026-00001: email from Jane Smith' });
    expect(await run()).toMatchObject({ stored: 0 });
  });

  it('shows the salesperson what a customer they are still selling to told after-sales', async () => {
    const { orderId } = await job('OPENED');
    await connect(sue, mail);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'Question about my quote' });
    await run();
    expect((await getOrderMail(as(w.sam), orderId)).emails.map((m) => m.subject)).toEqual(['Question about my quote']);
    // It is after-sales' to deal with until they pass it on: no notice to the salesperson.
    expect((await notices()).filter((n) => n.userId === w.sam.id && n.type.startsWith('mail.'))).toEqual([]);
  });

  it('is on the state our answer or theirs came last, whichever is read first', async () => {
    await job('INSTALLED');
    await connect(sue, mail);
    // Answered in the mailbox itself, before the CRM first looked.
    mail.add({ from: JANE, to: [who(SUPPORT)], threadId: 't-a', subject: 'No power', time: minutesAgo(60) });
    mail.add({ folderId: 'f_sent', from: who(SUPPORT), to: [JANE], threadId: 't-a', subject: 'Re: No power', time: minutesAgo(30) });
    await run();
    expect(await requests()).toMatchObject([{ state: 'WAITING' }]);
    w.clock.advanceMinutes(5);
    mail.add({ from: JANE, to: [who(SUPPORT)], threadId: 't-a', subject: 'Re: No power' });
    await run();
    expect(await requests()).toMatchObject([{ state: 'OPEN' }]);
    expect(await db.emailMessage.count({ where: { request: { is: { requestNo: 'SR-2026-00001' } } } })).toBe(3);
  });

  it('keeps an out-of-office notice with the conversation, without making it something to do', async () => {
    await job('INSTALLED');
    await connect(sue, mail);
    mail.add({ from: JANE, to: [who(SUPPORT)], threadId: 't-a', subject: 'No power', time: minutesAgo(60) });
    mail.add({ folderId: 'f_sent', from: who(SUPPORT), to: [JANE], threadId: 't-a', subject: 'Re: No power', time: minutesAgo(30) });
    await run();
    await db.notification.deleteMany({});
    mail.add({ from: JANE, to: [who(SUPPORT)], threadId: 't-a', subject: 'Automatic reply: No power', headers: { 'auto-submitted': ['auto-replied'] }, time: minutesAgo(20) });
    await run();
    expect(await requests()).toMatchObject([{ state: 'WAITING' }]);
    expect(await notices()).toEqual([]);
    // That our answer did not arrive is something to do.
    const ours = await db.emailMessage.findFirstOrThrow({ where: { direction: 'OUT' } });
    mail.add({ from: who('mailer-daemon@mail.example', 'Mail Delivery System'), to: [who(SUPPORT)], threadId: null, subject: 'Undelivered Mail Returned to Sender', inReplyTo: ours.messageIdHeader!, headers: { 'auto-submitted': ['auto-replied'] }, time: minutesAgo(10) });
    await run();
    expect(await requests()).toMatchObject([{ state: 'OPEN' }]);
    expect(await notices()).toMatchObject([{ type: 'support.message' }]);
    // And with nothing open, an automatic answer opens nothing.
    await closeRequest(as(sue, w.clock), { requestId: (await requests())[0]!.id, resolution: 'Done' });
    w.clock.advanceMinutes(60);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'Automatic reply: Hello', headers: { 'auto-submitted': ['auto-replied'] } });
    expect(await run()).toMatchObject({ stored: 1 });
    await run();
    await run();
    expect(await requests()).toMatchObject([{ state: 'CLOSED' }]);
  });

  it('joins what a colleague’s mailbox stored first, and leaves it with the colleague', async () => {
    const { orderId } = await job('OPENED');
    const samBox = box(SAM_MAIL, [], 'acc_sam');
    await connect(w.sam, samBox);
    await connect(sue, mail);
    const both = { from: JANE, to: [who(SAM_MAIL), who(SUPPORT)], subject: 'For both of you', messageIdHeader: 'both@mail.example' };
    samBox.add(both);
    mail.add(both);
    await run(samBox);
    expect(await requests()).toHaveLength(0);
    await run(mail);
    const [r] = await requests();
    expect(r).toMatchObject({ subject: 'For both of you', orderId });
    expect(await db.emailMessage.findMany({ select: { requestId: true, orderId: true, opsSide: true } })).toEqual([{ requestId: r!.id, orderId, opsSide: false }]);
    expect((await notices()).filter((n) => n.userId === sue.id)).toMatchObject([{ type: 'support.new' }]);
  });

  it('takes in mail that was read before the address was set', async () => {
    await job('ACCEPTED');
    const both = await makeUser(['SALES', 'SUPPORT'], 'Bo Both');
    const own = box('bo@bluven.example', [], 'acc_bo');
    await connect(both, own);
    await db.emailAccount.updateMany({ data: { scope: 'ALL' } });
    own.add({ from: JANE, to: [who(SUPPORT)], subject: 'No power', threadId: 't-a', time: minutesAgo(50) });
    own.add({ folderId: 'f_sent', from: who('bo@bluven.example'), to: [JANE], subject: 'Re: No power', threadId: 't-a', time: minutesAgo(40) });
    expect(await run(own)).toMatchObject({ stored: 2 });
    expect(await requests()).toHaveLength(0);
    await setSupportAddress(as(both, w.clock), { mode: 'address', address: SUPPORT });
    w.clock.advanceMinutes(10);
    expect(await run(own)).toMatchObject({ stored: 0 });
    expect(await requests()).toMatchObject([{ state: 'WAITING', subject: 'No power' }]);
    expect(await db.emailMessage.count({ where: { requestId: { not: null } } })).toBe(2);
  });
});

describe('somebody who is not on record writes to after-sales', () => {
  it('opens a request without a customer, and goes on in it', async () => {
    await connect(sue, mail);
    mail.add({ from: TINA, to: [who(SUPPORT)], threadId: 't-t', subject: 'Battery is beeping', html: '<p>My order is BLV-2026-00001.</p>', attachments: [{ id: 'a1', name: 'photo.pdf', body: pdf('photo') }] });
    mail.add({ from: TINA, to: [who(SUPPORT)], threadId: 't-t', subject: 'Re: Battery is beeping', time: minutesAgo(0) });
    await run();
    const [r] = await requests();
    expect(r).toMatchObject({ customerId: null, orderId: null, contactName: 'Tina Taylor', contactEmail: TINA.address, subject: 'Battery is beeping' });
    const [second, first] = await getRequestMail(as(sue), r!.id);
    expect([first!.unknownSender, second!.unknownSender]).toEqual([TINA.address, TINA.address]);
    expect((await notices()).map((n) => n.title)).toEqual(['New request SR-2026-00001 from Tina Taylor <tina@elsewhere.example>', 'Request SR-2026-00001: email from Tina Taylor <tina@elsewhere.example>']);
    // Its messages and files are for whoever sees the request.
    const file = first!.attachments[0]!;
    expect((await db.emailAttachment.findUniqueOrThrow({ where: { id: file.id } })).storageKey).toMatch(/^mail\/unmatched\//);
    expect(await openEmailAttachment(as(sue, w.clock), { attachmentId: file.id, purpose: 'download' })).toMatchObject({ fileName: 'photo.pdf' });
    expect((await openEmailHtml(as(w.manager), first!.id)).html).toContain('BLV-2026-00001');
    await expect(openEmailHtml(as(w.ops), first!.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(getRequestMail(as(w.sam), r!.id)).rejects.toMatchObject({ code: 'not_found' });
    await passRequest(as(sue, w.clock), { requestId: r!.id, line: 'OPERATIONS' });
    expect(await openEmailAttachment(as(w.ops, w.clock), { attachmentId: file.id, purpose: 'head' })).toMatchObject({ fileName: 'photo.pdf' });

    // Matched to a customer, the conversation carries on there, also from an address that was not kept.
    const { orderId, customerId } = await job('ACCEPTED');
    await matchRequest(as(sue, w.clock), { requestId: r!.id, customerId, keepAddress: false });
    w.clock.advanceMinutes(5);
    mail.add({ from: TINA, to: [who(SUPPORT)], threadId: 't-t', subject: 'Re: Battery is beeping' });
    await run();
    expect(await requests()).toHaveLength(1);
    expect(await db.emailMessage.findMany({ where: { requestId: r!.id }, select: { customerId: true, orderId: true, unknownSender: true } })).toEqual(Array(3).fill({ customerId, orderId, unknownSender: TINA.address }));
    // After-sales puts the address on the record from the message itself.
    const last = (await getRequestMail(as(sue), r!.id))[0]!;
    expect(await addSenderToCustomer(as(sue, w.clock), { emailId: last.id })).toEqual({ address: TINA.address });
    expect((await getRequestMail(as(sue), r!.id)).map((m) => m.unknownSender)).toEqual([null, null, null]);
  });

  it('stays one request when their address is put on a customer’s record on the way', async () => {
    const { orderId, customerId } = await job('ACCEPTED');
    await connect(sue, mail);
    mail.add({ from: TINA, to: [who(SUPPORT)], threadId: 't-t', subject: 'Battery is beeping' });
    await run();
    await addCustomerContact(as(sue, w.clock), { customerId, email: TINA.address });
    w.clock.advanceMinutes(5);
    mail.add({ from: TINA, to: [who(SUPPORT)], threadId: 't-t', subject: 'Re: Battery is beeping' });
    await run();
    expect(await requests()).toMatchObject([{ customerId: null }]);
    expect(await db.emailMessage.findMany({ select: { customerId: true, unknownSender: true } })).toEqual(Array(2).fill({ customerId: null, unknownSender: TINA.address }));
    await matchRequest(as(sue, w.clock), { requestId: (await requests())[0]!.id, customerId, keepAddress: true });
    expect(await db.emailMessage.findMany({ select: { customerId: true, orderId: true, unknownSender: true } })).toEqual(Array(2).fill({ customerId, orderId, unknownSender: null }));
  });

  it('is recognised by what they answer when they write from another address', async () => {
    const { customerId } = await job('ACCEPTED');
    await connect(sue, mail);
    const first = mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'No power', threadId: null, time: minutesAgo(9) });
    await run();
    mail.add({ from: who('jane.work@corp.example', 'Jane S'), to: [who(SUPPORT)], subject: 'Re: No power', threadId: null, inReplyTo: first.messageIdHeader, time: minutesAgo(1) });
    await run();
    expect(await requests()).toMatchObject([{ customerId }]);
    expect((await db.emailMessage.findFirstOrThrow({ where: { fromAddress: 'jane.work@corp.example' } })).unknownSender).toBe('jane.work@corp.example');
  });

  it('leaves out newsletters, notices, colleagues and whoever was said to be no customer', async () => {
    await connect(sue, mail);
    const add = (from: string, headers?: Record<string, string[]>) => mail.add({ from: who(from), to: [who(SUPPORT)], subject: `From ${from}`, headers });
    add('news@shop.example', { 'list-unsubscribe': ['<https://shop.example/u>'] });
    add('no-reply@bank.example');
    add('machine@tool.example', { 'auto-submitted': ['auto-generated'] });
    add('offers@shop.example', { precedence: ['bulk'] });
    add('accounts@bluven.example');
    add('notices@mailer.example');
    add(w.ops.email);
    add('seller@spam.example');
    // A group's own list headers do not make a customer's message a mailing.
    add('customer@home.example', { 'list-id': ['<support.bluven.example>'], 'list-unsubscribe': ['<mailto:support+unsubscribe@bluven.example>'], precedence: ['list'] });
    await run();
    const contacts = async () => (await requests()).map((r) => r.contactEmail).sort();
    expect(await contacts()).toEqual(['customer@home.example', 'seller@spam.example']);
    // Looked at once: their headers are not asked for again.
    mail.calls = [];
    await run();
    expect(mail.made('headers:')).toEqual([]);

    const spam = (await requests()).find((r) => r.contactEmail === 'seller@spam.example')!;
    await dismissSender(as(sue, w.clock), { requestId: spam.id });
    w.clock.advanceMinutes(3);
    add('seller@spam.example');
    await db.emailAccount.updateMany({ data: { scopeChangedAt: w.clock.current } });
    w.clock.advanceMinutes(10);
    await run();
    expect(await contacts()).toEqual(['customer@home.example']);

    // The owner of the mailbox can ask why.
    const says = async (address: string) => (await checkSender(as(sue, w.clock), { address }, { apiFor: () => mail })).messages.map((m) => m.outcome);
    expect(await says('seller@spam.example')).toEqual(['no-customer', 'no-customer']);
    expect(await says('news@shop.example')).toEqual(['automatic']);
    expect(await says('accounts@bluven.example')).toEqual(['colleague']);
    expect(await says('customer@home.example')).toEqual(['on-request']);
  });

  it('does not take what the same address writes to a colleague', async () => {
    const samBox = box(SAM_MAIL, [], 'acc_sam');
    await connect(w.sam, samBox);
    samBox.add({ from: TINA, to: [who(SAM_MAIL)], subject: 'Hello Sam' });
    expect(await run(samBox)).toMatchObject({ stored: 0 });
    expect(await requests()).toHaveLength(0);
  });

  it('tells machine mail from a person’s', () => {
    const item = (from: string) => ({ messageId: '1', folderId: 'f', threadId: null, subject: '', from: who(from), to: [], cc: [], time: new Date(0), hasAttachment: false, summary: '' });
    const machine = (from: string, headers: Record<string, string[]> = {}) => isMachineMail(item(from), headers, SUPPORT);
    expect(['noreply@x.example', 'do-not-reply@x.example', 'orders.no-reply@x.example', 'bounces+17@x.example', 'postmaster@x.example'].map((a) => machine(a))).toEqual(Array(5).fill(true));
    expect(['reply@x.example', 'bouncer@x.example', 'nora.replyton@x.example', 'tina@noreply.example'].map((a) => machine(a))).toEqual(Array(4).fill(false));
    expect([isAutomatic({ 'auto-submitted': ['no'] }), isAutomatic({ 'auto-submitted': ['auto-replied (vacation)'] }), isAutomatic({ 'x-autoreply': ['yes'] }), isAutomatic({ precedence: ['list'] })]).toEqual([false, true, true, false]);
    expect([machine('a@x.example', { precedence: ['list'] }), machine('a@x.example', { 'list-id': ['<club.x.example>'] })]).toEqual([true, true]);
  });
});

describe('a customer who writes to somebody in after-sales at their own address', () => {
  it('has the message on the order, and that person hears of it', async () => {
    // Sue's own mailbox. Customers are given another address that arrives in it.
    const own = box('sue@bluven.example', [SUPPORT], 'acc_sue');
    await connect(sue, own);
    await setSupportAddress(as(sue, w.clock), { mode: 'address', address: SUPPORT });
    const { orderId } = await job('INSTALLED');
    // Jane asks after-sales and Sue answers from the request: from then on Sue writes with her.
    own.add({ from: JANE, to: [who(SUPPORT)], subject: 'No power', threadId: 't-a' });
    await run(own);
    const [r] = await requests();
    await sendRequestEmail(as(sue, w.clock), { requestId: r!.id, to: [JANE.address], subject: 'Re: No power', body: 'We will call you today.' }, { apiFor: () => own });
    await db.notification.deleteMany();

    // Later Jane writes to Sue herself, about something else.
    w.clock.advanceMinutes(40);
    own.add({ from: JANE, to: [who('sue@bluven.example')], subject: 'One more thing about the panels', threadId: 't-b' });
    w.clock.advanceMinutes(1);
    await run(own);
    expect(await db.emailMessage.findFirstOrThrow({ where: { subject: 'One more thing about the panels' } })).toMatchObject({ requestId: null, orderId, opsSide: true });
    const told = await db.notification.findMany({ where: { type: 'mail.received' }, select: { userId: true, href: true, orderId: true } });
    // Operations hear it while the job is theirs, and Sue because it was written to her. Sales does not.
    expect(told).toHaveLength(2);
    expect(told).toEqual(expect.arrayContaining([
      { userId: w.ops.id, href: `/ops/orders/${orderId}?tab=email#mail`, orderId },
      { userId: sue.id, href: `/support/orders/${orderId}?tab=email`, orderId },
    ]));
  });
});

describe('answering from a request', () => {
  const send = (who: TestUser, over: Partial<Parameters<typeof sendRequestEmail>[1]> & { requestId: string }) =>
    sendRequestEmail(as(who, w.clock), { to: [JANE.address], subject: 'Re: No power', body: 'We will call you today.', ...over }, { apiFor: () => mail });

  it('goes out from the after-sales address whoever writes, and leaves the next step to the customer', async () => {
    const { orderId, customerId } = await job('ACCEPTED');
    await connect(sue, mail);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'No power', threadId: 't-a' });
    await run();
    const [r] = await requests();
    const [question] = await getRequestMail(as(sue), r!.id);
    const doc = await uploadDocument(as(sue, w.clock), { orderId, typeId: (await docType('other')).id, fileName: 'manual.pdf', body: stream(pdf('manual')) });

    await expect(send(w.ops, { requestId: r!.id })).rejects.toThrow('This request is with somebody else.');
    await expect(send(sue, { requestId: r!.id, to: ['jan@example.com'] })).rejects.toMatchObject({ fieldErrors: { to: 'At least one recipient must be an address they wrote from, or one on the customer’s record.' } });
    mail.reportSentHeader = true;
    const { id } = await send(sue, { requestId: r!.id, cc: ['neighbour@example.com'], replyToEmailId: question!.id, documentIds: [doc.id] });
    expect(mail.sent).toMatchObject([{ from: SUPPORT, to: [JANE.address], cc: ['neighbour@example.com'], replyToMessageId: 'm1', attachments: [{ attachmentName: 'manual.pdf' }] }]);
    expect(await getRequest(as(sue), r!.id)).toMatchObject({ state: 'WAITING' });
    expect(await db.emailMessage.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({ requestId: r!.id, customerId, orderId, opsSide: true, sentById: sue.id, fromAddress: SUPPORT, providerThreadId: 't-a' });
    expect((await getOrderMail(as(w.ops), orderId)).emails.map((m) => [m.direction, m.fromSupport, m.sentByName])).toEqual([['OUT', true, 'Sue Support'], ['IN', false, null]]);
    expect((await db.auditLog.findFirstOrThrow({ where: { action: 'mail.send' } })).summary).toBe('SR-2026-00001: sent an e-mail to jane@example.com');

    // Operations, once it is with them, from the same address. The customer's answer comes back to the request.
    await passRequest(as(sue, w.clock), { requestId: r!.id, line: 'OPERATIONS' });
    w.clock.advanceMinutes(2);
    await send(w.ops, { requestId: r!.id, subject: 'Electrician tomorrow' });
    expect(mail.sent[1]).toMatchObject({ from: SUPPORT, replyToMessageId: null });
    w.clock.advanceMinutes(30);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'Re: Electrician tomorrow', threadId: null, inReplyTo: 'crm-2@mail.example' });
    await run();
    expect(await requests()).toMatchObject([{ state: 'OPEN' }]);
    expect((await notices()).at(-1)).toMatchObject({ userId: w.ops.id, type: 'support.message' });
    // The copies in the sent folder are recognised.
    mail.add({ folderId: 'f_sent', from: who(SUPPORT), to: [JANE], cc: [who('neighbour@example.com')], subject: 'Re: No power', messageIdHeader: 'crm-1@mail.example', time: minutesAgo(32) });
    expect(await run()).toMatchObject({ stored: 0 });
  });

  it('answers somebody who is not on record, without files', async () => {
    await connect(sue, mail);
    mail.add({ from: TINA, to: [who(SUPPORT)], subject: 'Battery is beeping' });
    await run();
    const [r] = await requests();
    await expect(send(sue, { requestId: r!.id, to: [TINA.address], documentIds: ['doc_x'] })).rejects.toMatchObject({ fieldErrors: { documentIds: 'Say which order this is about first. Files are sent from an order.' } });
    const { id } = await send(sue, { requestId: r!.id, to: [TINA.address], subject: 'Re: Battery is beeping' });
    expect(await db.activity.findFirstOrThrow({ where: { requestId: r!.id, type: 'EMAIL_OUT' } })).toMatchObject({ customerId: null, summary: 'Email to Tina Taylor: Re: Battery is beeping' });
    // A second one that answers ours, from the sent folder's conversation.
    w.clock.advanceMinutes(5);
    mail.add({ from: TINA, to: [who(SUPPORT)], subject: 'Re: Battery is beeping', threadId: 'sent1' });
    await run();
    expect(await requests()).toHaveLength(1);
    expect(id).toBeTruthy();
  });

  it('uses the writer’s own mailbox while after-sales has none, and says what is missing', async () => {
    const { orderId, customerId } = await job('ACCEPTED');
    const { id } = await createRequest(as(sue, w.clock), { customerId, orderId, channel: 'PHONE', subject: 'No power' });
    expect(await requestSender(as(sue), id)).toEqual({ from: null, problem: 'No mailbox is connected for after-sales. Connect it under “Your mailbox”, or connect your own.' });
    const managers = box('mo@bluven.example', [], 'acc_mo');
    await connect(w.manager, managers);
    expect(await requestSender(as(w.manager), id)).toEqual({ from: 'mo@bluven.example', problem: null });
    await sendRequestEmail(as(w.manager, w.clock), { requestId: id, to: [JANE.address], subject: 'No power', body: 'Hello' }, { apiFor: () => managers });
    // The answer comes to the manager's own address, and still belongs to the request.
    w.clock.advanceMinutes(5);
    managers.add({ from: JANE, to: [who('mo@bluven.example')], subject: 'Re: No power', threadId: 'sent1' });
    await run(managers);
    expect(await getRequest(as(sue), id)).toMatchObject({ state: 'OPEN' });
    expect(await getRequestMail(as(sue), id)).toHaveLength(2);

    // Set up, and then no longer let in by the provider.
    await connect(sue, mail);
    expect(await requestSender(as(w.manager), id)).toMatchObject({ from: SUPPORT });
    mail.authFailed = true;
    await expect(send(w.manager, { requestId: id })).rejects.toThrow('Zoho no longer accepts the CRM’s access to support@bluven.example. Whoever connected it has to connect it again under their account.');
    expect(await requestSender(as(w.manager), id)).toMatchObject({ from: null, problem: expect.stringContaining('support@bluven.example has to be connected again') });
  });

  it('counts as work on the sale when the salesperson it was passed to answers', async () => {
    const { orderId, customerId } = await job('OPENED');
    await connect(sue, mail);
    const { id } = await createRequest(as(sue, w.clock), { customerId, orderId, channel: 'PHONE', subject: 'Wants another quote' });
    await passRequest(as(sue, w.clock), { requestId: id, line: 'SALES', assigneeId: w.sam.id });
    w.clock.advanceMinutes(60);
    await send(w.sam, { requestId: id });
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).lastStaffActivityAt).toEqual(w.clock.current);
    expect((await getOrderMail(as(w.sam), orderId)).emails).toHaveLength(1);
  });
});

describe('what the others see', () => {
  it('shows a customer’s mail by who may read what', async () => {
    const { orderId, customerId } = await job('ACCEPTED');
    const samBox = box(SAM_MAIL, [], 'acc_sam');
    await connect(w.sam, samBox);
    await connect(sue, mail);
    samBox.add({ from: JANE, to: [who(SAM_MAIL)], subject: 'To Sam' });
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'To after-sales' });
    await run(samBox);
    await run(mail);
    const subjects = async (u: TestUser) => (await getCustomerMail(as(u), customerId)).map((m) => m.subject).sort();
    expect([await subjects(sue), await subjects(w.ops), await subjects(w.manager), await subjects(w.sam), await subjects(w.alex)]).toEqual([['To Sam', 'To after-sales'], ['To Sam', 'To after-sales'], ['To Sam', 'To after-sales'], ['To Sam'], []]);
    await expect(getCustomerMail(as(w.fin), customerId)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await getOrderMail(as(sue), orderId)).emails).toHaveLength(2);
  });

  it('places a request’s mail through the request, not through the order', async () => {
    const { customerId } = await job('ACCEPTED');
    const { orderId: second } = await job('ACCEPTED', { address: '40 Other St' });
    expect(await db.order.count({ where: { customerId } })).toBe(2);
    await connect(sue, mail);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'Which one?' });
    await run();
    const [r] = await requests();
    expect(r).toMatchObject({ customerId, orderId: null });
    expect((await getOrderMail(as(w.manager), second)).unplaced).toEqual([]);
    const message = await db.emailMessage.findFirstOrThrow();
    await expect(assignEmailToOrder(as(w.manager, w.clock), { emailId: message.id, orderId: second })).rejects.toThrow('This message is part of a request. Choose the order there.');
    await setRequestOrder(as(sue, w.clock), { requestId: r!.id, orderId: second });
    expect((await getOrderMail(as(w.ops), second)).emails).toHaveLength(1);
    // The next message follows the request.
    w.clock.advanceMinutes(5);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'The one in Sample Street' });
    await run();
    expect(await db.emailMessage.count({ where: { orderId: second, requestId: r!.id } })).toBe(2);
    expect((await listRequests(as(sue), {})).rows).toHaveLength(1);
  });

  it('keeps an after-sales person’s own letters off the salesperson’s side once the order has moved on', async () => {
    const { orderId } = await job('ACCEPTED');
    await connect(sue, mail);
    mail.add({ folderId: 'f_sent', from: who(SUPPORT), to: [JANE], subject: 'How is everything?' });
    await run();
    expect(await requests()).toHaveLength(0);
    expect((await getOrderMail(as(w.ops), orderId)).emails.map((m) => [m.subject, m.request, m.fromSupport])).toEqual([['How is everything?', null, true]]);
    expect((await getOrderMail(as(w.sam), orderId)).emails).toEqual([]);
    await expect(sendOrderEmail(as(sue, w.clock), { orderId, to: [JANE.address], subject: 'x', body: 'y' }, { apiFor: () => mail })).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('what the company’s website passes on', () => {
  /** What the website's own functions send to the team: its support form, and its chat with and without an e-mail address. */
  const sent = JSON.parse(readFileSync(new URL('./fixtures/website-mails.json', import.meta.url), 'utf8')) as Record<'form' | 'chat' | 'chatByPhone', { subject: string; html: string; replyTo?: string }>;
  const SITE = who('system@bluven.example', 'Bluven Energy');
  const AS_JANE = { 'wendy@home.example': JANE.address, 'Wendy O&#39;Brien': JANE.name, 'Wendy O\'Brien': JANE.name };
  const AS_OLAF = { 'wendy@home.example': 'olaf@home.example', 'Wendy O&#39;Brien': 'Olaf Ohm', 'Wendy O\'Brien': 'Olaf Ohm', '0491 570 158': '0491 570 156' };

  /** One of them in the mailbox, with other details in place of the recorded ones. */
  function passOn(kind: keyof typeof sent, details: Record<string, string> = {}, over: Partial<Parameters<FakeMail['add']>[0]> = {}) {
    const put = (text: string) => Object.entries(details).reduce((t, [recorded, other]) => t.replaceAll(recorded, other), text);
    const { subject, html, replyTo } = sent[kind];
    return mail.add({ from: SITE, to: [who(SUPPORT)], subject: put(subject), html: put(html), ...(replyTo ? { headers: { 'reply-to': [put(replyTo)] } } : {}), ...over });
  }

  it('is the customer’s own message, and is answered to them', async () => {
    const { orderId, customerId } = await job('INSTALLED');
    await connect(sue, mail);
    await db.notification.deleteMany({});
    passOn('form', AS_JANE);
    expect(await run()).toMatchObject({ stored: 1 });

    const [r] = await requests();
    expect(r).toMatchObject({ subject: 'Battery issue', contactName: 'Jane Smith', contactEmail: JANE.address, customerId, orderId });
    expect(await getRequest(as(sue), r!.id)).toMatchObject({ channel: 'WEBSITE', contact: { phone: '0491 570 158' } });
    expect(await notices()).toEqual([{ userId: sue.id, type: 'support.new', title: 'New request SR-2026-00001 from Jane Smith', emailStatus: 'NONE' }]);
    const [message] = await getRequestMail(as(sue), r!.id);
    expect(message).toMatchObject({ viaWebsite: true, fromName: 'Jane Smith', fromAddress: JANE.address, unknownSender: null, subject: 'Battery issue' });
    expect(message!.bodyText).toBe(
      ['The battery stops at 40%.', 'Name the date you can come.', '', 'Name: Jane Smith', `Email: ${JANE.address}`, 'Phone: 0491 570 158', 'Site address: 18 Bay Rd, NSW, 2155', 'Type: Battery issue', 'Product: Alpha & Co', 'Installed: May 2026'].join('\n'),
    );
    expect((await openEmailHtml(as(sue), message!.id)).html).toContain('View in Admin Panel');
    expect((await getOrderTimeline(as(sue), orderId)).map((a) => a.summary)).toContain('Website message from Jane Smith: Battery issue');
    expect(await run()).toMatchObject({ stored: 0 });

    // They never saw the website's notice to us: the answer starts a conversation of its own.
    await sendRequestEmail(as(sue, w.clock), { requestId: r!.id, to: [JANE.address], subject: 'Re: Battery issue', body: 'We come on Monday.', replyToEmailId: message!.id }, { apiFor: () => mail });
    expect(mail.sent).toMatchObject([{ from: SUPPORT, to: [JANE.address], subject: 'Re: Battery issue', replyToMessageId: null }]);
    await closeRequest(as(sue, w.clock), { requestId: r!.id, resolution: 'Visit booked' });
    w.clock.advanceMinutes(10);
    mail.add({ from: JANE, to: [who(SUPPORT)], subject: 'Re: Battery issue', threadId: 'sent1' });
    await run();
    expect(await requests()).toMatchObject([{ id: r!.id, state: 'OPEN' }]);
    expect((await getRequestMail(as(sue), r!.id)).map((m) => [m.direction, m.viaWebsite])).toEqual([['IN', false], ['OUT', false], ['IN', true]]);

    // The owner of the mailbox finds it under the customer's address, and under the website's.
    const says = async (address: string) => (await checkSender(as(sue, w.clock), { address }, { apiFor: () => mail })).messages.map((m) => m.outcome);
    expect([await says(JANE.address), await says(SITE.address)]).toEqual([['on-request', 'on-request'], ['on-request']]);
  });

  it('goes by who filled in the form, whatever address and conversation the website’s mail has', async () => {
    await connect(sue, mail);
    // The website may send from the after-sales mailbox itself, which then holds a copy among what was sent.
    passOn('form', {}, { from: who(SUPPORT), threadId: 'same' });
    passOn('form', {}, { from: who(SUPPORT), threadId: 'same', folderId: 'f_sent' });
    passOn('form', AS_OLAF, { threadId: 'same', time: minutesAgo(3) });
    expect(await run()).toMatchObject({ stored: 2 });
    const people = async () => (await requests()).map((r) => [r.contactName, r.contactEmail, r.customerId]).sort();
    expect(await people()).toEqual([['Olaf Ohm', 'olaf@home.example', null], ['Wendy O\'Brien', 'wendy@home.example', null]]);
    w.clock.advanceMinutes(5);
    passOn('chat', { 'walter@home.example': 'olaf@home.example', 'Walter Webb': 'Olaf Ohm' }, { threadId: 'same' });
    await run();
    expect(await people()).toHaveLength(2);
    const olaf = (await requests()).find((r) => r.contactEmail === 'olaf@home.example')!;
    expect((await getRequestMail(as(sue), olaf.id)).map((m) => [m.subject, m.unknownSender])).toEqual([['Battery fault: E-204', 'olaf@home.example'], ['Battery issue', 'olaf@home.example']]);

    // Said to be no customer: left out from then on, and let in again.
    await dismissSender(as(sue, w.clock), { requestId: olaf.id });
    w.clock.advanceMinutes(5);
    passOn('form', AS_OLAF);
    await run();
    expect(await people()).toHaveLength(1);
    expect((await checkSender(as(sue, w.clock), { address: SITE.address }, { apiFor: () => mail })).messages.map((m) => m.outcome)).toEqual(Array(3).fill('no-customer'));
    await allowSender(as(sue, w.clock), { address: 'olaf@home.example' });
    w.clock.advanceMinutes(10);
    await run();
    expect(await people()).toHaveLength(2);
  });

  it('may leave a telephone number only', async () => {
    const { orderId, customerId } = await job('INSTALLED');
    await addCustomerContact(as(sue, w.clock), { customerId, phone: '+61 491 570 159' });
    await connect(sue, mail);
    await db.notification.deleteMany({});
    passOn('chatByPhone');
    await run();
    const [r] = await requests();
    expect(r).toMatchObject({ customerId: null, contactName: 'Walter Webb', contactEmail: '', subject: 'Urgent: battery fault: E-204' });
    expect((await notices()).map((n) => n.title)).toEqual(['New request SR-2026-00001 from Walter Webb']);
    expect(await suggestCustomers(as(sue), r!.id)).toEqual([{ id: customerId, name: 'Jane Smith', reasons: ['phone'] }]);
    await expect(dismissSender(as(sue, w.clock), { requestId: r!.id })).rejects.toThrow('This request did not come with an e-mail address. Close it instead.');

    // The chat goes on, before and after somebody has found out who it is.
    const more = { subject: `[Update] ${sent.chatByPhone.subject}` };
    w.clock.advanceMinutes(5);
    passOn('chatByPhone', { '0491 570 159': '+61 491 570 159' }, more);
    await run();
    await matchRequest(as(sue, w.clock), { requestId: r!.id, customerId, keepAddress: true });
    w.clock.advanceMinutes(5);
    passOn('chatByPhone', {}, more);
    await run();
    expect(await requests()).toMatchObject([{ customerId, orderId }]);
    expect((await getRequestMail(as(sue), r!.id)).map((m) => [m.fromName, m.fromAddress, m.unknownSender])).toEqual(Array(3).fill(['Walter Webb', '', null]));
    // Somebody else with a number of their own is another request.
    passOn('chatByPhone', { '0491 570 159': '0491 570 157' });
    await run();
    expect(await requests()).toHaveLength(2);
  });

  it('is told from the company’s other mail, which is looked at once and left out', async () => {
    await connect(sue, mail);
    const replyTo = { headers: { 'reply-to': ['olaf@home.example'] } };
    const own = (subject: string, over: Partial<Parameters<FakeMail['add']>[0]> = {}) => mail.add({ from: SITE, to: [who(SUPPORT)], subject, ...over });
    own('New request SR-2026-00001 from Jane Smith', { from: who('notices@mailer.example', 'Bluven CRM') });
    own('🔆 New Quote Request — Olaf Ohm (NSW)', replyTo);
    own('[Existing order] [Normal] Olaf Ohm: delivery date', { ...replyTo, to: [who('operations@bluven.example')] });
    own('Fwd: [After-sales] [Normal] Olaf Ohm: no power', { from: who(w.ops.email) });
    own('Roster for January', { headers: { 'reply-to': ['office@bluven.example'] } });
    expect(await run()).toMatchObject({ stored: 0 });
    mail.calls = [];
    await run();
    expect([...mail.made('headers:'), ...mail.made('content:')]).toEqual([]);
    expect((await checkSender(as(sue, w.clock), { address: SITE.address }, { apiFor: () => mail })).messages.map((m) => m.outcome)).toEqual(Array(3).fill('colleague'));

    // An urgent chat goes to every team. Of a form filled in to try it out, the address may well be a colleague's.
    own('[Existing order] [Urgent] Olaf Ohm: the roof is leaking', replyTo);
    passOn('form', { 'wendy@home.example': w.ops.email });
    expect(await run()).toMatchObject({ stored: 2 });
    expect((await requests()).map((r) => [r.subject, r.contactEmail]).sort()).toEqual([['Battery issue', w.ops.email], ['Urgent: the roof is leaking', 'olaf@home.example']]);
  });

  it('knows the sender whose place a group took', async () => {
    const { customerId } = await job('ACCEPTED');
    const own = box('sue@bluven.example', [], 'acc_sue');
    await connect(sue, own);
    await setSupportAddress(as(sue, w.clock), { mode: 'address', address: SUPPORT });
    const through = (sender: typeof JANE, subject: string, headers: Record<string, string[]> = {}) =>
      own.add({ from: who(SUPPORT, `${sender.name} via Support`), to: [who(SUPPORT)], subject, headers: { 'reply-to': [sender.address], ...headers } });
    through(TINA, 'Battery is beeping');
    through(JANE, 'No power');
    through(who('news@shop.example', 'Shop'), 'Offers', { 'list-unsubscribe': ['<https://shop.example/u>'] });
    expect(await run(own)).toMatchObject({ stored: 2 });
    expect((await requests()).map((r) => [r.subject, r.contactName, r.contactEmail, r.customerId]).sort()).toEqual([
      ['Battery is beeping', 'Tina Taylor', TINA.address, null],
      ['No power', 'Jane Smith', JANE.address, customerId],
    ]);
    expect(await db.emailMessage.count({ where: { viaWebsite: true } })).toBe(0);
  });

  it('is read by its subject and its table', () => {
    expect(
      ['🛠 Support request — A B · Battery issue', '[Update] [After-sales] [High] A B: no power', '[New enquiry] [Urgent] A B: price', '🧠 New Assessment Lead — A B (NSW) · Solar', '📰 New newsletter subscriber — a@b.example', 'Re: 🛠 Support request — A B · Battery issue', 'Support request', 'We support request forms'].map(websiteMailKind),
    ).toEqual(['service', 'service', 'other', 'lead', 'lead', null, null, null]);

    const reply = who('a@b.example', 'A B');
    // Laid out in another way it is kept as it is, and so is a subject that names nothing.
    expect(readWebsiteMail('🛠 Support request — A B · Something else', '<p>Call me.</p>', reply)).toEqual({ name: 'A B', address: 'a@b.example', phone: '', subject: 'Something else', text: 'Call me.' });
    expect(readWebsiteMail('[After-sales] [Normal] Website visitor', '<p>Call me.</p>', null)).toEqual({ name: '', address: '', phone: '', subject: '[After-sales] [Normal] Website visitor', text: 'Call me.' });
    // Without the address to answer, the one in the table counts. Two paragraphs stay two.
    const bare = sent.form.html.replace('Name the date', '\nCustomer\nName the date');
    expect(readWebsiteMail(sent.form.subject, bare, null)).toMatchObject({ name: 'Wendy O\'Brien', address: 'wendy@home.example', phone: '0491 570 158', text: expect.stringMatching(/^The battery stops at 40%\.\n\nCustomer\nName the date you can come\.\n\nName: Wendy/) });
    expect(readWebsiteMail(sent.chat.subject, sent.chat.html, null).text).toMatch(/^The battery shows E-204 since this morning\.\n\nKeywords: battery · E-204\n\nName: Walter Webb\nPhone: 0491 570 159\n[^]*Full conversation\n\nCustomer: My battery is red\n\nSunny: Thanks, Walter\.$/);
  });
});
