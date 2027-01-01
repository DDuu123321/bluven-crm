// Ordering and deliveries: the lists operations keeps, what a job's customer bought, the purchase
// orders, what has arrived and where, the rule that nothing is booked before the goods are here,
// and the reminder to pay the supplier.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptHandoff,
  addInstallerToJob,
  addJobLine,
  addPurchaseLine,
  applyQuoteDifference,
  applyQuoteReading,
  arrivalGroup,
  createEquipment,
  createInstaller,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  changeJobLine,
  deletePurchaseOrder,
  getOperationsView,
  getOrderProgress,
  getOrderTimeline,
  getPurchaseOrder,
  inTx,
  linkJobLine,
  linkJobLineToNew,
  listEquipment,
  listJobsBeingArranged,
  listOpenNeeds,
  listOpsJobs,
  listPurchaseOrders,
  listStock,
  listSuppliers,
  markJobDone,
  markListChecked,
  markPurchaseArrived,
  markPurchasePaid,
  parseDateOnly,
  newId,
  opsWorkbench,
  orderStatuses,
  purchasingCounts,
  pushOrder,
  quoteDifferences,
  recordHeldGoodsOut,
  recordStockCount,
  removeJobLine,
  removePurchaseLine,
  returnHandoff,
  runPurchasingReminders,
  setJobEquipment,
  systemCtx,
  undoPurchaseArrival,
  updateEquipment,
  updateOpsJob,
  updatePurchaseLine,
  updatePurchaseOrder,
  updateSupplier,
  type OpsJobInput,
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
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const day = (s: string) => parseDateOnly(s)!;
const at = (iso: string) => {
  w.clock.current = new Date(iso);
};
const ops = () => as(w.ops, w.clock);
// The clock starts on 10 November 2026, around midday in Sydney.
const po = (over: Partial<PurchaseOrderInput> = {}): PurchaseOrderInput => ({ supplierId, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, ...over });
/** Lists goods on a job; what comes from stock comes from the main warehouse. */
// A person decides what these lines take from stock: what the CRM keeps by itself is in stock-kept.test.ts.
const need = (orderId: string, equipmentId: string, quantity: number, fromStock = 0) => setJobEquipment(ops(), { orderId, equipmentId, quantity, stockByHand: true, fromStock, stockWarehouseId: fromStock > 0 ? store : null });
const state = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply.state;
const lineIds = async (purchaseOrderId: string) => (await getPurchaseOrder(ops(), purchaseOrderId)).lines.map((l) => l.id);
/** Orders everything the given jobs still need, on one purchase order. */
const orderFor = async (orderIds: string[], over: Partial<PurchaseOrderInput> = {}) => {
  // What can be ticked on the purchasing page: goods not matched to the catalogue yet cannot.
  const open = (await listOpenNeeds(ops())).filter((n) => orderIds.includes(n.orderId) && !n.blocked);
  return (await createPurchaseOrder(ops(), { ...po(over), needIds: open.map((n) => n.needId) })).id;
};
/** Where each group of an order's lines came in: what is for a job at `place` (the warehouse unless said), what is for stock at the warehouse. */
const placesOf = async (purchaseOrderId: string, place?: string) =>
  Object.fromEntries((await getPurchaseOrder(ops(), purchaseOrderId)).lines.map((l) => [arrivalGroup(l.job?.orderId ?? null), l.job ? (place ?? store) : store]));
const arrive = async (purchaseOrderId: string, ids?: string[], on = '2026-11-10', place?: string) =>
  markPurchaseArrived(ops(), { purchaseOrderId, lineIds: ids ?? (await lineIds(purchaseOrderId)), arrivedOn: day(on), freightCents: null, places: await placesOf(purchaseOrderId, place) });
const booking = (orderId: string, installerId: string): OpsJobInput => ({ orderId, caStatus: 'TODO', caReference: '', stcPlatform: '', stcReference: '', installerId, installDate: day('2026-12-12'), deliveryMode: '', deliveryEta: null });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel' })).id;
  inverter = (await createEquipment(ops(), { category: 'INVERTER', name: 'Corona 6 kW inverter' })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13.5 kWh battery' })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
});

describe('the lists operations keeps for ordering', () => {
  it('has the suppliers, each with the days it gives to pay', async () => {
    for (const who of [w.sam, w.manager, w.fin]) await expect(createSupplier(as(who, w.clock), { name: 'Elsewhere', termsDays: 7 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createSupplier(ops(), { name: '  ', termsDays: 30 })).rejects.toMatchObject({ fieldErrors: { name: expect.any(String) } });
    await expect(createSupplier(ops(), { name: 'Elsewhere', termsDays: 400 })).rejects.toMatchObject({ fieldErrors: { termsDays: expect.any(String) } });
    await expect(createSupplier(ops(), { name: 'Elsewhere', termsDays: 7.5 })).rejects.toMatchObject({ fieldErrors: { termsDays: expect.any(String) } });
    await expect(createSupplier(ops(), { name: 'southern  supply', termsDays: 7 })).rejects.toMatchObject({ fieldErrors: { name: 'Already on the list.' } });
    const harbour = await createSupplier(ops(), { name: ' Harbour  Wholesale ', termsDays: 0, contact: 'orders@harbour.example' });
    expect(await listSuppliers(db)).toEqual([
      { id: harbour.id, name: 'Harbour Wholesale', termsDays: 0, contact: 'orders@harbour.example', isActive: true, purchaseOrders: 0 },
      { id: supplierId, name: 'Southern Supply', termsDays: 30, contact: '', isActive: true, purchaseOrders: 0 },
    ]);

    // Switched off: no longer a choice for a new order. The orders that have it keep it and can still be corrected.
    const id = (await createPurchaseOrder(ops(), po())).id;
    await expect(updateSupplier(as(w.sam, w.clock), { supplierId, name: 'Southern Supply', termsDays: 30, isActive: false })).rejects.toMatchObject({ code: 'forbidden' });
    await updateSupplier(ops(), { supplierId, name: 'Southern Supply', termsDays: 14, isActive: false });
    expect((await listSuppliers(db)).map((s) => s.name)).toEqual(['Harbour Wholesale']);
    expect((await listSuppliers(db, { all: true })).find((s) => s.id === supplierId)).toMatchObject({ isActive: false, termsDays: 14, purchaseOrders: 1 });
    await expect(createPurchaseOrder(ops(), po({ poNumber: 'PO-2' }))).rejects.toMatchObject({ fieldErrors: { supplierId: expect.any(String) } });
    // The days changed for the orders to come. The one already entered keeps the day it was given, also when it is corrected.
    expect((await getPurchaseOrder(ops(), id)).payBy).toEqual(day('2026-12-10'));
    await updatePurchaseOrder(ops(), { ...po({ quoteNumber: 'SQ-1b', payBy: day('2026-12-10') }), purchaseOrderId: id, freightCents: null });
    expect(await getPurchaseOrder(ops(), id)).toMatchObject({ quoteNumber: 'SQ-1b', payBy: day('2026-12-10') });
    await expect(createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).rejects.toMatchObject({ fieldErrors: { name: expect.stringContaining('switched off') } });
    expect(await db.auditLog.count({ where: { action: { in: ['supplier.create', 'supplier.update'] } } })).toBe(3);
  });

  it('has the equipment by its exact model, panels first', async () => {
    await expect(createEquipment(as(w.sam, w.clock), { category: 'PANEL', name: 'Other panel' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createEquipment(ops(), { category: 'CABLE', name: 'Other panel' })).rejects.toMatchObject({ fieldErrors: { category: expect.any(String) } });
    await expect(createEquipment(ops(), { category: 'PANEL', name: '' })).rejects.toMatchObject({ fieldErrors: { name: expect.any(String) } });
    await expect(createEquipment(ops(), { category: 'OTHER', name: 'helio 440 w PANEL' })).rejects.toMatchObject({ fieldErrors: { name: 'Already in the catalogue.' } });
    const another = await createEquipment(ops(), { category: 'PANEL', name: 'Aurora 415 W panel' });
    expect((await listEquipment(db)).map((e) => [e.category, e.name])).toEqual([
      ['PANEL', 'Aurora 415 W panel'],
      ['PANEL', 'Helio 440 W panel'],
      ['INVERTER', 'Corona 6 kW inverter'],
      ['BATTERY', 'Stratus 13.5 kWh battery'],
    ]);

    // What is switched off stays on the jobs that have it, and cannot be put on another.
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, another.id, 15);
    await updateEquipment(ops(), { equipmentId: another.id, category: 'PANEL', name: 'Aurora 415 W panel', isActive: false });
    expect((await listEquipment(db)).map((e) => e.name)).not.toContain('Aurora 415 W panel');
    expect((await listEquipment(db, { all: true })).find((e) => e.id === another.id)).toMatchObject({ isActive: false, jobs: 1 });
    await need(orderId, another.id, 16);
    const other = await orderAt(w, 'ACCEPTED', second);
    await expect(need(other.orderId, another.id, 15)).rejects.toMatchObject({ fieldErrors: { equipmentId: expect.any(String) } });
  });

  it('has how large a panel and a battery are, which nobody has to enter', async () => {
    const sizes = async (id: string) => {
      const { watts, usableWh, nominalWh } = (await listEquipment(db, { all: true })).find((e) => e.id === id)!;
      return { watts, usableWh, nominalWh };
    };
    const none = { watts: null, usableWh: null, nominalWh: null };
    expect(await sizes(panel)).toEqual(none);
    const helio = { equipmentId: panel, category: 'PANEL', name: 'Helio 440 W panel', isActive: true };
    const stratus = { equipmentId: battery, category: 'BATTERY', name: 'Stratus 13.5 kWh battery', isActive: true };

    // A panel is rated in whole watts; a battery has what it can give and what its label says, which is never less.
    for (const watts of [0, 440.5, 2001]) await expect(updateEquipment(ops(), { ...helio, watts })).rejects.toMatchObject({ fieldErrors: { watts: expect.stringContaining('from 1 to 2,000') } });
    for (const usableWh of [99, 12_800.5, 1_000_001]) await expect(updateEquipment(ops(), { ...stratus, usableWh })).rejects.toMatchObject({ fieldErrors: { usable: expect.stringContaining('from 0.1 to 1,000') } });
    await expect(updateEquipment(ops(), { ...stratus, usableWh: 12_800, nominalWh: 50 })).rejects.toMatchObject({ fieldErrors: { nominal: expect.stringContaining('from 0.1 to 1,000') } });
    await expect(updateEquipment(ops(), { ...stratus, usableWh: 12_800, nominalWh: 12_000 })).rejects.toMatchObject({ fieldErrors: { nominal: 'The size on the label cannot be smaller than the usable size.' } });
    await updateEquipment(ops(), { ...helio, watts: 440 });
    await updateEquipment(ops(), { ...stratus, usableWh: 12_800, nominalWh: 13_500 });
    expect(await sizes(panel)).toEqual({ ...none, watts: 440 });
    expect(await sizes(battery)).toEqual({ watts: null, usableWh: 12_800, nominalWh: 13_500 });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'equipment.update', entityId: battery } })).toMatchObject({ before: { usableWh: null, nominalWh: null }, after: { usableWh: 12_800, nominalWh: 13_500 } });

    // A size that is not said stays, one that is said to be unknown goes, and what is saved as it was is no change.
    await updateEquipment(ops(), { ...helio, priceCents: 14_500 });
    await updateEquipment(ops(), { ...stratus, nominalWh: null });
    expect(await sizes(panel)).toEqual({ ...none, watts: 440 });
    expect(await sizes(battery)).toEqual({ ...none, usableWh: 12_800 });
    const changes = await db.auditLog.count({ where: { action: 'equipment.update' } });
    await updateEquipment(ops(), { ...helio, watts: 440, priceCents: 14_500 });
    expect(await db.auditLog.count({ where: { action: 'equipment.update' } })).toBe(changes);

    // A size belongs to its kind: what turns out to be something else loses it, and a new entry has only its own.
    await updateEquipment(ops(), { ...helio, category: 'OTHER', usableWh: 5000 });
    expect(await sizes(panel)).toEqual(none);
    const added = await createEquipment(ops(), { category: 'BATTERY', name: 'Nimbus battery', watts: 440, usableWh: 9_500 });
    expect(await sizes(added.id)).toEqual({ ...none, usableWh: 9_500 });
    await expect(createEquipment(ops(), { category: 'PANEL', name: 'Vega panel', watts: 3000 })).rejects.toMatchObject({ fieldErrors: { watts: expect.any(String) } });
    // A label without a usable size is kept: the usable size may follow.
    expect(await sizes((await createEquipment(ops(), { category: 'BATTERY', name: 'Cumulus battery', nominalWh: 10_000 })).id)).toEqual({ ...none, nominalWh: 10_000 });
  });
});

