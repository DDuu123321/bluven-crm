import { beforeEach, describe, expect, it } from 'vitest';
import {
  countOldOrderNos,
  findByOrderNo,
  formatOrderNo,
  ingestLeads,
  listOrderNumbers,
  listPipelineOrders,
  listStateCounts,
  moveOrderToNewProperty,
  orderNoPrefixFor,
  parseOrderNo,
  renumberOldOrders,
  searchAudit,
  setNextOrderNos,
  setOrderNo,
  stateOfPostcode,
  systemCtx,
  updateProperty,
  withdrawPush,
  type Ctx,
} from '../src';
import { as, lead, resetDb, source, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});
const fin = () => as(w.fin, w.clock);

let seq = 0;
/** A lead from the website, each from somebody else. */
async function arrive(site: { address?: string; suburb?: string; state?: string; postcode?: string }, over: Record<string, unknown> = {}) {
  seq++;
  const res = await ingestLeads(
    systemCtx(db, 'Bluven website', w.clock.now),
    [lead({ externalId: `no-${seq}`, firstName: 'Nora', lastName: `Number ${seq}`, phone: `0400 100 ${String(seq).padStart(3, '0')}`, email: `n${seq}@example.com`, address: `${seq} Kite Ave`, suburb: undefined, state: undefined, postcode: undefined, ...site, ...over })],
    { sourceId: (await source('bluven-website')).id, requireExternalId: true },
  );
  const [one] = res.results;
  if (!one?.ok) throw new Error(one?.error ?? 'nothing came back');
  await db.order.update({ where: { id: one.id! }, data: { ownerId: w.sam.id, assignedAt: w.clock.current } });
  return { orderId: one.id!, orderNo: one.orderNo! };
}
const noOf = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId } })).orderNo;
const former = async (orderId: string) => (await db.formerOrderNo.findMany({ where: { orderId }, orderBy: { orderNo: 'asc' } })).map((f) => f.orderNo);
const counts = async () => Object.fromEntries((await listStateCounts(fin())).map((c) => [c.prefix, [c.next, c.highest]]));
const PROPERTY = { propertyType: '', nmi: '', retailer: '', phase: '', roofType: '', storeys: '', notes: '' };
const address = (ctx: Ctx, orderId: string, site: { suburb: string; state: string; postcode: string }) => updateProperty(ctx, { orderId, addressLine1: '12 Sample St', addressLine2: '', ...site, ...PROPERTY });

describe('the form of a number', () => {
  it('is the state and at least four digits, and is understood however it is typed', () => {
    expect([formatOrderNo('WA', 43), formatOrderNo('NSW', 12_345)]).toEqual(['WA-0043', 'NSW-12345']);
    for (const text of ['WA-0043', 'wa-43', ' wa 0043 ', 'WA0043', 'Wa–43', 'wa.43']) expect([text, parseOrderNo(text)]).toEqual([text, { prefix: 'WA', count: 43 }]);
    for (const text of ['', 'WA', '0043', 'WA-0000', 'XY-0043', 'WA-0043a', 'WA-1234567', 'BLV-2026-00043', '43-WA']) expect([text, parseOrderNo(text)]).toEqual([text, null]);
  });

  it('begins with the state that was written down, otherwise with that of the postcode', () => {
    expect(Object.fromEntries(['0800', '2000', '2600', '2620', '2900', '2921', '3000', '4000', '5000', '6160', '7000', '9000', '0000', '12', ''].map((p) => [p, stateOfPostcode(p)]))).toEqual({
      '0800': 'NT', '2000': 'NSW', '2600': 'ACT', '2620': 'NSW', '2900': 'ACT', '2921': 'NSW', '3000': 'VIC', '4000': 'QLD', '5000': 'SA', '6160': 'WA', '7000': 'TAS', '9000': 'QLD', '0000': '', '12': '', '': '',
    });
    expect(orderNoPrefixFor({ state: 'NSW', postcode: '2600' })).toBe('NSW');
    expect(orderNoPrefixFor({ state: 'Western Australia', postcode: '' })).toBe('WA');
    expect(orderNoPrefixFor({ state: '', postcode: '5000' })).toBe('SA');
    expect(orderNoPrefixFor({ state: null, postcode: null })).toBe('AU');
  });
});

