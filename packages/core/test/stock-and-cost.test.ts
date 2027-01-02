// Stock per warehouse and what a job costs: the warehouses operations adds, the counts, what jobs
// take from stock and hold, goods sent to the site or written off, what happens to held goods when
// a job is done or cancelled, and the cost of a job from the catalogue prices, the freight by
// weight and the costs entered by hand.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addJobCost,
  addJobLine,
  addPurchaseLine,
  arrivalGroup,
  cancelOrder,
  confirmFinalPayment,
  createEquipment,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  fixJobPrices,
  getJobCost,
  installationCostMissingCount,
  getOperationsView,
  getPurchaseOrder,
  getWarehouse,
  inTx,
  linkJobLine,
  listJobCosts,
  listOpenNeeds,
  listOpsJobs,
  listStock,
  listWarehouses,
  markJobDone,
  markPurchaseArrived,
  parseDateOnly,
  recordHeldGoodsOut,
  recordStockCount,
  removeJobCost,
  removeJobLine,
  setJobEquipment,
  takeJobLineFromStock,
  undoPurchaseArrival,
  updateEquipment,
  updateJobCost,
  updatePurchaseOrder,
  updateWarehouse,
  type JobCostList,
  type PurchaseOrderInput,
} from '../src';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let supplierId: string;
let panel: string;
let inverter: string;
let battery: string;
let store: string;
let north: string;
let poSeq = 0;
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const third = { phone: '0400 777 888', email: 'third@example.com', address: '3 Third Rd' };
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const fin = () => as(w.fin, w.clock);
const po = (over: Partial<PurchaseOrderInput> = {}): PurchaseOrderInput => ({ supplierId, poNumber: `PO-${++poSeq}`, quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, ...over });
/** Lists goods on a job; what comes from stock comes from the main warehouse unless said. */
// A person decides what these lines take from stock: what the CRM keeps by itself is in stock-kept.test.ts.
const need = (orderId: string, equipmentId: string, quantity: number, fromStock = 0, at = store) => setJobEquipment(ops(), { orderId, equipmentId, quantity, stockByHand: true, fromStock, stockWarehouseId: fromStock > 0 ? at : null });
const count = (warehouseId: string, counts: Record<string, number>) => recordStockCount(ops(), { warehouseId, counts: Object.entries(counts).map(([equipmentId, counted]) => ({ equipmentId, counted })) });
/** Orders what the job still needs on a new purchase order. */
const orderFor = async (orderId: string, over: Partial<PurchaseOrderInput> = {}) => {
  // What can be ticked on the purchasing page: goods not matched to the catalogue yet cannot.
  const open = (await listOpenNeeds(ops())).filter((n) => n.orderId === orderId && !n.blocked);
  return (await createPurchaseOrder(ops(), { ...po(over), needIds: open.map((n) => n.needId) })).id;
};
/** Marks lines of an order as arrived: what is for a job at `job` (a warehouse or SITE), what is for stock at the main warehouse. */
const arrive = async (purchaseOrderId: string, job: string, opts: { lineIds?: string[]; freightCents?: number | null } = {}) => {
  const view = await getPurchaseOrder(ops(), purchaseOrderId);
  const places = Object.fromEntries(view.lines.map((l) => [arrivalGroup(l.job?.orderId ?? null), l.job ? job : store]));
  await markPurchaseArrived(ops(), { purchaseOrderId, lineIds: opts.lineIds ?? view.lines.map((l) => l.id), arrivedOn: day('2026-11-10'), freightCents: opts.freightCents ?? null, places });
};
const stockAt = async (warehouseId: string, equipmentId: string) => {
  const row = (await listStock(ops())).find((s) => s.warehouse.id === warehouseId)?.items.find((i) => i.equipmentId === equipmentId);
  return row ? { onShelf: row.onShelf, held: row.held, free: row.free } : { onShelf: 0, held: 0, free: 0 };
};
const state = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply.state;
/**
 * From here on the clock moves on a millisecond each time it is read, as a real one does while a
 * change is being made: two readings in one change are two moments.
 */
const clockRuns = () => {
  w.clock.now = () => (w.clock.current = new Date(w.clock.current.getTime() + 1));
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  poSeq = 0;
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
  inverter = (await createEquipment(ops(), { category: 'INVERTER', name: 'Corona 6 kW inverter', priceCents: 100_000, weightGrams: 15_000 })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13.5 kWh battery' })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  north = (await createWarehouse(ops(), { name: 'North store' })).id;
});

describe('warehouses', () => {
  it('are added by operations, named once, and switched off only when nothing is on record there', async () => {
    await expect(createWarehouse(as(w.sam, w.clock), { name: 'Elsewhere' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createWarehouse(as(w.manager, w.clock), { name: 'Elsewhere' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createWarehouse(ops(), { name: '  ' })).rejects.toMatchObject({ fieldErrors: { name: expect.any(String) } });
    await expect(createWarehouse(ops(), { name: 'main  WAREHOUSE' })).rejects.toMatchObject({ fieldErrors: { name: 'Already on the list.' } });
    expect((await listWarehouses(db)).map((x) => x.name)).toEqual(['Main warehouse', 'North store']);

    await updateWarehouse(ops(), { warehouseId: north, name: 'North shed', isActive: true });
    await count(north, { [panel]: 5 });
    await expect(updateWarehouse(ops(), { warehouseId: north, name: 'North shed', isActive: false })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Goods are on record') });
    await count(north, { [panel]: 0 });
    await updateWarehouse(ops(), { warehouseId: north, name: 'North shed', isActive: false });
    expect((await listWarehouses(db)).map((x) => x.name)).toEqual(['Main warehouse']);
    expect((await listWarehouses(db, { all: true })).map((x) => [x.name, x.isActive])).toEqual([['Main warehouse', true], ['North shed', false]]);
    await expect(createWarehouse(ops(), { name: 'North Shed' })).rejects.toMatchObject({ fieldErrors: { name: expect.stringContaining('switched off') } });

    // Switched off: nothing is counted there, taken from there or brought in there any more.
    await expect(count(north, { [panel]: 1 })).rejects.toMatchObject({ code: 'conflict' });
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await expect(need(orderId, panel, 1, 1, north)).rejects.toMatchObject({ fieldErrors: { stockWarehouseId: expect.any(String) } });
    await need(orderId, panel, 1);
    const id = await orderFor(orderId);
    await expect(arrive(id, north)).rejects.toMatchObject({ fieldErrors: { [`place-${orderId}`]: expect.any(String) } });
    expect(await db.auditLog.count({ where: { action: { in: ['warehouse.create', 'warehouse.update'] } } })).toBe(4);
  });

  it('must be on the list for goods for stock to come in', async () => {
    // Nothing is on record at either warehouse yet: both can be switched off.
    await updateWarehouse(ops(), { warehouseId: store, name: 'Main warehouse', isActive: false });
    await updateWarehouse(ops(), { warehouseId: north, name: 'North store', isActive: false });
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 2);
    const id = await orderFor(orderId);
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 3, orderId: null });
    const [forJob, forStock] = await lineIds(id);
    const mark = (ids: string[]) => markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: ids, arrivedOn: day('2026-11-10'), freightCents: null, places: { [orderId]: 'SITE' } });
    await expect(mark([forJob!, forStock!])).rejects.toMatchObject({ code: 'validation', fieldErrors: { 'place-stock': 'Goods for stock come in at a warehouse: add one, or untick them.' } });
    expect((await getPurchaseOrder(ops(), id)).lines.map((l) => l.arrivedOn)).toEqual([null, null]);
    // Unticked, the rest comes in.
    await mark([forJob!]);
    expect((await getPurchaseOrder(ops(), id)).lines.map((l) => l.arrivedPlace)).toEqual(['SITE', null]);
  });

  it('can be switched off once a finished job took the last of its goods', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await count(north, { [inverter]: 1 });
    await need(orderId, inverter, 1, 1, north);
    await markJobDone(ops(), { orderId });
    expect(await stockAt(north, inverter)).toEqual({ onShelf: 0, held: 0, free: 0 });
    await updateWarehouse(ops(), { warehouseId: north, name: 'North store', isActive: false });
  });
});