describe('what a job needs', () => {
  it('is listed by operations while the job is being arranged, and says how the job stands', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    expect(await state(orderId)).toBe('UNLISTED');
    await expect(setJobEquipment(as(w.sam, w.clock), { orderId, equipmentId: panel, quantity: 15, fromStock: 0 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setJobEquipment(as(w.manager, w.clock), { orderId, equipmentId: panel, quantity: 15, fromStock: 0 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(need(orderId, panel, 0)).rejects.toMatchObject({ fieldErrors: { quantity: expect.any(String) } });
    await expect(need(orderId, panel, 15, 16)).rejects.toMatchObject({ fieldErrors: { fromStock: 'No more can come from stock and another way than the job needs.' } });
    await expect(need(orderId, 'eqp_nothing', 15)).rejects.toMatchObject({ fieldErrors: { equipmentId: expect.any(String) } });

    // Taking from stock needs a warehouse, and the units have to be free there.
    await expect(setJobEquipment(ops(), { orderId, equipmentId: inverter, quantity: 1, stockByHand: true, fromStock: 1 })).rejects.toMatchObject({ fieldErrors: { stockWarehouseId: expect.any(String) } });
    await expect(need(orderId, inverter, 1, 1)).rejects.toMatchObject({ fieldErrors: { fromStock: 'None are free at Main warehouse.' } });
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: inverter, counted: 2 }, { equipmentId: panel, counted: 20 }] });

    await need(orderId, panel, 15);
    await need(orderId, inverter, 1, 1);
    let view = (await getOperationsView(ops(), orderId))!;
    expect(view.supply).toMatchObject({
      tracked: true,
      state: 'TO_ORDER',
      lines: [
        { kind: 'GOODS', name: 'Helio 440 W panel', quantity: 15, missing: 15, awaited: 0, source: 'MANUAL' },
        { kind: 'GOODS', name: 'Corona 6 kW inverter', quantity: 1, fromStock: 1, stockWarehouse: 'Main warehouse', missing: 0 },
      ],
    });
    expect(view.items.find((i) => i.key === 'purchase')).toEqual({ key: 'purchase', label: 'Goods', done: false, detail: '1 of 2 still missing' });
    // The same line again changes the numbers, and the same numbers again say nothing.
    await need(orderId, panel, 16, 4);
    const entries = await db.activity.count({ where: { orderId } });
    await need(orderId, panel, 16, 4);
    expect(await db.activity.count({ where: { orderId } })).toBe(entries);
    expect((await listOpenNeeds(ops())).map((n) => [n.orderNo.length > 0, n.equipment, n.missing])).toEqual([[true, 'Helio 440 W panel', 12]]);

    // Everything from the shelf: the goods are here without an order. Only what is free can be taken.
    await expect(need(orderId, panel, 21, 21)).rejects.toMatchObject({ fieldErrors: { fromStock: 'Only 20 of them can be taken at Main warehouse.' } });
    await need(orderId, panel, 16, 16);
    view = (await getOperationsView(ops(), orderId))!;
    expect(view).toMatchObject({ waitsForGoods: false, supply: { state: 'ARRIVED' } });
    expect(view.items.find((i) => i.key === 'purchase')).toMatchObject({ done: true, detail: 'In the warehouse, kept for this job' });
    expect(await db.notification.count({ where: { userId: w.ops.id, type: 'ops.goods_arrived' } })).toBe(1);
    expect((await db.notification.findFirstOrThrow({ where: { type: 'ops.goods_arrived' } })).title).toContain('ready to book');

    // It is operations' side of the order: the managers read it, the salesperson does not.
    const lines = async (who: typeof w.sam) => (await getOrderTimeline(as(who, w.clock), orderId)).filter((a) => a.body.includes('Goods:')).length;
    expect(await lines(w.manager)).toBe(4);
    expect(await lines(w.sam)).toBe(0);
    expect(await db.auditLog.count({ where: { orderId, action: { in: ['ops.line_add', 'ops.line_change'] } } })).toBe(4);

    // Once the job is installed the list is closed.
    await markJobDone(ops(), { orderId });
    await expect(need(orderId, battery, 1)).rejects.toMatchObject({ code: 'conflict' });
    await expect(removeJobLine(ops(), { orderId, lineId: view.supply.lines[0]!.id })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('can lose a line again, and what was ordered for it comes in for stock', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 15);
    await need(orderId, battery, 1);
    const id = await orderFor([orderId]);
    expect(await state(orderId)).toBe('ORDERED');
    const batteryNeed = (await getOperationsView(ops(), orderId))!.supply.lines.find((n) => n.equipmentId === battery)!;
    await expect(removeJobLine(as(w.sam, w.clock), { orderId, lineId: batteryNeed.id })).rejects.toMatchObject({ code: 'forbidden' });
    await removeJobLine(ops(), { orderId, lineId: batteryNeed.id });
    expect((await getOperationsView(ops(), orderId))!.supply.lines.map((n) => n.name)).toEqual(['Helio 440 W panel']);
    // The supplier is still sending the battery. It is no longer this job's.
    expect((await getPurchaseOrder(ops(), id)).lines.map((l) => [l.equipment, l.job?.orderId ?? 'stock'])).toEqual([['Helio 440 W panel', orderId], ['Stratus 13.5 kWh battery', 'stock']]);
    expect((await db.activity.findFirstOrThrow({ where: { orderId }, orderBy: { id: 'desc' } })).body).toContain('now comes in for stock');
  });
});

describe('a purchase order', () => {
  it('is entered once it is placed, with its number, the number of the quote and the day of the order', async () => {
    await expect(createPurchaseOrder(as(w.sam, w.clock), po())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createPurchaseOrder(as(w.fin, w.clock), po())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(createPurchaseOrder(ops(), po({ poNumber: ' ', quoteNumber: '', orderedOn: null, supplierId: '' }))).rejects.toMatchObject({
      fieldErrors: { poNumber: expect.any(String), quoteNumber: expect.any(String), orderedOn: expect.any(String), supplierId: expect.any(String) },
    });
    await expect(createPurchaseOrder(ops(), po({ orderedOn: day('2026-11-11') }))).rejects.toMatchObject({ fieldErrors: { orderedOn: expect.stringContaining('still to come') } });
    await expect(createPurchaseOrder(ops(), po({ payBy: day('2026-11-09') }))).rejects.toMatchObject({ fieldErrors: { payBy: expect.any(String) } });

    // The day the supplier is to be paid: the day of the order and the supplier's days, unless it is given.
    const first = await createPurchaseOrder(ops(), po({ orderedOn: day('2026-11-02') }));
    expect(await getPurchaseOrder(ops(), first.id)).toMatchObject({ poNumber: 'PO-1', quoteNumber: 'SQ-1', supplier: 'Southern Supply', orderedOn: day('2026-11-02'), payBy: day('2026-12-02'), paidOn: null, payment: 'OPEN', lines: [], enteredBy: 'Olly Ops', canDelete: true });
    const second = await createPurchaseOrder(ops(), po({ poNumber: 'PO-2', payBy: day('2026-11-20') }));
    expect((await getPurchaseOrder(ops(), second.id)).payBy).toEqual(day('2026-11-20'));
    await expect(createPurchaseOrder(ops(), po({ poNumber: 'po-1' }))).rejects.toMatchObject({ fieldErrors: { poNumber: expect.stringContaining('already been entered') } });

    // Correcting it: the particulars, and the freight. Left empty again, the day follows the supplier's days once more.
    await expect(updatePurchaseOrder(as(w.manager, w.clock), { ...po(), purchaseOrderId: first.id, freightCents: null })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updatePurchaseOrder(ops(), { ...po({ poNumber: 'PO-2' }), purchaseOrderId: first.id, freightCents: null })).rejects.toMatchObject({ fieldErrors: { poNumber: expect.any(String) } });
    await expect(updatePurchaseOrder(ops(), { ...po(), purchaseOrderId: first.id, freightCents: -5 })).rejects.toMatchObject({ fieldErrors: { freight: expect.any(String) } });
    await updatePurchaseOrder(ops(), { ...po({ poNumber: 'PO-1A', orderedOn: day('2026-11-03'), note: 'Split delivery agreed.' }), purchaseOrderId: first.id, freightCents: 15_000 });
    expect(await getPurchaseOrder(ops(), first.id)).toMatchObject({ poNumber: 'PO-1A', orderedOn: day('2026-11-03'), payBy: day('2026-12-03'), freightCents: 15_000, note: 'Split delivery agreed.' });
    expect(await db.auditLog.count({ where: { entityType: 'PurchaseOrder', entityId: first.id } })).toBe(2);
  });

  it('does not wait for ever for a day the supplier never named', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 12);
    await markListChecked(ops(), { orderId });
    // Ordered on Tuesday 10 November without a day: the supplier has three working days to name one.
    const id = await orderFor([orderId]);
    const status = async () => (await orderStatuses(db, [orderId], w.clock.now())).get(orderId)!;
    const goods = async () => (await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'purchase');
    at('2026-11-13T01:00:00Z');
    expect(await status()).toMatchObject({ key: 'TO_WAREHOUSE', label: 'On the way to the warehouse', detail: 'No day from the supplier yet', late: false });
    expect(await goods()).toMatchObject({ state: 'WAITING', title: 'The goods' });
    // The weekend does not count against them; on Monday somebody asks.
    at('2026-11-16T01:00:00Z');
    expect(await status()).toMatchObject({ key: 'TO_WAREHOUSE', holder: 'OPERATIONS', detail: 'Ordered on 10 Nov 2026, no day from the supplier yet', late: true, overdue: 'The supplier has named no day for goods that are on order' });
    expect(await goods()).toEqual({ key: 'purchase', state: 'URGENT', title: 'Ask the supplier when the goods come', detail: 'Ordered on 10 Nov 2026, and the supplier has named no day. Enter it on the purchase order.' });
    const bench = await opsWorkbench(ops());
    expect(bench.todo.map((r) => r.orderId)).toEqual([orderId]);
    expect(bench.todo[0]!.actions[0]).toMatchObject({ key: 'purchase', urgent: true });
    // The salesperson reads that the goods are late, and nothing of who supplies them.
    const progress = await getOrderProgress(as(w.sam, w.clock), orderId);
    expect(progress.status).toMatchObject({ late: true, detail: 'Ordered on 10 Nov 2026, no day from the supplier yet' });
    expect(progress.job!.tracks.find((tr) => tr.key === 'goods')).toEqual({ key: 'goods', light: 'LATE' });
    expect(JSON.stringify(progress)).not.toMatch(/Southern Supply|PO-1|SQ-1/);
    // With the day on the order the job waits again, until that day.
    await updatePurchaseOrder(ops(), { ...po({ expectedOn: day('2026-11-20') }), purchaseOrderId: id, freightCents: null });
    expect(await status()).toMatchObject({ detail: 'Expected 20 Nov 2026', late: false });
    expect(await goods()).toMatchObject({ state: 'WAITING' });
  });

  it('says when its goods are expected, to the job that waits for them and to whoever sold it', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 12);
    await markListChecked(ops(), { orderId });
    // The supplier cannot bring them before they were ordered.
    await expect(orderFor([orderId], { expectedOn: day('2026-11-09') })).rejects.toMatchObject({ fieldErrors: { expectedOn: 'The goods cannot be expected before they were ordered.' } });
    const id = await orderFor([orderId]);
    const status = async () => (await orderStatuses(db, [orderId], w.clock.now())).get(orderId)!;
    expect(await status()).toMatchObject({ key: 'TO_WAREHOUSE', holder: 'SUPPLIER', detail: 'No day from the supplier yet', late: false });
    expect((await getPurchaseOrder(ops(), id)).expectedOn).toBeNull();

    // The day the supplier gives goes on the order afterwards, and is read on the job.
    await updatePurchaseOrder(ops(), { ...po({ expectedOn: day('2026-11-24') }), purchaseOrderId: id, freightCents: null });
    expect(await getPurchaseOrder(ops(), id)).toMatchObject({ expectedOn: day('2026-11-24') });
    expect((await listPurchaseOrders(ops(), 'OPEN'))[0]).toMatchObject({ poNumber: 'PO-1', expectedOn: day('2026-11-24') });
    expect((await getOperationsView(ops(), orderId))!.supply.purchaseOrders[0]).toMatchObject({ poNumber: 'PO-1', expectedOn: day('2026-11-24') });
    expect(await status()).toMatchObject({ key: 'TO_WAREHOUSE', detail: 'Expected 24 Nov 2026', late: false });
    // The salesperson reads the same, and nothing of who supplies it or what it costs.
    const progress = await getOrderProgress(as(w.sam, w.clock), orderId);
    expect(progress.status).toMatchObject({ key: 'TO_WAREHOUSE', detail: 'Expected 24 Nov 2026' });
    expect(progress.job).toMatchObject({ goodsExpectedOn: day('2026-11-24'), goods: [{ name: 'Helio 440 W panel', quantity: 12, state: 'ON_ORDER' }] });
    expect(JSON.stringify(progress)).not.toMatch(/Southern Supply|PO-1|SQ-1/);

    // A correction that says nothing about the day leaves it; the day after it has passed, the job is late.
    await updatePurchaseOrder(ops(), { supplierId, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, note: 'Rang the supplier.', purchaseOrderId: id, freightCents: null });
    expect((await getPurchaseOrder(ops(), id)).expectedOn).toEqual(day('2026-11-24'));
    at('2026-11-25T01:00:00Z');
    expect(await status()).toMatchObject({ key: 'TO_WAREHOUSE', late: true, overdue: 'The goods are past the day they were expected' });
    // Operations is to ask the supplier, before anything else on the job.
    expect((await getOperationsView(ops(), orderId))!.todo[0]).toEqual({ key: 'purchase', state: 'URGENT', title: 'Ask the supplier where the goods are', detail: 'Expected 24 Nov 2026. Enter the new day on the purchase order.' });
    // The new day the supplier gives puts the job back among the ones that wait.
    await updatePurchaseOrder(ops(), { ...po({ expectedOn: day('2026-12-01') }), purchaseOrderId: id, freightCents: null });
    expect(await status()).toMatchObject({ detail: 'Expected 1 Dec 2026', late: false });
    expect((await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'purchase')).toMatchObject({ state: 'WAITING', title: 'The goods' });
    await updatePurchaseOrder(ops(), { ...po({ expectedOn: day('2026-11-24') }), purchaseOrderId: id, freightCents: null });
    // Once they are here, nothing is expected any more.
    await arrive(id, undefined, '2026-11-25');
    expect((await getOrderProgress(as(w.sam, w.clock), orderId)).job).toMatchObject({ goodsExpectedOn: null, goods: [{ state: 'HERE' }] });
    expect(await status()).toMatchObject({ key: 'TO_CUSTOMER', detail: 'In the warehouse, delivery not arranged yet' });
    // Taken off again, the day is unknown again.
    await updatePurchaseOrder(ops(), { ...po({ expectedOn: null }), purchaseOrderId: id, freightCents: null });
    expect((await getPurchaseOrder(ops(), id)).expectedOn).toBeNull();
  });

  it('covers what the ticked jobs still need: one customer, or a batch of them', async () => {
    const a = await orderAt(w, 'ACCEPTED');
    const b = await orderAt(w, 'ACCEPTED', second);
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 5 }, { equipmentId: inverter, counted: 1 }] });
    await need(a.orderId, panel, 15, 5);
    await need(a.orderId, inverter, 1, 1);
    await need(b.orderId, panel, 20);
    await need(b.orderId, battery, 1);
    expect((await listJobsBeingArranged(ops())).map((j) => j.orderId)).toEqual([a.orderId, b.orderId]);
    const open = await listOpenNeeds(ops());
    expect(open.map((n) => [n.orderId, n.equipment, n.missing])).toEqual([[a.orderId, 'Helio 440 W panel', 10], [b.orderId, 'Helio 440 W panel', 20], [b.orderId, 'Stratus 13.5 kWh battery', 1]]);
    expect(await purchasingCounts(ops())).toEqual({ jobsToOrder: 2, awaitingGoods: 0, unpaid: 0 });
    await expect(listOpenNeeds(as(w.sam, w.clock))).rejects.toMatchObject({ code: 'forbidden' });

    // One order for the panels of both jobs. Only what is missing goes on it: the five from the shelf do not.
    const batch = await createPurchaseOrder(ops(), { ...po(), needIds: open.filter((n) => n.equipmentId === panel).map((n) => n.needId) });
    expect((await getPurchaseOrder(ops(), batch.id)).lines.map((l) => [l.job?.orderId, l.equipment, l.quantity])).toEqual([[a.orderId, 'Helio 440 W panel', 10], [b.orderId, 'Helio 440 W panel', 20]]);
    expect(await state(a.orderId)).toBe('ORDERED');
    expect(await state(b.orderId)).toBe('TO_ORDER');
    expect((await listOpenNeeds(ops())).map((n) => n.equipment)).toEqual(['Stratus 13.5 kWh battery']);
    expect(await purchasingCounts(ops())).toEqual({ jobsToOrder: 1, awaitingGoods: 1, unpaid: 1 });
    expect((await listPurchaseOrders(ops(), 'OPEN'))[0]).toMatchObject({ poNumber: 'PO-1', supplier: 'Southern Supply', units: 30, unitsArrived: 0, forStock: false, payment: 'OPEN' });
    expect((await listPurchaseOrders(ops(), 'OPEN'))[0]!.jobs).toHaveLength(2);
    // Both jobs say so on their own timeline, on operations' side.
    for (const orderId of [a.orderId, b.orderId]) {
      expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Equipment ordered' } })).toMatchObject({ opsSide: true, body: expect.stringContaining('PO PO-1 from Southern Supply') });
    }
    // A page drawn before that order still shows the panels. Ticking them again is refused, by name: what is ticked is
    // what was ordered from the supplier, so nothing is left out without a word, and nothing is ordered twice.
    await expect(createPurchaseOrder(ops(), { ...po({ poNumber: 'PO-2' }), needIds: open.map((n) => n.needId) })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('nothing of Helio 440 W panel is left to order') });
    expect(await db.purchaseOrder.count()).toBe(1);
    // So is a line whose number changed since the page was drawn: the page said two batteries, the list says one.
    const stillOpen = (await listOpenNeeds(ops())).filter((n) => n.orderId === b.orderId);
    await expect(createPurchaseOrder(ops(), { ...po({ poNumber: 'PO-2' }), needIds: stillOpen.map((n) => n.needId), expected: { [stillOpen[0]!.needId]: 2 } })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('1 of Stratus 13.5 kWh battery are left to order now, not 2') });
    const again = await createPurchaseOrder(ops(), { ...po({ poNumber: 'PO-2' }), needIds: stillOpen.map((n) => n.needId), expected: { [stillOpen[0]!.needId]: 1 } });
    expect((await getPurchaseOrder(ops(), again.id)).lines.map((l) => [l.equipment, l.quantity])).toEqual([['Stratus 13.5 kWh battery', 1]]);
    expect(await state(b.orderId)).toBe('ORDERED');
  });

  it('takes more lines: for stock, or for a job that has the equipment on its list', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const waiting = await orderAt(w, 'PUSHED', second);
    await need(orderId, panel, 15);
    const id = (await createPurchaseOrder(ops(), po())).id;
    await expect(addPurchaseLine(as(w.sam, w.clock), { purchaseOrderId: id, equipmentId: panel, quantity: 5, orderId: null })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: '', quantity: 0, orderId: null })).rejects.toMatchObject({ fieldErrors: { equipmentId: expect.any(String), quantity: expect.any(String) } });
    await expect(addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 5, orderId: waiting.orderId })).rejects.toMatchObject({ fieldErrors: { orderId: expect.stringContaining('being arranged') } });
    await expect(addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: battery, quantity: 1, orderId })).rejects.toMatchObject({ fieldErrors: { orderId: expect.stringContaining('does not have this on its list') } });

    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 10, orderId });
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: battery, quantity: 2, orderId: null });
    expect(await state(orderId)).toBe('TO_ORDER');
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 5, orderId });
    expect(await state(orderId)).toBe('ORDERED');
    const view = await getPurchaseOrder(ops(), id);
    expect(view.lines.map((l) => [l.equipment, l.quantity, l.job?.orderId ?? 'stock'])).toEqual([['Helio 440 W panel', 10, orderId], ['Stratus 13.5 kWh battery', 2, 'stock'], ['Helio 440 W panel', 5, orderId]]);
    expect((await listPurchaseOrders(ops(), 'OPEN'))[0]).toMatchObject({ units: 17, forStock: true });
    // The job shows the orders that have something for it, with its own lines only.
    expect((await getOperationsView(ops(), orderId))!.supply.purchaseOrders).toMatchObject([{ id, poNumber: 'PO-1', supplier: 'Southern Supply', lines: [{ quantity: 10 }, { quantity: 5 }] }]);

    // A line comes off again as long as it has not arrived. The job is back to waiting for an order.
    await removePurchaseLine(ops(), { lineId: view.lines[2]!.id });
    expect(await state(orderId)).toBe('TO_ORDER');
    await arrive(id, [view.lines[0]!.id]);
    await expect(removePurchaseLine(ops(), { lineId: view.lines[0]!.id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('not arrived first') });
  });

  it('is not said to have been placed after its goods arrived, or after it was paid', async () => {
    const id = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 4, orderId: null });
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: battery, quantity: 1, orderId: null });
    const [panels, batteries] = (await getPurchaseOrder(ops(), id)).lines;
    const placedOn = (on: string) => updatePurchaseOrder(ops(), { ...po({ orderedOn: day(on) }), purchaseOrderId: id, freightCents: null });
    at('2026-11-20T01:00:00Z');
    // Nothing has come and nothing is paid: the day is free, up to today.
    await placedOn('2026-11-11');
    await arrive(id, [batteries!.id], '2026-11-16');
    await arrive(id, [panels!.id], '2026-11-13');
    await markPurchasePaid(ops(), { purchaseOrderId: id, paidOn: day('2026-11-12') });

    // The first goods came on the 13th, and the money went out on the 12th.
    await expect(placedOn('2026-11-14')).rejects.toMatchObject({ fieldErrors: { orderedOn: 'Goods of this order arrived on 13 Nov 2026. It cannot have been placed after that.' } });
    await expect(placedOn('2026-11-13')).rejects.toMatchObject({ fieldErrors: { orderedOn: 'This order was paid on 12 Nov 2026. It cannot have been placed after that.' } });
    expect((await getPurchaseOrder(ops(), id)).orderedOn).toEqual(day('2026-11-11'));
    await placedOn('2026-11-12');
    expect((await getPurchaseOrder(ops(), id)).orderedOn).toEqual(day('2026-11-12'));
  });

  it('lets the number of a line be corrected while the goods have not arrived', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 15);
    const id = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 10, orderId });
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: battery, quantity: 2, orderId: null });
    const [forJob, forStock] = (await getPurchaseOrder(ops(), id)).lines;
    expect(await state(orderId)).toBe('TO_ORDER');
    await expect(updatePurchaseLine(as(w.sam, w.clock), { lineId: forJob!.id, quantity: 15 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updatePurchaseLine(ops(), { lineId: forJob!.id, quantity: 0 })).rejects.toMatchObject({ fieldErrors: { quantity: expect.any(String) } });
    await expect(updatePurchaseLine(ops(), { lineId: forJob!.id, quantity: 1.5 })).rejects.toMatchObject({ fieldErrors: { quantity: expect.any(String) } });
    await expect(updatePurchaseLine(ops(), { lineId: 'pol_nothing', quantity: 3 })).rejects.toMatchObject({ code: 'not_found' });
    expect(await db.auditLog.count({ where: { action: 'purchase.line_update' } })).toBe(0);

    // Ten was a slip of the finger: fifteen were ordered. From that moment the job has all it needs on order.
    await updatePurchaseLine(ops(), { lineId: forJob!.id, quantity: 15 });
    expect((await getPurchaseOrder(ops(), id)).lines.map((l) => [l.equipment, l.quantity])).toEqual([['Helio 440 W panel', 15], ['Stratus 13.5 kWh battery', 2]]);
    expect(await state(orderId)).toBe('ORDERED');
    expect(await listOpenNeeds(ops())).toEqual([]);
    expect((await getOperationsView(ops(), orderId))!.supply.purchaseOrders).toMatchObject([{ poNumber: 'PO-1', lines: [{ quantity: 15 }] }]);
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Operations updated the job', body: { contains: 'Changed on PO' } } })).toMatchObject({ opsSide: true, body: expect.stringContaining('Changed on PO PO-1: 10 × Helio 440 W panel to 15') });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'purchase.line_update' } })).toMatchObject({ orderId, entityId: id, summary: 'Purchase order PO-1: changed 10 × Helio 440 W panel to 15', before: { quantity: 10 }, after: { quantity: 15 } });
    // The same number again writes nothing.
    await updatePurchaseLine(ops(), { lineId: forJob!.id, quantity: 15 });
    expect(await db.auditLog.count({ where: { action: 'purchase.line_update' } })).toBe(1);

    // The supplier can send twelve only: the job waits for three again, and they are to order.
    await updatePurchaseLine(ops(), { lineId: forJob!.id, quantity: 12 });
    expect(await state(orderId)).toBe('TO_ORDER');
    expect((await listOpenNeeds(ops())).map((n) => [n.equipment, n.missing])).toEqual([['Helio 440 W panel', 3]]);

    // A line for stock is corrected the same way, and no job hears of it.
    const said = await db.activity.count({ where: { orderId } });
    await updatePurchaseLine(ops(), { lineId: forStock!.id, quantity: 4 });
    expect((await listPurchaseOrders(ops(), 'OPEN'))[0]).toMatchObject({ units: 16 });
    expect(await db.activity.count({ where: { orderId } })).toBe(said);
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'purchase.line_update', summary: { contains: 'Stratus' } } })).toMatchObject({ orderId: null, summary: 'Purchase order PO-1: changed 2 × Stratus 13.5 kWh battery to 4' });

    // What has arrived is not changed: it is marked as not arrived first.
    await arrive(id, [forJob!.id]);
    await expect(updatePurchaseLine(ops(), { lineId: forJob!.id, quantity: 15 })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('not arrived first') });
    expect((await getPurchaseOrder(ops(), id)).lines[0]).toMatchObject({ quantity: 12 });
  });

  it('can be removed while nothing of it has arrived and it is not paid', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 15);
    const id = await orderFor([orderId]);
    await expect(deletePurchaseOrder(as(w.manager, w.clock), { purchaseOrderId: id })).rejects.toMatchObject({ code: 'forbidden' });
    await markPurchasePaid(ops(), { purchaseOrderId: id, paidOn: day('2026-11-10') });
    await expect(deletePurchaseOrder(ops(), { purchaseOrderId: id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('paid') });
    await markPurchasePaid(ops(), { purchaseOrderId: id, paidOn: null });
    await deletePurchaseOrder(ops(), { purchaseOrderId: id });
    await expect(getPurchaseOrder(ops(), id)).rejects.toMatchObject({ code: 'not_found' });
    expect(await state(orderId)).toBe('TO_ORDER');
    expect((await db.activity.findFirstOrThrow({ where: { orderId }, orderBy: { id: 'desc' } })).body).toContain('PO PO-1 was removed');
    expect(await db.auditLog.count({ where: { action: 'purchase.delete', entityId: id } })).toBe(1);

    const kept = await orderFor([orderId], { poNumber: 'PO-2' });
    await arrive(kept);
    await expect(deletePurchaseOrder(ops(), { purchaseOrderId: kept })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('arrived') });
  });
});