describe('the number a new order gets', () => {
  it('counts up within its state, and begins with AU while the state is not known', async () => {
    const nos = [];
    for (const site of [{ state: 'WA', postcode: '6160' }, { state: 'SA' }, { postcode: '6000' }, {}, { state: 'WA' }, {}]) nos.push((await arrive(site)).orderNo);
    expect(nos).toEqual(['WA-0001', 'SA-0001', 'WA-0002', 'AU-0001', 'WA-0003', 'AU-0002']);
  });

  it('follows the state of the address while the order is with sales, and says so on the timeline', async () => {
    const { orderId } = await arrive({});
    await address(as(w.sam, w.clock), orderId, { suburb: 'Fremantle', state: 'WA', postcode: '6160' });
    expect(await noOf(orderId)).toBe('WA-0001');
    expect(await former(orderId)).toEqual(['AU-0001']);
    expect(await db.activity.findFirst({ where: { orderId, summary: 'Order number changed from AU-0001 to WA-0001' } })).toMatchObject({ body: 'The number goes with the state of the address.', actorId: w.sam.id });
    expect(await db.auditLog.findFirst({ where: { orderId, action: 'order.number' } })).toMatchObject({ summary: 'WA-0001: the order number was AU-0001 before', before: { orderNo: 'AU-0001' }, after: { orderNo: 'WA-0001' } });

    // Another street in the same state leaves the number alone. A house in another state does not.
    await address(as(w.sam, w.clock), orderId, { suburb: 'Perth', state: 'WA', postcode: '6000' });
    expect(await noOf(orderId)).toBe('WA-0001');
    await moveOrderToNewProperty(as(w.sam, w.clock), { orderId, addressLine1: '3 Other St', addressLine2: '', suburb: 'Adelaide', state: 'SA', postcode: '5000', propertyType: '' });
    expect(await noOf(orderId)).toBe('SA-0001');
    expect(await former(orderId)).toEqual(['AU-0001', 'WA-0001']);
    // A number somebody had is not given to anybody else.
    expect((await arrive({ state: 'WA' })).orderNo).toBe('WA-0002');
  });

  it('follows the address for every order at it, when a second enquiry brings the address', async () => {
    const first = await arrive({}, { address: undefined, phone: '0400 200 001', email: 'same@example.com' });
    expect(first.orderNo).toBe('AU-0001');
    await arrive({ address: '5 Kite Ave', suburb: 'Fremantle', state: 'WA', postcode: '6160' }, { phone: '0400 200 001', email: 'same@example.com' }).catch(() => undefined);
    expect(await noOf(first.orderId)).toBe('WA-0001');
  });

  it('stays once the order went to operations', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    expect(await noOf(orderId)).toBe('NSW-0001');
    // Back with sales, where the address can be changed again. Operations and the customer know the number by now.
    await withdrawPush(as(w.sam, w.clock), { orderId });
    await address(as(w.sam, w.clock), orderId, { suburb: 'Fremantle', state: 'WA', postcode: '6160' });
    expect(await noOf(orderId)).toBe('NSW-0001');
  });
});

