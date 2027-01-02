import { beforeEach, describe, expect, it } from 'vitest';
import {
  assignOrders,
  claimLead,
  claimableLeadCount,
  dismissDuplicateFlag,
  holdOrder,
  ingestLeads,
  listClaimableLeads,
  listNotifications,
  listPipelineOrders,
  listUnassignedOrders,
  logActivity,
  markLost,
  parseDateOnly,
  requireOrderView,
  resumeOrder,
  returnOrdersToPool,
  runIdleRules,
  systemCtx,
} from '../src';
import { as, lead, leadOrigin, makeUser, resetDb, source, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

// Salespeople take leads from the pool by themselves, next to the managers handing them out.
const db = testDb();
let w: World;
const order = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const website = async () => (await leadOrigin('bluven_website')).id;
const claim = async (who: TestUser, orderId: string, note?: string) => claimLead(as(who, w.clock), { orderId, leadOriginId: await website(), note });
const listed = async (who: TestUser, q?: string) => (await listClaimableLeads(as(who, w.clock), { q })).rows.map((l) => l.id);
const OTHER = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd', suburb: 'Epping', postcode: '2121', firstName: 'Olive', lastName: 'Other' };
const GONE = { code: 'conflict', message: expect.stringContaining('can no longer be taken') };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('taking a lead from the pool', () => {
  it('makes it the salesperson’s and opens the job in one step', async () => {
    const { orderId } = await orderAt(w, 'NEW');
    await db.notification.deleteMany();
    await expect(requireOrderView(db, as(w.sam), orderId)).rejects.toMatchObject({ code: 'not_found' });
    w.clock.advanceMinutes(12);
    await claimLead(as(w.sam, w.clock), { orderId, leadOriginId: (await leadOrigin('partner')).id, note: 'Alpha Solar' });

    expect(await order(orderId)).toMatchObject({ ownerId: w.sam.id, assignedAt: w.clock.current, openedAt: w.clock.current, openedById: w.sam.id, stage: 'FOLLOW_UP', leadOriginNote: 'Alpha Solar', isBackfill: false });
    expect((await requireOrderView(db, as(w.sam), orderId)).view).toBe('FULL');
    await logActivity(as(w.sam, w.clock), { orderId, type: 'NOTE', body: 'Rang.' });
    // It is on the timeline and in the audit log as something Sam did, and nobody has to be told.
    const said = await db.activity.findMany({ where: { orderId, type: 'ASSIGNMENT' }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] });
    expect(said.map((a) => [a.summary, a.actorId])).toEqual([['Claimed by Sam Sales', w.sam.id], ['Job opened', w.sam.id]]);
    expect((await db.auditLog.findMany({ where: { orderId, action: { startsWith: 'order.' } }, orderBy: { id: 'asc' } })).map((a) => a.action)).toEqual(expect.arrayContaining(['order.claim', 'order.open']));
    expect(await db.notification.count()).toBe(0);
    // Nobody else has it on offer any more.
    expect(await listed(w.alex)).toEqual([]);
    expect(await claimableLeadCount(as(w.alex))).toBe(0);
    expect((await listUnassignedOrders(as(w.manager), {})).rows).toEqual([]);
  });

  it('goes to one of two who click at the same moment', async () => {
    const { orderId } = await orderAt(w, 'NEW');
    const outcome = await Promise.allSettled([claim(w.sam, orderId), claim(w.alex, orderId)]);
    expect(outcome.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(outcome.find((o) => o.status === 'rejected')).toMatchObject({ reason: GONE });
    const winner = outcome[0]!.status === 'fulfilled' ? w.sam : w.alex;
    expect(await order(orderId)).toMatchObject({ ownerId: winner.id, openedById: winner.id });
    expect(await db.activity.count({ where: { orderId, summary: 'Job opened' } })).toBe(1);
    expect(await db.activity.count({ where: { orderId, summary: { startsWith: 'Claimed by' } } })).toBe(1);
  });

  it('asks where a customer from a file came from, and without it the lead stays where it is', async () => {
    const orderId = (await ingestLeads(as(w.manager, w.clock), [lead()], { sourceId: (await source('csv-import')).id, requireExternalId: true })).results[0]!.id!;
    await expect(claimLead(as(w.sam, w.clock), { orderId, leadOriginId: '' })).rejects.toMatchObject({ fieldErrors: { leadOriginId: expect.any(String) } });
    expect(await order(orderId)).toMatchObject({ ownerId: null, openedAt: null, stage: 'NEW' });
    expect(await listed(w.sam)).toEqual([orderId]);
    expect(await db.activity.count({ where: { orderId, type: 'ASSIGNMENT' } })).toBe(0);
  });

  it('opens a lead that a manager has given to the same person in the meantime', async () => {
    const { orderId } = await orderAt(w, 'NEW');
    await assignOrders(as(w.manager, w.clock), { orderIds: [orderId], ownerId: w.sam.id });
    await claim(w.sam, orderId);
    expect(await order(orderId)).toMatchObject({ ownerId: w.sam.id, openedById: w.sam.id });
    // A second click changes nothing and is no mistake either.
    await claim(w.sam, orderId);
    expect(await db.activity.count({ where: { orderId, summary: 'Job opened' } })).toBe(1);
  });

  it('is for salespeople only', async () => {
    const { orderId } = await orderAt(w, 'NEW');
    const support = await makeUser(['SUPPORT']);
    for (const who of [w.manager, w.fin, w.ops, support]) {
      await expect(claim(who, orderId), who.name).rejects.toMatchObject({ code: 'forbidden' });
      await expect(listClaimableLeads(as(who), {}), who.name).rejects.toMatchObject({ code: 'forbidden' });
      expect(await claimableLeadCount(as(who)), who.name).toBe(0);
    }
    await expect(claimLead(systemCtx(db, 'System', w.clock.now), { orderId, leadOriginId: await website() })).rejects.toMatchObject({ code: 'forbidden' });
    // Handing leads to others stays with the managers.
    await expect(assignOrders(as(w.sam), { orderIds: [orderId], ownerId: w.alex.id })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(listUnassignedOrders(as(w.sam), {})).rejects.toMatchObject({ code: 'forbidden' });
    expect((await order(orderId)).ownerId).toBeNull();
  });
});

describe('what a salesperson sees before the lead is theirs', () => {
  it('is who and where, what they want and since when, and not how to reach them', async () => {
    const first = await orderAt(w, 'NEW', { components: ['Solar', 'Battery'], monthlyBill: 320, notes: 'Ring me on 0499 111 222' });
    w.clock.advanceDays(1);
    const second = await orderAt(w, 'NEW', OTHER);
    const { rows, total } = await listClaimableLeads(as(w.sam, w.clock), {});
    expect(total).toBe(2);
    expect(await claimableLeadCount(as(w.sam))).toBe(2);
    // The one that has waited longest comes first.
    expect(rows.map((l) => l.id)).toEqual([first.orderId, second.orderId]);
    expect(rows[0]).toMatchObject({ name: 'Jane Smith', area: 'Parramatta NSW 2150', components: ['Solar', 'Battery'], monthlyBill: 320, emailOnly: false, source: 'Bluven website', opened: false });
    const said = JSON.stringify(rows);
    for (const hidden of ['0412', '412345678', 'jane@example.com', 'Sample St', '0499', 'Other Rd', 'second@']) expect(said, hidden).not.toContain(hidden);
  });

  it('says when there is no phone number to ring', async () => {
    await ingestLeads(systemCtx(db, 'Bluven website', w.clock.now), [lead({ phone: '' })], { sourceId: (await source('bluven-website')).id, requireExternalId: true, emailSuffices: true });
    const { rows } = await listClaimableLeads(as(w.sam, w.clock), {});
    expect(rows).toMatchObject([{ name: 'Jane Smith', emailOnly: true }]);
    expect(JSON.stringify(rows)).not.toContain('jane@');
  });

  it('cannot be found out by searching for it', async () => {
    const { orderId } = await orderAt(w, 'NEW');
    const { orderNo } = await order(orderId);
    for (const q of ['Jane', 'smith', 'parramatta', '2150', orderNo, 'jane 2150']) expect(await listed(w.sam, q), q).toEqual([orderId]);
    for (const q of ['0412', '0412 345 678', '345', 'jane@example.com', 'example', 'Sample', 'Jane Sample']) expect(await listed(w.sam, q), q).toEqual([]);
    // The managers find it by all of them.
    for (const q of ['0412 345 678', 'jane@example.com', 'Sample']) expect((await listUnassignedOrders(as(w.manager), { q })).total, q).toBe(1);
  });
});

describe('what stays for a manager to hand out', () => {
  const closed = async (who: TestUser, orderId: string) => {
    expect(await listed(who)).not.toContain(orderId);
    await expect(claim(who, orderId)).rejects.toMatchObject(GONE);
  };

  it('a possible duplicate, until a manager has looked at it', async () => {
    await orderAt(w, 'OPENED');
    // Somebody else at the same address.
    const { orderId } = await orderAt(w, 'NEW', { phone: '0400 555 666', email: 'second@example.com', firstName: 'Olive', lastName: 'Other' });
    expect((await order(orderId)).possibleDuplicateOfId).not.toBeNull();
    await closed(w.alex, orderId);
    expect(await claimableLeadCount(as(w.alex))).toBe(0);
    await dismissDuplicateFlag(as(w.manager, w.clock), { orderId });
    expect(await listed(w.alex)).toEqual([orderId]);
    await claim(w.alex, orderId);
    expect((await order(orderId)).ownerId).toBe(w.alex.id);
  });

  it('a lead that is on hold, until the hold is over', async () => {
    const { orderId } = await orderAt(w, 'NEW');
    await holdOrder(as(w.manager, w.clock), { orderId, until: parseDateOnly('2027-02-01')!, note: 'Building until February.' });
    await closed(w.sam, orderId);
    await resumeOrder(as(w.manager, w.clock), { orderId });
    expect(await listed(w.sam)).toEqual([orderId]);
  });

  it('a lost lead, imported history and an order with a deposit', async () => {
    const lost = await orderAt(w, 'NEW');
    await markLost(as(w.manager, w.clock), { orderId: lost.orderId, reasonId: (await db.lostReason.findFirstOrThrow({ where: { key: 'price' } })).id });
    await closed(w.alex, lost.orderId);

    const old = await ingestLeads(systemCtx(db, 'Import', w.clock.now), [lead(OTHER)], { sourceId: (await source('bluven-website')).id, requireExternalId: true, backfill: true });
    await closed(w.alex, old.results[0]!.id!);

    const paid = await orderAt(w, 'DEPOSIT_PAID', { phone: '0400 777 888', email: 'paid@example.com', address: '9 Paid St' });
    await returnOrdersToPool(as(w.manager, w.clock), { orderIds: [paid.orderId] });
    expect((await order(paid.orderId)).ownerId).toBeNull();
    await closed(w.alex, paid.orderId);
  });

  it('what was taken back from the same person: a colleague may have it', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(8.1);
    await runIdleRules(systemCtx(db, 'System', w.clock.now));
    w.clock.advanceDays(2.1);
    expect((await runIdleRules(systemCtx(db, 'System', w.clock.now))).returnedToPool).toBe(1);
    const { openedById, leadOriginId } = await order(orderId);

    await closed(w.sam, orderId);
    const [offered] = (await listClaimableLeads(as(w.alex, w.clock), {})).rows;
    expect(offered).toMatchObject({ id: orderId, opened: true });
    // The job is open and its lead source on record, so nothing is asked again.
    await claimLead(as(w.alex, w.clock), { orderId, leadOriginId: '' });
    expect(await order(orderId)).toMatchObject({ ownerId: w.alex.id, stage: 'PROPOSAL_SENT', openedById, leadOriginId, idleLevel: 0, lastStaffActivityAt: w.clock.current });
    expect(await db.activity.count({ where: { orderId, summary: 'Job opened' } })).toBe(1);
    // A manager can still give it back to Sam.
    await returnOrdersToPool(as(w.manager, w.clock), { orderIds: [orderId] });
    await assignOrders(as(w.manager, w.clock), { orderIds: [orderId], ownerId: w.sam.id });
    expect((await order(orderId)).ownerId).toBe(w.sam.id);
  });

  it('while a manager who sells as well takes any of them', async () => {
    const both = await makeUser(['SALES', 'MANAGER'], 'Bo Both');
    await orderAt(w, 'OPENED');
    const flagged = await orderAt(w, 'NEW', { phone: '0400 555 666', email: 'second@example.com' });
    const old = await ingestLeads(systemCtx(db, 'Import', w.clock.now), [lead({ ...OTHER, phone: '0400 777 888', email: 'old@example.com' })], { sourceId: (await source('bluven-website')).id, requireExternalId: true, backfill: true });
    for (const orderId of [flagged.orderId, old.results[0]!.id!]) {
      await claim(both, orderId);
      expect(await order(orderId)).toMatchObject({ ownerId: both.id, isBackfill: false, stage: 'FOLLOW_UP' });
    }
    // What a colleague works on is not for the taking, not even for a manager: that is a reassignment.
    const theirs = (await listPipelineOrders(as(w.sam), {})).rows[0]!.id;
    await expect(claim(both, theirs)).rejects.toMatchObject(GONE);
  });
});

describe('a manager’s page that has been open for a while', () => {
  it('does not take away what somebody has claimed since', async () => {
    const a = await orderAt(w, 'NEW');
    const b = await orderAt(w, 'NEW', OTHER);
    await claim(w.sam, a.orderId);
    await db.notification.deleteMany();
    expect(await assignOrders(as(w.manager, w.clock), { orderIds: [a.orderId, b.orderId], ownerId: w.alex.id, fromPool: true })).toEqual({ changed: 1, taken: 1 });
    expect((await order(a.orderId)).ownerId).toBe(w.sam.id);
    expect((await order(b.orderId)).ownerId).toBe(w.alex.id);
    expect(await listNotifications(as(w.sam), {})).toEqual([]);
    // Reassigning on purpose works as before.
    expect(await assignOrders(as(w.manager, w.clock), { orderIds: [a.orderId], ownerId: w.alex.id })).toEqual({ changed: 1, taken: 0 });
    expect((await order(a.orderId)).ownerId).toBe(w.alex.id);
  });
});