describe('goods that arrive', () => {
  it('are marked by operations, all of an order or the lines that came, and the job is told when everything is here', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 15);
    await need(orderId, battery, 1);
    const id = await orderFor([orderId]);
    const [panels, batteries] = await lineIds(id);
    const places = { [orderId]: 'SITE' };
    await expect(markPurchaseArrived(as(w.sam, w.clock), { purchaseOrderId: id, lineIds: [panels!], arrivedOn: day('2026-11-10'), freightCents: null, places })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [], arrivedOn: null, freightCents: -1, places })).rejects.toMatchObject({ fieldErrors: { lineIds: expect.any(String), arrivedOn: expect.any(String), freight: expect.any(String) } });
    await expect(arrive(id, [panels!], '2026-11-11')).rejects.toMatchObject({ fieldErrors: { arrivedOn: 'This day is still to come.' } });
    await expect(arrive(id, [panels!], '2026-11-09')).rejects.toMatchObject({ fieldErrors: { arrivedOn: expect.stringContaining('before they were ordered') } });

    // A place is said for each job: on its site, or at a warehouse that is on the list.
    await expect(markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [panels!], arrivedOn: day('2026-11-10'), freightCents: null, places: {} })).rejects.toMatchObject({ code: 'conflict' });
    await expect(markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [panels!], arrivedOn: day('2026-11-10'), freightCents: null, places: { [orderId]: 'whs_nowhere' } })).rejects.toMatchObject({ fieldErrors: { [`place-${orderId}`]: expect.any(String) } });

    // The panels came, to the site, the battery did not: the job still waits.
    await markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [panels!], arrivedOn: day('2026-11-10'), freightCents: 9_500, places });
    expect(await getPurchaseOrder(ops(), id)).toMatchObject({ freightCents: 9_500, canDelete: false, lines: [{ arrivedOn: day('2026-11-10'), arrivedPlace: 'SITE', warehouse: null }, { arrivedOn: null, arrivedPlace: null }] });
    expect((await getOperationsView(ops(), orderId))!).toMatchObject({ waitsForGoods: true, supply: { state: 'ORDERED', lines: [{ awaited: 0 }, { awaited: 1 }] } });
    expect(await db.notification.count({ where: { type: 'ops.goods_arrived' } })).toBe(0);
    await expect(arrive(id, [panels!])).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('already marked') });

    // The battery comes a week later, to the warehouse. Freight left empty keeps what was noted.
    at('2026-11-17T01:00:00Z');
    const colleague = await (await import('./helpers')).makeUser(['OPS'], 'Pat Ops');
    await arrive(id, [batteries!], '2026-11-17');
    expect(await getPurchaseOrder(ops(), id)).toMatchObject({ freightCents: 9_500, lines: [{ arrivedOn: day('2026-11-10') }, { arrivedOn: day('2026-11-17'), arrivedPlace: 'WAREHOUSE', warehouse: 'Main warehouse' }] });
    expect((await getOperationsView(ops(), orderId))!).toMatchObject({ waitsForGoods: false, supply: { state: 'ARRIVED' } });
    expect((await getOperationsView(ops(), orderId))!.items.find((i) => i.key === 'purchase')).toMatchObject({ done: true, detail: 'In the warehouse, kept for this job' });
    // Everyone in operations is told, the one who marked it too, in the CRM only. Nobody else is.
    const told = await db.notification.findMany({ where: { type: 'ops.goods_arrived' }, select: { userId: true, emailStatus: true, orderId: true } });
    expect(told.map((n) => n.userId).sort()).toEqual([w.ops.id, colleague.id].sort());
    expect(told.every((n) => n.emailStatus === 'NONE' && n.orderId === orderId)).toBe(true);
    const arrivals = await db.activity.findMany({ where: { orderId, summary: 'Goods arrived' }, orderBy: { id: 'asc' } });
    expect(arrivals.map((a) => a.opsSide)).toEqual([true, true]);
    expect(arrivals[0]!.body).toBe('PO PO-1 from Southern Supply, arrived on site on 10 Nov 2026: 15 × Helio 440 W panel');
    expect(arrivals[1]!.body).toContain('PO PO-1 from Southern Supply, arrived at Main warehouse on 17 Nov 2026: 1 × Stratus 13.5 kWh battery');
    expect(arrivals[1]!.body).toContain('The goods this job needs are here: the electrician and the customer can be booked.');
    expect((await getOrderTimeline(as(w.sam, w.clock), orderId)).map((a) => a.summary)).not.toContain('Goods arrived');

    // It turns out the battery was another customer's: the job waits again, and is told again when it does come.
    await expect(undoPurchaseArrival(as(w.sam, w.clock), { lineId: batteries! })).rejects.toMatchObject({ code: 'forbidden' });
    await undoPurchaseArrival(ops(), { lineId: batteries! });
    expect(await state(orderId)).toBe('ORDERED');
    await arrive(id, [batteries!], '2026-11-17');
    expect(await db.notification.count({ where: { type: 'ops.goods_arrived', userId: w.ops.id } })).toBe(2);
    expect(await db.auditLog.count({ where: { entityId: id, action: { in: ['purchase.arrived', 'purchase.arrival_undone'] } } })).toBe(4);
  });

  it('for a batch settle each job by its own lines, and goods for stock settle none', async () => {
    const a = await orderAt(w, 'ACCEPTED');
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(a.orderId, panel, 15);
    await need(b.orderId, panel, 20);
    await need(b.orderId, battery, 1);
    const id = await orderFor([a.orderId, b.orderId]);
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 12, orderId: null });
    const view = await getPurchaseOrder(ops(), id);
    const linesOf = (orderId: string | null) => view.lines.filter((l) => (l.job?.orderId ?? null) === orderId).map((l) => l.id);
    await arrive(id, [...linesOf(a.orderId), ...linesOf(null)]);
    expect(await state(a.orderId)).toBe('ARRIVED');
    expect(await state(b.orderId)).toBe('ORDERED');
    expect((await db.notification.findMany({ where: { type: 'ops.goods_arrived' } })).map((n) => n.orderId)).toEqual([a.orderId]);
    expect((await listPurchaseOrders(ops(), 'OPEN'))[0]).toMatchObject({ units: 48, unitsArrived: 27 });
    // The workbench shows where each job stands.
    const rows = await listOpsJobs(ops(), 'IN_PROGRESS');
    expect(Object.fromEntries(rows.map((r) => [r.orderId, r.supply]))).toEqual({ [a.orderId]: 'ARRIVED', [b.orderId]: 'ORDERED' });
  });
});