describe('the stock', () => {
  it('starts with a count, and follows what comes in for stock, for jobs and on site', async () => {
    await expect(recordStockCount(as(w.sam, w.clock), { warehouseId: store, counts: [{ equipmentId: panel, counted: 1 }] })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(recordStockCount(ops(), { warehouseId: store, counts: [] })).rejects.toMatchObject({ fieldErrors: { counts: expect.any(String) } });
    await expect(recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: -1 }] })).rejects.toMatchObject({ fieldErrors: { [`count-${panel}`]: expect.any(String) } });
    await expect(recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 1 }, { equipmentId: panel, counted: 2 }] })).rejects.toMatchObject({ fieldErrors: { counts: expect.any(String) } });

    // The first count is the opening stock.
    expect(await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 10 }], note: 'Opening stock' })).toEqual({ counted: 1, changed: 1, givenBack: 0 });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 0, free: 10 });
    expect((await listStock(ops())).map((s) => [s.warehouse.name, s.items.length])).toEqual([['Main warehouse', 1], ['North store', 0]]);

    // A job takes four from the shelf: they stay on the shelf, held for it.
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 15, 4);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 4, free: 6 });
    // The rest is ordered for it, with three more for stock, and comes in at the warehouse.
    const id = await orderFor(a.orderId);
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 3, orderId: null });
    await arrive(id, store);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 24, held: 15, free: 9 });
    // Goods delivered to a site never are on a shelf.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 5);
    await arrive(await orderFor(b.orderId), 'SITE');
    expect(await stockAt(store, panel)).toEqual({ onShelf: 24, held: 15, free: 9 });

    const view = await getWarehouse(ops(), store);
    const row = view.stock.items.find((i) => i.equipmentId === panel)!;
    expect(row).toMatchObject({ onShelf: 24, held: 15, free: 9 });
    expect(view.held).toMatchObject([{ orderId: a.orderId, quantity: 15 }]);
    // Every time something came or went, with how many there were after it. What goes to a site is in no ledger.
    expect(view.ledger.rows.map((r) => [r.reason, r.quantity, r.job?.orderId ?? null]).sort()).toEqual([['COUNT', 10, null], ['RECEIVED', 11, a.orderId], ['RECEIVED', 3, null]].sort());
    expect(view.ledger.rows.at(-1)).toMatchObject({ reason: 'COUNT', label: 'Stock count', quantity: 10, counted: 10, balance: 10, note: 'Opening stock', document: '', purchaseOrderId: null, by: 'Olly Ops' });
    expect(view.ledger.rows[0]).toMatchObject({ label: 'Came in', balance: 24, purchaseOrderId: id, by: 'Olly Ops' });
    expect(view.ledger).toMatchObject({ total: 3, page: 1, pageCount: 1 });

    // Counted again: one is missing. The difference comes off the free stock.
    expect(await count(store, { [panel]: 23 })).toEqual({ counted: 1, changed: 1, givenBack: 0 });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 23, held: 15, free: 8 });
    expect((await getWarehouse(ops(), store)).ledger.rows[0]).toMatchObject({ quantity: -1, counted: 23, balance: 23 });
    // What is held for jobs is on the shelf too. Fewer than that is said on the jobs first.
    const orderNo = (await db.order.findUniqueOrThrow({ where: { id: a.orderId } })).orderNo;
    await expect(count(store, { [panel]: 14 })).rejects.toMatchObject({ fieldErrors: { [`count-${panel}`]: expect.stringContaining(`15 are held here for ${orderNo}`) } });
    expect(await db.auditLog.count({ where: { action: 'stock.count' } })).toBe(2);
  });

  it('lets a job take what is on the shelf in one step, up to what is free and what it needs', async () => {
    await count(store, { [panel]: 6 });
    await count(north, { [panel]: 5 });
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 10);
    const line = async () => (await getOperationsView(ops(), a.orderId))!.supply.lines.find((l) => l.equipmentId === panel)!;
    const lineId = (await line()).id;
    const take = (warehouseId: string, n: number, who = ops()) => takeJobLineFromStock(who, { orderId: a.orderId, lineId, source: `SHELF:${warehouseId}`, count: n });
    expect(await line()).toMatchObject({ quantity: 10, fromStock: 0, missing: 10 });

    await expect(take(store, 4, as(w.sam, w.clock))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(take(store, 0)).rejects.toThrow('Enter how many come from stock, as a whole number.');
    await expect(take(store, 1.5)).rejects.toThrow('Enter how many come from stock, as a whole number.');
    // No more than is free there.
    await expect(take(store, 7)).rejects.toMatchObject({ fieldErrors: { fromStock: 'Only 6 of them can be taken at Main warehouse.' } });

    await take(store, 4);
    expect(await line()).toMatchObject({ quantity: 10, fromStock: 4, stockWarehouseId: store, missing: 6 });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 6, held: 4, free: 2 });
    // More from the same shelf goes on top of what the line takes there.
    await take(store, 2);
    expect(await line()).toMatchObject({ fromStock: 6, missing: 4 });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 6, held: 6, free: 0 });
    await expect(take(store, 1)).rejects.toMatchObject({ fieldErrors: { fromStock: 'Only 6 of them can be taken at Main warehouse.' } });
    // What one warehouse does not have comes from the next. In short a line names the one it has most from.
    await take(north, 2);
    expect(await line()).toMatchObject({ fromStock: 8, stockWarehouseId: store, missing: 2, kept: [{ kind: 'SHELF', id: store, quantity: 6 }, { kind: 'SHELF', id: north, quantity: 2 }] });
    expect(await stockAt(north, panel)).toEqual({ onShelf: 5, held: 2, free: 3 });

    // The rest is ordered; nothing more can come from the shelf than the job needs.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 2);
    const other = (await getOperationsView(ops(), b.orderId))!.supply.lines[0]!;
    await expect(takeJobLineFromStock(ops(), { orderId: b.orderId, lineId: other.id, source: `SHELF:${north}`, count: 3 })).rejects.toMatchObject({ fieldErrors: { fromStock: 'No more can come from stock and another way than the job needs.' } });
    await takeJobLineFromStock(ops(), { orderId: b.orderId, lineId: other.id, source: `SHELF:${north}`, count: 2 });
    expect(await state(b.orderId)).toBe('ARRIVED');
    // Each step is on the record like any other change of the list.
    expect(await db.auditLog.count({ where: { action: 'ops.line_change', orderId: a.orderId } })).toBe(3);
    // A line that is not in the catalogue has no shelf to come from.
    const loose = await addJobLine(ops(), { orderId: a.orderId, kind: 'GOODS', text: 'Mounting rails', quantity: 2 });
    await expect(takeJobLineFromStock(ops(), { orderId: a.orderId, lineId: loose.id, source: `SHELF:${store}`, count: 1 })).rejects.toMatchObject({ fieldErrors: { fromStock: 'Match it to the catalogue before taking it from stock.' } });
    await expect(takeJobLineFromStock(ops(), { orderId: a.orderId, lineId: 'jeq_none', source: `SHELF:${store}`, count: 1 })).rejects.toThrow('This line is no longer on the list.');
  });

  it('lets goods held for a job leave for the site, or be written off and replaced', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await count(store, { [panel]: 10 });
    await need(orderId, panel, 10, 10);
    const out = (over: Record<string, unknown> = {}) => recordHeldGoodsOut(ops(), { orderId, equipmentId: panel, warehouseId: store, quantity: 6, reason: 'SENT', ...over });
    await expect(recordHeldGoodsOut(as(w.sam, w.clock), { orderId, equipmentId: panel, warehouseId: store, quantity: 6, reason: 'SENT' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(out({ reason: 'GONE', quantity: 0 })).rejects.toMatchObject({ fieldErrors: { reason: expect.any(String), quantity: expect.any(String) } });
    await expect(out({ reason: 'LOST', quantity: 1 })).rejects.toMatchObject({ fieldErrors: { note: expect.any(String) } });
    await expect(out({ warehouseId: north })).rejects.toMatchObject({ fieldErrors: { quantity: 'Nothing is held for this job at North store.' } });

    await out();
    expect(await stockAt(store, panel)).toEqual({ onShelf: 4, held: 4, free: 0 });
    await expect(out({ quantity: 5 })).rejects.toMatchObject({ fieldErrors: { quantity: 'Only 4 are held for this job at Main warehouse.' } });
    expect(await state(orderId)).toBe('ARRIVED');

    // One turns out to be broken: it has to be replaced, so the job waits again.
    await out({ reason: 'LOST', quantity: 1, note: 'Cracked glass' });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 3, held: 3, free: 0 });
    expect(await state(orderId)).toBe('TO_ORDER');
    expect(await listOpenNeeds(ops())).toMatchObject([{ orderId, missing: 1 }]);
    expect((await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Goods damaged or lost' } })).body).toContain('They have to be replaced');
    await arrive(await orderFor(orderId), store);
    expect(await state(orderId)).toBe('ARRIVED');
    expect((await db.notification.findMany({ where: { type: 'ops.goods_arrived', userId: w.ops.id }, orderBy: { id: 'asc' } })).map((n) => n.title.split(': ')[1])).toEqual(['ready to book', 'the goods are here']);

    const view = (await getOperationsView(ops(), orderId))!.supply;
    expect(view.goneOut.map((g) => [g.reason, g.quantity, g.warehouse])).toEqual([['LOST', 1, 'Main warehouse'], ['SENT', 6, 'Main warehouse']]);
    expect(view.held).toEqual([{ equipmentId: panel, equipment: 'Helio 440 W panel', warehouseId: store, warehouse: 'Main warehouse', quantity: 4 }]);
    expect(await db.auditLog.count({ where: { orderId, action: { in: ['stock.sent', 'stock.lost'] } } })).toBe(2);

    // What left the warehouse for the job keeps the line on the list, and its units from stock.
    const line = view.lines[0]!;
    await expect(removeJobLine(ops(), { orderId, lineId: line.id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('left a warehouse') });
    await expect(need(orderId, panel, 10, 5)).rejects.toMatchObject({ fieldErrors: { fromStock: expect.stringContaining('cannot take fewer than 6') } });
  });

  it('settles what a job holds when it is done: used up to what it needed, the rest back in free stock', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await count(store, { [panel]: 8 });
    await need(orderId, panel, 10, 8);
    await need(orderId, battery, 1);
    // Two panels more than it needs were ordered for it, and came in.
    const panels = await orderFor(orderId);
    await addPurchaseLine(ops(), { purchaseOrderId: panels, equipmentId: panel, quantity: 2, orderId });
    const batteryLine = (await getPurchaseOrder(ops(), panels)).lines.find((l) => l.equipment.includes('battery'))!;
    await arrive(panels, store, { lineIds: (await getPurchaseOrder(ops(), panels)).lines.filter((l) => l.id !== batteryLine.id).map((l) => l.id) });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 12, held: 12, free: 0 });
    await recordHeldGoodsOut(ops(), { orderId, equipmentId: panel, warehouseId: store, quantity: 3, reason: 'SENT' });

    clockRuns();
    await markJobDone(ops(), { orderId });
    const body = (await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Stock after the job' } })).body;
    expect(body.split('\n')).toEqual([
      'Used from Main warehouse: 7 × Helio 440 W panel',
      'Back in free stock at Main warehouse: 2 × Helio 440 W panel',
      `Still on order, now for stock: PO ${(await getPurchaseOrder(ops(), panels)).poNumber}: 1 × Stratus 13.5 kWh battery`,
    ]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 2, held: 0, free: 2 });
    // The battery still on order is stock from the very moment written as the job done, and the panels it used left then.
    const { jobDoneAt } = await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { jobDoneAt: true } });
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: batteryLine.id } })).toMatchObject({ orderId: null, stockSince: jobDoneAt });
    expect(await db.stockMovement.findFirstOrThrow({ where: { orderId, reason: 'USED' } })).toMatchObject({ quantity: -7, createdAt: jobDoneAt });
    // The battery comes in for stock.
    await arrive(panels, store, { lineIds: [batteryLine.id] });
    expect(await stockAt(store, battery)).toEqual({ onShelf: 1, held: 0, free: 1 });
  });

  it('gives back what a cancelled job had at a warehouse or still to come; what reached its site stays with it', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await count(store, { [inverter]: 5 });
    await need(orderId, inverter, 2, 2);
    await need(orderId, panel, 14);
    await need(orderId, battery, 1);
    const first = await orderFor(orderId);
    const lines = (await getPurchaseOrder(ops(), first)).lines;
    const panelLine = lines.find((l) => l.equipment.includes('panel'))!;
    const batteryLine = lines.find((l) => l.equipment.includes('battery'))!;
    await arrive(first, store, { lineIds: [panelLine.id] });
    await arrive(first, 'SITE', { lineIds: [batteryLine.id] });
    const later = (await createPurchaseOrder(ops(), po())).id;
    await expect(addPurchaseLine(ops(), { purchaseOrderId: later, equipmentId: panel, quantity: 4, orderId })).resolves.toBeUndefined();
    // One of the two inverters it took went to the site already.
    await recordHeldGoodsOut(ops(), { orderId, equipmentId: inverter, warehouseId: store, quantity: 1, reason: 'SENT' });
    expect(await stockAt(store, inverter)).toEqual({ onShelf: 4, held: 1, free: 3 });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 14, held: 14, free: 0 });

    // Operations has it: the salesperson cannot cancel it any more, a manager can.
    await expect(cancelOrder(as(w.sam, w.clock), { orderId, note: 'Customer moved away.', refundStatus: 'PENDING' })).rejects.toMatchObject({ code: 'forbidden' });
    clockRuns();
    await cancelOrder(as(w.manager, w.clock), { orderId, note: 'Customer moved away.', refundStatus: 'PENDING' });
    expect(await stockAt(store, inverter)).toEqual({ onShelf: 4, held: 0, free: 4 });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 14, held: 0, free: 14 });
    expect(await db.jobEquipment.findFirstOrThrow({ where: { orderId, equipmentId: inverter } })).toMatchObject({ fromStock: 0, stockWarehouseId: null });
    // What came in on its site stays the job's. What had come in at the warehouse, and what is still on order, are
    // stock from the very moment written as the cancellation.
    expect((await db.purchaseOrderLine.findMany({ where: { orderId } })).map((l) => [l.id, l.stockSince])).toEqual([[batteryLine.id, null]]);
    const { cancelledAt } = await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { cancelledAt: true } });
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: panelLine.id } })).toMatchObject({ orderId: null, stockSince: cancelledAt });
    expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: later } })).toMatchObject({ orderId: null, arrivedOn: null, stockSince: cancelledAt });
    // What goes back is what it still held there; what had left for it is said apart.
    const body = (await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Stock after the cancellation' } })).body;
    expect(body.split('\n')).toEqual([
      'Back in free stock: 1 × Corona 6 kW inverter at Main warehouse',
      'Now free stock: 14 × Helio 440 W panel at Main warehouse',
      'Still on order, now for stock: PO PO-2: 4 × Helio 440 W panel',
      'Already at the site: PO PO-1: 1 × Stratus 13.5 kWh battery, 1 × Corona 6 kW inverter from Main warehouse',
    ]);
    // Operations is told, with what happened to the goods.
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.ops.id, type: 'handoff.withdrawn' } })).toMatchObject({ orderId, body: expect.stringContaining('Still on order, now for stock') });
  });

  it('gives back what a cancelled job still held after it took more from stock than its list, to replace what was written off', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await count(store, { [panel]: 10 });
    await need(orderId, panel, 4, 4);
    await recordHeldGoodsOut(ops(), { orderId, equipmentId: panel, warehouseId: store, quantity: 1, reason: 'LOST', note: 'Cracked glass' });
    // The one written off is replaced from stock: five from stock for a line of four. Two of them go to the site.
    await need(orderId, panel, 4, 5);
    await recordHeldGoodsOut(ops(), { orderId, equipmentId: panel, warehouseId: store, quantity: 2, reason: 'SENT' });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 7, held: 2, free: 5 });

    await cancelOrder(as(w.manager, w.clock), { orderId, note: 'Customer moved away.', refundStatus: 'PENDING' });
    // Of the five it took, only the two it still held go back: the rest had left the warehouse for it.
    expect((await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Stock after the cancellation' } })).body.split('\n')).toEqual([
      'Back in free stock: 2 × Helio 440 W panel at Main warehouse',
      'Already at the site: 2 × Helio 440 W panel from Main warehouse',
      'Already written off: 1 × Helio 440 W panel at Main warehouse',
    ]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 7, held: 0, free: 7 });
    expect(await db.jobEquipment.findFirstOrThrow({ where: { orderId, equipmentId: panel } })).toMatchObject({ fromStock: 0, stockWarehouseId: null });
    // It costs what went to the site and what was written off.
    expect((await getJobCost(ops(), orderId))!.goods).toMatchObject([{ units: 3, writtenOff: 1, extra: 0 }]);
  });

  it('takes goods off a shelf again only while they are still there', async () => {
    // For stock: as long as they are free.
    const forStock = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: forStock, equipmentId: panel, quantity: 5, orderId: null });
    await expect(markPurchaseArrived(ops(), { purchaseOrderId: forStock, lineIds: await lineIds(forStock), arrivedOn: day('2026-11-10'), freightCents: null, places: { stock: 'SITE' } })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('at a warehouse') });
    await arrive(forStock, store);
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 5, 5);
    const line = async () => (await getOperationsView(ops(), a.orderId))!.supply.lines[0]!;
    expect(await line()).toMatchObject({ fromStock: 5, missing: 0, awaited: 0 });
    // A job has taken them since: they had not come in after all, so it waits for the same five.
    await undoPurchaseArrival(ops(), { lineId: (await lineIds(forStock))[0]! });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 0, held: 0, free: 0 });
    expect(await line()).toMatchObject({ fromStock: 0, stockWarehouseId: null, missing: 0, awaited: 5, kept: [{ kind: 'ORDER', quantity: 5 }] });
    // One that has left the warehouse for the job has come in, whatever somebody says now.
    await arrive(forStock, store);
    await recordHeldGoodsOut(ops(), { orderId: a.orderId, equipmentId: panel, warehouseId: store, quantity: 1, reason: 'SENT' });
    await expect(undoPurchaseArrival(ops(), { lineId: (await lineIds(forStock))[0]! })).rejects.toMatchObject({ code: 'conflict', message: 'Only 4 of these are still at Main warehouse: the rest has left it for jobs since.' });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 4, held: 4, free: 0 });

    // For a job: as long as nothing of them left for it.
    const b = await orderAt(w, 'ACCEPTED', third);
    await need(b.orderId, battery, 2);
    const id = await orderFor(b.orderId);
    await arrive(id, store);
    await recordHeldGoodsOut(ops(), { orderId: b.orderId, equipmentId: battery, warehouseId: store, quantity: 1, reason: 'SENT' });
    await expect(undoPurchaseArrival(ops(), { lineId: (await lineIds(id))[0]! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('already left') });
  });

  it('does not take goods off a shelf once all of them have left it for the job, sent or written off', async () => {
    // Two batteries are free at the warehouse all along: they are not the job's to take back.
    await count(store, { [battery]: 2 });
    for (const [contact, reason] of [[second, 'SENT'], [third, 'LOST']] as const) {
      const { orderId } = await orderAt(w, 'ACCEPTED', contact);
      await need(orderId, battery, 2);
      const id = await orderFor(orderId);
      await arrive(id, store);
      await recordHeldGoodsOut(ops(), { orderId, equipmentId: battery, warehouseId: store, quantity: 2, reason, note: 'Both of them' });
      expect(await stockAt(store, battery)).toEqual({ onShelf: 2, held: 0, free: 2 });
      await expect(undoPurchaseArrival(ops(), { lineId: (await lineIds(id))[0]! })).rejects.toMatchObject({
        code: 'conflict',
        message: 'Some of these have already left Main warehouse for the job, so they cannot be taken off its shelf.',
      });
      expect(await stockAt(store, battery)).toEqual({ onShelf: 2, held: 0, free: 2 });
    }
  });

  it('keeps what came in for a job that is done or cancelled as it is', async () => {
    // Four panels are free at the warehouse all along.
    await count(store, { [panel]: 4 });
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 4);
    await need(a.orderId, inverter, 1);
    const first = await orderFor(a.orderId);
    const [panels, inverters] = await lineIds(first);
    await arrive(first, store, { lineIds: [panels!] });
    await arrive(first, 'SITE', { lineIds: [inverters!] });
    expect((await getPurchaseOrder(ops(), first)).lines.map((l) => l.canUndo)).toEqual([true, true]);
    await markJobDone(ops(), { orderId: a.orderId });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 4, held: 0, free: 4 });
    const done = (await db.order.findUniqueOrThrow({ where: { id: a.orderId } })).orderNo;
    await expect(undoPurchaseArrival(ops(), { lineId: panels! })).rejects.toMatchObject({
      code: 'conflict',
      message: `${done} is done: what came in for it has been used or is back in free stock by now. If the goods never came, count the warehouse instead.`,
    });
    await expect(undoPurchaseArrival(ops(), { lineId: inverters! })).rejects.toMatchObject({
      code: 'conflict',
      message: `${done} is done: what went to its site is counted in what it cost. If the goods never came, take it up with the supplier.`,
    });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 4, held: 0, free: 4 });
    expect((await getPurchaseOrder(ops(), first)).lines.map((l) => [l.arrivedPlace, l.canUndo])).toEqual([
      ['WAREHOUSE', false],
      ['SITE', false],
    ]);

    // Cancelled: what came in on its site stays with it. What came in at a warehouse is stock now,
    // and comes off the shelf again while it is free.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 2);
    await need(b.orderId, battery, 1);
    const other = await orderFor(b.orderId);
    const [bPanels, bBattery] = await lineIds(other);
    await arrive(other, store, { lineIds: [bPanels!] });
    await arrive(other, 'SITE', { lineIds: [bBattery!] });
    await cancelOrder(as(w.manager, w.clock), { orderId: b.orderId, note: 'Customer moved away.', refundStatus: 'PENDING' });
    const cancelled = (await db.order.findUniqueOrThrow({ where: { id: b.orderId } })).orderNo;
    await expect(undoPurchaseArrival(ops(), { lineId: bBattery! })).rejects.toMatchObject({
      code: 'conflict',
      message: `${cancelled} was cancelled: what went to its site is counted in what it cost. If the goods never came, take it up with the supplier.`,
    });
    expect((await getPurchaseOrder(ops(), other)).lines.map((l) => [l.job?.orderId ?? null, l.canUndo])).toEqual([
      [null, true],
      [b.orderId, false],
    ]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 6, held: 0, free: 6 });
    await undoPurchaseArrival(ops(), { lineId: bPanels! });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 4, held: 0, free: 4 });
  });

  it('lets a line take from stock again what was written off, and uses only what the job needed when it is done', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await count(store, { [panel]: 10 });
    await need(orderId, panel, 4, 4);
    await recordHeldGoodsOut(ops(), { orderId, equipmentId: panel, warehouseId: store, quantity: 1, reason: 'LOST', note: 'Cracked glass' });
    expect(await state(orderId)).toBe('TO_ORDER');
    expect(await stockAt(store, panel)).toEqual({ onShelf: 9, held: 3, free: 6 });
    // The one written off is replaced from stock: five from stock for a line of four, and no more.
    await expect(need(orderId, panel, 4, 6)).rejects.toMatchObject({ fieldErrors: { fromStock: 'No more can come from stock and another way than the job needs and the 1 written off.' } });
    await need(orderId, panel, 4, 5);
    expect(await state(orderId)).toBe('ARRIVED');
    expect((await getOperationsView(ops(), orderId))!.items.find((i) => i.key === 'purchase')).toMatchObject({ done: true, detail: 'In the warehouse, kept for this job' });
    expect((await listOpsJobs(ops(), 'IN_PROGRESS')).find((r) => r.orderId === orderId)).toMatchObject({ supply: 'ARRIVED', supplyLabel: 'In the warehouse' });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 9, held: 4, free: 5 });
    // It costs the job five panels: the four it needed, and the one written off.
    expect((await getJobCost(ops(), orderId))!.goods).toEqual([{ name: 'Helio 440 W panel', category: 'PANEL', units: 5, writtenOff: 1, extra: 0, priceCents: 10_000, amountCents: 50_000, priceFixed: false }]);

    // Done: the four it needed are used, and the rest of the stock is free.
    await markJobDone(ops(), { orderId });
    expect((await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Stock after the job' } })).body).toBe('Used from Main warehouse: 4 × Helio 440 W panel');
    expect(await stockAt(store, panel)).toEqual({ onShelf: 5, held: 0, free: 5 });
    // It still costs five, all of them from stock.
    const cost = (await getJobCost(ops(), orderId))!;
    expect(cost.goods).toMatchObject([{ units: 5, writtenOff: 1, extra: 0 }]);
    expect(cost.notes).toEqual(['5 × Helio 440 W panel from stock carry no freight: no stock order of it with its freight shared out was in stock when the job was done.']);
  });

  it('lets a line keep or lower what it takes where the record shows less than nothing free', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await count(store, { [panel]: 4 });
    await need(orderId, panel, 6, 4);
    // The record shows two fewer on the shelf than the job holds, as rows from before stock was kept per warehouse can.
    await db.stockMovement.create({ data: { id: 'stk_short', equipmentId: panel, warehouseId: store, reason: 'COUNT', quantity: -2, counted: 2 } });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 2, held: 4, free: -2 });
    await need(orderId, panel, 7, 4);
    await need(orderId, panel, 7, 3);
    // Taking more still needs free stock.
    await expect(need(orderId, panel, 7, 4)).rejects.toMatchObject({ fieldErrors: { fromStock: 'Only 3 of them can be taken at Main warehouse.' } });
  });
});

