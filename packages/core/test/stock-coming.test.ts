// Goods on their way: what is ordered or brought over for stock is kept for the jobs that wait for
// it before it is here, comes in for them, and is let go of when it does not come after all. And the
// pages that show it: the overview of the stock, a model with whom it is kept for, and the ledger.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  LEDGER_PER_PAGE,
  addPurchaseLine,
  arrivalGroup,
  cancelOrder,
  changeJobLine,
  createEquipment,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  deletePurchaseOrder,
  getModelStock,
  getOperationsView,
  getPurchaseOrder,
  getStockOverview,
  getWarehouse,
  listOpenNeeds,
  markDelivered,
  markJobDone,
  markJobNotDone,
  markNotDelivered,
  markPurchaseArrived,
  markTransferArrived,
  newId,
  parseDateOnly,
  recordStockCount,
  removePurchaseLine,
  restoreCancelled,
  setJobEquipment,
  startTransfer,
  takeJobLineFromStock,
  undoPurchaseArrival,
  updatePurchaseLine,
  updatePurchaseOrder,
  updateWarehouse,
  type PurchaseOrderInput,
} from '../src';
import { recordsTranslator } from '../src/i18n/records';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let supplierId: string;
let panel: string;
let battery: string;
let sydney: string;
let perth: string;
let poSeq = 0;
let people = 0;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const count = (warehouseId: string, equipmentId: string, counted: number) => recordStockCount(ops(), { warehouseId, counts: [{ equipmentId, counted }] });
const list = (orderId: string, equipmentId: string, quantity: number) => setJobEquipment(ops(), { orderId, equipmentId, quantity });
/** The next job accepted a minute after the one before, in New South Wales unless it says otherwise. */
const accepted = async (over: Record<string, unknown> = {}) => {
  w.clock.advanceMinutes(1);
  const n = ++people;
  return (await orderAt(w, 'ACCEPTED', { phone: `0400 555 ${100 + n}`, email: `customer${n}@example.com`, address: `${n} Sample St`, ...over })).orderId;
};
const inPerth = { suburb: 'Fremantle', state: 'WA', postcode: '6160' };
const base = () => ({ supplierId, quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null });
/** A purchase order with one line, for stock unless a job is named, on its way to Sydney unless it says otherwise. */
const ordered = async (equipmentId: string, quantity: number, over: Partial<PurchaseOrderInput> = {}, orderId: string | null = null) => {
  const input = { ...base(), poNumber: `PO-${++poSeq}`, expectedOn: day('2026-11-20'), shipTo: sydney, ...over };
  const { id } = await createPurchaseOrder(ops(), input);
  await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId, quantity, orderId });
  return { id, lineId: (await getPurchaseOrder(ops(), id)).lines[0]!.id, input };
};
const arrives = async (id: string, warehouseId: string, orderId: string | null = null) => markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: (await getPurchaseOrder(ops(), id)).lines.map((l) => l.id), arrivedOn: day('2026-11-10'), freightCents: null, places: { [arrivalGroup(orderId)]: warehouseId } });
const supply = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply;
const lineOf = async (orderId: string, equipmentId: string) => (await supply(orderId)).lines.find((l) => l.equipmentId === equipmentId)!;
/** Where a line has its goods from, and what it still misses: [["Sydney store", 4], ["PO-1", 6]], 2. */
const from = async (orderId: string, equipmentId: string) => {
  const l = await lineOf(orderId, equipmentId);
  return [l.kept.map((k) => [k.order?.poNumber ?? (k.from ? `from ${k.from}` : k.warehouse), k.quantity]), l.missing];
};
const notes = async (orderId: string, summary: string) => (await db.activity.findMany({ where: { orderId, summary }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((a) => a.body);
const told = (orderId: string, type: string) => db.notification.count({ where: { userId: w.ops.id, type, orderId } });
const zh = (text: string | undefined) => recordsTranslator('zh').retell(text ?? '');

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  poSeq = 0;
  people = 0;
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13 kWh battery', priceCents: 700_000, weightGrams: 120_000 })).id;
  sydney = (await createWarehouse(ops(), { name: 'Sydney store', states: ['NSW'] })).id;
  perth = (await createWarehouse(ops(), { name: 'Perth store', states: ['WA'] })).id;
});

describe('goods on their way for stock', () => {
  it('are kept for the jobs that wait for them, the one accepted first before the others, and come in for them', async () => {
    const a = await accepted();
    const b = await accepted();
    const west = await accepted(inPerth);
    for (const [job, n] of [[a, 6], [b, 6], [west, 6]] as const) await list(job, panel, n);
    const po = await ordered(panel, 10);
    // They go to Sydney: the job in the west is not served from there.
    expect([await from(a, panel), await from(b, panel), await from(west, panel)]).toEqual([[[['PO-1', 6]], 0], [[['PO-1', 4]], 2], [[], 6]]);
    expect((await supply(a)).state).toBe('ORDERED');
    expect((await listOpenNeeds(ops())).map((n) => [n.orderId, n.missing])).toEqual([[b, 2], [west, 6]]);
    expect((await notes(a, 'Stock kept for the job'))[0]).toBe('Kept on its way, on PO PO-1, expected on 20 Nov 2026: 6 × Helio 440 W panel\nGoods: On the way, not all here yet');
    expect(zh((await notes(a, 'Stock kept for the job'))[0])).toBe('路上的货留给工单，订货单 PO-1 上，预计 2026年11月20日到：6 × Helio 440 W panel\n货：在路上，还没到齐');
    expect((await getPurchaseOrder(ops(), po.id)).lines[0]).toMatchObject({ job: null, kept: [{ orderId: a, quantity: 6 }, { orderId: b, quantity: 4 }] });

    await arrives(po.id, sydney);
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[['Sydney store', 6]], 0], [[['Sydney store', 4]], 2]]);
    expect((await supply(a)).state).toBe('ARRIVED');
    expect(await told(a, 'ops.goods_arrived')).toBe(1);
    // Marked by mistake: they are on their way again, and still kept.
    await undoPurchaseArrival(ops(), { lineId: po.lineId });
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[['PO-1', 6]], 0], [[['PO-1', 4]], 2]]);
  });

  it('give way to what is on a shelf, and are then the next job’s', async () => {
    const a = await accepted();
    const b = await accepted();
    await list(a, panel, 6);
    await list(b, panel, 6);
    await ordered(panel, 6);
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[['PO-1', 6]], 0], [[], 6]]);
    await count(sydney, panel, 4);
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[['Sydney store', 4], ['PO-1', 2]], 0], [[['PO-1', 4]], 2]]);
    expect((await notes(a, 'Stock kept for the job')).at(-1)).toBe('Kept at Sydney store: 4 × Helio 440 W panel\nNo longer waits for goods on PO PO-1: 4 × Helio 440 W panel\nGoods: On the way, not all here yet');
  });

  it('are let go of when fewer come, the job accepted last first, and operations hears of it', async () => {
    const a = await accepted();
    const b = await accepted();
    await list(a, panel, 6);
    await list(b, panel, 4);
    const po = await ordered(panel, 10);
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[['PO-1', 6]], 0], [[['PO-1', 4]], 0]]);
    await updatePurchaseLine(ops(), { lineId: po.lineId, quantity: 7 });
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[['PO-1', 6]], 0], [[['PO-1', 1]], 3]]);
    expect(await notes(b, 'Stock no longer kept for the job')).toEqual(['PO PO-1 is for fewer now.\nNo longer kept on PO PO-1: 3 × Helio 440 W panel\nGoods: Still missing']);
    expect([await told(a, 'ops.stock_short'), await told(b, 'ops.stock_short')]).toEqual([0, 1]);
    // Taken off the order, or the order deleted: nobody waits for them.
    await removePurchaseLine(ops(), { lineId: po.lineId });
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[], 6], [[], 4]]);
    expect((await notes(a, 'Stock no longer kept for the job'))[0]).toContain('They were taken off PO PO-1.');
    const other = await ordered(panel, 10);
    expect(await from(a, panel)).toEqual([[['PO-2', 6]], 0]);
    await deletePurchaseOrder(ops(), { purchaseOrderId: other.id });
    expect(await from(a, panel)).toEqual([[], 6]);
    expect((await notes(a, 'Stock no longer kept for the job'))[1]).toContain('PO PO-2 was removed.');
  });

  it('are for the jobs their warehouse serves, also when they go somewhere else from now on', async () => {
    const east = await accepted();
    const west = await accepted(inPerth);
    await list(east, panel, 6);
    await list(west, panel, 6);
    const po = await ordered(panel, 6);
    expect([await from(east, panel), await from(west, panel)]).toEqual([[[['PO-1', 6]], 0], [[], 6]]);
    await updatePurchaseOrder(ops(), { ...po.input, purchaseOrderId: po.id, freightCents: null, shipTo: perth });
    expect([await from(east, panel), await from(west, panel)]).toEqual([[[], 6], [[['PO-1', 6]], 0]]);
    expect((await notes(east, 'Stock no longer kept for the job'))[0]).toContain('PO PO-1 goes to Perth store now.');
    // And they come in at the other one after all: the job there has them, this one does not.
    await arrives(po.id, sydney);
    expect([await from(east, panel), await from(west, panel)]).toEqual([[[['Sydney store', 6]], 0], [[], 6]]);
    expect((await notes(west, 'Goods arrived')).at(-1)).toContain('Arrived at Sydney store, which does not serve this job, so no longer kept for it: 6 × Helio 440 W panel');
  });

  it('that are brought over are kept as well, and need no day', async () => {
    const west = await accepted(inPerth);
    await count(sydney, battery, 3);
    await list(west, battery, 2);
    expect(await from(west, battery)).toEqual([[], 2]);
    const { id } = await startTransfer(ops(), { equipmentId: battery, quantity: 3, fromWarehouseId: sydney, to: perth, orderId: null, expectedOn: null, note: '' });
    expect(await from(west, battery)).toEqual([[['from Sydney store', 2]], 0]);
    expect((await notes(west, 'Stock kept for the job'))[0]).toBe('Kept on its way, on the way from Sydney store: 2 × Stratus 13 kWh battery\nGoods: On the way, not all here yet');
    await markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-10') });
    expect(await from(west, battery)).toEqual([[['Perth store', 2]], 0]);
  });

  it('are not offered while nobody has said where they go, but a person can take them', async () => {
    const a = await accepted();
    await list(a, panel, 6);
    const po = await ordered(panel, 6, { shipTo: '' });
    expect(await from(a, panel)).toEqual([[], 6]);
    await takeJobLineFromStock(ops(), { orderId: a, lineId: (await lineOf(a, panel)).id, source: `ORDER:${po.lineId}`, count: 4 });
    expect(await from(a, panel)).toEqual([[['PO-1', 4]], 2]);
  });

  it('are as many as a person says, from as many places as they say', async () => {
    const a = await accepted();
    const b = await accepted();
    await count(sydney, panel, 3);
    await count(perth, panel, 5);
    const po = await ordered(panel, 10);
    await list(a, panel, 12);
    expect(await from(a, panel)).toEqual([[['Sydney store', 3], ['PO-1', 9]], 0]);
    const line = await lineOf(a, panel);
    const said = (kept: { source: string; quantity: number }[]) => changeJobLine(ops(), { orderId: a, lineId: line.id, quantity: 12, stockByHand: true, kept });
    await expect(said([{ source: `SHELF:${perth}`, quantity: 6 }])).rejects.toMatchObject({ fieldErrors: expect.any(Object) });
    await expect(said([{ source: `SHELF:${perth}`, quantity: 5 }, { source: `SHELF:${sydney}`, quantity: 3 }, { source: `ORDER:${po.lineId}`, quantity: 5 }])).rejects.toMatchObject({ fieldErrors: expect.any(Object) });
    await said([{ source: `SHELF:${perth}`, quantity: 5 }, { source: `SHELF:${sydney}`, quantity: 1 }, { source: `ORDER:${po.lineId}`, quantity: 2 }]);
    expect(await from(a, panel)).toEqual([[['Perth store', 5], ['Sydney store', 1], ['PO-1', 2]], 4]);
    // What it let go of is free for the next job.
    await list(b, panel, 9);
    expect(await from(b, panel)).toEqual([[['Sydney store', 2], ['PO-1', 7]], 0]);
  });
});