describe('goods first', () => {
  it('holds the electrician and the installation date until everything the job needs is here', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
    const held = { message: 'The goods for this job are not all here yet.', fieldErrors: { installerId: expect.stringContaining('Book the electrician once they are'), installDate: expect.stringContaining('Set the date once they are') } };
    // Nothing listed, listed, ordered: none of them is here.
    await expect(updateOpsJob(ops(), booking(orderId, joe))).rejects.toMatchObject(held);
    await need(orderId, panel, 15);
    await expect(updateOpsJob(ops(), booking(orderId, joe))).rejects.toMatchObject(held);
    const id = await orderFor([orderId]);
    await expect(updateOpsJob(ops(), booking(orderId, joe))).rejects.toMatchObject(held);
    await expect(addInstallerToJob(ops(), { orderId, name: 'Sue Spark' })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('not all here yet') });
    expect((await db.installer.findMany()).map((i) => i.name)).toEqual(['Joe Volt']);
    // Only the one that is being set is held: the date alone names the date alone.
    await expect(updateOpsJob(ops(), { ...booking(orderId, ''), installDate: day('2026-12-12') })).rejects.toMatchObject({ fieldErrors: { installDate: expect.any(String) } });
    // Everything else about the job can be arranged meanwhile.
    await updateOpsJob(ops(), { ...booking(orderId, ''), installDate: null, caStatus: 'APPLIED', deliveryMode: 'DELIVERY', deliveryEta: day('2026-11-20') });

    await arrive(id);
    await updateOpsJob(ops(), { ...booking(orderId, joe), caStatus: 'APPLIED', deliveryMode: 'DELIVERY', deliveryEta: day('2026-11-20') });
    await addInstallerToJob(ops(), { orderId, name: 'Sue Spark' });

    // Booked, and then a line turns out not to have come: what is booked stays, and can be taken back, but not moved.
    await undoPurchaseArrival(ops(), { lineId: (await lineIds(id))[0]! });
    const sue = (await db.installer.findFirstOrThrow({ where: { name: 'Sue Spark' } })).id;
    const job = { ...booking(orderId, sue), caStatus: 'APPLIED', deliveryMode: 'DELIVERY', deliveryEta: day('2026-11-20') };
    await updateOpsJob(ops(), { ...job, caReference: 'AUS-1' });
    await expect(updateOpsJob(ops(), { ...job, installDate: day('2026-12-14') })).rejects.toMatchObject({ fieldErrors: { installDate: expect.any(String) } });
    await expect(updateOpsJob(ops(), { ...job, installerId: joe })).rejects.toMatchObject({ fieldErrors: { installerId: expect.any(String) } });
    await updateOpsJob(ops(), { ...job, installerId: '', installDate: null });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ installerId: null, installDate: null });
  });

  it('leaves a job from before its list was kept as it was, until something is listed on it', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
    // As the upgrade leaves the jobs that were already there.
    await db.opsJob.update({ where: { orderId }, data: { supplyTracked: false, purchaseStatus: 'ORDERED' } });
    let view = (await getOperationsView(ops(), orderId))!;
    expect(view).toMatchObject({ waitsForGoods: false, supply: { tracked: false, state: null, lines: [] } });
    expect(view.items.find((i) => i.key === 'purchase')).toEqual({ key: 'purchase', label: 'Stock', done: true, detail: 'Ordered' });
    expect((await listOpsJobs(ops(), 'IN_PROGRESS'))[0]!.supply).toBeNull();
    await updateOpsJob(ops(), booking(orderId, joe));
    expect(await listOpenNeeds(ops())).toEqual([]);

    // The first line on its list brings it under the rule. What is booked stays booked.
    await need(orderId, panel, 15);
    view = (await getOperationsView(ops(), orderId))!;
    expect(view).toMatchObject({ waitsForGoods: true, supply: { tracked: true, state: 'TO_ORDER' } });
    expect(view.items.find((i) => i.key === 'purchase')).toMatchObject({ label: 'Goods', done: false });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ installerId: joe, installDate: day('2026-12-12') });
    await expect(updateOpsJob(ops(), { ...booking(orderId, joe), installDate: day('2026-12-14') })).rejects.toMatchObject({ fieldErrors: { installDate: expect.any(String) } });
  });
});