const lineIds = async (purchaseOrderId: string) => (await getPurchaseOrder(ops(), purchaseOrderId)).lines.map((l) => l.id);

describe('what a job costs', () => {
  it('keeps a price without GST and a weight for each entry of the catalogue', async () => {
    await expect(updateEquipment(ops(), { equipmentId: panel, category: 'PANEL', name: 'Helio 440 W panel', isActive: true, priceCents: -1, weightGrams: 0 })).rejects.toMatchObject({ fieldErrors: { price: expect.any(String), weight: expect.any(String) } });
    // Left out, they stay as they are.
    await updateEquipment(ops(), { equipmentId: panel, category: 'PANEL', name: 'Helio 440 W panel', isActive: true });
    expect(await db.equipment.findUniqueOrThrow({ where: { id: panel } })).toMatchObject({ priceCents: 10_000, weightGrams: 20_000 });
    await updateEquipment(ops(), { equipmentId: panel, category: 'PANEL', name: 'Helio 440 W panel', isActive: true, priceCents: null, weightGrams: 21_000 });
    expect(await db.equipment.findUniqueOrThrow({ where: { id: panel } })).toMatchObject({ priceCents: null, weightGrams: 21_000 });
  });

  it('is worked out from the catalogue prices, the freight by weight and the costs entered by hand', async () => {
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 10);
    await need(a.orderId, inverter, 1);
    await addJobLine(ops(), { orderId: a.orderId, kind: 'WORK', text: 'Backup circuit', quantity: 1 });
    await addJobLine(ops(), { orderId: a.orderId, kind: 'GOODS', text: 'Bollard', quantity: 1 });
    // One order for the job, with five panels for stock on it as well. The freight is shared out by weight over all of it.
    const id = await orderFor(a.orderId);
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 5, orderId: null });
    await arrive(id, 'SITE', { freightCents: 21_500 });

    await expect(getJobCost(as(w.sam, w.clock), a.orderId)).rejects.toMatchObject({ code: 'forbidden' });
    for (const who of [w.manager, w.fin]) expect(await getJobCost(as(who, w.clock), a.orderId)).not.toBeNull();
    let cost = (await getJobCost(ops(), a.orderId))!;
    expect(cost.goods).toEqual([
      { name: 'Helio 440 W panel', category: 'PANEL', units: 10, writtenOff: 0, extra: 0, priceCents: 10_000, amountCents: 100_000, priceFixed: false },
      { name: 'Corona 6 kW inverter', category: 'INVERTER', units: 1, writtenOff: 0, extra: 0, priceCents: 100_000, amountCents: 100_000, priceFixed: false },
      { name: 'Bollard', category: 'OTHER', units: 1, writtenOff: 0, extra: 0, priceCents: null, amountCents: null, priceFixed: false },
    ]);
    // 21,500 × 200 kg ÷ 315 kg for the panels, 21,500 × 15 kg ÷ 315 kg for the inverter: 13,650.79 and
    // 1,023.81, rounded to 13,651 and 1,024 so that, with the 6,825 of the panels for stock, the shares make 21,500.
    expect(cost.freight).toEqual([{ label: 'PO PO-1', amountCents: 14_675 }]);
    expect(cost.warnings).toEqual(['Bollard is not in the catalogue, so it has no price.']);
    expect(cost.totalCents).toBe(214_675);
    expect(cost.pricesFixedAt).toBeNull();

    // Costs entered by hand, without GST: by operations only.
    for (const who of [w.manager, w.ops, w.sam]) await expect(addJobCost(as(who, w.clock), { orderId: a.orderId, kind: 'INSTALLATION', amountCents: 1 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(addJobCost(fin(), { orderId: a.orderId, kind: 'PARTY', amountCents: null })).rejects.toMatchObject({ fieldErrors: { kind: expect.any(String), amount: expect.any(String) } });
    await addJobCost(fin(), { orderId: a.orderId, kind: 'INSTALLATION', amountCents: 150_000, note: 'Electrician’s invoice' });
    const delivery = await addJobCost(fin(), { orderId: a.orderId, kind: 'DELIVERY', amountCents: 12_000 });
    expect((await getJobCost(ops(), a.orderId))!.totalCents).toBe(376_675);
    await updateJobCost(fin(), { costId: delivery.id, kind: 'DELIVERY', amountCents: 13_000, note: 'Second trip' });
    expect((await getJobCost(ops(), a.orderId))!.manual.map((m) => [m.kind, m.amountCents, m.note])).toEqual([['INSTALLATION', 150_000, 'Electrician’s invoice'], ['DELIVERY', 13_000, 'Second trip']]);
    await removeJobCost(fin(), { costId: delivery.id });
    expect((await getJobCost(ops(), a.orderId))!.totalCents).toBe(364_675);
    expect((await db.activity.findMany({ where: { orderId: a.orderId, summary: { in: ['Cost entered', 'Cost changed', 'Cost removed'] } } })).map((x) => x.opsSide)).toEqual([true, true, true, true]);
    expect(await db.auditLog.count({ where: { orderId: a.orderId, action: { in: ['ops.cost_add', 'ops.cost_change', 'ops.cost_remove'] } } })).toBe(4);

    // Units taken from stock carry what the stock of that item carried in freight on average.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 3, 3);
    cost = (await getJobCost(ops(), b.orderId))!;
    // The five for stock carried 6,825: three of them 4,095.
    expect(cost.freight).toEqual([{ label: 'From stock: 3 × Helio 440 W panel', amountCents: 4_095 }]);
    expect(cost.totalCents).toBe(34_095);
    // Installed without an installation cost: it is missing, and said so.
    await markJobDone(ops(), { orderId: b.orderId });
    expect((await getJobCost(ops(), b.orderId))!.warnings).toEqual(['No installation cost entered.']);
  });

  it('counts for a cancelled order only what went to its site or was written off; the rest goes back to stock with its freight', async () => {
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 10);
    await need(a.orderId, inverter, 1);
    const id = await orderFor(a.orderId);
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 5, orderId: null });
    const view = await getPurchaseOrder(ops(), id);
    const inverterLine = view.lines.find((l) => l.equipment.includes('inverter'))!.id;
    await arrive(id, store, { lineIds: view.lines.filter((l) => l.id !== inverterLine).map((l) => l.id), freightCents: 21_500 });
    await arrive(id, 'SITE', { lineIds: [inverterLine] });
    await recordHeldGoodsOut(ops(), { orderId: a.orderId, equipmentId: panel, warehouseId: store, quantity: 3, reason: 'SENT' });
    await recordHeldGoodsOut(ops(), { orderId: a.orderId, equipmentId: panel, warehouseId: store, quantity: 1, reason: 'LOST', note: 'Dropped' });
    await addJobCost(fin(), { orderId: a.orderId, kind: 'DELIVERY', amountCents: 12_000 });
    await cancelOrder(as(w.manager, w.clock), { orderId: a.orderId, note: 'Customer moved away.', refundStatus: 'PENDING' });

    const cost = (await getJobCost(ops(), a.orderId))!;
    expect(cost.goods).toEqual([
      { name: 'Helio 440 W panel', category: 'PANEL', units: 4, writtenOff: 1, extra: 0, priceCents: 10_000, amountCents: 40_000, priceFixed: false },
      { name: 'Corona 6 kW inverter', category: 'INVERTER', units: 1, writtenOff: 0, extra: 0, priceCents: 100_000, amountCents: 100_000, priceFixed: false },
    ]);
    // The inverter's line stays with the order, with its 1,024 of the freight. The panels' line went
    // to stock with the cancellation, with its 13,651, and the order's stock freight counts it: the
    // four that had left the warehouse for the order carry the 13,651 and the 6,825 of the five for
    // stock over fifteen panels.
    expect(cost.freight).toEqual([
      { label: 'PO PO-1', amountCents: 1_024 },
      { label: 'From stock: 4 × Helio 440 W panel', amountCents: 5_460 },
    ]);
    expect(cost.totalCents).toBe(40_000 + 100_000 + 1_024 + 5_460 + 12_000);
    expect(cost.notes).toEqual(['The order was cancelled: only the goods that went to the site or were written off are counted. The rest went back to stock.']);
    expect(cost.warnings).toEqual([]);

    // The timeline says what went back to free stock, and what had left the warehouse before.
    const body = (await db.activity.findFirstOrThrow({ where: { orderId: a.orderId, summary: 'Stock after the cancellation' } })).body;
    expect(body.split('\n')).toEqual([
      'Now free stock: 6 × Helio 440 W panel at Main warehouse',
      'Already at the site: PO PO-1: 1 × Corona 6 kW inverter, 3 × Helio 440 W panel from Main warehouse',
      'Already written off: 1 × Helio 440 W panel at Main warehouse',
    ]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 11, held: 0, free: 11 });

    // The next job takes six of them from stock, with their price and their freight: the 13,651 of
    // the panels' line and the 6,825 of the five for stock, over fifteen panels.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 6, 6);
    expect((await getJobCost(ops(), b.orderId))!).toMatchObject({ goods: [{ units: 6, amountCents: 60_000 }], freight: [{ label: 'From stock: 6 × Helio 440 W panel', amountCents: 8_190 }] });
  });

  it('says which figures are missing instead of guessing them', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 4);
    await need(orderId, battery, 1);
    const id = await orderFor(orderId);
    let cost = (await getJobCost(ops(), orderId))!;
    expect(cost.warnings).toEqual(['No price for Stratus 13.5 kWh battery in the catalogue.', 'PO PO-1: no freight entered yet.']);
    await updatePurchaseOrder(ops(), { ...po({ poNumber: 'PO-1' }), purchaseOrderId: id, freightCents: 5_000 });
    cost = (await getJobCost(ops(), orderId))!;
    expect(cost.warnings).toEqual(['No price for Stratus 13.5 kWh battery in the catalogue.', 'PO PO-1: the freight is shared out once every item on it has a weight (Stratus 13.5 kWh battery).']);
    expect(cost.totalCents).toBe(40_000);

    // From stock, with no order for stock to go by: no freight, and a note why.
    await count(store, { [inverter]: 1 });
    await need(orderId, inverter, 1, 1);
    expect((await getJobCost(ops(), orderId))!.notes).toEqual(['1 × Corona 6 kW inverter from stock carry no freight: no stock order of it with its freight shared out has come in.']);
  });

  it('keeps the prices the job had once the final payment is in', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 10);
    await need(orderId, battery, 1);
    await inTx(db, (tx) => fixJobPrices(tx, orderId));
    await updateEquipment(ops(), { equipmentId: panel, category: 'PANEL', name: 'Helio 440 W panel', isActive: true, priceCents: 12_000 });
    await updateEquipment(ops(), { equipmentId: battery, category: 'BATTERY', name: 'Stratus 13.5 kWh battery', isActive: true, priceCents: 500_000 });
    // The panel keeps its price. The battery had none then, so it takes the one entered since.
    expect((await getJobCost(ops(), orderId))!.goods.map((g) => [g.name, g.priceCents, g.priceFixed])).toEqual([
      ['Helio 440 W panel', 10_000, true],
      ['Stratus 13.5 kWh battery', 500_000, false],
    ]);
  });

  /**
   * Job A takes the five panels counted at the main warehouse. On 10 November ten panels for stock
   * come in there with 1,000 of freight, and ten are ordered for job B, which come in there too with
   * 10,000 unless `bArrives` is false. Neither job is closed yet: A's five carry the stock's 100 a
   * panel.
   */
  const besideAnotherJob = async (bArrives = true) => {
    await count(store, { [panel]: 5 });
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 5, 5);
    const forStock = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: forStock, equipmentId: panel, quantity: 10, orderId: null });
    await arrive(forStock, store, { freightCents: 1_000 });
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 10);
    const forB = await orderFor(b.orderId);
    if (bArrives) await arrive(forB, store, { freightCents: 10_000 });
    const freightOfA = async () => (await getJobCost(ops(), a.orderId))!.freight;
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
    return { a: a.orderId, b: b.orderId, forStock, forB, freightOfA };
  };
  /** The same, and A is done straight away: at noon on 10 November, in Sydney. */
  const doneBesideAnotherJob = async (bArrives = true) => {
    const jobs = await besideAnotherJob(bArrives);
    await markJobDone(ops(), { orderId: jobs.a });
    expect(await jobs.freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
    return jobs;
  };
  /** A's five go to its site, and A is cancelled: they are what it costs. */
  const sendAndCancel = async (a: string) => {
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 5, reason: 'SENT' });
    await cancelOrder(as(w.manager, w.clock), { orderId: a, note: 'Customer moved away.', refundStatus: 'PENDING' });
  };
  /**
   * The same as `besideAnotherJob`, and A's five go to its site and A is cancelled straight away: at
   * noon on 10 November, in Sydney.
   */
  const cancelledBesideAnotherJob = async () => {
    const jobs = await besideAnotherJob();
    await sendAndCancel(jobs.a);
    expect(await jobs.freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
    return jobs;
  };
  const bLine = async (b: string) => (await db.jobEquipment.findFirstOrThrow({ where: { orderId: b, equipmentId: panel } })).id;
  /** The ways goods ordered for job B become stock while B is being arranged. */
  const toStock: [string, (b: string) => Promise<void>][] = [
    ['B is cancelled', (b) => cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' })],
    ['B’s line for them is taken off its list', async (b) => removeJobLine(ops(), { orderId: b, lineId: await bLine(b) })],
    ['B’s line for them is not that entry after all', async (b) => linkJobLine(ops(), { orderId: b, lineId: await bLine(b), equipmentId: null })],
  ];

  for (const [how, makeStock] of toStock) {
    it(`keeps the stock freight of a job done at noon when what came in for another job becomes stock at six the same day: ${how}`, async () => {
      const { b, forB, freightOfA } = await doneBesideAnotherJob();
      w.clock.advanceMinutes(6 * 60);
      await makeStock(b);
      expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: forB } })).toMatchObject({ orderId: null, arrivedOn: day('2026-11-10'), stockSince: w.clock.now() });
      expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
    });

    it(`counts in the stock freight of a job done at noon what came in for another job and became stock at nine that morning: ${how}`, async () => {
      // Nine in the morning of 10 November, in Sydney.
      w.clock.current = new Date('2026-11-09T22:00:00Z');
      const { a, b, freightOfA } = await besideAnotherJob();
      await makeStock(b);
      w.clock.advanceMinutes(3 * 60);
      await markJobDone(ops(), { orderId: a });
      // A's five go by 11,000 over twenty panels.
      expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 2_750 }]);
    });

    it(`keeps the stock freight of an order cancelled at noon when what came in for another job becomes stock at six the same day: ${how}`, async () => {
      const { b, forB, freightOfA } = await cancelledBesideAnotherJob();
      w.clock.advanceMinutes(6 * 60);
      await makeStock(b);
      expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: forB } })).toMatchObject({ orderId: null, arrivedOn: day('2026-11-10'), stockSince: w.clock.now() });
      expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
    });

    it(`counts in the stock freight of an order cancelled at noon what came in for another job and became stock at nine that morning: ${how}`, async () => {
      // Nine in the morning of 10 November, in Sydney.
      w.clock.current = new Date('2026-11-09T22:00:00Z');
      const { a, b, freightOfA } = await besideAnotherJob();
      await makeStock(b);
      w.clock.advanceMinutes(3 * 60);
      await sendAndCancel(a);
      // A's five go by 11,000 over twenty panels.
      expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 2_750 }]);
    });
  }

  it('counts in the stock freight of a job still being arranged every stock line that came in, whenever it became stock', async () => {
    const { a, b, freightOfA } = await besideAnotherJob();
    w.clock.advanceDays(3);
    await cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' });
    // A's five go by all of the stock now, 11,000 over twenty panels, and keep that once A is done.
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 2_750 }]);
    w.clock.advanceMinutes(60);
    await markJobDone(ops(), { orderId: a });
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 2_750 }]);
  });

  it('keeps the stock freight of a job that is done when what came in for another job becomes stock later, because that job is cancelled', async () => {
    const { b, forStock, forB, freightOfA } = await doneBesideAnotherJob();
    w.clock.advanceDays(3);
    await cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' });
    // B's ten are stock from the moment of the cancellation, not from the day they came in.
    expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: forB } })).toMatchObject({ orderId: null, arrivedOn: day('2026-11-10'), stockSince: w.clock.now() });
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
    // A job that takes from stock now goes by all of it: 11,000 over twenty panels.
    const c = await orderAt(w, 'ACCEPTED', third);
    await need(c.orderId, panel, 2, 2);
    expect((await getJobCost(ops(), c.orderId))!.freight).toEqual([{ label: 'From stock: 2 × Helio 440 W panel', amountCents: 1_100 }]);
    // A freight from before A was done that is corrected later corrects A's figure: 2,000 over ten panels.
    await updatePurchaseOrder(ops(), { ...po({ poNumber: 'PO-1' }), purchaseOrderId: forStock, freightCents: 2_000 });
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 1_000 }]);
  });

  it('keeps the stock freight of a job that is done when what came in for another job becomes stock later, because it is taken off that job’s list', async () => {
    const { b, forB, freightOfA } = await doneBesideAnotherJob();
    w.clock.advanceDays(3);
    await removeJobLine(ops(), { orderId: b, lineId: await bLine(b) });
    expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: forB } })).toMatchObject({ orderId: null, arrivedOn: day('2026-11-10'), stockSince: w.clock.now() });
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
  });

  it('keeps the stock freight of a job that is done when what was still on order for another job becomes stock, and is then marked as arrived on the day it was done', async () => {
    const { b, forB, freightOfA } = await doneBesideAnotherJob(false);
    w.clock.advanceDays(3);
    await cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' });
    // Still on order, B's ten are stock from the moment of the cancellation all the same.
    expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: forB } })).toMatchObject({ orderId: null, arrivedOn: null, stockSince: w.clock.now() });
    // They had come in on 10 November, the day A was done.
    await markPurchaseArrived(ops(), { purchaseOrderId: forB, lineIds: await lineIds(forB), arrivedOn: day('2026-11-10'), freightCents: 10_000, places: { stock: store } });
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
  });

  it('keeps the moment goods became stock when their arrival is undone and marked again on its day, to correct the warehouse', async () => {
    const { b, forB, freightOfA } = await doneBesideAnotherJob();
    w.clock.advanceDays(3);
    await cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' });
    const cancelledAt = w.clock.now();
    // B's ten came in at the north store, not at the main warehouse.
    const [lineId] = await lineIds(forB);
    await undoPurchaseArrival(ops(), { lineId: lineId! });
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: lineId! } })).toMatchObject({ orderId: null, arrivedOn: null, arrivedPlace: null, stockSince: cancelledAt });
    await markPurchaseArrived(ops(), { purchaseOrderId: forB, lineIds: [lineId!], arrivedOn: day('2026-11-10'), freightCents: null, places: { stock: north } });
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: lineId! } })).toMatchObject({ arrivedOn: day('2026-11-10'), arrivedWarehouseId: north, stockSince: cancelledAt });
    // A was done on 10 November, before they became stock.
    expect(await freightOfA()).toEqual([{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }]);
  });

  it('leaves out of the stock freight of a job what it sends to stock itself when it is done', async () => {
    const forStock = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: forStock, equipmentId: panel, quantity: 10, orderId: null });
    await arrive(forStock, store, { freightCents: 1_000 });
    // A lists fifteen panels: five from stock, and ten ordered for it that are still on order when it is done.
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 15, 5);
    const forA = await orderFor(a.orderId);
    // The clock runs as a real one does: the ten are stock from the very moment written as the job done.
    clockRuns();
    await markJobDone(ops(), { orderId: a.orderId });
    const { jobDoneAt } = await db.order.findUniqueOrThrow({ where: { id: a.orderId }, select: { jobDoneAt: true } });
    expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: forA } })).toMatchObject({ orderId: null, stockSince: jobDoneAt });
    const freight = [{ label: 'From stock: 5 × Helio 440 W panel', amountCents: 500 }];
    expect((await getJobCost(ops(), a.orderId))!.freight).toEqual(freight);
    // The ten turn out to have come in that very day, with 10,000 of freight. They became stock as A was done: not in its figure.
    await markPurchaseArrived(ops(), { purchaseOrderId: forA, lineIds: await lineIds(forA), arrivedOn: day('2026-11-10'), freightCents: 10_000, places: { stock: store } });
    expect((await getJobCost(ops(), a.orderId))!.freight).toEqual(freight);
    // A job that takes from stock now goes by all of it: 11,000 over twenty panels.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 2, 2);
    expect((await getJobCost(ops(), b.orderId))!.freight).toEqual([{ label: 'From stock: 2 × Helio 440 W panel', amountCents: 1_100 }]);
  });

  /**
   * A lists ten panels, ordered for it with 10,000 of freight on a purchase order of their own, and
   * the quantities in `stillOnOrder` more, each on a further purchase order. The ten come in at the
   * main warehouse on 10 November and three of them go to A's site. Then A is cancelled at noon,
   * with the clock running as a real one does: what was ordered for it and did not come in on its
   * site is stock from the very moment written as the cancellation.
   */
  const cancelledWithItsOwnGoods = async (stillOnOrder: number[] = []) => {
    const a = (await orderAt(w, 'ACCEPTED')).orderId;
    await need(a, panel, 10);
    const forA = await orderFor(a);
    await arrive(forA, store, { freightCents: 10_000 });
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 3, reason: 'SENT' });
    const later: string[] = [];
    for (const quantity of stillOnOrder) {
      const id = (await createPurchaseOrder(ops(), po())).id;
      await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity, orderId: a });
      later.push(id);
    }
    clockRuns();
    await cancelOrder(as(w.manager, w.clock), { orderId: a, note: 'Customer moved away.', refundStatus: 'PENDING' });
    const { cancelledAt } = await db.order.findUniqueOrThrow({ where: { id: a }, select: { cancelledAt: true } });
    for (const id of [forA, ...later]) expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: id } })).toMatchObject({ orderId: null, stockSince: cancelledAt });
    return { a, later };
  };
  const freightOf = async (orderId: string) => (await getJobCost(ops(), orderId))!.freight;
  /** All the freight the jobs given carry. */
  const carried = (...jobs: { amountCents: number }[][]) => jobs.flat().reduce((sum, f) => sum + f.amountCents, 0);

  it('counts in the stock freight of a cancelled order what it sends to stock as it is cancelled: all the freight paid is on the jobs that had the goods', async () => {
    const { a } = await cancelledWithItsOwnGoods();
    // The three that went to A's site carry the 10,000 of its line over ten panels; no note says they carry none.
    const costA = (await getJobCost(ops(), a))!;
    expect(costA.freight).toEqual([{ label: 'From stock: 3 × Helio 440 W panel', amountCents: 3_000 }]);
    expect(costA.notes).toEqual(['The order was cancelled: only the goods that went to the site or were written off are counted. The rest went back to stock.']);
    // B takes the other seven from stock, and the rest of the 10,000 with them.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 7, 7);
    const freightOfB = await freightOf(b.orderId);
    expect(freightOfB).toEqual([{ label: 'From stock: 7 × Helio 440 W panel', amountCents: 7_000 }]);
    expect(carried(costA.freight, freightOfB)).toBe(10_000);
  });

  it('counts in the stock freight of a cancelled order what it sends to stock as it is cancelled together with the other stock', async () => {
    // Ten panels for stock came in at the main warehouse that day too, with 1,000 of freight.
    const forStock = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: forStock, equipmentId: panel, quantity: 10, orderId: null });
    await arrive(forStock, store, { freightCents: 1_000 });
    const { a } = await cancelledWithItsOwnGoods();
    // A's three go by all of it: 11,000 over twenty panels.
    const freightOfA = await freightOf(a);
    expect(freightOfA).toEqual([{ label: 'From stock: 3 × Helio 440 W panel', amountCents: 1_650 }]);
    // B takes the other seventeen from stock, and the rest of the 11,000 with them.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 17, 17);
    const freightOfB = await freightOf(b.orderId);
    expect(freightOfB).toEqual([{ label: 'From stock: 17 × Helio 440 W panel', amountCents: 9_350 }]);
    expect(carried(freightOfA, freightOfB)).toBe(11_000);
  });

  it('counts in the stock freight of a cancelled order its own line still on order then, once it is marked as arrived on or before the day it was cancelled', async () => {
    // Five more panels were ordered for A on each of two more purchase orders, still on order when it is cancelled.
    const { a, later } = await cancelledWithItsOwnGoods([5, 5]);
    const [onTheDay, dayAfter] = later as [string, string];
    expect(await freightOf(a)).toEqual([{ label: 'From stock: 3 × Helio 440 W panel', amountCents: 3_000 }]);
    // Three days later it turns out both had come in, with 1,000 of freight each: one on 10 November, the day A was
    // cancelled, the other the day after.
    w.clock.advanceDays(3);
    await markPurchaseArrived(ops(), { purchaseOrderId: onTheDay, lineIds: await lineIds(onTheDay), arrivedOn: day('2026-11-10'), freightCents: 1_000, places: { stock: store } });
    await markPurchaseArrived(ops(), { purchaseOrderId: dayAfter, lineIds: await lineIds(dayAfter), arrivedOn: day('2026-11-11'), freightCents: 1_000, places: { stock: store } });
    // A's three go by what had come in by the day it was cancelled, as any arrival entered later does: 11,000 over fifteen panels.
    expect(await freightOf(a)).toEqual([{ label: 'From stock: 3 × Helio 440 W panel', amountCents: 2_200 }]);
    // A job that takes from stock now goes by all of it: 12,000 over twenty panels.
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, panel, 2, 2);
    expect(await freightOf(b.orderId)).toEqual([{ label: 'From stock: 2 × Helio 440 W panel', amountCents: 1_200 }]);
  });

  it('says why a cancelled order’s units from stock carry no freight as of when it was cancelled, though a stock order of them came in the day after', async () => {
    // B takes three panels from the opening stock and sends them to its site; ten more are ordered for it.
    await count(store, { [panel]: 3 });
    const b = (await orderAt(w, 'ACCEPTED')).orderId;
    await need(b, panel, 13, 3);
    const forB = await orderFor(b);
    await recordHeldGoodsOut(ops(), { orderId: b, equipmentId: panel, warehouseId: store, quantity: 3, reason: 'SENT' });
    // While B is being arranged, it goes by the stock as it is now.
    expect((await getJobCost(ops(), b))!.notes).toEqual(['3 × Helio 440 W panel from stock carry no freight: no stock order of it with its freight shared out has come in.']);
    // B is cancelled on 10 November, with the ten still on order: they become stock.
    await cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' });
    const cost = {
      goods: [{ name: 'Helio 440 W panel', category: 'PANEL', units: 3, writtenOff: 0, extra: 0, priceCents: 10_000, amountCents: 30_000, priceFixed: false }],
      freight: [],
      notes: [
        'The order was cancelled: only the goods that went to the site or were written off are counted. The rest went back to stock.',
        '3 × Helio 440 W panel from stock carry no freight: no stock order of it with its freight shared out was in stock when the order was cancelled.',
      ],
    };
    expect(await getJobCost(ops(), b)).toMatchObject(cost);
    // The ten are marked as arrived on 11 November, with 10,000 of freight: the day after B was cancelled, so not in its figure.
    w.clock.advanceDays(1);
    await markPurchaseArrived(ops(), { purchaseOrderId: forB, lineIds: await lineIds(forB), arrivedOn: day('2026-11-11'), freightCents: 10_000, places: { stock: store } });
    expect(await getJobCost(ops(), b)).toMatchObject(cost);
    // A job that takes from stock now goes by them: 1,000 a panel.
    const c = await orderAt(w, 'ACCEPTED', second);
    await need(c.orderId, panel, 2, 2);
    expect(await getJobCost(ops(), c.orderId)).toMatchObject({ freight: [{ label: 'From stock: 2 × Helio 440 W panel', amountCents: 2_000 }], notes: [] });
  });

  it('says why a done job’s units from stock carry no freight as of when it was done, though goods became stock later that day', async () => {
    // A takes five panels from the opening stock. Ten are ordered for B and come in at the main
    // warehouse on 10 November, with 10,000 of freight.
    await count(store, { [panel]: 5 });
    const a = (await orderAt(w, 'ACCEPTED')).orderId;
    await need(a, panel, 5, 5);
    const b = (await orderAt(w, 'ACCEPTED', second)).orderId;
    await need(b, panel, 10);
    await arrive(await orderFor(b), store, { freightCents: 10_000 });
    // A is done at noon.
    await markJobDone(ops(), { orderId: a });
    const cost = { freight: [], notes: ['5 × Helio 440 W panel from stock carry no freight: no stock order of it with its freight shared out was in stock when the job was done.'] };
    expect(await getJobCost(ops(), a)).toMatchObject(cost);
    // B is cancelled at six the same day: its ten are stock from then on, after A was done, so not in A's figure.
    w.clock.advanceMinutes(6 * 60);
    await cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' });
    expect(await getJobCost(ops(), a)).toMatchObject(cost);
    // A job that takes from stock now goes by them: 1,000 a panel.
    const c = await orderAt(w, 'ACCEPTED', third);
    await need(c.orderId, panel, 2, 2);
    expect(await getJobCost(ops(), c.orderId)).toMatchObject({ freight: [{ label: 'From stock: 2 × Helio 440 W panel', amountCents: 2_000 }], notes: [] });
  });

  it('charges a job the stock’s freight only for what its own orders do not cover: what it took and did not need goes back with its freight', async () => {
    const forStock = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: forStock, equipmentId: panel, quantity: 10, orderId: null });
    await arrive(forStock, store, { freightCents: 1_000 });
    // J lists ten, four of them from stock. The other six are ordered for it and come in on its site.
    const j = await orderAt(w, 'ACCEPTED');
    await need(j.orderId, panel, 10, 4);
    await arrive(await orderFor(j.orderId), 'SITE', { freightCents: 6_000 });
    expect((await getJobCost(ops(), j.orderId))!.freight).toEqual([
      { label: 'PO PO-2', amountCents: 6_000 },
      { label: 'From stock: 4 × Helio 440 W panel', amountCents: 400 },
    ]);
    // It turns out to need six: its own six cover them, and the four from stock carry nothing.
    await need(j.orderId, panel, 6, 4);
    const cost = { goods: [{ name: 'Helio 440 W panel', category: 'PANEL', units: 6, writtenOff: 0, extra: 0, priceCents: 10_000, amountCents: 60_000, priceFixed: false }], freight: [{ label: 'PO PO-2', amountCents: 6_000 }], totalCents: 66_000 };
    expect(await getJobCost(ops(), j.orderId)).toMatchObject(cost);
    // Done: the four go back to free stock, and the cost stays as it was.
    await markJobDone(ops(), { orderId: j.orderId });
    expect((await db.activity.findFirstOrThrow({ where: { orderId: j.orderId, summary: 'Stock after the job' } })).body).toBe('Back in free stock at Main warehouse: 4 × Helio 440 W panel');
    expect(await getJobCost(ops(), j.orderId)).toMatchObject(cost);
    // K takes all ten free panels, with the 1,000 the stock order carried: no more than was paid.
    const k = await orderAt(w, 'ACCEPTED', second);
    await need(k.orderId, panel, 10, 10);
    expect((await getJobCost(ops(), k.orderId))!.freight).toEqual([{ label: 'From stock: 10 × Helio 440 W panel', amountCents: 1_000 }]);
  });

  it('counts the spares that went to the site, whether they came in there or were sent from a warehouse', async () => {
    /** A job that lists ten panels and has twelve ordered for it, with 12,000 of freight, come in at `at`. */
    const withSpares = async (contact: Record<string, string>, at: string) => {
      const { orderId } = await orderAt(w, 'ACCEPTED', contact);
      await need(orderId, panel, 10);
      const id = await orderFor(orderId);
      await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 2, orderId });
      await arrive(id, at, { freightCents: 12_000 });
      return { orderId, poNumber: (await getPurchaseOrder(ops(), id)).poNumber };
    };
    const onSite = await withSpares({}, 'SITE');
    const sent = await withSpares(second, store);
    await recordHeldGoodsOut(ops(), { orderId: sent.orderId, equipmentId: panel, warehouseId: store, quantity: 12, reason: 'SENT' });
    for (const job of [onSite, sent]) {
      const cost = {
        goods: [{ name: 'Helio 440 W panel', category: 'PANEL', units: 12, writtenOff: 0, extra: 2, priceCents: 10_000, amountCents: 120_000, priceFixed: false }],
        freight: [{ label: `PO ${job.poNumber}`, amountCents: 12_000 }],
        totalCents: 132_000,
      };
      expect(await getJobCost(ops(), job.orderId)).toMatchObject(cost);
      // The same once it is done: nothing of it is left at a warehouse to go back to stock.
      await markJobDone(ops(), { orderId: job.orderId });
      expect(await getJobCost(ops(), job.orderId)).toMatchObject(cost);
    }
  });
});