describe('a job that is done or cancelled', () => {
  it('lets go of what is on its way, and has it again when it is opened again', async () => {
    const a = await accepted();
    const b = await accepted();
    await count(sydney, panel, 4);
    await list(a, panel, 10);
    await list(b, panel, 2);
    await ordered(panel, 8);
    expect([await from(a, panel), await from(b, panel)]).toEqual([[[['Sydney store', 4], ['PO-1', 6]], 0], [[['PO-1', 2]], 0]]);
    await markJobDone(ops(), { orderId: a });
    expect((await getModelStock(ops(), panel)).coming).toMatchObject([{ quantity: 8, kept: [{ orderId: b, quantity: 2 }], spare: 6 }]);
    await markJobNotDone(ops(), { orderId: a });
    expect(await from(a, panel)).toEqual([[['Sydney store', 4], ['PO-1', 6]], 0]);

    // Cancelled, the other job has two from the shelf at once, and waits for none of those on their way any more.
    await cancelOrder(as(w.manager, w.clock), { orderId: a, note: 'Customer moved away.', refundStatus: 'PENDING' });
    expect((await getModelStock(ops(), panel)).model).toMatchObject({ onShelf: 4, held: 2, free: 2 });
    expect((await getModelStock(ops(), panel)).coming[0]!.spare).toBe(8);
    expect(await from(b, panel)).toEqual([[['Sydney store', 2]], 0]);
    // Not cancelled after all: the job has what it had, and the other one waits again.
    await restoreCancelled(as(w.manager, w.clock), { orderId: a });
    expect(await from(a, panel)).toEqual([[['Sydney store', 4], ['PO-1', 6]], 0]);
    expect(await from(b, panel)).toEqual([[['PO-1', 2]], 0]);
  });
});

