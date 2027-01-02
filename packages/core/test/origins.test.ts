import { beforeEach, describe, expect, it } from 'vitest';
import {
  PARTNER_SOURCE_DETAIL,
  assignOrders,
  claimLead,
  createLeadManually,
  createLeadSource,
  importLeadCsv,
  ingestLeads,
  listClaimableLeads,
  listOriginRules,
  listPipelineOrders,
  knownOrigins,
  openJob,
  setLeadOrigin,
  setOriginRules,
  systemCtx,
  updateLeadOrigin,
} from '../src';
import { as, lead, leadOrigin, makeUser, resetDb, source, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

// Where a customer came from is filled in by itself when the way they came in says it.
const db = testDb();
let w: World;
const order = (id: string) => db.order.findUniqueOrThrow({ where: { id }, include: { leadOrigin: true, source: true } });
/** What is on record of an order's lead source: its key, and who exactly. */
const recorded = async (id: string) => {
  const o = await order(id);
  return [o.leadOrigin?.key ?? null, o.leadOriginNote];
};
const known = async (id: string) => (await knownOrigins(db))(await order(id));
const idOf = async (key: string) => (await leadOrigin(key)).id;
let people = 0;
/** Somebody new each time, through the website unless told otherwise. */
const somebody = (over: Record<string, unknown> = {}) => {
  people++;
  return lead({ phone: `0400 200 ${100 + people}`, email: `customer${people}@example.com`, address: `${people} New Rd`, ...over });
};
const through = async (channel: string, over: Record<string, unknown> = {}) => {
  const res = await ingestLeads(systemCtx(db, 'Intake', w.clock.now), [somebody(over)], { sourceId: (await source(channel)).id, requireExternalId: true, emailSuffices: true });
  expect(res.results[0]!.error).toBeUndefined();
  return res.results[0]!.id!;
};
const website = (over: Record<string, unknown> = {}) => through('bluven-website', over);
const give = (orderId: string) => assignOrders(as(w.manager, w.clock), { orderIds: [orderId], ownerId: w.sam.id });
const typedIn = async () => {
  const { orderId } = await createLeadManually(as(w.sam, w.clock), somebody({ externalId: undefined }));
  return orderId;
};
const ASKED = { fieldErrors: { leadOriginId: 'Choose where this customer came from.' } };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('the lead source that is filled in by itself', () => {
  it('is the website for what came in through it, and a partner for what a partner entered there', async () => {
    for (const detail of ['website/quote-form', 'website/assessment', 'website/ai-chat', 'website', '']) expect(await recorded(await website({ sourceDetail: detail })), detail).toEqual(['bluven_website', '']);
    const partners = await website({ sourceDetail: PARTNER_SOURCE_DETAIL });
    expect(await recorded(partners)).toEqual(['partner', '']);

    // It is on the timeline and in the audit log that nobody chose it.
    expect(await db.activity.findFirstOrThrow({ where: { orderId: partners, type: 'LEAD' } })).toMatchObject({ summary: 'Lead received via Bluven website', body: 'Lead source, filled in by itself: Partner' });
    expect((await db.auditLog.findFirstOrThrow({ where: { orderId: partners, action: 'order.create' } })).after).toMatchObject({ source: 'bluven-website', leadOriginId: await idOf('partner') });
  });

  it('is filled in on history that is taken over as well', async () => {
    const res = await ingestLeads(systemCtx(db, 'Intake', w.clock.now), [somebody()], { sourceId: (await source('bluven-website')).id, requireExternalId: true, backfill: true });
    expect(await recorded(res.results[0]!.id!)).toEqual(['bluven_website', '']);
  });

  it('is left to the salesperson for a customer who was typed in or came in a file', async () => {
    const byHand = await typedIn();
    const file = await importLeadCsv(as(w.manager, w.clock), 'firstName,phone\nOlive,0400 300 300\n', { sourceId: (await source('csv-import')).id, dryRun: false, backfill: false });
    for (const orderId of [byHand, file.results[0]!.id!]) {
      expect(await recorded(orderId)).toEqual([null, '']);
      expect(await known(orderId)).toBeNull();
      expect((await db.activity.findFirstOrThrow({ where: { orderId, type: 'LEAD' } })).body).toBe('');
    }
    await expect(openJob(as(w.sam, w.clock), { orderId: byHand })).rejects.toMatchObject(ASKED);
    expect((await order(byHand)).openedAt).toBeNull();
    await openJob(as(w.sam, w.clock), { orderId: byHand, leadOriginId: await idOf('customer_referral'), note: 'Mary Bell' });
    expect(await recorded(byHand)).toEqual(['customer_referral', 'Mary Bell']);
  });

  it('needs no answer when the job is opened, by its salesperson or from the pool', async () => {
    const assigned = await website();
    await give(assigned);
    await openJob(as(w.sam, w.clock), { orderId: assigned });
    const pooled = await website();
    await claimLead(as(w.alex, w.clock), { orderId: pooled, leadOriginId: '' });
    for (const orderId of [assigned, pooled]) {
      expect(await recorded(orderId)).toEqual(['bluven_website', '']);
      expect(await order(orderId)).toMatchObject({ stage: 'FOLLOW_UP', openedAt: w.clock.current });
      expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Job opened' } })).toMatchObject({ body: 'Lead source: Bluven website' });
    }
  });

  it('can be answered all the same, when it is wrong', async () => {
    const orderId = await website();
    await claimLead(as(w.sam, w.clock), { orderId, leadOriginId: await idOf('partner'), note: 'Alpha Solar' });
    expect(await recorded(orderId)).toEqual(['partner', 'Alpha Solar']);
  });

  it('says that a partner has no name yet, and takes the name when the job is opened', async () => {
    const orderId = await website({ sourceDetail: PARTNER_SOURCE_DETAIL });
    expect((await listClaimableLeads(as(w.sam, w.clock), {})).rows).toMatchObject([{ id: orderId, origin: { label: 'Partner', note: '', asksWho: true } }]);
    await claimLead(as(w.sam, w.clock), { orderId, note: '  Alpha Solar ' });
    expect(await recorded(orderId)).toEqual(['partner', 'Alpha Solar']);
    expect(await known(orderId)).toMatchObject({ label: 'Partner', note: 'Alpha Solar', asksWho: false });
    // The job is not held up by it. It is asked for again on the order.
    const second = await website({ sourceDetail: PARTNER_SOURCE_DETAIL });
    await claimLead(as(w.sam, w.clock), { orderId: second });
    expect(await known(second)).toMatchObject({ label: 'Partner', asksWho: true });
    await setLeadOrigin(as(w.sam, w.clock), { orderId: second, leadOriginId: await idOf('partner'), note: 'Beta Electrical' });
    expect(await known(second)).toMatchObject({ note: 'Beta Electrical', asksWho: false });
  });

  it('can be corrected before the job is opened, and the correction is what the job opens with', async () => {
    const orderId = await website();
    // In the pool it is the managers who see the order.
    await expect(setLeadOrigin(as(w.sam, w.clock), { orderId, leadOriginId: await idOf('partner') })).rejects.toMatchObject({ code: 'not_found' });
    await setLeadOrigin(as(w.manager, w.clock), { orderId, leadOriginId: await idOf('partner'), note: 'Alpha Solar' });
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Lead source set to Partner (Alpha Solar)' } })).toMatchObject({ actorId: w.manager.id });
    expect((await order(orderId)).openedAt).toBeNull();
    await claimLead(as(w.sam, w.clock), { orderId });
    expect(await recorded(orderId)).toEqual(['partner', 'Alpha Solar']);
  });

  it('serves the leads that came in before it was filled in', async () => {
    const waiting = await website();
    const partners = await website({ sourceDetail: PARTNER_SOURCE_DETAIL });
    const { orderId: opened } = await orderAt(w, 'OPENED');
    await db.order.updateMany({ data: { leadOriginId: null } });

    expect((await listClaimableLeads(as(w.sam, w.clock), {})).rows.map((l) => l.origin?.label)).toEqual(['Bluven website', 'Partner']);
    await claimLead(as(w.sam, w.clock), { orderId: waiting });
    await claimLead(as(w.sam, w.clock), { orderId: partners });
    expect([await recorded(waiting), await recorded(partners)]).toEqual([['bluven_website', ''], ['partner', '']]);
    // An order that was opened without one has none until somebody writes it down.
    expect(await known(opened)).toBeNull();
    expect((await listPipelineOrders(as(w.manager), { leadOriginId: 'none' })).rows.map((o) => o.id)).toEqual([opened]);
  });

  it('stays with the order when the same customer asks again', async () => {
    const first = somebody();
    const ask = async (over: Record<string, unknown>) => (await ingestLeads(systemCtx(db, 'Intake', w.clock.now), [{ ...first, ...over }], { sourceId: (await source('bluven-website')).id, requireExternalId: true })).results[0]!;
    const { id } = await ask({ sourceDetail: PARTNER_SOURCE_DETAIL });
    expect(await ask({ externalId: 'again', sourceDetail: 'website/quote-form' })).toMatchObject({ status: 'duplicate', id });
    expect(await recorded(id!)).toEqual(['partner', '']);
  });

  it('is not filled in any more once the entry is out of use, and stays where it is', async () => {
    const before = await website();
    const entry = await leadOrigin('bluven_website');
    await updateLeadOrigin(as(w.manager, w.clock), { originId: entry.id, label: entry.label, isActive: false, sortOrder: entry.sortOrder });
    const after = await website();
    expect([await recorded(before), await recorded(after)]).toEqual([['bluven_website', ''], [null, '']]);
    await expect(claimLead(as(w.sam, w.clock), { orderId: after })).rejects.toMatchObject(ASKED);
    await claimLead(as(w.sam, w.clock), { orderId: before });
    expect(await recorded(before)).toEqual(['bluven_website', '']);
    expect((await listOriginRules(db)).find((r) => r.key === 'bluven-website')).toMatchObject({ originId: null });
  });
});

describe('which way in fills in which lead source', () => {
  it('can be read for every channel in use, with what sends leads by itself first', async () => {
    const admin = await makeUser(['ADMIN']);
    await createLeadSource(as(admin, w.clock), { name: 'Partner portal', kind: 'EXTERNAL' });
    await db.leadSource.update({ where: { key: 'csv-import' }, data: { isActive: false } });
    expect((await listOriginRules(db)).map((r) => [r.key, r.channel, r.partners, r.originId])).toEqual([
      ['bluven-website', 'Bluven website', false, await idOf('bluven_website')],
      ['bluven-website/partner', 'Bluven website', true, await idOf('partner')],
      ['partner-portal', 'Partner portal', false, null],
      ['manual', 'Manual entry', false, null],
    ]);
  });

  it('is decided by the managers, and counts for what comes in from then on', async () => {
    const before = await website();
    const waiting = await typedIn();
    const manager = as(w.manager, w.clock);
    await setOriginRules(manager, { 'bluven-website': await idOf('advertising'), 'bluven-website/partner': null, manual: await idOf('walk_in') });

    expect(await recorded(await website())).toEqual(['advertising', '']);
    expect(await recorded(await website({ sourceDetail: PARTNER_SOURCE_DETAIL }))).toEqual([null, '']);
    expect(await recorded(await typedIn())).toEqual(['walk_in', '']);
    // What is on record already is not rewritten. A lead that has none gets it when its job is opened.
    expect(await recorded(before)).toEqual(['bluven_website', '']);
    expect([await recorded(waiting), await known(waiting)]).toEqual([[null, ''], expect.objectContaining({ id: await idOf('walk_in') })]);
    await openJob(as(w.sam, w.clock), { orderId: waiting });
    expect(await recorded(waiting)).toEqual(['walk_in', '']);

    // One way in at a time: the others stay as they were set.
    await setOriginRules(manager, { manual: '' });
    expect(Object.fromEntries((await listOriginRules(db)).map((r) => [r.key, r.originId]))).toEqual({ 'bluven-website': await idOf('advertising'), 'bluven-website/partner': null, 'csv-import': null, manual: null });
  });

  it('is in the audit log with what it was before, and only when something changed', async () => {
    const manager = as(w.manager, w.clock);
    const log = () => db.auditLog.findMany({ where: { action: 'lead_origin.rules' }, orderBy: { id: 'asc' } });
    await setOriginRules(manager, { 'bluven-website': await idOf('bluven_website'), 'bluven-website/partner': await idOf('partner'), manual: null, 'no-such-channel': await idOf('other') });
    expect(await log()).toEqual([]);
    await setOriginRules(manager, { 'bluven-website': null, manual: await idOf('walk_in') });
    expect(await log()).toMatchObject([{ actorId: w.manager.id, summary: 'Updated which lead source is filled in by itself', before: { 'bluven-website': 'Bluven website', manual: null }, after: { 'bluven-website': null } }]);
  });

  it('is refused to everybody else, and for an entry that is not in use', async () => {
    const rule = { manual: await idOf('walk_in') };
    for (const who of [w.sam, w.fin, w.ops]) await expect(setOriginRules(as(who, w.clock), rule), who.name).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setOriginRules(systemCtx(db, 'System', w.clock.now), rule)).rejects.toMatchObject({ code: 'forbidden' });
    const gone = await db.leadOrigin.update({ where: { key: 'advertising' }, data: { isActive: false } });
    for (const id of [gone.id, 'no such entry']) await expect(setOriginRules(as(w.manager, w.clock), { ...rule, 'csv-import': id })).rejects.toMatchObject({ fieldErrors: { 'rule.csv-import': expect.any(String) } });
    expect((await listOriginRules(db)).find((r) => r.key === 'manual')).toMatchObject({ originId: null });
  });
});