describe('paying the supplier', () => {
  const remind = () => runPurchasingReminders(systemCtx(db, 'System', w.clock.now));
  const reminders = () => db.notification.findMany({ where: { type: 'ops.supplier_payment' }, orderBy: { id: 'asc' }, select: { userId: true, title: true, href: true, emailStatus: true } });

  it('is reminded to operations the day before it falls due, once, and not after it is marked as paid', async () => {
    // Ordered on 10 November with thirty days: due on 10 December.
    const id = (await createPurchaseOrder(ops(), po())).id;
    const paid = (await createPurchaseOrder(ops(), po({ poNumber: 'PO-2' }))).id;
    await expect(markPurchasePaid(as(w.fin, w.clock), { purchaseOrderId: paid, paidOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(markPurchasePaid(ops(), { purchaseOrderId: paid, paidOn: day('2026-11-11') })).rejects.toMatchObject({ fieldErrors: { paidOn: 'This day is still to come.' } });
    await expect(markPurchasePaid(ops(), { purchaseOrderId: paid, paidOn: day('2026-11-09') })).rejects.toMatchObject({ fieldErrors: { paidOn: expect.stringContaining('before the order was placed') } });
    await markPurchasePaid(ops(), { purchaseOrderId: paid, paidOn: day('2026-11-10') });
    expect(await getPurchaseOrder(ops(), paid)).toMatchObject({ paidOn: day('2026-11-10'), payment: 'PAID', canDelete: false });

    at('2026-12-08T01:00:00Z');
    expect(await remind()).toEqual({ paymentReminders: 0 });
    expect((await getPurchaseOrder(ops(), id)).payment).toBe('OPEN');
    at('2026-12-09T01:00:00Z');
    expect((await getPurchaseOrder(ops(), id)).payment).toBe('DUE_SOON');
    expect(await remind()).toEqual({ paymentReminders: 1 });
    expect(await reminders()).toEqual([{ userId: w.ops.id, title: 'PO PO-1: Southern Supply is to be paid tomorrow', href: `/ops/purchasing/${id}`, emailStatus: 'PENDING' }]);
    // Once is enough, however long it stays open.
    at('2026-12-12T01:00:00Z');
    expect(await remind()).toEqual({ paymentReminders: 0 });
    expect((await getPurchaseOrder(ops(), id)).payment).toBe('OVERDUE');

    // The supplier gives more time: the reminder comes again for the new day.
    await updatePurchaseOrder(ops(), { ...po({ payBy: day('2026-12-20') }), purchaseOrderId: id, freightCents: null });
    expect(await remind()).toEqual({ paymentReminders: 0 });
    at('2026-12-19T01:00:00Z');
    expect(await remind()).toEqual({ paymentReminders: 1 });
    // Paid: nothing more. Marked by mistake and taken back: it is due again, and says so straight away.
    await markPurchasePaid(ops(), { purchaseOrderId: id, paidOn: day('2026-12-19') });
    await markPurchasePaid(ops(), { purchaseOrderId: id, paidOn: null });
    at('2026-12-22T01:00:00Z');
    expect(await remind()).toEqual({ paymentReminders: 1 });
    expect((await reminders()).map((r) => r.title)).toEqual(['PO PO-1: Southern Supply is to be paid tomorrow', 'PO PO-1: Southern Supply is to be paid tomorrow', 'PO PO-1: Southern Supply is to be paid (due since 20 Dec 2026)']);
    expect(await db.auditLog.count({ where: { action: 'purchase.paid' } })).toBe(3);
  });

  it('closes a purchase order once its goods are here and it is paid', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 15);
    const id = await orderFor([orderId]);
    const empty = (await createPurchaseOrder(ops(), po({ poNumber: 'PO-2', payBy: day('2026-11-12') }))).id;
    await expect(listPurchaseOrders(as(w.sam, w.clock), 'OPEN')).rejects.toMatchObject({ code: 'forbidden' });
    // The payment that falls due first is at the top.
    expect((await listPurchaseOrders(ops(), 'OPEN')).map((p) => p.id)).toEqual([empty, id]);
    expect(await listPurchaseOrders(ops(), 'DONE')).toEqual([]);

    await arrive(id);
    expect((await listPurchaseOrders(ops(), 'OPEN')).map((p) => p.id)).toEqual([empty, id]);
    await markPurchasePaid(ops(), { purchaseOrderId: id, paidOn: day('2026-11-10') });
    // One with no lines stays open, paid or not: there is still something to enter on it.
    await markPurchasePaid(ops(), { purchaseOrderId: empty, paidOn: day('2026-11-10') });
    expect((await listPurchaseOrders(ops(), 'OPEN')).map((p) => p.id)).toEqual([empty]);
    expect((await listPurchaseOrders(ops(), 'DONE')).map((p) => [p.id, p.payment, p.unitsArrived])).toEqual([[id, 'PAID', 15]]);
    expect(await purchasingCounts(ops())).toEqual({ jobsToOrder: 0, awaitingGoods: 0, unpaid: 0 });
  });
});

describe('the list of what the customer bought', () => {
  const lines = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply.lines;
  const lineOf = async (orderId: string, text: string) => (await lines(orderId)).find((l) => l.text === text || l.name === text)!;
  /** What the assistant read from the quote of the order's latest submission, as it saves it. `status`: how the reading went. */
  const readQuote = async (orderId: string, items: { text: string; quantity: number; kind: string; catalogueId: string | null }[], notes = '', status = 'READ') => {
    const submission = await db.handoffPackage.findFirstOrThrow({ where: { orderId }, orderBy: { version: 'desc' } });
    await db.quoteReading.deleteMany({ where: { packageId: submission.id } });
    await db.quoteReading.create({ data: { id: newId('qrd'), orderId, packageId: submission.id, status, documentIds: [], items, notes, model: 'test' } });
  };
  const noteOf = async (orderId: string, summary: string) => (await db.activity.findFirstOrThrow({ where: { orderId, summary }, orderBy: { createdAt: 'desc' } })).body;

  it('adds what a line is to the catalogue and matches the line to it: both, or neither', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const post = (await createEquipment(ops(), { category: 'OTHER', name: 'Battery bollard' })).id;
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: 'Bollard', quantity: 1 });
    await linkJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Bollard')).id, equipmentId: post });
    await addJobLine(ops(), { orderId, kind: 'WORK', text: 'Fit the bollards', quantity: 1 });
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: 'Second bollard', quantity: 1 });
    const second = await lineOf(orderId, 'Second bollard');
    const need = async () => (await listOpenNeeds(ops())).find((n) => n.needId === second.id);
    expect(await need()).toMatchObject({ blocked: 'UNLINKED', onList: [post] });

    const steel = { orderId, lineId: second.id, category: 'OTHER', name: 'Steel bollard', priceCents: 4500, weightGrams: 9000 };
    await expect(linkJobLineToNew(as(w.sam, w.clock), steel)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(linkJobLineToNew(ops(), { ...steel, name: 'battery BOLLARD' })).rejects.toMatchObject({ fieldErrors: { name: 'Already in the catalogue.' } });
    // The line cannot be matched: nothing is left behind in the catalogue either.
    await expect(linkJobLineToNew(ops(), { ...steel, lineId: (await lineOf(orderId, 'Fit the bollards')).id })).rejects.toMatchObject({ code: 'conflict' });
    expect((await listEquipment(ops().db, { all: true })).map((e) => e.name)).not.toContain('Steel bollard');

    const added = await linkJobLineToNew(ops(), steel);
    expect(await lineOf(orderId, 'Second bollard')).toMatchObject({ equipmentId: added.id, name: 'Steel bollard', text: 'Second bollard' });
    expect((await listEquipment(ops().db)).find((e) => e.id === added.id)).toMatchObject({ category: 'OTHER', priceCents: 4500, weightGrams: 9000 });
    expect(await need()).toMatchObject({ equipment: 'Steel bollard', blocked: null });
  });

  it('holds work on site, fees and goods not in the catalogue yet, beside the goods from the catalogue', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await expect(addJobLine(as(w.sam, w.clock), { orderId, kind: 'WORK', text: 'Backup circuit', quantity: 1 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(addJobLine(ops(), { orderId, kind: 'THING', text: ' ', quantity: 0 })).rejects.toMatchObject({ fieldErrors: { kind: expect.any(String), text: expect.any(String), quantity: expect.any(String) } });
    await addJobLine(ops(), { orderId, kind: 'WORK', text: 'Backup circuit for the fridge', quantity: 1 });
    await addJobLine(ops(), { orderId, kind: 'FEE', text: 'Freight', quantity: 1 });
    // Work and fees have nothing to come: the job can be booked.
    expect(await state(orderId)).toBe('ARRIVED');
    expect((await listOpsJobs(ops(), 'IN_PROGRESS'))[0]).toMatchObject({ supply: 'ARRIVED', supplyLabel: 'Nothing to order' });

    // Goods the catalogue does not have yet are to order, and cannot be ordered until they are matched to it.
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: 'Bollard', quantity: 1 });
    expect(await state(orderId)).toBe('TO_ORDER');
    expect(await listOpenNeeds(ops())).toMatchObject([{ orderId, equipmentId: null, equipment: 'Bollard', missing: 1, blocked: 'UNLINKED' }]);
    const bollard = await lineOf(orderId, 'Bollard');
    await expect(createPurchaseOrder(ops(), { ...po(), needIds: [bollard.id] })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Bollard is not matched to the catalogue yet') });
    expect(await db.purchaseOrder.count()).toBe(0);
    // Only goods come from stock or another way, and only goods from the catalogue from stock.
    const work = await lineOf(orderId, 'Backup circuit for the fridge');
    await expect(changeJobLine(ops(), { orderId, lineId: work.id, quantity: 1, otherSupply: 1 })).rejects.toMatchObject({ fieldErrors: { kind: expect.any(String) } });
    await expect(changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, stockByHand: true, fromStock: 1, stockWarehouseId: store })).rejects.toMatchObject({ fieldErrors: { fromStock: expect.stringContaining('catalogue') } });
    // The electrician brings it: nothing to order after all.
    await changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, otherSupply: 1 });
    expect(await state(orderId)).toBe('ARRIVED');
    await changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, otherSupply: 0 });

    // Matched to the catalogue: the quote's words stay beside the entry. An entry is on the list once.
    const entry = (await createEquipment(ops(), { category: 'OTHER', name: 'Battery bollard' })).id;
    await linkJobLine(ops(), { orderId, lineId: bollard.id, equipmentId: entry });
    expect(await lineOf(orderId, 'Bollard')).toMatchObject({ equipmentId: entry, name: 'Battery bollard', text: 'Bollard', kind: 'GOODS' });
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: 'Second bollard', quantity: 1 });
    await expect(linkJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Second bollard')).id, equipmentId: entry })).rejects.toMatchObject({ fieldErrors: { equipmentId: expect.stringContaining('on the list already') } });
    await expect(linkJobLine(ops(), { orderId, lineId: work.id, equipmentId: entry })).rejects.toMatchObject({ code: 'conflict' });
    // A line in the catalogue is goods: its kind changes only once it is taken off the entry again.
    await expect(changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, kind: 'WORK' })).rejects.toMatchObject({ code: 'conflict' });
    await linkJobLine(ops(), { orderId, lineId: bollard.id, equipmentId: null });
    await changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, kind: 'WORK', text: 'Fit a bollard' });
    expect(await lineOf(orderId, 'Fit a bollard')).toMatchObject({ kind: 'WORK', equipmentId: null });

    // Once something is ordered as an entry, the line is matched to another only after Not this entry: what was ordered is for stock then.
    await changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, kind: 'GOODS' });
    await linkJobLine(ops(), { orderId, lineId: bollard.id, equipmentId: entry });
    const ordered = await orderFor([orderId], { poNumber: 'PO-2' });
    const tall = (await createEquipment(ops(), { category: 'OTHER', name: 'Tall battery bollard' })).id;
    await expect(linkJobLine(ops(), { orderId, lineId: bollard.id, equipmentId: tall })).rejects.toMatchObject({
      code: 'conflict',
      message: 'Some of this has been ordered or taken from stock as it is. Use Not this entry first, then match it to the right one.',
    });
    await linkJobLine(ops(), { orderId, lineId: bollard.id, equipmentId: null });
    expect((await getPurchaseOrder(ops(), ordered)).lines).toMatchObject([{ equipment: 'Battery bollard', quantity: 1, job: null }]);
    await linkJobLine(ops(), { orderId, lineId: bollard.id, equipmentId: tall });
    expect(await lineOf(orderId, 'Fit a bollard')).toMatchObject({ equipmentId: tall, ordered: 0 });
    expect(await db.auditLog.count({ where: { orderId, action: { in: ['ops.line_add', 'ops.line_change'] } } })).toBeGreaterThan(8);
  });

  it('is written from the quote the customer accepted, and is checked before anything is ordered or booked', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(orderId, [
      { text: 'Helio 440W mono panel', quantity: 15, kind: 'GOODS', catalogueId: panel },
      { text: 'Backup circuit', quantity: 1, kind: 'WORK', catalogueId: null },
      { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null },
      { text: 'Bollard', quantity: 1, kind: 'GOODS', catalogueId: null },
      // Read twice off the quote, once in the summary and once itemised: kept once.
      { text: 'Helio 440 W panel', quantity: 15, kind: 'GOODS', catalogueId: null },
    ]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect((await lines(orderId)).map((l) => [l.kind, l.name, l.quantity, l.source])).toEqual([
      ['GOODS', 'Helio 440 W panel', 15, 'QUOTE'],
      ['WORK', 'Backup circuit', 1, 'QUOTE'],
      ['FEE', 'Freight', 1, 'QUOTE'],
      ['GOODS', 'Bollard', 1, 'QUOTE'],
    ]);
    let view = (await getOperationsView(ops(), orderId))!;
    expect(view.supply).toMatchObject({ state: 'TO_CHECK', checkDue: true, checked: null });
    expect(view.items.find((i) => i.key === 'purchase')).toMatchObject({ done: false, detail: 'The list is to be checked against the quote' });
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'The list was written from the quote' } })).toMatchObject({ opsSide: true, body: expect.stringContaining('15 × Helio 440 W panel') });
    expect(await db.auditLog.count({ where: { orderId, action: 'ops.list_from_quote' } })).toBe(1);

    // Nothing is ordered for it, and nobody is booked, until operations has been through it.
    expect((await listOpenNeeds(ops())).map((n) => [n.equipment, n.blocked])).toEqual([['Helio 440 W panel', 'CHECK'], ['Bollard', 'CHECK']]);
    // The number on the menu leaves the job out for as long: nothing of it can be ordered yet.
    expect(await purchasingCounts(ops())).toMatchObject({ jobsToOrder: 0 });
    const open = await listOpenNeeds(ops());
    await expect(createPurchaseOrder(ops(), { ...po(), needIds: open.map((n) => n.needId) })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('check its list against the quote') });
    const empty = (await createPurchaseOrder(ops(), po({ poNumber: 'PO-9' }))).id;
    await expect(addPurchaseLine(ops(), { purchaseOrderId: empty, equipmentId: panel, quantity: 15, orderId })).rejects.toMatchObject({ fieldErrors: { orderId: expect.stringContaining('check its list') } });
    const joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
    await expect(updateOpsJob(ops(), booking(orderId, joe))).rejects.toMatchObject({ fieldErrors: { installerId: expect.any(String) } });

    // Gone through: the bollard is in the catalogue after all, the electrician brings it.
    const entry = (await createEquipment(ops(), { category: 'OTHER', name: 'Battery bollard' })).id;
    await linkJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Bollard')).id, equipmentId: entry });
    await changeJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Bollard')).id, quantity: 1, otherSupply: 1 });
    await expect(markListChecked(as(w.sam, w.clock), { orderId })).rejects.toMatchObject({ code: 'forbidden' });
    await markListChecked(ops(), { orderId });
    view = (await getOperationsView(ops(), orderId))!;
    expect(view.supply).toMatchObject({ state: 'TO_ORDER', checkDue: false, checked: { by: 'Olly Ops' } });
    expect(await purchasingCounts(ops())).toMatchObject({ jobsToOrder: 1 });
    expect(await db.activity.count({ where: { orderId, summary: 'Operations checked the list' } })).toBe(1);
    // Checked once is enough.
    await markListChecked(ops(), { orderId });
    expect(await db.activity.count({ where: { orderId, summary: 'Operations checked the list' } })).toBe(1);
    // The matched line still says what the quote said, so it is not a difference.
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
    await orderFor([orderId]);
    expect(await state(orderId)).toBe('ORDERED');
  });

  it('keeps the quote’s words on a line from the quote, and takes new words for a line operations put on', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(orderId, [{ text: 'Bollard', quantity: 1, kind: 'GOODS', catalogueId: null }]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    const bollard = await lineOf(orderId, 'Bollard');
    expect(bollard).toMatchObject({ source: 'QUOTE', equipmentId: null });
    const refused = { code: 'conflict', message: 'A line from the quote keeps the quote’s words.' };
    await expect(changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, text: 'Fit a bollard by the battery' })).rejects.toMatchObject(refused);
    // The same words are no change: the rest of the line changes as asked.
    await changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 2, text: 'Bollard' });
    expect(await lineOf(orderId, 'Bollard')).toMatchObject({ id: bollard.id, text: 'Bollard', quantity: 2, source: 'QUOTE' });
    // Still the quote's item: only its number differs.
    expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'SET', key: `set:${bollard.id}`, lineId: bollard.id, name: 'Bollard', from: 2, to: 1 }]);
    // Matched to the catalogue, it keeps them all the same.
    const entry = (await createEquipment(ops(), { category: 'OTHER', name: 'Battery bollard' })).id;
    await linkJobLine(ops(), { orderId, lineId: bollard.id, equipmentId: entry });
    await expect(changeJobLine(ops(), { orderId, lineId: bollard.id, quantity: 1, text: 'Battery bollard' })).rejects.toMatchObject(refused);
    expect(await lineOf(orderId, 'Bollard')).toMatchObject({ id: bollard.id, equipmentId: entry, text: 'Bollard' });

    // A line operations put on takes new words.
    const { id } = await addJobLine(ops(), { orderId, kind: 'WORK', text: 'Fit a bollard', quantity: 1 });
    await changeJobLine(ops(), { orderId, lineId: id, quantity: 1, text: 'Fit a bollard by the battery' });
    expect(await lineOf(orderId, 'Fit a bollard by the battery')).toMatchObject({ id, kind: 'WORK', source: 'MANUAL' });
  });

  it('shows where the list and the quote part, and does what operations picks', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(orderId, [
      { text: 'Helio 440 W panel', quantity: 15, kind: 'GOODS', catalogueId: null },
      { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null },
    ]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    await markListChecked(ops(), { orderId });
    // Changed since: one more panel, the freight gone, an isolator added.
    await need(orderId, panel, 16);
    await removeJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Freight')).id });
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: 'Isolator', quantity: 2 });
    const { differences } = await quoteDifferences(db, orderId);
    expect(differences.map((d) => d.type)).toEqual(['SET', 'ADD', 'TAKE_OFF']);
    // Changing the list by hand does not hold it up again: operations made the change.
    expect(await state(orderId)).toBe('TO_ORDER');

    for (const d of differences) await applyQuoteDifference(ops(), { orderId, key: d.key });
    expect((await lines(orderId)).map((l) => [l.name, l.quantity, l.source])).toEqual([
      ['Helio 440 W panel', 15, 'QUOTE'],
      ['Freight', 1, 'QUOTE'],
    ]);
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
    // A difference that is no longer there is left alone.
    await applyQuoteDifference(ops(), { orderId, key: differences[0]!.key });
    await expect(applyQuoteDifference(as(w.sam, w.clock), { orderId, key: 'add:FEE:freight' })).rejects.toMatchObject({ code: 'forbidden' });

    // The quote read again, and reading differently from the list: the list is to be checked again.
    await readQuote(orderId, [
      { text: 'Helio 440 W panel', quantity: 18, kind: 'GOODS', catalogueId: panel },
      { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null },
    ]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await state(orderId)).toBe('TO_CHECK');
    expect((await db.activity.findFirstOrThrow({ where: { orderId, summary: 'The quote reads differently from the list' } })).body).toContain('Helio 440 W panel: 18 on the quote, 15 on the list');
    // The same reading again says nothing more.
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await db.activity.count({ where: { orderId, summary: 'The quote reads differently from the list' } })).toBe(1);
  });

  it('adds up a thing the quote lists on lines of its own, and says so with what the assistant noted', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(
      orderId,
      [
        { text: 'Helio 440 W panel, north roof', quantity: 10, kind: 'GOODS', catalogueId: panel },
        { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null },
        { text: 'Helio 440 W panel, west roof', quantity: 6, kind: 'GOODS', catalogueId: panel },
      ],
      'The west roof needs a tilt kit.\n“page-9.png” was not read.',
    );
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect((await lines(orderId)).map((l) => [l.name, l.text, l.quantity])).toEqual([
      ['Helio 440 W panel', 'Helio 440 W panel, north roof', 16],
      ['Freight', 'Freight', 1],
    ]);
    const written = (await noteOf(orderId, 'The list was written from the quote')).split('\n');
    expect(written.slice(0, 2)).toEqual(['16 × Helio 440 W panel. Listed twice on the quote: 10 (Helio 440 W panel, north roof), 6 (Helio 440 W panel, west roof)', '1 × Freight']);
    expect(written.slice(-2)).toEqual(['From the assistant: The west roof needs a tilt kit.', '“page-9.png” was not read.']);

    // A list with both says what the quote says; one with the number of either line is short by the other.
    const panels = async () => (await lineOf(orderId, 'Helio 440 W panel')).id;
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
    for (const quantity of [10, 6]) {
      await changeJobLine(ops(), { orderId, lineId: await panels(), quantity });
      expect((await quoteDifferences(db, orderId)).differences).toMatchObject([{ type: 'SET', from: quantity, to: 16 }]);
    }

    // Read again, saying something else: the note says what the assistant noted too.
    await markListChecked(ops(), { orderId });
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 18, kind: 'GOODS', catalogueId: panel }], 'Two more panels on the garage.');
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect((await noteOf(orderId, 'The quote reads differently from the list')).split('\n')).toEqual([
      'Helio 440 W panel: 18 on the quote, 6 on the list',
      'On the list, not on the quote: 1 × Freight',
      'Go through the list before ordering.',
      'From the assistant: Two more panels on the garage.',
    ]);
  });

  it('takes the same number on two lines as one line written twice, and says what it is if they are separate', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(orderId, [
      { text: 'Helio 440 W panel, north roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
      { text: 'Helio 440 W panel, west roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
    ]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect((await lines(orderId)).map((l) => [l.name, l.quantity])).toEqual([['Helio 440 W panel', 8]]);
    expect((await noteOf(orderId, 'The list was written from the quote')).split('\n')[0]).toBe(
      '8 × Helio 440 W panel. Listed twice on the quote: 8 (Helio 440 W panel, north roof), 8 (Helio 440 W panel, west roof). Taken as 8, as one line seems to cover the others; if they are all separate, it is 16',
    );
    // Either number says what the quote says.
    const line = await lineOf(orderId, 'Helio 440 W panel');
    for (const quantity of [16, 8]) {
      await changeJobLine(ops(), { orderId, lineId: line.id, quantity });
      expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
    }
  });

  it('is to be checked when the quote is read again and has, on a line of its own, more than the list', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    const north = { text: 'Helio 440 W panel, north roof', quantity: 10, kind: 'GOODS', catalogueId: panel };
    await readQuote(orderId, [north]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    await markListChecked(ops(), { orderId });
    // The same submission's quote, read again, lists the west roof as well.
    await readQuote(orderId, [north, { text: 'Helio 440 W panel, west roof', quantity: 6, kind: 'GOODS', catalogueId: panel }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: [north] } }));
    expect(await state(orderId)).toBe('TO_CHECK');
    expect((await noteOf(orderId, 'The quote reads differently from the list')).split('\n')).toEqual(['Helio 440 W panel: 16 on the quote, 10 on the list', 'Go through the list before ordering.']);
    const line = await lineOf(orderId, 'Helio 440 W panel');
    expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'SET', key: `set:${line.id}`, lineId: line.id, name: 'Helio 440 W panel', from: 10, to: 16 }]);
  });

  it('is to be checked, with the difference, when the order is accepted again with a quote that has more on a line of its own', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    const north = { text: 'Helio 440 W panel, north roof', quantity: 10, kind: 'GOODS', catalogueId: panel };
    await readQuote(orderId, [north]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    await markListChecked(ops(), { orderId });
    await returnHandoff(ops(), { orderId, reason: 'The customer wants the west roof too.' });
    await pushOrder(as(w.sam, w.clock), { orderId });
    await readQuote(orderId, [north, { text: 'Helio 440 W panel, west roof', quantity: 6, kind: 'GOODS', catalogueId: panel }]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await noteOf(orderId, 'Accepted again: the list is to be checked')).toBe(
      'Accepted again with submission 2. Check the list against that submission’s quote before ordering.\nHelio 440 W panel: 16 on the quote, 10 on the list',
    );
    // Set to the quote's number and checked, the job needs all sixteen.
    const [difference] = (await quoteDifferences(db, orderId)).differences;
    expect(difference).toMatchObject({ type: 'SET', from: 10, to: 16 });
    await applyQuoteDifference(ops(), { orderId, key: difference!.key });
    await markListChecked(ops(), { orderId });
    expect(await listOpenNeeds(ops())).toMatchObject([{ orderId, equipment: 'Helio 440 W panel', missing: 16, blocked: null }]);
  });

  describe('with a line in doubt', () => {
    // Eight panels on each of two roofs read like one line written twice: taken as 8. Separate, they are 16.
    const roofs = () => [
      { text: 'Helio 440 W panel, north roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
      { text: 'Helio 440 W panel, west roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
    ];
    const doubt =
      'Helio 440 W panel: Listed twice on the quote: 8 (Helio 440 W panel, north roof), 8 (Helio 440 W panel, west roof). Taken as 8, as one line seems to cover the others; if they are all separate, it is 16';
    const reason = async (orderId: string) => (await db.opsJob.findUniqueOrThrow({ where: { orderId } })).listCheckReason;

    it('is to be checked, with the doubt in its note, when the quote is read again and has on two lines the number it had on one', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      const once = [{ text: 'Helio 440 W panel', quantity: 8, kind: 'GOODS', catalogueId: panel }];
      await readQuote(orderId, once);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      await markListChecked(ops(), { orderId });
      // The same submission's quote, read again, has the panels on two roofs. The number taken is the list's.
      await readQuote(orderId, roofs());
      expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
      await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: once } }));
      expect(await state(orderId)).toBe('TO_CHECK');
      expect(await reason(orderId)).toBe('DIFFERS');
      expect((await noteOf(orderId, 'The quote reads differently from the list')).split('\n')).toEqual([doubt, 'Go through the list before ordering.']);
      expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'ops.list_differs' } })).toMatchObject({ after: { differences: [doubt] } });
      // Asked for, the line is in doubt. Otherwise its number says what the quote says.
      const line = await lineOf(orderId, 'Helio 440 W panel');
      expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toEqual([
        { type: 'UNSURE', key: `unsure:${line.id}`, lineId: line.id, name: 'Helio 440 W panel', item: expect.objectContaining({ equipmentId: panel, quantity: 8 }), from: 8, to: 16 },
      ]);
      expect((await quoteDifferences(db, orderId)).differences).toEqual([]);

      // Checked as it is, then read again the same way, or in other words: it is not marked again.
      await markListChecked(ops(), { orderId });
      await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: roofs() } }));
      expect(await state(orderId)).toBe('TO_ORDER');
      await readQuote(orderId, [
        { text: 'Panels, west roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
        { text: 'Panels, north roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
      ]);
      await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: roofs() } }));
      expect(await state(orderId)).toBe('TO_ORDER');
      expect(await db.activity.count({ where: { orderId, summary: 'The quote reads differently from the list' } })).toBe(1);
    });

    it('is set to all of the thing’s lines added up when operations pick it', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      await readQuote(orderId, roofs());
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      const line = await lineOf(orderId, 'Helio 440 W panel');
      expect(line).toMatchObject({ quantity: 8, source: 'QUOTE' });
      await expect(applyQuoteDifference(as(w.sam, w.clock), { orderId, key: `unsure:${line.id}` })).rejects.toMatchObject({ code: 'forbidden' });
      await applyQuoteDifference(ops(), { orderId, key: `unsure:${line.id}` });
      expect(await lineOf(orderId, 'Helio 440 W panel')).toMatchObject({ id: line.id, quantity: 16, source: 'QUOTE' });
      // As any change to a line: a note on the job and an audit entry.
      expect(await noteOf(orderId, 'Operations updated the job')).toContain('Now: 16 × Helio 440 W panel');
      expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'ops.line_change' } })).toMatchObject({ before: expect.objectContaining({ quantity: 8 }), after: expect.objectContaining({ quantity: 16 }) });
      // Nothing is in doubt now, and the same key again changes nothing.
      expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toEqual([]);
      await applyQuoteDifference(ops(), { orderId, key: `unsure:${line.id}` });
      expect(await db.auditLog.count({ where: { orderId, action: 'ops.line_change' } })).toBe(1);
    });

    it('is to be checked when the quote is first read after operations listed the job by hand', async () => {
      // Accepted before the quote was read; operations put the panels on the list themselves.
      const { orderId } = await orderAt(w, 'ACCEPTED');
      await need(orderId, panel, 8);
      expect(await state(orderId)).toBe('TO_ORDER');
      await readQuote(orderId, roofs());
      await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: null }));
      expect(await state(orderId)).toBe('TO_CHECK');
      expect(await reason(orderId)).toBe('DIFFERS');
      expect(await noteOf(orderId, 'The quote reads differently from the list')).toBe(`${doubt}\nGo through the list before ordering.`);
    });

    it('is said in the note when the order is accepted again with a quote that leaves it', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 8, kind: 'GOODS', catalogueId: panel }]);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      await markListChecked(ops(), { orderId });
      await returnHandoff(ops(), { orderId, reason: 'The customer wants the west roof too.' });
      await pushOrder(as(w.sam, w.clock), { orderId });
      await readQuote(orderId, roofs());
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      expect(await reason(orderId)).toBe('ACCEPTED_AGAIN');
      expect(await noteOf(orderId, 'Accepted again: the list is to be checked')).toBe(`Accepted again with submission 2. Check the list against that submission’s quote before ordering.\n${doubt}`);
      expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'ops.list_recheck' } })).toMatchObject({ after: { version: 2, differences: [doubt] } });
    });

    describe('settled by operations', () => {
      const onOneLine = () => [{ text: 'Helio 440 W panel', quantity: 8, kind: 'GOODS', catalogueId: panel }];
      const marked = (orderId: string) => db.activity.count({ where: { orderId, summary: 'The quote reads differently from the list' } });
      /** Read as 8 on one line, checked; read again as 8 on each of two roofs, which marks the list; checked with the 8 left as it is. */
      const settled = async (orderId: string) => {
        await readQuote(orderId, onOneLine());
        await acceptHandoff(ops(), { orderId, depositReceived: true });
        await markListChecked(ops(), { orderId });
        await readQuote(orderId, roofs());
        await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: onOneLine() } }));
        expect(await reason(orderId)).toBe('DIFFERS');
        await markListChecked(ops(), { orderId });
      };

      it('does not mark the list again when it comes back after a reading without it', async () => {
        const { orderId } = await orderAt(w, 'PUSHED');
        await settled(orderId);
        // On one line again: the list says what the quote says.
        await readQuote(orderId, onOneLine());
        await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: roofs() } }));
        expect(await state(orderId)).toBe('TO_ORDER');
        // On two roofs again: split anew against the reading it replaces, but what operations checked the list with.
        await readQuote(orderId, roofs());
        await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: onOneLine() } }));
        expect(await state(orderId)).toBe('TO_ORDER');
        expect(await marked(orderId)).toBe(1);
        // Split otherwise, it is new.
        await readQuote(orderId, [
          { text: 'Helio 440 W panel, north roof', quantity: 4, kind: 'GOODS', catalogueId: panel },
          { text: 'Helio 440 W panel, west roof', quantity: 4, kind: 'GOODS', catalogueId: panel },
          { text: 'Helio 440 W panel, garage', quantity: 8, kind: 'GOODS', catalogueId: panel },
        ]);
        await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: roofs() } }));
        expect(await state(orderId)).toBe('TO_CHECK');
        expect(await marked(orderId)).toBe(2);
      });

      it('does not mark the list again when it comes back after the quote could not be read', async () => {
        const { orderId } = await orderAt(w, 'PUSHED');
        await settled(orderId);
        // The quote could not be read this time, which sets nothing against the list.
        await readQuote(orderId, [], 'The pages are blank.', 'UNREADABLE');
        // Read on two roofs once more: the reading it replaces says nothing, but operations checked the list with this.
        await readQuote(orderId, roofs());
        await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'UNREADABLE', items: [] } }));
        expect(await state(orderId)).toBe('TO_ORDER');
        expect(await marked(orderId)).toBe(1);
      });
    });
  });

  it('has nothing to set against the list from a reading that found nothing on the quote, also when the order is accepted again', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    const panels = [{ text: 'Helio 440 W panel', quantity: 15, kind: 'GOODS', catalogueId: panel }];
    await readQuote(orderId, panels);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    await markListChecked(ops(), { orderId });
    // Read again: a quote, with nothing on it the assistant could list.
    await readQuote(orderId, []);
    expect(await quoteDifferences(db, orderId)).toMatchObject({ reading: { status: 'READ', items: [] }, differences: [] });
    expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toEqual([]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: panels } }));
    expect(await state(orderId)).toBe('TO_ORDER');

    // Accepted again with a submission whose quote reads the same: to be checked, with nothing to take off.
    await returnHandoff(ops(), { orderId, reason: 'The customer wants a bigger system.' });
    await pushOrder(as(w.sam, w.clock), { orderId });
    await readQuote(orderId, []);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await state(orderId)).toBe('TO_CHECK');
    expect((await db.opsJob.findUniqueOrThrow({ where: { orderId } })).listCheckReason).toBe('ACCEPTED_AGAIN');
    expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toEqual([]);
    expect(await noteOf(orderId, 'Accepted again: the list is to be checked')).toBe('Accepted again with submission 2. Check the list against that submission’s quote before ordering.');
    expect((await lines(orderId)).map((l) => [l.name, l.quantity])).toEqual([['Helio 440 W panel', 15]]);
  });

  it('takes goods the reading found in the catalogue on one line and not on another, in the same words, as one thing', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    // Once in the summary and once itemised, in words that are not the catalogue's.
    await readQuote(orderId, [
      { text: 'Helio 440W mono panel', quantity: 15, kind: 'GOODS', catalogueId: null },
      { text: 'Helio 440W mono panel', quantity: 15, kind: 'GOODS', catalogueId: panel },
    ]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect((await lines(orderId)).map((l) => [l.equipmentId, l.text, l.quantity])).toEqual([[panel, 'Helio 440W mono panel', 15]]);
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);

    // The same panels typed in again by hand: the catalogue line is the quote's, the other one is not on it.
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: 'Helio 440W mono panel', quantity: 15 });
    const typed = (await lines(orderId)).find((l) => !l.equipmentId)!;
    expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'TAKE_OFF', key: `off:${typed.id}`, lineId: typed.id, name: 'Helio 440W mono panel', quantity: 15 }]);
    // Nothing offers to add the panels the list has already.
    await applyQuoteDifference(ops(), { orderId, key: `add:E:${panel}` });
    await applyQuoteDifference(ops(), { orderId, key: `off:${typed.id}` });
    expect((await lines(orderId)).map((l) => [l.equipmentId, l.quantity])).toEqual([[panel, 15]]);
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
  });

  it('takes the catalogue entry operations matched a line to over the one the reading chose', async () => {
    const black = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel, black frame' })).id;
    const { orderId } = await orderAt(w, 'PUSHED');
    // The reading took the black panels for the plain ones.
    await readQuote(orderId, [{ text: 'Helio 440W Mono (black)', quantity: 15, kind: 'GOODS', catalogueId: panel }]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    const line = await lineOf(orderId, 'Helio 440W Mono (black)');
    expect(line).toMatchObject({ equipmentId: panel });
    await linkJobLine(ops(), { orderId, lineId: line.id, equipmentId: null });
    await linkJobLine(ops(), { orderId, lineId: line.id, equipmentId: black });
    await markListChecked(ops(), { orderId });
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
    // Set against the list again, the reading has nothing new to say.
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await state(orderId)).toBe('TO_ORDER');
    // The number still counts.
    await changeJobLine(ops(), { orderId, lineId: line.id, quantity: 12 });
    expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'SET', key: `set:${line.id}`, lineId: line.id, name: 'Helio 440 W panel, black frame', from: 12, to: 15 }]);
  });

  it('lets a line ordered and taken from stock as the wrong entry be none after all, and matched again with nothing on the quote left over', async () => {
    const black = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel, black frame' })).id;
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 5 }] });
    const stock = async () => {
      const row = (await listStock(ops())).find((s) => s.warehouse.id === store)!.items.find((i) => i.equipmentId === panel)!;
      return { onShelf: row.onShelf, held: row.held, free: row.free };
    };
    const { orderId } = await orderAt(w, 'PUSHED');
    // The reading took the black panels for the plain ones, and nobody saw it before ordering.
    await readQuote(orderId, [{ text: 'Helio 440W Mono (black)', quantity: 15, kind: 'GOODS', catalogueId: panel }]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    await markListChecked(ops(), { orderId });
    const line = await lineOf(orderId, 'Helio 440W Mono (black)');
    // Three from stock; eight on one order, come in at the warehouse; four on another, still to come.
    await changeJobLine(ops(), { orderId, lineId: line.id, quantity: 15, stockByHand: true, fromStock: 3, stockWarehouseId: store });
    const first = (await createPurchaseOrder(ops(), po())).id;
    await addPurchaseLine(ops(), { purchaseOrderId: first, equipmentId: panel, quantity: 8, orderId });
    await arrive(first);
    const second = await orderFor([orderId], { poNumber: 'PO-2' });
    expect(await stock()).toEqual({ onShelf: 13, held: 11, free: 2 });
    expect(await state(orderId)).toBe('ORDERED');

    await linkJobLine(ops(), { orderId, lineId: line.id, equipmentId: null });
    // The same line, with the quote's words, its number and where it came from; no longer the panel, nothing from stock.
    expect(await lineOf(orderId, 'Helio 440W Mono (black)')).toMatchObject({ id: line.id, equipmentId: null, quantity: 15, fromStock: 0, stockWarehouseId: null, otherSupply: 0, ordered: 0, source: 'QUOTE' });
    expect(await db.jobEquipment.findUniqueOrThrow({ where: { id: line.id } })).toMatchObject({ unitPriceCents: null });
    // What was ordered for the job is stock from this moment: what came in, and what is still to come.
    expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: first } })).toMatchObject({ orderId: null, arrivedPlace: 'WAREHOUSE', stockSince: w.clock.now() });
    expect(await db.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: second } })).toMatchObject({ orderId: null, arrivedOn: null, stockSince: w.clock.now() });
    // The three it took and the eight that came in for it are free.
    expect(await stock()).toEqual({ onShelf: 13, held: 0, free: 13 });
    const note = await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Operations updated the job', body: { contains: 'after all' } } });
    expect(note).toMatchObject({ opsSide: true });
    expect(note.body.split('\n')).toEqual([
      'Goods: Still missing',
      'Not Helio 440 W panel after all: 15 × Helio 440W Mono (black) (not in the catalogue yet)',
      'What was ordered for this job is for stock now: PO PO-1: 8 × Helio 440 W panel, PO PO-2: 4 × Helio 440 W panel',
      'Back in free stock: 3 × Helio 440 W panel at Main warehouse',
    ]);
    expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'ops.line_unlink' } })).toMatchObject({
      summary: expect.stringContaining('not Helio 440 W panel after all: 15 × Helio 440W Mono (black)'),
      before: expect.objectContaining({ equipmentId: panel, fromStock: 3, stockWarehouseId: store, name: 'Helio 440 W panel' }),
      after: expect.objectContaining({ equipmentId: null, fromStock: 0, purchaseLinesMovedToStock: 2 }),
    });
    // Still the quote's item by its words: nothing to add or take off.
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);

    // Matched to the right entry: the quote and the list agree, and the black panels are to order.
    await linkJobLine(ops(), { orderId, lineId: line.id, equipmentId: black });
    expect(await lineOf(orderId, 'Helio 440W Mono (black)')).toMatchObject({ equipmentId: black, name: 'Helio 440 W panel, black frame', quantity: 15 });
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
    expect(await listOpenNeeds(ops())).toMatchObject([{ orderId, equipmentId: black, missing: 15, blocked: null }]);
    // Only the number can still differ.
    await changeJobLine(ops(), { orderId, lineId: line.id, quantity: 14 });
    expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'SET', key: `set:${line.id}`, lineId: line.id, name: 'Helio 440 W panel, black frame', from: 14, to: 15 }]);
  });

  it('keeps a line its entry once some of it is at the site, or has left a warehouse for the job', async () => {
    const a = await orderAt(w, 'ACCEPTED');
    await need(a.orderId, panel, 10);
    const onSite = await orderFor([a.orderId]);
    await arrive(onSite, undefined, '2026-11-10', 'SITE');
    const panels = (await lines(a.orderId))[0]!;
    await expect(linkJobLine(ops(), { orderId: a.orderId, lineId: panels.id, equipmentId: null })).rejects.toMatchObject({ code: 'conflict', message: 'Some of these arrived on site for this job, so the line stays that entry.' });
    expect(await lines(a.orderId)).toMatchObject([{ equipmentId: panel, ordered: 10, arrived: 10 }]);
    expect((await getPurchaseOrder(ops(), onSite)).lines).toMatchObject([{ job: { orderId: a.orderId } }]);
    // The job's page knows which entry came in on site, so it does not ask first about what will be refused.
    expect((await getOperationsView(ops(), a.orderId))!.supply.purchaseOrders).toMatchObject([{ id: onSite, lines: [{ equipmentId: panel, arrivedPlace: 'SITE' }] }]);

    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: battery, counted: 2 }] });
    const b = await orderAt(w, 'ACCEPTED', second);
    await need(b.orderId, battery, 2, 2);
    await recordHeldGoodsOut(ops(), { orderId: b.orderId, equipmentId: battery, warehouseId: store, quantity: 1, reason: 'SENT' });
    const batteries = (await lines(b.orderId))[0]!;
    await expect(linkJobLine(ops(), { orderId: b.orderId, lineId: batteries.id, equipmentId: null })).rejects.toMatchObject({ code: 'conflict', message: 'Some of these left a warehouse for this job, so the line stays that entry.' });
    expect(await lines(b.orderId)).toMatchObject([{ equipmentId: battery, fromStock: 2, stockWarehouseId: store }]);
    // Nor about an entry that left a warehouse for the job.
    expect((await getOperationsView(ops(), b.orderId))!.supply.goneOut).toMatchObject([{ equipmentId: battery, reason: 'SENT', quantity: 1 }]);
    expect(await db.auditLog.count({ where: { action: 'ops.line_unlink' } })).toBe(0);
  });

  it('keeps why the list is to be checked until it is checked: written from the quote, reading differently, or accepted again', async () => {
    const reason = async (orderId: string) => [(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).listCheckReason, (await getOperationsView(ops(), orderId))!.supply.checkReason];
    const { orderId } = await orderAt(w, 'PUSHED');
    const panels = { text: 'Helio 440 W panel', quantity: 10, kind: 'GOODS', catalogueId: panel };
    await readQuote(orderId, [panels]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await reason(orderId)).toEqual(['WRITTEN', 'WRITTEN']);
    // The quote read again and reading differently while the list is still to be checked: the first reason stands.
    await readQuote(orderId, [{ ...panels, quantity: 12 }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await reason(orderId)).toEqual(['WRITTEN', 'WRITTEN']);
    await markListChecked(ops(), { orderId });
    expect(await reason(orderId)).toEqual([null, null]);

    // Set against the checked list again, the reading it was checked with has nothing new to say.
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await reason(orderId)).toEqual([null, null]);
    // Read again and saying something new, it differs from the list.
    await readQuote(orderId, [{ ...panels, quantity: 14 }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await reason(orderId)).toEqual(['DIFFERS', 'DIFFERS']);
    await markListChecked(ops(), { orderId });
    expect(await reason(orderId)).toEqual([null, null]);

    // Accepted again with a later submission, whose quote is not read yet.
    await returnHandoff(ops(), { orderId, reason: 'The customer wants a bigger system.' });
    await pushOrder(as(w.sam, w.clock), { orderId });
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await reason(orderId)).toEqual(['ACCEPTED_AGAIN', 'ACCEPTED_AGAIN']);
    await markListChecked(ops(), { orderId });
    expect(await reason(orderId)).toEqual([null, null]);

    // A list marked to be checked before the reason was kept has none to show.
    await db.opsJob.update({ where: { orderId }, data: { listCheckDue: true } });
    expect((await getOperationsView(ops(), orderId))!.supply).toMatchObject({ checkDue: true, checkReason: null });
  });

  it('keeps what the reading of the accepted quote listed when the list was checked, as the reader stored it, and nothing without a reading that listed something', async () => {
    const checkedWith = async (orderId: string) => (await db.opsJob.findUniqueOrThrow({ where: { orderId } })).listCheckedItems;
    /** The list to be checked again, and checked. */
    const checkAgain = async (orderId: string) => {
      await db.opsJob.update({ where: { orderId }, data: { listCheckDue: true } });
      await markListChecked(ops(), { orderId });
    };
    const { orderId } = await orderAt(w, 'PUSHED');
    const items = [
      { text: 'Helio 440 W panel, north roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
      { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null },
      { text: 'Helio 440 W panel, west roof', quantity: 8, kind: 'GOODS', catalogueId: panel },
    ];
    await readQuote(orderId, items);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await checkedWith(orderId)).toBeNull();
    await markListChecked(ops(), { orderId });
    // Line by line, in the quote's words and order, as the reader stored it: not matched to the catalogue.
    expect(await checkedWith(orderId)).toEqual(items);

    // A quote that could not be read, or was read and had nothing that could be listed, leaves nothing to keep.
    await readQuote(orderId, [], 'The pages are blank.', 'UNREADABLE');
    await checkAgain(orderId);
    expect(await checkedWith(orderId)).toBeNull();
    await readQuote(orderId, items);
    await checkAgain(orderId);
    expect(await checkedWith(orderId)).toEqual(items);
    await readQuote(orderId, []);
    await checkAgain(orderId);
    expect(await checkedWith(orderId)).toBeNull();

    // Accepted again, the job forgets it at once; nor does a later submission accepted before its quote was read leave anything.
    await readQuote(orderId, items);
    await checkAgain(orderId);
    expect(await checkedWith(orderId)).toEqual(items);
    await returnHandoff(ops(), { orderId, reason: 'The customer wants a bigger system.' });
    await pushOrder(as(w.sam, w.clock), { orderId });
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await checkedWith(orderId)).toBeNull();
    await markListChecked(ops(), { orderId });
    expect(await checkedWith(orderId)).toBeNull();
  });

  describe('the quote read after the list was checked', () => {
    type ReadItem = Parameters<typeof readQuote>[1][number];
    const marked = (orderId: string) => db.activity.count({ where: { orderId, summary: 'The quote reads differently from the list' } });
    /** The quote of the order's latest submission read, and set against the list as the assistant does: with the reading it replaces, if any. */
    const readAgain = async (orderId: string, items: ReadItem[], before: { status: string; items: ReadItem[] } | null) => {
      await readQuote(orderId, items);
      await inTx(db, (tx) => applyQuoteReading(tx, systemCtx(db, 'Assistant', w.clock.now), orderId, { before }));
    };

    it('is set against the list when operations accepted the order again before it was read: what the list was checked against is forgotten', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      const eight = [{ text: 'Helio 440 W panel', quantity: 8, kind: 'GOODS', catalogueId: panel }];
      await readQuote(orderId, eight);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      await markListChecked(ops(), { orderId });
      // The panels taken off, the order goes back to sales and comes back.
      await removeJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Helio 440 W panel')).id });
      await returnHandoff(ops(), { orderId, reason: 'The customer is changing the system.' });
      await pushOrder(as(w.sam, w.clock), { orderId });
      // Accepted before the new submission's quote is read: with nothing on the list, nothing is marked.
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ listCheckDue: false, listCheckedItems: null });
      // Operations list ten panels by hand. The new quote, read then, has eight, as the first one had.
      await need(orderId, panel, 10);
      expect(await state(orderId)).toBe('TO_ORDER');
      await readAgain(orderId, eight, null);
      expect(await state(orderId)).toBe('TO_CHECK');
      expect((await db.opsJob.findUniqueOrThrow({ where: { orderId } })).listCheckReason).toBe('DIFFERS');
      expect((await noteOf(orderId, 'The quote reads differently from the list')).split('\n')).toEqual(['Helio 440 W panel: 8 on the quote, 10 on the list', 'Go through the list before ordering.']);
      expect((await listOpenNeeds(ops())).map((n) => n.blocked)).toEqual(['CHECK']);
    });

    it('does not bring back a doubt operations settled once the catalogue has an entry named like the quote’s words', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      const once = [{ text: 'Bollard', quantity: 2, kind: 'GOODS', catalogueId: null }];
      const twice = [...once, { text: 'Bollard', quantity: 2, kind: 'GOODS', catalogueId: null }];
      await readQuote(orderId, once);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      await markListChecked(ops(), { orderId });
      // On two lines: 2, or 4 if they are separate. Checked with the 2 left as it is.
      await readAgain(orderId, twice, { status: 'READ', items: once });
      expect(await marked(orderId)).toBe(1);
      await markListChecked(ops(), { orderId });
      // On one line again: nothing to say.
      await readAgain(orderId, once, { status: 'READ', items: twice });
      expect(await marked(orderId)).toBe(1);
      // An entry for the bollard, which the reading now matches. On two lines again, it is what operations checked the list with.
      const bollard = (await createEquipment(ops(), { category: 'OTHER', name: 'Bollard' })).id;
      await readAgain(orderId, twice, { status: 'READ', items: once });
      expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toMatchObject([{ type: 'UNSURE', item: { equipmentId: bollard }, from: 2, to: 4 }]);
      expect(await state(orderId)).toBe('TO_ORDER');
      expect(await marked(orderId)).toBe(1);
    });

    it('does not mark the list again when it differs from the reading the list was checked against only in how the catalogue matches them now', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      // The reading took the panels for the catalogue's. Operations keep one more on the list on purpose.
      const read = { text: 'Helio 440W mono panel', quantity: 15, kind: 'GOODS', catalogueId: panel };
      await readQuote(orderId, [read]);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      await changeJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Helio 440W mono panel')).id, quantity: 16 });
      await markListChecked(ops(), { orderId });
      // The quote could not be read once; then the entry is switched off.
      await readQuote(orderId, [], 'The pages are blank.', 'UNREADABLE');
      await updateEquipment(ops(), { equipmentId: panel, category: 'PANEL', name: 'Helio 440 W panel', isActive: false });
      // Read again, the panels match no entry now; nor does the reading the list was checked against, matched now: the two list the same.
      const unmatched = { ...read, catalogueId: null };
      await readAgain(orderId, [unmatched], { status: 'UNREADABLE', items: [] });
      expect((await quoteDifferences(db, orderId)).differences).toMatchObject([{ type: 'SET', from: 16, to: 15 }]);
      expect(await state(orderId)).toBe('TO_ORDER');
      expect(await marked(orderId)).toBe(0);
      // Another number is something new.
      await readAgain(orderId, [{ ...unmatched, quantity: 14 }], { status: 'READ', items: [unmatched] });
      expect(await state(orderId)).toBe('TO_CHECK');
      expect(await marked(orderId)).toBe(1);
    });

    it('does not bring back a doubt operations settled once the reader takes the item for an entry added since under another name', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      const once = [{ text: 'Bollard', quantity: 2, kind: 'GOODS', catalogueId: null }];
      const twice = [...once, ...once];
      await readQuote(orderId, once);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      await markListChecked(ops(), { orderId });
      // On two lines: 2, or 4 if they are separate. Checked with the 2 left as it is.
      await readAgain(orderId, twice, { status: 'READ', items: once });
      expect(await marked(orderId)).toBe(1);
      await markListChecked(ops(), { orderId });
      // An entry for the bollard under another name, and the line matched to it. Read again, the reader takes both lines for it.
      const bollard = (await createEquipment(ops(), { category: 'OTHER', name: 'Traffic bollard 600 mm' })).id;
      await linkJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Bollard')).id, equipmentId: bollard });
      const guessed = twice.map((i) => ({ ...i, catalogueId: bollard }));
      await readAgain(orderId, guessed, { status: 'READ', items: twice });
      expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toMatchObject([{ type: 'UNSURE', item: { equipmentId: bollard }, from: 2, to: 4 }]);
      expect(await state(orderId)).toBe('TO_ORDER');
      expect(await marked(orderId)).toBe(1);
      // Only for the comparison: both readings are kept as the reader stored them.
      expect((await db.opsJob.findUniqueOrThrow({ where: { orderId } })).listCheckedItems).toEqual(twice);
      expect((await db.quoteReading.findFirstOrThrow({ where: { orderId } })).items).toEqual(guessed);
    });

    it('does not mark the list again when the reader takes the item by an entry it found by name before the entry was renamed', async () => {
      const bollard = (await createEquipment(ops(), { category: 'OTHER', name: 'Bollard' })).id;
      const { orderId } = await orderAt(w, 'PUSHED');
      // The reader gave the bollard no entry: it is the entry by its name. Operations keep a spare on the list on purpose.
      const read = { text: 'Bollard', quantity: 2, kind: 'GOODS', catalogueId: null };
      await readQuote(orderId, [read]);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      const line = await lineOf(orderId, 'Bollard');
      expect(line).toMatchObject({ equipmentId: bollard });
      await changeJobLine(ops(), { orderId, lineId: line.id, quantity: 3 });
      await markListChecked(ops(), { orderId });
      // The entry renamed, the quote read again: the reader takes the bollard for it.
      await updateEquipment(ops(), { equipmentId: bollard, category: 'OTHER', name: 'Traffic bollard 600 mm', isActive: true });
      await readAgain(orderId, [{ ...read, catalogueId: bollard }], { status: 'READ', items: [read] });
      expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'SET', key: `set:${line.id}`, lineId: line.id, name: 'Traffic bollard 600 mm', from: 3, to: 2 }]);
      expect(await state(orderId)).toBe('TO_ORDER');
      expect(await marked(orderId)).toBe(0);
    });

    it('does not mark the list again when the reader takes the item for an entry switched on again since it was read', async () => {
      const bollard = (await createEquipment(ops(), { category: 'OTHER', name: 'Traffic bollard 600 mm' })).id;
      await updateEquipment(ops(), { equipmentId: bollard, category: 'OTHER', name: 'Traffic bollard 600 mm', isActive: false });
      const { orderId } = await orderAt(w, 'PUSHED');
      // The entry is switched off: the reader gives the bollard none. Operations keep a spare on the list on purpose.
      const read = { text: 'Bollard', quantity: 2, kind: 'GOODS', catalogueId: null };
      await readQuote(orderId, [read]);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      const line = await lineOf(orderId, 'Bollard');
      expect(line).toMatchObject({ equipmentId: null });
      await changeJobLine(ops(), { orderId, lineId: line.id, quantity: 3 });
      await markListChecked(ops(), { orderId });
      // Switched on again, the quote read again: the reader takes the bollard for it.
      await updateEquipment(ops(), { equipmentId: bollard, category: 'OTHER', name: 'Traffic bollard 600 mm', isActive: true });
      await readAgain(orderId, [{ ...read, catalogueId: bollard }], { status: 'READ', items: [read] });
      expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'SET', key: `set:${line.id}`, lineId: line.id, name: 'Bollard', from: 3, to: 2 }]);
      expect(await state(orderId)).toBe('TO_ORDER');
      expect(await marked(orderId)).toBe(0);
    });

    it('marks the list again when the reader takes the item for another entry than before', async () => {
      const bollard = (await createEquipment(ops(), { category: 'OTHER', name: 'Traffic bollard 600 mm' })).id;
      const tall = (await createEquipment(ops(), { category: 'OTHER', name: 'Traffic bollard 900 mm' })).id;
      const { orderId } = await orderAt(w, 'PUSHED');
      const read = { text: 'Bollard', quantity: 2, kind: 'GOODS', catalogueId: bollard };
      await readQuote(orderId, [read]);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      await changeJobLine(ops(), { orderId, lineId: (await lineOf(orderId, 'Bollard')).id, quantity: 3 });
      await markListChecked(ops(), { orderId });
      // Read again, the reader takes the bollard for the other entry.
      await readAgain(orderId, [{ ...read, catalogueId: tall }], { status: 'READ', items: [read] });
      expect(await state(orderId)).toBe('TO_CHECK');
      expect(await marked(orderId)).toBe(1);
    });

    it('marks the list again when the reader takes one of two lines in the same words for another entry than before, whichever line it is', async () => {
      const bollard = (await createEquipment(ops(), { category: 'OTHER', name: 'Traffic bollard 600 mm' })).id;
      const tall = (await createEquipment(ops(), { category: 'OTHER', name: 'Traffic bollard 900 mm' })).id;
      // The quote lists the bollard twice, in its summary and in its detail. The reader takes the first line for an entry and gives the second none.
      const bare: ReadItem = { text: 'Bollard', quantity: 2, kind: 'GOODS', catalogueId: null };
      const read = [{ ...bare, catalogueId: bollard }, bare];
      // Read again, it takes the first line for the other entry, or the second, and gives the other line none. An order each.
      const cases: [Record<string, unknown>, ReadItem[]][] = [
        [{}, [{ ...bare, catalogueId: tall }, bare]],
        [second, [bare, { ...bare, catalogueId: tall }]],
      ];
      for (const [customer, again] of cases) {
        const { orderId } = await orderAt(w, 'PUSHED', customer);
        await readQuote(orderId, read);
        await acceptHandoff(ops(), { orderId, depositReceived: true });
        // One line, of the first entry. Operations keep a spare on the list on purpose.
        const line = await lineOf(orderId, 'Bollard');
        expect(line).toMatchObject({ equipmentId: bollard, quantity: 2 });
        await changeJobLine(ops(), { orderId, lineId: line.id, quantity: 3 });
        await markListChecked(ops(), { orderId });
        await readAgain(orderId, again, { status: 'READ', items: read });
        expect((await quoteDifferences(db, orderId)).differences).toEqual([{ type: 'SET', key: `set:${line.id}`, lineId: line.id, name: 'Traffic bollard 600 mm', from: 3, to: 2 }]);
        expect(await state(orderId)).toBe('TO_CHECK');
        expect((await db.opsJob.findUniqueOrThrow({ where: { orderId } })).listCheckReason).toBe('DIFFERS');
        expect(await marked(orderId)).toBe(1);
        expect((await noteOf(orderId, 'The quote reads differently from the list')).split('\n')).toEqual(['Traffic bollard 600 mm: 2 on the quote, 3 on the list', 'Go through the list before ordering.']);
      }
    });

    it('keeps a line from the quote paired with it when operations change what it is, read again as before or otherwise', async () => {
      const { orderId } = await orderAt(w, 'PUSHED');
      // The reading took the backup circuit for goods, which would hold the job up until they are ordered.
      const circuit = { text: 'Backup circuit', quantity: 1, kind: 'GOODS', catalogueId: null };
      const freight = { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null };
      await readQuote(orderId, [circuit, freight]);
      await acceptHandoff(ops(), { orderId, depositReceived: true });
      const line = await lineOf(orderId, 'Backup circuit');
      expect(line).toMatchObject({ kind: 'GOODS', source: 'QUOTE' });
      await changeJobLine(ops(), { orderId, lineId: line.id, quantity: 1, kind: 'WORK' });
      expect(await lineOf(orderId, 'Backup circuit')).toMatchObject({ id: line.id, kind: 'WORK', source: 'QUOTE' });
      // Still the quote's item, by its words: nothing to add or take off.
      expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toEqual([]);
      await markListChecked(ops(), { orderId });
      expect(await state(orderId)).toBe('ARRIVED');

      // Read again as goods, or as work: the list says what the quote says.
      for (const kind of ['GOODS', 'WORK']) {
        await readAgain(orderId, [{ ...circuit, kind }, freight], { status: 'READ', items: [circuit, freight] });
        expect((await quoteDifferences(db, orderId, { unsure: true })).differences).toEqual([]);
        expect(await state(orderId)).toBe('ARRIVED');
      }
      // Read again with two: the line is to be set, and stays work.
      await readAgain(orderId, [{ ...circuit, quantity: 2 }, freight], { status: 'READ', items: [circuit, freight] });
      expect(await state(orderId)).toBe('TO_CHECK');
      const { differences } = await quoteDifferences(db, orderId);
      expect(differences).toEqual([{ type: 'SET', key: `set:${line.id}`, lineId: line.id, name: 'Backup circuit', from: 1, to: 2 }]);
      await applyQuoteDifference(ops(), { orderId, key: differences[0]!.key });
      expect(await lineOf(orderId, 'Backup circuit')).toMatchObject({ id: line.id, kind: 'WORK', quantity: 2, source: 'QUOTE' });
    });
  });

  it('is to be checked again when operations accept the order again, whatever the new submission’s quote says', async () => {
    const sam = () => as(w.sam, w.clock);
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 10, kind: 'GOODS', catalogueId: panel }]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    await markListChecked(ops(), { orderId });
    expect(await state(orderId)).toBe('TO_ORDER');
    const again = async () => {
      await returnHandoff(ops(), { orderId, reason: 'The customer wants a bigger system.' });
      await pushOrder(sam(), { orderId });
    };

    // Accepted again before the new submission's quote has been read.
    await again();
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await state(orderId)).toBe('TO_CHECK');
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Accepted again: the list is to be checked' } })).toMatchObject({
      opsSide: true,
      body: 'Accepted again with submission 2. Check the list against that submission’s quote before ordering.',
    });
    expect(await db.auditLog.count({ where: { orderId, action: 'ops.list_recheck' } })).toBe(1);
    // Nothing is ordered from the old list meanwhile.
    const open = await listOpenNeeds(ops());
    expect(open.map((n) => n.blocked)).toEqual(['CHECK']);
    await expect(createPurchaseOrder(ops(), { ...po(), needIds: open.map((n) => n.needId) })).rejects.toMatchObject({ code: 'conflict' });
    expect((await lines(orderId)).map((l) => [l.name, l.quantity])).toEqual([['Helio 440 W panel', 10]]);

    // Accepted again with a quote read that says what the list says: to be checked all the same.
    await markListChecked(ops(), { orderId });
    await again();
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 10, kind: 'GOODS', catalogueId: panel }]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await state(orderId)).toBe('TO_CHECK');
    expect(await db.activity.count({ where: { orderId, summary: 'Accepted again: the list is to be checked' } })).toBe(2);

    // Accepted again with a quote that reads differently: the note says where.
    await markListChecked(ops(), { orderId });
    await again();
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 20, kind: 'GOODS', catalogueId: panel }], 'A bigger system.');
    w.clock.advanceMinutes(5);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await state(orderId)).toBe('TO_CHECK');
    const notes = await db.activity.findMany({ where: { orderId, summary: 'Accepted again: the list is to be checked' }, orderBy: { occurredAt: 'desc' } });
    expect(notes[0]!.body).toBe('Accepted again with submission 4. Check the list against that submission’s quote before ordering.\nHelio 440 W panel: 20 on the quote, 10 on the list\nFrom the assistant: A bigger system.');
    // The list is left as it is: operations go through it.
    expect((await lines(orderId)).map((l) => [l.name, l.quantity])).toEqual([['Helio 440 W panel', 10]]);
  });

  it('is not marked again when the quote is read again and says what it said before', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    const items = [{ text: 'Helio 440 W panel', quantity: 15, kind: 'GOODS', catalogueId: panel }];
    await readQuote(orderId, items);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    // Operations put one more panel on the list on purpose, and checked it.
    await need(orderId, panel, 16);
    await markListChecked(ops(), { orderId });
    const before = { status: 'READ', items };
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before }));
    expect(await state(orderId)).toBe('TO_ORDER');
    // The same, in other words and order, is the same.
    await readQuote(orderId, [{ text: 'Solar panels', quantity: 15, kind: 'GOODS', catalogueId: panel }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before }));
    expect(await state(orderId)).toBe('TO_ORDER');
    // Saying something new, it is.
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 17, kind: 'GOODS', catalogueId: panel }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before }));
    expect(await state(orderId)).toBe('TO_CHECK');
    // A reading before that found nothing, or none, leaves the differences of a new reading to count.
    await markListChecked(ops(), { orderId });
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 18, kind: 'GOODS', catalogueId: panel }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'UNREADABLE', items: [] } }));
    expect(await state(orderId)).toBe('TO_CHECK');
    await markListChecked(ops(), { orderId });
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 19, kind: 'GOODS', catalogueId: panel }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: null }));
    expect(await state(orderId)).toBe('TO_CHECK');
  });

  it('is not marked again when the quote is read again with the lines it adds up on one line', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    const roofs = [
      { text: 'Helio 440 W panel, north roof', quantity: 10, kind: 'GOODS', catalogueId: panel },
      { text: 'Helio 440 W panel, west roof', quantity: 6, kind: 'GOODS', catalogueId: panel },
    ];
    await readQuote(orderId, roofs);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    // Operations keep a line of their own on purpose, which the quote does not have, and check the list.
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: 'Spare panel clips', quantity: 4 });
    expect((await quoteDifferences(db, orderId)).differences).toMatchObject([{ type: 'TAKE_OFF', name: 'Spare panel clips' }]);
    await markListChecked(ops(), { orderId });
    // The same submission's quote, read again, has the sixteen panels on one line: nothing new to check.
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 16, kind: 'GOODS', catalogueId: panel }]);
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId, { before: { status: 'READ', items: roofs } }));
    expect(await state(orderId)).toBe('TO_ORDER');
    expect(await db.activity.count({ where: { orderId, summary: 'The quote reads differently from the list' } })).toBe(0);
  });

  it('names the check, not the goods, when the list is still to be checked against the quote', async () => {
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 20 }] });
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 15, kind: 'GOODS', catalogueId: panel }]);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    // Every panel comes from stock: the goods are here, the list is not checked yet.
    await need(orderId, panel, 15, 15);
    expect(await state(orderId)).toBe('TO_CHECK');
    const joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
    await expect(updateOpsJob(ops(), booking(orderId, joe))).rejects.toMatchObject({
      message: 'Check this job’s list against the quote first.',
      fieldErrors: {
        installerId: 'Check this job’s list against the quote first. Book the electrician once it is checked.',
        installDate: 'Check this job’s list against the quote first. Set the date once it is checked.',
      },
    });
    await expect(addInstallerToJob(ops(), { orderId, name: 'Sue Spark' })).rejects.toMatchObject({ code: 'conflict', message: 'Check this job’s list against the quote first. Book the electrician once it is checked.' });

    await markListChecked(ops(), { orderId });
    expect(await state(orderId)).toBe('ARRIVED');
    await updateOpsJob(ops(), booking(orderId, joe));
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ installerId: joe });
  });

  it('is not written from a quote while the order is not with operations, or for a job that keeps no list', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await readQuote(orderId, [{ text: 'Helio 440 W panel', quantity: 15, kind: 'GOODS', catalogueId: panel }]);
    // Waiting for operations: nothing to write yet.
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await db.jobEquipment.count({ where: { orderId } })).toBe(0);
    // A job from before the list was kept goes by what was noted about its stock.
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    await db.jobEquipment.deleteMany({ where: { orderId } });
    await db.opsJob.update({ where: { orderId }, data: { supplyTracked: false, listCheckDue: false } });
    await inTx(db, (tx) => applyQuoteReading(tx, ops(), orderId));
    expect(await db.jobEquipment.count({ where: { orderId } })).toBe(0);
  });
});
