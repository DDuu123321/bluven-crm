// Goods that are passed from one job to another: what is kept for a job, what was ordered or brought
// over for it, in full and in part, in exchange for what the other job waits for, and back again.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addPurchaseLine,
  arrivalGroup,
  createEquipment,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  getJobCost,
  getModelStock,
  getOperationsView,
  getPurchaseOrder,
  jobShares,
  markDelivered,
  markJobDone,
  markPurchaseArrived,
  markTransferArrived,
  parseDateOnly,
  passGoods,
  passingChoices,
  recordHeldGoodsOut,
  recordStockCount,
  setJobEquipment,
  sourceKey,
  startTransfer,
  undoPurchaseArrival,
  type PassGoodsInput,
  type PurchaseOrderInput,
} from '../src';
import { recordsTranslator } from '../src/i18n/records';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let supplierId: string;
let panel: string;
let store: string;
let north: string;
let a: string;
let b: string;
let numbers: Record<string, string>;
let poSeq = 0;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const count = (warehouseId: string, counted: number) => recordStockCount(ops(), { warehouseId, counts: [{ equipmentId: panel, counted }] });
const list = (orderId: string, quantity: number) => setJobEquipment(ops(), { orderId, equipmentId: panel, quantity });
/** A purchase order with one line, for a job or for stock. */
const ordered = async (orderId: string | null, quantity: number, over: Partial<PurchaseOrderInput> = {}, unitPriceCents: number | null = null) => {
  const { id } = await createPurchaseOrder(ops(), { supplierId, poNumber: `PO-${++poSeq}`, quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, expectedOn: day('2026-11-20'), shipTo: store, ...over });
  await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity, orderId, unitPriceCents });
  return { id, lineId: (await getPurchaseOrder(ops(), id)).lines[0]!.id };
};
const arrives = async (id: string, orderId: string | null, warehouseId = store) => markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: (await getPurchaseOrder(ops(), id)).lines.map((l) => l.id), arrivedOn: day('2026-11-10'), freightCents: null, places: { [arrivalGroup(orderId)]: warehouseId } });
/** What a job has of the panels: where, how many, and how many of those are for stock and kept for it; and what it misses. */
const has = async (orderId: string) => {
  const share = (await jobShares(db, [panel])).find((s) => s.orderId === orderId)!;
  return { places: share.places.map((p) => [p.order?.poNumber ?? p.from ?? p.warehouse, p.units, p.kept]), missing: share.missing };
};
const shelf = (id = store) => sourceKey({ kind: 'SHELF', id });
const pass = (from: string, source: string, to: string, n: number, over: Partial<PassGoodsInput> = {}, who = ops()) => passGoods(who, { equipmentId: panel, from, source, to, count: n, ...over });
const linesOf = async (id: string) => (await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: id }, orderBy: { id: 'asc' } })).map((l) => [l.orderId === null ? 'stock' : numbers[l.orderId], l.quantity, l.unitPriceCents]);
const notes = async (orderId: string) => (await db.activity.findMany({ where: { orderId, summary: { startsWith: 'Goods ' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((n) => [n.summary, n.body]);
const ledger = async () => (await getModelStock(ops(), panel)).ledger.rows.map((r) => [r.label, r.quantity, r.balance, r.document, r.job ? numbers[r.job.orderId] : null]);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  poSeq = 0;
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  north = (await createWarehouse(ops(), { name: 'North store' })).id;
  // The first job was accepted before the second.
  a = (await orderAt(w, 'ACCEPTED')).orderId;
  w.clock.advanceMinutes(1);
  b = (await orderAt(w, 'ACCEPTED', { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' })).orderId;
  const orders = await db.order.findMany({ select: { id: true, orderNo: true } });
  numbers = Object.fromEntries(orders.map((o) => [o.id, o.orderNo]));
});

describe('goods kept for a job', () => {
  it('go to a job that misses some, up to what it misses, and are said on both', async () => {
    await count(store, 10);
    await list(a, 10);
    await list(b, 6);
    expect(await has(a)).toEqual({ places: [['Main warehouse', 10, 10]], missing: 0 });
    expect(await has(b)).toEqual({ places: [], missing: 6 });
    const [choice] = passingChoices(await jobShares(db, [panel]));
    expect(choice).toMatchObject({ from: { orderId: a }, place: { kind: 'SHELF', id: store }, to: [{ job: { orderId: b }, most: 6, missing: 6 }] });

    await expect(pass(a, shelf(), b, 7)).rejects.toMatchObject({ fieldErrors: { count: `${numbers[b]} can have 6 of these at most.` } });
    w.clock.advanceMinutes(5);
    await pass(a, shelf(), b, 6);
    expect(await has(a)).toEqual({ places: [['Main warehouse', 4, 4]], missing: 6 });
    expect(await has(b)).toEqual({ places: [['Main warehouse', 6, 6]], missing: 0 });
    expect(await notes(a)).toEqual([[`Goods passed on to ${numbers[b]}`, `Passed on to ${numbers[b]}, at Main warehouse: 6 × Helio 440 W panel\nGoods: Still missing`]]);
    expect((await notes(b))[0]![0]).toBe(`Goods had from ${numbers[a]}`);
    expect((await notes(b))[0]![1]).toContain(`Had from ${numbers[a]}, at Main warehouse: 6 × Helio 440 W panel\nGoods: In the warehouse, kept for this job`);
    // The second job has everything now: operations hears that it can be booked.
    expect(await db.notification.count({ where: { userId: w.ops.id, type: 'ops.goods_arrived', orderId: b } })).toBe(1);
    expect((await db.auditLog.findMany({ where: { action: 'ops.goods_passed' }, orderBy: { id: 'asc' } })).map((x) => [x.orderId, x.summary])).toEqual([
      [a, `${numbers[a]}: passed on to ${numbers[b]}: 6 × Helio 440 W panel`],
      [b, `${numbers[b]}: had from ${numbers[a]}: 6 × Helio 440 W panel`],
    ]);
    // Nothing came onto the shelf or left it.
    expect(await ledger()).toEqual([['Stock count', 10, 10, '', null]]);

    // And back again.
    await pass(b, shelf(), a, 6);
    expect(await has(a)).toEqual({ places: [['Main warehouse', 10, 10]], missing: 0 });
    expect(await has(b)).toEqual({ places: [], missing: 6 });
  });

  it('are made up for from free stock that the other job could not have', async () => {
    await count(store, 10);
    await list(a, 10);
    await setJobEquipment(ops(), { orderId: b, equipmentId: panel, quantity: 6, stockByHand: true, fromStock: 0, stockWarehouseId: null });
    await count(north, 2);
    await pass(a, shelf(), b, 6);
    // Two stood free in the north for a job whose goods a person decides: the first job takes them instead.
    expect(await has(a)).toEqual({ places: [['Main warehouse', 4, 4], ['North store', 2, 2]], missing: 4 });
    expect(await has(b)).toEqual({ places: [['Main warehouse', 6, 6]], missing: 0 });
  });

  it('on their way go as well, and come in for the job that has them', async () => {
    const po = await ordered(null, 10);
    await list(a, 10);
    await list(b, 4);
    expect(await has(a)).toEqual({ places: [['PO-1', 10, 10]], missing: 0 });
    await pass(a, `ORDER:${po.lineId}`, b, 4);
    expect(await has(b)).toEqual({ places: [['PO-1', 4, 4]], missing: 0 });
    expect((await notes(a))[0]![1]).toBe(`Passed on to ${numbers[b]}, on PO PO-1: 4 × Helio 440 W panel\nGoods: Still missing`);
    await arrives(po.id, null);
    expect(await has(a)).toEqual({ places: [['Main warehouse', 6, 6]], missing: 4 });
    expect(await has(b)).toEqual({ places: [['Main warehouse', 4, 4]], missing: 0 });
  });
});

describe('goods ordered for a job', () => {
  it('go with their line of the purchase order, and its price with them', async () => {
    await list(a, 8);
    await list(b, 8);
    const po = await ordered(a, 8, {}, 12_500);
    await pass(a, `ORDER:${po.lineId}`, b, 8);
    expect(await linesOf(po.id)).toEqual([[numbers[b], 8, 12_500]]);
    expect(await has(a)).toEqual({ places: [], missing: 8 });
    expect(await has(b)).toEqual({ places: [['PO-1', 8, 0]], missing: 0 });
    expect((await getJobCost(ops(), b))!.goods).toMatchObject([{ units: 8, priceCents: 12_500 }]);
  });

  it('become two lines where only some go, and one again once they are passed back', async () => {
    await list(a, 8);
    await list(b, 3);
    const po = await ordered(a, 8, {}, 12_500);
    await pass(a, `ORDER:${po.lineId}`, b, 3);
    expect(await linesOf(po.id)).toEqual([[numbers[a], 5, 12_500], [numbers[b], 3, 12_500]]);
    expect(await has(a)).toEqual({ places: [['PO-1', 5, 0]], missing: 3 });
    expect(await has(b)).toEqual({ places: [['PO-1', 3, 0]], missing: 0 });
    const line = (await getPurchaseOrder(ops(), po.id)).lines.find((l) => l.id !== po.lineId)!;
    await pass(b, `ORDER:${line.id}`, a, 3);
    expect(await linesOf(po.id)).toEqual([[numbers[a], 8, 12_500]]);
  });

  it('that have come in stay on the shelf, and each line can still be taken back by itself', async () => {
    await list(a, 8);
    await list(b, 3);
    const po = await ordered(a, 8, {}, 12_500);
    await arrives(po.id, a);
    expect(await ledger()).toEqual([['Came in', 8, 8, 'PO-1', numbers[a]]]);
    w.clock.advanceMinutes(1);
    await pass(a, shelf(), b, 3);
    expect(await linesOf(po.id)).toEqual([[numbers[a], 5, 12_500], [numbers[b], 3, 12_500]]);
    expect(await has(a)).toEqual({ places: [['Main warehouse', 5, 0]], missing: 3 });
    expect(await has(b)).toEqual({ places: [['Main warehouse', 3, 0]], missing: 0 });
    // The ledger says from which line to which: the shelf has as many as before.
    expect(await ledger()).toEqual([['Passed between jobs', 3, 8, 'PO-1', numbers[b]], ['Passed between jobs', -3, 5, 'PO-1', numbers[a]], ['Came in', 8, 8, 'PO-1', numbers[a]]]);
    expect((await getJobCost(ops(), b))!.goods).toMatchObject([{ units: 3, priceCents: 12_500 }]);

    // The three had not come in after all: five are still there.
    w.clock.advanceMinutes(1);
    const line = (await getPurchaseOrder(ops(), po.id)).lines.find((l) => l.id !== po.lineId)!;
    await undoPurchaseArrival(ops(), { lineId: line.id });
    expect((await getModelStock(ops(), panel)).model).toMatchObject({ onShelf: 5, held: 5, free: 0 });
    expect(await has(b)).toEqual({ places: [['PO-1', 3, 0]], missing: 0 });
    // Nor had the five.
    await undoPurchaseArrival(ops(), { lineId: po.lineId });
    expect((await getModelStock(ops(), panel)).model).toMatchObject({ onShelf: 0, held: 0, free: 0 });
    expect((await ledger())[0]).toEqual(['Not arrived after all', -8, 0, 'PO-1', numbers[a]]);
  });

  it('in full, once they have come in, change hands without a line in the ledger', async () => {
    await list(a, 8);
    await list(b, 8);
    const po = await ordered(a, 8);
    await arrives(po.id, a);
    await pass(a, shelf(), b, 8);
    expect(await linesOf(po.id)).toEqual([[numbers[b], 8, null]]);
    // The row of the arrival names the job that has them.
    expect(await ledger()).toEqual([['Came in', 8, 8, 'PO-1', numbers[b]]]);
    expect(await has(b)).toEqual({ places: [['Main warehouse', 8, 0]], missing: 0 });
  });

  it('only go as far as they are still on the shelf', async () => {
    await list(a, 8);
    await list(b, 8);
    const po = await ordered(a, 8);
    await arrives(po.id, a);
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 5, reason: 'SENT' });
    await expect(pass(a, shelf(), b, 4)).rejects.toMatchObject({ fieldErrors: { count: `${numbers[b]} can have 3 of these at most.` } });
    await pass(a, shelf(), b, 3);
    expect(await has(a)).toEqual({ places: [], missing: 3 });
    expect(await has(b)).toEqual({ places: [['Main warehouse', 3, 0]], missing: 5 });
    expect((await getModelStock(ops(), panel)).model).toMatchObject({ onShelf: 3, held: 3, free: 0 });
  });

  it('stay with the job when they go straight to its customer', async () => {
    await list(a, 8);
    await list(b, 8);
    const po = await ordered(a, 8, { shipTo: 'SITE' });
    expect(passingChoices(await jobShares(db, [panel]))).toEqual([]);
    await expect(pass(a, `ORDER:${po.lineId}`, b, 8)).rejects.toMatchObject({ code: 'conflict', message: `These go straight to the customer of ${numbers[a]}. Change where they go first.` });
  });
});

describe('goods brought over for a job', () => {
  it('go in full, and where only some go, they are for stock and kept for both', async () => {
    await count(north, 6);
    await setJobEquipment(ops(), { orderId: a, equipmentId: panel, quantity: 6, stockByHand: true, fromStock: 0, stockWarehouseId: null });
    await setJobEquipment(ops(), { orderId: b, equipmentId: panel, quantity: 2, stockByHand: true, fromStock: 0, stockWarehouseId: null });
    const { id } = await startTransfer(ops(), { equipmentId: panel, quantity: 6, fromWarehouseId: north, to: store, orderId: a, expectedOn: day('2026-11-12'), note: '' });
    expect(await has(a)).toEqual({ places: [['North store', 6, 0]], missing: 0 });
    await pass(a, `TRANSFER:${id}`, b, 2);
    expect(await has(a)).toEqual({ places: [['North store', 4, 4]], missing: 2 });
    expect(await has(b)).toEqual({ places: [['North store', 2, 2]], missing: 0 });
    expect((await notes(b))[0]![1]).toContain(`Had from ${numbers[a]}, on the way from North store: 2 × Helio 440 W panel`);
    await markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-10') });
    expect(await has(a)).toEqual({ places: [['Main warehouse', 4, 4]], missing: 2 });
    expect(await has(b)).toEqual({ places: [['Main warehouse', 2, 2]], missing: 0 });
  });
});

describe('an exchange', () => {
  it('gives the one what is here and the other what is on its way', async () => {
    await count(store, 10);
    await list(a, 10);
    await list(b, 10);
    const sooner = await ordered(b, 6, { expectedOn: day('2026-11-16') });
    const later = await ordered(b, 4, { expectedOn: day('2026-11-20') });
    expect(await has(b)).toEqual({ places: [['PO-1', 6, 0], ['PO-2', 4, 0]], missing: 0 });
    // The second job cannot wait, the first was put off.
    w.clock.advanceMinutes(5);
    await pass(a, shelf(), b, 10);
    expect(await has(b)).toEqual({ places: [['Main warehouse', 10, 10]], missing: 0 });
    expect(await has(a)).toEqual({ places: [['PO-1', 6, 0], ['PO-2', 4, 0]], missing: 0 });
    expect([await linesOf(sooner.id), await linesOf(later.id)]).toEqual([[[numbers[a], 6, null]], [[numbers[a], 4, null]]]);
    // What is expected last goes first.
    expect((await notes(a))[0]).toEqual([
      `Goods passed on to ${numbers[b]}`,
      `Passed on to ${numbers[b]}, at Main warehouse: 10 × Helio 440 W panel\nHad from ${numbers[b]} in exchange, on PO PO-2: 4 × Helio 440 W panel\nHad from ${numbers[b]} in exchange, on PO PO-1: 6 × Helio 440 W panel\nGoods: On the way, not all here yet`,
    ]);
    const { retell } = recordsTranslator('zh');
    expect(retell((await notes(a))[0]![1]!)).toBe(
      `转给 ${numbers[b]}，在 Main warehouse：10 × Helio 440 W panel\n从 ${numbers[b]} 换来，订货单 PO-2 上：4 × Helio 440 W panel\n从 ${numbers[b]} 换来，订货单 PO-1 上：6 × Helio 440 W panel\n货：在路上，还没到齐`,
    );
  });

  it('happens only beyond what the other job misses, and not for what the first has too many', async () => {
    await count(store, 10);
    await list(a, 10);
    await list(b, 7);
    await ordered(b, 4);
    // Three are missing: those go without anything in return, the fourth is an exchange.
    await pass(a, shelf(), b, 4);
    expect(await has(b)).toEqual({ places: [['Main warehouse', 4, 4], ['PO-1', 3, 0]], missing: 0 });
    expect(await has(a)).toEqual({ places: [['Main warehouse', 6, 6], ['PO-1', 1, 0]], missing: 3 });
  });
});

describe('who can have what', () => {
  it('is for operations, between two jobs, in whole numbers, of what is there', async () => {
    await count(store, 10);
    await list(a, 10);
    await list(b, 6);
    for (const who of [w.sam, w.fin, w.manager]) await expect(pass(a, shelf(), b, 1, {}, as(who, w.clock))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(pass(a, '', '', 0)).rejects.toMatchObject({ fieldErrors: { source: 'Choose which ones.', to: 'Choose the job they go to.', count: 'Enter how many, as a whole number from 1.' } });
    await expect(pass(a, shelf(), a, 1)).rejects.toMatchObject({ fieldErrors: { to: 'They are this job’s already. Choose another one.' } });
    await expect(pass(b, shelf(), a, 1)).rejects.toMatchObject({ code: 'conflict', message: 'These are not there for this job any more. Look at the page again.' });
    // A job with all it needs wants none.
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 16 }] });
    expect(await has(b)).toEqual({ places: [['Main warehouse', 6, 6]], missing: 0 });
    await expect(pass(a, shelf(), b, 1)).rejects.toMatchObject({ fieldErrors: { count: `${numbers[b]} waits for none of these.` } });
  });

  it('can be a job on hold, but never one whose list is not checked, or that is done', async () => {
    await count(store, 10);
    await list(a, 10);
    await list(b, 6);
    await db.opsJob.update({ where: { orderId: b }, data: { listCheckDue: true } });
    await expect(pass(a, shelf(), b, 1)).rejects.toMatchObject({ fieldErrors: { to: 'Choose a job that is being arranged, with a checked list that has this on it.' } });
    await db.opsJob.update({ where: { orderId: b }, data: { listCheckDue: false } });
    // The one that is put off gives; while it is, it is not offered any.
    await db.order.update({ where: { id: a }, data: { sideState: 'ON_HOLD' } });
    await pass(a, shelf(), b, 6);
    expect(await has(b)).toMatchObject({ missing: 0 });
    await expect(pass(b, shelf(), a, 1)).rejects.toMatchObject({ fieldErrors: { to: expect.any(String) } });
    // What has left for a job is that job's.
    await markDelivered(ops(), { orderId: b, deliveredOn: day('2026-11-10') });
    await markJobDone(ops(), { orderId: b });
    await expect(pass(b, shelf(), a, 1)).rejects.toMatchObject({ code: 'conflict' });
    expect((await getOperationsView(ops(), b))!.supply.goneOut).toMatchObject([{ reason: 'SENT', quantity: 6 }]);
  });
});
