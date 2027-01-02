// Goods on their way to the customer's house: brought over from another warehouse where a job has
// too few in stock, brought from the warehouse to the customer, and where a purchase order is to
// be delivered. Goods at a warehouse are not with the customer, and the status says which it is.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  arrivalGroup,
  cancelTransfer,
  createEquipment,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  freeStockOf,
  getOperationsView,
  getOrderProgress,
  getPurchaseOrder,
  getWarehouse,
  listOpenNeeds,
  listStock,
  listTransfers,
  loadJobCosts,
  markDelivered,
  markJobDone,
  markListChecked,
  markNotDelivered,
  markPurchaseArrived,
  markTransferArrived,
  opsWorkbench,
  orderStatuses,
  parseDateOnly,
  recordHeldGoodsOut,
  recordStockCount,
  setJobEquipment,
  setTransferDay,
  startTransfer,
  takeBackGoodsOut,
  undoTransferArrival,
  updateOpsJob,
  updatePurchaseOrder,
  updateWarehouse,
  type StockTransferInput,
} from '../src';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let battery: string;
let panel: string;
let perth: string;
let adelaide: string;
let supplierId: string;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const at = (when: string) => {
  w.clock.current = new Date(when);
};
const count = (warehouseId: string, counts: Record<string, number>) => recordStockCount(ops(), { warehouseId, counts: Object.entries(counts).map(([equipmentId, counted]) => ({ equipmentId, counted })) });
const list = (orderId: string, equipmentId: string, quantity: number) => setJobEquipment(ops(), { orderId, equipmentId, quantity });
const stockAt = async (warehouseId: string, equipmentId: string) => {
  const row = (await listStock(ops())).find((s) => s.warehouse.id === warehouseId)?.items.find((i) => i.equipmentId === equipmentId);
  return row ? [row.onShelf, row.held, row.free] : [0, 0, 0];
};
const view = async (orderId: string) => (await getOperationsView(ops(), orderId))!;
const lineOf = async (orderId: string, equipmentId: string) => (await view(orderId)).supply.lines.find((l) => l.equipmentId === equipmentId)!;
const status = async (orderId: string) => (await orderStatuses(db, [orderId], w.clock.now())).get(orderId)!;
const said = async (orderId: string, summary: string) => (await db.activity.findMany({ where: { orderId, summary }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((a) => a.body);
/** A job in Western Australia, its list already checked. */
const job = async (over: Record<string, unknown> = {}) => (await orderAt(w, 'ACCEPTED', { suburb: 'Fremantle', state: 'WA', postcode: '6160', ...over })).orderId;

// The world begins on Tuesday 10 November 2026.
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13.5 kWh battery', priceCents: 640_000, weightGrams: 118_000 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 14_500, weightGrams: 22_000 })).id;
  perth = (await createWarehouse(ops(), { name: 'Perth store', states: ['WA'] })).id;
  adelaide = (await createWarehouse(ops(), { name: 'Adelaide store', states: ['SA'] })).id;
});

describe('a job with too few in the warehouse that serves it', () => {
  // One battery stands in Perth and five in Adelaide, and the job needs two.
  const short = async (): Promise<string> => {
    await count(perth, { [battery]: 1 });
    await count(adelaide, { [battery]: 5 });
    const orderId = await job();
    await list(orderId, battery, 2);
    return orderId;
  };
  const move = (orderId: string | null, over: Partial<StockTransferInput> = {}) => startTransfer(ops(), { equipmentId: battery, quantity: 1, fromWarehouseId: adelaide, to: perth, orderId, expectedOn: null, ...over });

  it('keeps the one that is there, and says where the other could come from: one is to order, not two', async () => {
    const orderId = await short();
    expect(await lineOf(orderId, battery)).toMatchObject({ quantity: 2, fromStock: 1, stockWarehouse: 'Perth store', missing: 1 });
    expect((await freeStockOf(db, [battery])).get(battery)).toEqual([{ warehouseId: adelaide, warehouse: 'Adelaide store', free: 5 }]);
    expect((await listOpenNeeds(ops())).map((n) => [n.equipment, n.missing])).toEqual([['Stratus 13.5 kWh battery', 1]]);
    // Ordering for it takes the one that is missing.
    const { id } = await createPurchaseOrder(ops(), { supplierId, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, needIds: [(await lineOf(orderId, battery)).id] });
    expect((await getPurchaseOrder(ops(), id)).lines.map((l) => [l.equipment, l.quantity])).toEqual([['Stratus 13.5 kWh battery', 1]]);
    expect(await lineOf(orderId, battery)).toMatchObject({ fromStock: 1, ordered: 1, missing: 0, awaited: 1 });
  });

  it('has it brought over instead of ordering: it is on its way, then held for the job where it came in', async () => {
    const orderId = await short();
    // No more than the job is short of.
    await expect(move(orderId, { quantity: 2 })).rejects.toMatchObject({ fieldErrors: { quantity: 'The job needs only 1 more.' } });
    const { id } = await move(orderId, { expectedOn: day('2026-11-13'), note: ' With the  Friday truck ' });
    // Off the one shelf from now on, and on no other yet. Nothing is left to order.
    expect(await stockAt(adelaide, battery)).toEqual([4, 0, 4]);
    expect(await stockAt(perth, battery)).toEqual([1, 1, 0]);
    expect(await listOpenNeeds(ops())).toEqual([]);
    expect(await lineOf(orderId, battery)).toMatchObject({ missing: 0, awaited: 1 });
    expect((await view(orderId)).supply.transfers).toMatchObject([{ id, equipment: 'Stratus 13.5 kWh battery', quantity: 1, from: 'Adelaide store', to: 'Perth store', expectedOn: day('2026-11-13'), arrivedOn: null, note: 'With the Friday truck' }]);
    expect(await status(orderId)).toMatchObject({ key: 'TO_WAREHOUSE', holder: 'NOBODY', detail: 'Expected 13 Nov 2026', late: false });
    expect(await said(orderId, 'Goods brought over from another warehouse')).toEqual(['On their way: 1 × Stratus 13.5 kWh battery from Adelaide store to Perth store\nExpected on 13 Nov 2026\nGoods: On the way, not all here yet']);
    expect(await listTransfers(ops())).toMatchObject([{ id, job: { orderId }, late: false, canUndo: false }]);

    // A day that passes without them makes the job late, and a new day puts it right.
    at('2026-11-16T01:00:00Z');
    expect(await status(orderId)).toMatchObject({ key: 'TO_WAREHOUSE', holder: 'OPERATIONS', late: true });
    expect((await listTransfers(ops()))[0]).toMatchObject({ late: true });
    await expect(setTransferDay(ops(), { transferId: id, expectedOn: day('2026-11-09') })).rejects.toMatchObject({ fieldErrors: { expectedOn: 'They cannot be expected before they left.' } });
    await setTransferDay(ops(), { transferId: id, expectedOn: day('2026-11-18') });
    expect(await status(orderId)).toMatchObject({ detail: 'Expected 18 Nov 2026', late: false });

    at('2026-11-17T01:00:00Z');
    await expect(markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-18') })).rejects.toMatchObject({ fieldErrors: { arrivedOn: expect.any(String) } });
    await markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-17') });
    expect(await stockAt(perth, battery)).toEqual([2, 2, 0]);
    expect((await view(orderId)).supply.state).toBe('ARRIVED');
    // Everything is at the warehouse, which is not at the customer's.
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', holder: 'OPERATIONS', detail: 'In the warehouse, delivery not arranged yet' });
    expect(await said(orderId, 'Goods arrived')).toEqual(['Brought over from Adelaide store, arrived at Perth store on 17 Nov 2026: 1 × Stratus 13.5 kWh battery\nGoods: In the warehouse, kept for this job\nThe goods this job needs are here: the electrician and the customer can be booked.']);
    expect(await db.notification.count({ where: { userId: w.ops.id, type: 'ops.goods_arrived' } })).toBe(1);
    // No longer on its way; the page of either warehouse has it, where the arrival can be taken back.
    expect(await listTransfers(ops())).toEqual([]);
    for (const id of [perth, adelaide]) expect((await getWarehouse(ops(), id)).transfers).toMatchObject([{ arrivedOn: day('2026-11-17'), canUndo: true }]);
  });

  it('is taken back where it was entered by mistake: the arrival, and the transfer itself', async () => {
    const orderId = await short();
    const { id } = await move(orderId);
    await markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-10') });
    await expect(markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict' });
    await expect(cancelTransfer(ops(), { transferId: id })).rejects.toMatchObject({ code: 'conflict' });
    await undoTransferArrival(ops(), { transferId: id });
    expect(await stockAt(perth, battery)).toEqual([1, 1, 0]);
    expect(await status(orderId)).toMatchObject({ key: 'TO_WAREHOUSE', detail: 'Brought over from another warehouse' });
    // Pressed twice, it is the same.
    await undoTransferArrival(ops(), { transferId: id });
    expect((await said(orderId, 'Operations updated the job')).filter((body) => body.startsWith('Not arrived after all: 1 × Stratus 13.5 kWh battery from Adelaide store to Perth store'))).toHaveLength(1);

    await cancelTransfer(ops(), { transferId: id });
    expect(await stockAt(adelaide, battery)).toEqual([5, 0, 5]);
    expect(await lineOf(orderId, battery)).toMatchObject({ missing: 1, awaited: 0 });
    expect(await status(orderId)).toMatchObject({ key: 'TO_ORDER' });
    await expect(cancelTransfer(ops(), { transferId: id })).rejects.toMatchObject({ code: 'not_found' });
    expect((await db.auditLog.findMany({ where: { entityType: 'StockTransfer' }, orderBy: { id: 'asc' } })).every((a) => a.orderId === orderId)).toBe(true);
  });

  it('can have it brought straight to the customer', async () => {
    const orderId = await short();
    const { id } = await move(orderId, { to: 'SITE', expectedOn: day('2026-11-12') });
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', label: 'On the way to the customer', detail: 'Expected 12 Nov 2026' });
    await markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-10') });
    // It is at the customer's and on no shelf. The other one still has to be brought there.
    expect(await stockAt(perth, battery)).toEqual([1, 1, 0]);
    expect(await lineOf(orderId, battery)).toMatchObject({ onSite: 1 });
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', detail: 'In the warehouse, delivery not arranged yet' });
    await markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') });
    expect(await status(orderId)).toMatchObject({ key: 'TO_BOOK' });
    // Both cost the job what goods from stock cost.
    const [cost] = (await loadJobCosts(db, [orderId])).values();
    expect(cost!.goods).toMatchObject([{ units: 2, extra: 0, amountCents: 1_280_000 }]);
  });

  it('is for operations, for goods that are free, and for a list that is checked', async () => {
    const orderId = await short();
    await expect(startTransfer(as(w.sam, w.clock), { equipmentId: battery, quantity: 1, fromWarehouseId: adelaide, to: perth, orderId, expectedOn: null })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(move(orderId, { to: adelaide })).rejects.toMatchObject({ fieldErrors: { to: 'They are there already. Choose another place.' } });
    await expect(move(orderId, { equipmentId: '', quantity: 0, fromWarehouseId: '', to: '' })).rejects.toMatchObject({ fieldErrors: { equipmentId: expect.any(String), quantity: expect.any(String), from: expect.any(String), to: expect.any(String) } });
    await expect(move(null, { to: 'SITE' })).rejects.toMatchObject({ fieldErrors: { to: 'Goods for stock go to a warehouse.' } });
    await expect(move(orderId, { expectedOn: day('2026-11-09') })).rejects.toMatchObject({ fieldErrors: { expectedOn: 'This day is past.' } });
    await expect(move(null, { quantity: 6 })).rejects.toMatchObject({ fieldErrors: { quantity: 'Only 5 are free at Adelaide store.' } });
    await expect(move(null, { fromWarehouseId: perth, to: adelaide })).rejects.toMatchObject({ fieldErrors: { quantity: 'None are free at Perth store.' } });
    await expect(move(orderId, { equipmentId: panel })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('does not have this on its list') });
    await db.opsJob.update({ where: { orderId }, data: { listCheckDue: true } });
    await expect(move(orderId)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('check its list against the quote') });
    expect(await db.stockTransfer.count()).toBe(0);
    await expect(listTransfers(as(w.sam, w.clock))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('is served by goods for stock that come over as well, like by any other arrival', async () => {
    const orderId = await short();
    const { id } = await move(null, { quantity: 3 });
    // One of the three is kept for the job from the moment they leave: nothing is left to order, and it waits for them.
    expect(await status(orderId)).toMatchObject({ key: 'TO_WAREHOUSE' });
    const waits = { fromStock: 1, missing: 0, awaited: 1, kept: [{ kind: 'SHELF', id: perth, quantity: 1 }, { kind: 'TRANSFER', id, quantity: 1, from: 'Adelaide store' }] };
    expect(await lineOf(orderId, battery)).toMatchObject(waits);
    expect((await getWarehouse(ops(), perth)).transfers).toMatchObject([{ id, quantity: 3, arrivedOn: null, kept: [{ orderId, quantity: 1 }] }]);
    await markTransferArrived(ops(), { transferId: id, arrivedOn: day('2026-11-10') });
    // One of the three is the job's now, the other two are free.
    expect(await stockAt(perth, battery)).toEqual([4, 2, 2]);
    expect(await lineOf(orderId, battery)).toMatchObject({ fromStock: 2, missing: 0 });
    // They had not come in after all: the job waits for its one again.
    await undoTransferArrival(ops(), { transferId: id });
    expect(await stockAt(perth, battery)).toEqual([1, 1, 0]);
    expect(await lineOf(orderId, battery)).toMatchObject(waits);
  });

  it('leaves from and comes to warehouses that are in use', async () => {
    const orderId = await short();
    await updateWarehouse(ops(), { warehouseId: adelaide, name: 'Adelaide store', states: ['SA'], isActive: true });
    const spare = (await createWarehouse(ops(), { name: 'Spare store' })).id;
    await updateWarehouse(ops(), { warehouseId: spare, name: 'Spare store', isActive: false });
    await expect(move(orderId, { to: spare })).rejects.toMatchObject({ fieldErrors: { to: 'Choose a warehouse, or the customer.' } });
    await expect(move(orderId, { fromWarehouseId: spare })).rejects.toMatchObject({ fieldErrors: { from: 'Choose a warehouse from the list.' } });
  });
});

describe('the delivery to the customer', () => {
  /** A job whose panels are all at the store in Perth, kept for it. */
  const kept = async (): Promise<string> => {
    await count(perth, { [panel]: 30 });
    const orderId = await job();
    await list(orderId, panel, 12);
    return orderId;
  };
  const arrange = (orderId: string, deliveryEta: string | null, over: Record<string, unknown> = {}) => updateOpsJob(ops(), { orderId, deliveryMode: 'DELIVERY', deliveryEta: deliveryEta ? day(deliveryEta) : null, ...over });
  const todo = async (orderId: string) => (await view(orderId)).todo.find((t) => t.key === 'delivery');

  it('is arranged, waited for, and done when somebody says that the goods are there', async () => {
    const orderId = await kept();
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', detail: 'In the warehouse, delivery not arranged yet' });
    expect(await todo(orderId)).toMatchObject({ state: 'NOW', title: 'Arrange the delivery to the customer' });
    await arrange(orderId, null);
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', detail: 'In the warehouse, day of the delivery not known yet' });
    // Tomorrow is the day: until then there is nothing to do, and the goods are not there.
    await arrange(orderId, '2026-11-11');
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', label: 'On the way to the customer', holder: 'NOBODY', detail: 'To be delivered on 11 Nov 2026', late: false });
    expect(await todo(orderId)).toMatchObject({ state: 'WAITING', detail: 'On 11 Nov 2026' });
    expect((await view(orderId)).items.find((i) => i.key === 'delivery')).toMatchObject({ done: false, detail: 'To be delivered on 11 Nov 2026' });
    expect((await getOrderProgress(as(w.sam, w.clock), orderId)).job).toMatchObject({ delivery: 'To be delivered on 11 Nov 2026', goods: [{ state: 'HERE' }] });
    // On the day it is to be said, and from the day after it is late.
    at('2026-11-11T01:00:00Z');
    expect(await todo(orderId)).toMatchObject({ state: 'NOW', title: 'Say that the equipment was delivered', detail: 'It is to be there today.' });
    at('2026-11-12T01:00:00Z');
    expect(await todo(orderId)).toMatchObject({ state: 'URGENT' });
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', late: true });
    expect((await opsWorkbench(ops())).counts.find((c) => c.key === 'TO_CUSTOMER')).toMatchObject({ count: 1, late: 1 });

    await expect(markDelivered(as(w.sam, w.clock), { orderId, deliveredOn: day('2026-11-11') })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(markDelivered(ops(), { orderId, deliveredOn: null })).rejects.toMatchObject({ fieldErrors: { deliveredOn: 'Enter the day it was delivered.' } });
    await expect(markDelivered(ops(), { orderId, deliveredOn: day('2026-11-13') })).rejects.toMatchObject({ fieldErrors: { deliveredOn: 'This day is still to come.' } });
    await markDelivered(ops(), { orderId, deliveredOn: day('2026-11-11') });
    // The twelve left the store, and the eighteen nobody needs stay there.
    expect(await stockAt(perth, panel)).toEqual([18, 0, 18]);
    expect(await status(orderId)).toMatchObject({ key: 'TO_BOOK', label: 'To install, no electrician booked', detail: 'Electrician and date to book' });
    expect(await todo(orderId)).toBeUndefined();
    expect((await view(orderId)).supply.goneOut).toMatchObject([{ reason: 'SENT', quantity: 12, warehouse: 'Perth store' }]);
    expect(await said(orderId, 'Equipment delivered to the customer')).toEqual(['Delivered on 11 Nov 2026\nFrom Perth store: 12 × Helio 440 W panel']);
    expect((await getOrderProgress(as(w.sam, w.clock), orderId)).job).toMatchObject({ delivery: 'Delivered on 11 Nov 2026', goods: [{ state: 'DELIVERED' }] });
    await expect(markDelivered(ops(), { orderId, deliveredOn: day('2026-11-11') })).rejects.toMatchObject({ code: 'conflict', message: 'The equipment is with the customer already.' });

    // The installation uses what is at the customer's: nothing leaves the store a second time.
    await markJobDone(ops(), { orderId });
    expect(await stockAt(perth, panel)).toEqual([18, 0, 18]);
    expect((await db.stockMovement.groupBy({ by: ['reason'], where: { orderId }, _sum: { quantity: true } })).map((g) => [g.reason, g._sum.quantity])).toEqual([['SENT', -12]]);
  });

  it('is taken back where it was pressed by mistake, and says where a shelf is to be counted again', async () => {
    const orderId = await kept();
    await arrange(orderId, '2026-11-11');
    await markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') });
    expect(await markNotDelivered(ops(), { orderId })).toEqual({ countAgain: false });
    expect(await stockAt(perth, panel)).toEqual([30, 12, 18]);
    // The day it was to be delivered on is on record as before.
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', detail: 'To be delivered on 11 Nov 2026' });
    expect(await said(orderId, 'Equipment not delivered after all')).toEqual(['Back on the shelf at Perth store, held for the job: 12 × Helio 440 W panel']);
    await expect(markNotDelivered(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'The equipment is not marked as delivered.' });

    w.clock.advanceMinutes(5);
    await markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') });
    w.clock.advanceMinutes(5);
    await count(perth, { [panel]: 30 });
    w.clock.advanceMinutes(5);
    expect(await markNotDelivered(ops(), { orderId })).toEqual({ countAgain: true });
    expect((await said(orderId, 'Equipment not delivered after all'))[1]).toContain('Perth store was counted since they were said to have left: count them there again.');
  });

  it('takes the rest where some went to the customer before, and is open again when a part of it comes back', async () => {
    const orderId = await kept();
    await recordHeldGoodsOut(ops(), { orderId, equipmentId: panel, warehouseId: perth, quantity: 5, reason: 'SENT' });
    // Five of twelve: the goods are not with the customer yet.
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER' });
    w.clock.advanceMinutes(5);
    await markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') });
    expect((await view(orderId)).supply.goneOut.map((g) => g.quantity)).toEqual([7, 5]);
    expect(await status(orderId)).toMatchObject({ key: 'TO_BOOK' });
    await takeBackGoodsOut(ops(), { orderId, movementId: (await view(orderId)).supply.goneOut[0]!.id });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ deliveredOn: null, deliveredAt: null });
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER' });
  });

  it('is not said before everything is here, nor where nothing is to be brought', async () => {
    const orderId = await job();
    await list(orderId, panel, 12);
    await expect(markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('not all here yet') });
    await db.opsJob.update({ where: { orderId }, data: { listCheckDue: true } });
    await expect(markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict', message: 'Check this job’s list against the quote first.' });
    await markListChecked(ops(), { orderId });
    // What the customer has already is no delivery of ours.
    await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 12, otherSupply: 12 });
    await expect(markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict' });
    expect(await status(orderId)).toMatchObject({ key: 'TO_BOOK' });
  });

  it('needs no step where the electrician fetches the goods', async () => {
    const orderId = await kept();
    await updateOpsJob(ops(), { orderId, deliveryMode: 'PICKUP', deliveryEta: null });
    expect(await status(orderId)).toMatchObject({ key: 'TO_BOOK' });
    expect(await todo(orderId)).toBeUndefined();
    await markJobDone(ops(), { orderId });
    expect(await stockAt(perth, panel)).toEqual([18, 0, 18]);
  });
});

describe('a purchase order', () => {
  it('says where its goods are to go, and the jobs on it say so', async () => {
    const orderId = await job();
    await list(orderId, panel, 12);
    const input = { supplierId, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, expectedOn: day('2026-11-20') };
    const needIds = [(await lineOf(orderId, panel)).id];
    await expect(createPurchaseOrder(ops(), { ...input, needIds, shipTo: 'NOWHERE' })).rejects.toMatchObject({ fieldErrors: { shipTo: expect.any(String) } });
    const { id } = await createPurchaseOrder(ops(), { ...input, needIds, shipTo: 'SITE' });
    expect((await getPurchaseOrder(ops(), id)).shipTo).toMatchObject({ site: true });
    expect(await status(orderId)).toMatchObject({ key: 'TO_CUSTOMER', label: 'On the way to the customer', holder: 'SUPPLIER', detail: 'Expected 20 Nov 2026' });
    // Changed to a warehouse, they go there first.
    await updatePurchaseOrder(ops(), { ...input, purchaseOrderId: id, freightCents: null, shipTo: perth });
    expect((await view(orderId)).supply.purchaseOrders[0]!.shipTo).toEqual({ site: false, warehouse: 'Perth store' });
    expect(await status(orderId)).toMatchObject({ key: 'TO_WAREHOUSE', label: 'On the way to the warehouse', detail: 'Expected 20 Nov 2026' });
    // A correction that says nothing about it leaves it.
    await updatePurchaseOrder(ops(), { ...input, purchaseOrderId: id, freightCents: null });
    expect((await getPurchaseOrder(ops(), id)).shipTo).toEqual({ site: false, id: perth, name: 'Perth store' });

    // They may come in somewhere else after all: the arrival says where. At the customer's, nothing is left to bring.
    const lineIds = (await getPurchaseOrder(ops(), id)).lines.map((l) => l.id);
    await markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds, arrivedOn: day('2026-11-10'), freightCents: null, places: { [arrivalGroup(orderId)]: 'SITE' } });
    expect(await status(orderId)).toMatchObject({ key: 'TO_BOOK' });
    await expect(markDelivered(ops(), { orderId, deliveredOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict', message: 'The equipment is with the customer already.' });
  });
});