describe('a warehouse', () => {
  it('is not switched off while something is on its way to it, and serves the jobs of a state from the moment it does', async () => {
    const west = await accepted(inPerth);
    await list(west, panel, 6);
    const po = await ordered(panel, 6);
    await expect(updateWarehouse(ops(), { warehouseId: sydney, name: 'Sydney store', states: ['NSW'], isActive: false })).rejects.toMatchObject({ code: 'conflict', message: 'PO PO-1 is on its way to this warehouse. Change where it goes, or mark it as arrived, before switching it off.' });
    expect(await from(west, panel)).toEqual([[], 6]);
    await updateWarehouse(ops(), { warehouseId: sydney, name: 'Sydney store', states: ['NSW', 'WA'], isActive: true });
    expect(await from(west, panel)).toEqual([[['PO-1', 6]], 0]);
    await updatePurchaseOrder(ops(), { ...po.input, purchaseOrderId: po.id, freightCents: null, shipTo: perth });
    await updateWarehouse(ops(), { warehouseId: sydney, name: 'Sydney store', states: ['NSW', 'WA'], isActive: false });
  });
});

describe('the ledger', () => {
  it('has a line for everything that comes and goes, and one more for what is taken back', async () => {
    const a = await accepted();
    await count(sydney, panel, 20);
    w.clock.advanceMinutes(1);
    await list(a, panel, 6);
    await markDelivered(ops(), { orderId: a, deliveredOn: day('2026-11-10') });
    w.clock.advanceMinutes(1);
    await markNotDelivered(ops(), { orderId: a });
    w.clock.advanceMinutes(1);
    const { id } = await startTransfer(ops(), { equipmentId: panel, quantity: 5, fromWarehouseId: sydney, to: perth, orderId: null, expectedOn: null, note: '' });
    w.clock.advanceMinutes(1);
    await markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-10') });
    const orderNo = (await db.order.findUniqueOrThrow({ where: { id: a } })).orderNo;
    const rows = async (query = {}) => (await getModelStock(ops(), panel, query)).ledger.rows.map((r) => [r.label, r.warehouse, r.quantity, r.balance, r.job?.orderNo ?? null]);
    // Of all warehouses together: what is on the road is at none of them.
    expect(await rows()).toEqual([
      ['Moved in', 'Perth store', 5, 20, null],
      ['Moved out', 'Sydney store', -5, 15, null],
      ['Not delivered after all', 'Sydney store', 6, 20, orderNo],
      ['Delivered to the customer', 'Sydney store', -6, 14, orderNo],
      ['Stock count', 'Sydney store', 20, 20, null],
    ]);
    // Of one: as many as stood there after each.
    expect((await rows({ warehouseId: sydney })).map((r) => r[3])).toEqual([15, 20, 14, 20]);
    expect((await rows({ warehouseId: perth })).map((r) => r[3])).toEqual([5]);
    expect((await getWarehouse(ops(), perth)).ledger.rows).toMatchObject([{ equipment: 'Helio 440 W panel', quantity: 5, balance: 5, by: 'Olly Ops' }]);
    expect((await getModelStock(ops(), panel)).warehouses.map((x) => x.name)).toEqual(['Perth store', 'Sydney store']);
    expect((await getModelStock(ops(), panel)).model).toMatchObject({ onShelf: 20, held: 6, free: 14, at: [{ warehouse: 'Sydney store', onShelf: 15, held: 6, free: 9 }, { warehouse: 'Perth store', onShelf: 5, held: 0, free: 5 }] });
  });

  it('comes in pages, each with what there was after every line', async () => {
    const n = LEDGER_PER_PAGE + 7;
    await db.stockMovement.createMany({ data: Array.from({ length: n }, (_, i) => ({ id: newId('stk'), equipmentId: panel, warehouseId: sydney, reason: 'COUNT', quantity: 1, counted: i + 1, createdAt: new Date(w.clock.now().getTime() + i * 1000) })) });
    const first = (await getModelStock(ops(), panel)).ledger;
    expect([first.total, first.pageCount, first.rows.length, first.rows[0]!.balance, first.rows.at(-1)!.balance]).toEqual([n, 2, LEDGER_PER_PAGE, n, 8]);
    const second = (await getModelStock(ops(), panel, { page: 2 })).ledger;
    expect(second.rows.map((r) => r.balance)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    // A page that is not there is the last one.
    expect((await getWarehouse(ops(), sydney, { ledgerPage: 99 })).ledger).toMatchObject({ page: 2, pageCount: 2 });
    expect((await getModelStock(ops(), battery)).ledger).toEqual({ rows: [], total: 0, page: 1, pageSize: LEDGER_PER_PAGE, pageCount: 1 });
  });
});

describe('how the stock stands', () => {
  it('says of each model where it is, what is coming, and what is to be done', async () => {
    const east = await accepted();
    const west = await accepted(inPerth);
    await count(sydney, panel, 10);
    await count(sydney, battery, 2);
    await list(east, panel, 12);
    await list(west, battery, 1);
    await list(west, panel, 3);
    const late = await ordered(panel, 6, { expectedOn: day('2026-11-11') });
    await ordered(panel, 4, { expectedOn: day('2026-11-25'), shipTo: 'SITE' }, west).catch(() => null);
    w.clock.advanceDays(3);
    const overview = await getStockOverview(ops());
    const [eastNo, westNo] = [east, west].map(async (id) => (await db.order.findUniqueOrThrow({ where: { id } })).orderNo);
    expect(overview.stock.items.map((i) => i.equipment)).toEqual(['Helio 440 W panel', 'Stratus 13 kWh battery']);
    const [panels, batteries] = overview.stock.items;
    expect(panels).toMatchObject({ onShelf: 10, held: 10, free: 0, at: [{ warehouse: 'Sydney store', onShelf: 10 }], coming: { firstOn: day('2026-11-11'), late: true } });
    // The battery stands free in Sydney, for a job that Perth serves: nothing has to be ordered.
    expect(batteries).toMatchObject({ onShelf: 2, free: 2, coming: { units: 0, firstOn: null, late: false }, steps: [{ kind: 'BRING', units: 1, jobs: [await westNo] }] });
    expect(overview.toDo.bring).toBe(1);
    expect(overview.onOrder).toMatchObject({ firstOn: day('2026-11-11'), late: 1 });
    expect(overview.warehouses).toMatchObject([{ name: 'Perth store', models: 0, onShelf: 0 }, { name: 'Sydney store', models: 2, onShelf: 12, held: 10, free: 2 }]);
    expect((await getStockOverview(ops(), { warehouseId: perth })).stock.items).toEqual([]);
    expect((await getStockOverview(ops(), { warehouseId: sydney, category: 'BATTERY' })).stock.items.map((i) => i.equipment)).toEqual(['Stratus 13 kWh battery']);

    const view = await getModelStock(ops(), panel);
    expect(view.coming[0]).toMatchObject({ id: late.lineId, order: { poNumber: 'PO-1', supplier: 'Southern Supply' }, warehouse: 'Sydney store', toSite: false, late: true, kept: [{ orderId: east, orderNo: await eastNo, quantity: 2 }], spare: 4 });
    expect(view.jobs.map((j) => [j.orderId, j.units, j.missing])[0]).toEqual([east, 12, 0]);
    for (const read of [getStockOverview(as(w.sam, w.clock)), getModelStock(as(w.fin, w.clock), panel)]) await expect(read).rejects.toMatchObject({ code: 'forbidden' });
    await expect(getModelStock(ops(), 'eqp_none')).rejects.toMatchObject({ code: 'not_found' });
  });
});