describe('the list of what every job costs', () => {
  it('says for each job what its own page says, whatever the others next to it share with it', async () => {
    // One order of goods for two jobs and for stock; a third job lives on the stock; a fourth is cancelled with goods at its site.
    const a = await orderAt(w, 'ACCEPTED');
    const b = await orderAt(w, 'ACCEPTED', second);
    const c = await orderAt(w, 'ACCEPTED', third);
    const d = await orderAt(w, 'ACCEPTED', { phone: '0400 999 000', email: 'fourth@example.com', address: '4 Fourth Rd' });
    await need(a.orderId, panel, 10);
    await need(a.orderId, inverter, 1);
    await need(b.orderId, panel, 6);
    const open = (await listOpenNeeds(ops())).map((n) => n.needId);
    const { id } = await createPurchaseOrder(ops(), { ...po(), needIds: open });
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 8, orderId: null });
    await arrive(id, 'SITE', { freightCents: 33_333 });
    await need(c.orderId, panel, 5, 5);
    await need(d.orderId, panel, 2, 2);
    await need(d.orderId, battery, 1);
    await recordHeldGoodsOut(ops(), { orderId: d.orderId, equipmentId: panel, warehouseId: store, quantity: 1, reason: 'SENT' });
    await addJobCost(fin(), { orderId: a.orderId, kind: 'DELIVERY', amountCents: 12_000 });
    await addJobCost(fin(), { orderId: a.orderId, kind: 'DELIVERY', amountCents: 1_000 });
    await addJobCost(fin(), { orderId: b.orderId, kind: 'INSTALLATION', amountCents: 150_000 });
    await addJobCost(fin(), { orderId: b.orderId, kind: 'OTHER', amountCents: 700 });
    await markJobDone(ops(), { orderId: c.orderId });
    await cancelOrder(as(w.manager, w.clock), { orderId: d.orderId, note: 'Customer moved away.', refundStatus: 'PENDING' });

    const lists = Object.fromEntries(await Promise.all((['OPEN', 'MISSING', 'CLOSED', 'CANCELLED'] as const).map(async (list) => [list, await listJobCosts(ops(), { list })] as const)));
    expect(lists.OPEN!.rows.map((r) => r.orderId).sort()).toEqual([a.orderId, b.orderId, c.orderId].sort());
    expect(lists.CLOSED!.rows).toEqual([]);
    // Done, and nobody has entered what the installation cost.
    expect(lists.MISSING!.rows.map((r) => r.orderId)).toEqual([c.orderId]);
    expect(await installationCostMissingCount(db)).toBe(1);
    expect(lists.CANCELLED!.rows).toMatchObject([{ orderId: d.orderId, sideState: 'CANCELLED', closedAt: expect.any(Date), goodsCents: 10_000 }]);
    for (const row of [...lists.OPEN!.rows, ...lists.CANCELLED!.rows]) {
      const own = (await getJobCost(ops(), row.orderId))!;
      expect(row.totalCents).toBe(own.totalCents);
      expect(row.warnings).toEqual(own.warnings);
      expect(row.goodsCents).toBe(own.goods.reduce((sum, g) => sum + (g.amountCents ?? 0), 0));
      expect(row.freightCents).toBe(own.freight.reduce((sum, f) => sum + f.amountCents, 0));
      expect(row.totalCents).toBe(row.goodsCents + row.freightCents + row.manualCents.DELIVERY + row.manualCents.INSTALLATION + row.manualCents.OTHER);
    }
    const of = (orderId: string) => lists.OPEN!.rows.find((r) => r.orderId === orderId)!;
    expect(of(a.orderId)).toMatchObject({ orderNo: 'NSW-0001', customerName: 'Jane Smith', address: expect.stringContaining('12 Sample St'), goodsCents: 200_000, manualCents: { DELIVERY: 13_000, INSTALLATION: 0, OTHER: 0 }, closedAt: null });
    expect(of(b.orderId)).toMatchObject({ goodsCents: 60_000, manualCents: { DELIVERY: 0, INSTALLATION: 150_000, OTHER: 700 } });
    expect(of(c.orderId)).toMatchObject({ jobDoneAt: expect.any(Date), warnings: ['No installation cost entered.'] });
    expect(of(c.orderId).freightCents).toBeGreaterThan(0);
  });

  it('holds the jobs closed in a period, by the days where the business is', async () => {
    const a = await orderAt(w, 'INSTALLED');
    const b = await orderAt(w, 'INSTALLED', second);
    const ids = async (list: JobCostList, from?: string, to?: string) => (await listJobCosts(ops(), { list, from, to })).rows.map((r) => r.orderId);
    // Half past eleven at night on 1 December in Sydney, and half an hour into the 3rd.
    w.clock.current = new Date('2026-12-01T12:30:00Z');
    await confirmFinalPayment(ops(), { orderId: a.orderId, amountCents: 810_000 });
    w.clock.current = new Date('2026-12-02T13:30:00Z');
    await confirmFinalPayment(ops(), { orderId: b.orderId, amountCents: 810_000 });
    expect(await ids('OPEN')).toEqual([]);
    expect(await ids('CLOSED')).toEqual([b.orderId, a.orderId]);
    expect(await ids('CLOSED', '2026-12-01', '2026-12-01')).toEqual([a.orderId]);
    expect(await ids('CLOSED', '2026-12-02', '2026-12-02')).toEqual([]);
    expect(await ids('CLOSED', '2026-12-03')).toEqual([b.orderId]);
    expect(await ids('CLOSED', undefined, '2026-12-02')).toEqual([a.orderId]);
  });

  it('keeps a job that is done under the ones without an installation cost until one is entered, paid or not', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const missing = async () => (await listJobCosts(fin(), { list: 'MISSING' })).rows.map((r) => r.orderId);
    expect(await missing()).toEqual([orderId]);
    await confirmFinalPayment(ops(), { orderId, amountCents: 810_000 });
    expect(await missing()).toEqual([orderId]);
    const closed = async () => (await listJobCosts(fin(), { list: 'CLOSED' })).rows.find((r) => r.orderId === orderId)!;
    expect(await closed()).toMatchObject({ manualCents: { INSTALLATION: 0 }, entered: { INSTALLATION: false } });
    // Done by our own people: nothing to pay, and that is an answer too.
    await addJobCost(fin(), { orderId, kind: 'INSTALLATION', amountCents: 0 });
    expect(await missing()).toEqual([]);
    expect(await installationCostMissingCount(db)).toBe(0);
    // The other lists know it from a job nobody has entered anything for: the amount is the same, the answer is not.
    expect(await closed()).toMatchObject({ manualCents: { INSTALLATION: 0 }, entered: { DELIVERY: false, INSTALLATION: true, OTHER: false } });
  });

  it('is for finance, operations and the managers', async () => {
    await orderAt(w, 'PUSHED');
    // An order operations has not accepted costs nothing yet, and is not in it.
    for (const who of [w.manager, w.ops, w.fin]) expect(await listJobCosts(as(who, w.clock), { list: 'OPEN' })).toEqual({ rows: [], more: false });
    await expect(listJobCosts(as(w.sam, w.clock), { list: 'OPEN' })).rejects.toMatchObject({ code: 'forbidden' });
  });
});