describe('what finance decides', () => {
  it('is for finance alone', async () => {
    const { orderId } = await arrive({ state: 'WA' });
    for (const other of [w.manager, w.sam, w.ops]) {
      const ctx = as(other, w.clock);
      await expect(setOrderNo(ctx, { orderId, orderNo: 'WA-0043' })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(setNextOrderNos(ctx, { WA: '44' })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(renumberOldOrders(ctx)).rejects.toMatchObject({ code: 'forbidden' });
      await expect(listOrderNumbers(ctx, {})).rejects.toMatchObject({ code: 'forbidden' });
      await expect(listStateCounts(ctx)).rejects.toMatchObject({ code: 'forbidden' });
    }
    expect(await noOf(orderId)).toBe('WA-0001');
  });

  it('gives an order another number, refuses one that is taken, and puts an earlier one back', async () => {
    const a = await arrive({ state: 'WA' });
    const b = await arrive({ state: 'WA' });
    expect(await setOrderNo(fin(), { orderId: a.orderId, orderNo: ' wa 43 ' })).toEqual({ orderNo: 'WA-0043' });
    expect(await db.activity.findFirst({ where: { orderId: a.orderId, summary: 'Order number changed from WA-0001 to WA-0043' } })).toMatchObject({ body: 'Finance changed it.', actorId: w.fin.id });

    const name = (await db.customer.findFirstOrThrow({ where: { orders: { some: { id: a.orderId } } } })).lastName;
    await expect(setOrderNo(fin(), { orderId: b.orderId, orderNo: 'WA-0043' })).rejects.toMatchObject({ fieldErrors: { orderNo: `The order of Nora ${name} has the number WA-0043 already.` } });
    for (const wrong of ['', '43', 'WA', 'BLV-2026-00009']) await expect(setOrderNo(fin(), { orderId: b.orderId, orderNo: wrong })).rejects.toMatchObject({ fieldErrors: { orderNo: expect.stringContaining('like WA-0043') } });
    expect(await noOf(b.orderId)).toBe('WA-0002');

    // The number it has already changes nothing, and is not written down as a change.
    await setOrderNo(fin(), { orderId: a.orderId, orderNo: 'WA-43' });
    expect(await db.auditLog.count({ where: { orderId: a.orderId, action: 'order.number' } })).toBe(1);
    await setOrderNo(fin(), { orderId: a.orderId, orderNo: 'wa-1' });
    expect([await noOf(a.orderId), await former(a.orderId)]).toEqual(['WA-0001', ['WA-0043']]);
  });

  it('keeps the number finance gave, whatever happens to the address', async () => {
    const { orderId } = await arrive({});
    await setOrderNo(fin(), { orderId, orderNo: 'SA-0045' });
    await address(as(w.sam, w.clock), orderId, { suburb: 'Fremantle', state: 'WA', postcode: '6160' });
    expect(await noOf(orderId)).toBe('SA-0045');
  });

  it('says with which number a state goes on, and leaves out what is taken', async () => {
    const a = await arrive({ state: 'WA' });
    expect(await counts()).toMatchObject({ WA: [2, 1], SA: [1, null], AU: [1, null] });
    await setNextOrderNos(fin(), { WA: '44', SA: 'SA-0046', NSW: '1' });
    expect(await counts()).toMatchObject({ WA: [44, 1], SA: [46, null], NSW: [1, null] });
    // Only what changed is written down.
    expect(await db.auditLog.findFirst({ where: { action: 'order.next_numbers' } })).toMatchObject({ summary: 'Order numbers go on with SA-0046, WA-0044', before: { SA: 'SA-0001', WA: 'WA-0002' }, after: { SA: 'SA-0046', WA: 'WA-0044' } });
    expect([(await arrive({ state: 'WA' })).orderNo, (await arrive({ state: 'SA' })).orderNo, (await arrive({ state: 'VIC' })).orderNo]).toEqual(['WA-0044', 'SA-0046', 'VIC-0001']);

    // Set by hand to 45, and the counter steps over it.
    await setOrderNo(fin(), { orderId: a.orderId, orderNo: 'WA-0045' });
    expect(await counts()).toMatchObject({ WA: [46, 45] });
    // A number below what is used fills what is free: 1 belonged to the first order once, and 2 is free.
    await setNextOrderNos(fin(), { WA: '1' });
    expect(await counts()).toMatchObject({ WA: [2, 45] });
    expect((await arrive({ state: 'WA' })).orderNo).toBe('WA-0002');

    for (const wrong of ['', '0', 'x', '1234567', 'SA-0046']) await expect(setNextOrderNos(fin(), { WA: wrong })).rejects.toMatchObject({ fieldErrors: { 'next.WA': expect.any(String) } });
    // The form comes back with a number that a lead has taken in the meantime: nothing was decided about it.
    const logged = await db.auditLog.count({ where: { action: 'order.next_numbers' } });
    await setNextOrderNos(fin(), { WA: '2' });
    expect(await db.auditLog.count({ where: { action: 'order.next_numbers' } })).toBe(logged);
  });

  it('replaces the numbers from before, the oldest first, and every order is still found by the old one', async () => {
    const orders = [await arrive({ state: 'WA' }), await arrive({ state: 'SA' }), await arrive({ state: 'WA' }), await arrive({})];
    for (const [i, o] of orders.entries()) await db.order.update({ where: { id: o.orderId }, data: { orderNo: `BLV-2026-0000${i + 1}` } });
    await db.counter.deleteMany({});
    // Until then an old number stays, also when the address changes.
    await address(as(w.sam, w.clock), orders[3]!.orderId, { suburb: 'Hobart', state: 'TAS', postcode: '7000' });
    expect(await noOf(orders[3]!.orderId)).toBe('BLV-2026-00004');

    expect(await countOldOrderNos(fin())).toBe(4);
    await setNextOrderNos(fin(), { WA: '44' });
    expect(await renumberOldOrders(fin())).toBe(4);
    expect(await Promise.all(orders.map((o) => noOf(o.orderId)))).toEqual(['WA-0044', 'SA-0001', 'WA-0045', 'TAS-0001']);
    expect([await countOldOrderNos(fin()), await renumberOldOrders(fin())]).toEqual([0, 0]);

    const found = async (q: string) => (await listPipelineOrders(as(w.manager), { view: 'all', q })).rows.map((r) => r.id);
    for (const q of ['BLV-2026-00003', '00003', 'WA-0045', 'wa45']) expect([q, await found(q)]).toEqual([q, [orders[2]!.orderId]]);
    expect(await findByOrderNo(db, 'BLV-2026-00003')).toEqual({ id: orders[2]!.orderId });
    expect((await searchAudit(as(w.manager), { orderNo: 'BLV-2026-00003', action: 'order.number' })).rows.map((r) => r.orderNo)).toEqual(['WA-0045']);
    // Typed in again, the old number comes back.
    expect(await setOrderNo(fin(), { orderId: orders[2]!.orderId, orderNo: 'blv-2026-00003' })).toEqual({ orderNo: 'BLV-2026-00003' });
  });

  it('finds a number with the order that has it, before one that had it', async () => {
    const a = await arrive({ state: 'WA' });
    const b = await arrive({ state: 'WA' });
    await setOrderNo(fin(), { orderId: a.orderId, orderNo: 'WA-0043' });
    expect(await findByOrderNo(db, 'WA-0001')).toEqual({ id: a.orderId });
    await setOrderNo(fin(), { orderId: b.orderId, orderNo: 'WA-0001' });
    expect(await findByOrderNo(db, 'WA-0001')).toEqual({ id: b.orderId });
    expect(await findByOrderNo(db, 'WA-0099')).toBeNull();
  });

  it('lists every order with its number, without a way to reach the customer', async () => {
    const won = await orderAt(w, 'ACCEPTED');
    const open = await arrive({ state: 'WA', suburb: 'Fremantle', postcode: '6160' });
    await setOrderNo(fin(), { orderId: open.orderId, orderNo: 'WA-0043' });
    const list = async (filters: Parameters<typeof listOrderNumbers>[1]) => (await listOrderNumbers(fin(), filters)).rows;
    // Finance opens an order from its deposit on. The others only have their number changed.
    expect((await list({})).map((r) => [r.orderNo, r.former, r.suburb, r.state, r.opens])).toEqual([
      ['WA-0043', ['WA-0001'], 'Fremantle', 'WA', false],
      ['NSW-0001', [], 'Parramatta', 'NSW', true],
    ]);
    expect((await list({ begins: 'NSW-' })).map((r) => r.id)).toEqual([won.orderId]);
    expect((await list({ q: 'fremantle' })).map((r) => r.id)).toEqual([open.orderId]);
    const { email } = await db.customerEmail.findFirstOrThrow({ where: { customer: { orders: { some: { id: open.orderId } } } } });
    for (const q of [email, '0400 100', 'Kite Ave']) expect([q, await list({ q })]).toEqual([q, []]);
    expect(Object.keys((await list({}))[0]!).sort()).toEqual(['customerName', 'former', 'id', 'opens', 'orderNo', 'receivedAt', 'sideState', 'stage', 'state', 'suburb']);
  });
});
