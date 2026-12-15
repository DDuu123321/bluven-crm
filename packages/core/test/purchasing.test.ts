// Ordering and deliveries: the lists operations keeps, what a job needs, the purchase orders,
// what has arrived, the rule that nothing is booked before the goods are here, and the reminder
// to pay the supplier.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addInstallerToJob,
  addPurchaseLine,
  createEquipment,
  createInstaller,
  createPurchaseOrder,
  createSupplier,
  deletePurchaseOrder,
  getOperationsView,
  getOrderTimeline,
  getPurchaseOrder,
  listEquipment,
  listJobsBeingArranged,
  listOpenNeeds,
  listOpsJobs,
  listPurchaseOrders,
  listSuppliers,
  markJobDone,
  markPurchaseArrived,
  markPurchasePaid,
  parseDateOnly,
  purchasingCounts,
  removeJobEquipment,
  removePurchaseLine,
  runPurchasingReminders,
  setJobEquipment,
  systemCtx,
  undoPurchaseArrival,
  updateEquipment,
  updateOpsJob,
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
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const day = (s: string) => parseDateOnly(s)!;
const at = (iso: string) => {
  w.clock.current = new Date(iso);
};
const ops = () => as(w.ops, w.clock);
// The clock starts on 10 November 2026, around midday in Sydney.
const po = (over: Partial<PurchaseOrderInput> = {}): PurchaseOrderInput => ({ supplierId, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, ...over });
const need = (orderId: string, equipmentId: string, quantity: number, fromStock = 0) => setJobEquipment(ops(), { orderId, equipmentId, quantity, fromStock });
const state = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply.state;
const lineIds = async (purchaseOrderId: string) => (await getPurchaseOrder(ops(), purchaseOrderId)).lines.map((l) => l.id);
/** Orders everything the given jobs still need, on one purchase order. */
const orderFor = async (orderIds: string[], over: Partial<PurchaseOrderInput> = {}) => {
  const open = (await listOpenNeeds(ops())).filter((n) => orderIds.includes(n.orderId));
  return (await createPurchaseOrder(ops(), { ...po(over), needIds: open.map((n) => n.needId) })).id;
};
const arrive = async (purchaseOrderId: string, ids?: string[], on = '2026-11-10') => markPurchaseArrived(ops(), { purchaseOrderId, lineIds: ids ?? (await lineIds(purchaseOrderId)), arrivedOn: day(on), freightCents: null });
const booking = (orderId: string, installerId: string): OpsJobInput => ({ orderId, caStatus: 'TODO', caReference: '', stcPlatform: '', stcReference: '', installerId, installDate: day('2026-12-12'), deliveryMode: '', deliveryEta: null });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel' })).id;
  inverter = (await createEquipment(ops(), { category: 'INVERTER', name: 'Corona 6 kW inverter' })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13.5 kWh battery' })).id;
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
});

describe('what a job needs', () => {
  it('is listed by operations while the job is being arranged, and says how the job stands', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    expect(await state(orderId)).toBe('UNLISTED');
    await expect(setJobEquipment(as(w.sam, w.clock), { orderId, equipmentId: panel, quantity: 15, fromStock: 0 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setJobEquipment(as(w.manager, w.clock), { orderId, equipmentId: panel, quantity: 15, fromStock: 0 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(need(orderId, panel, 0)).rejects.toMatchObject({ fieldErrors: { quantity: expect.any(String) } });
    await expect(need(orderId, panel, 15, 16)).rejects.toMatchObject({ fieldErrors: { fromStock: 'No more can come from stock than the job needs.' } });
    await expect(need(orderId, 'eqp_nothing', 15)).rejects.toMatchObject({ fieldErrors: { equipmentId: expect.any(String) } });

    await need(orderId, panel, 15);
    await need(orderId, inverter, 1, 1);
    let view = (await getOperationsView(ops(), orderId))!;
    expect(view.supply).toMatchObject({ tracked: true, state: 'TO_ORDER', needs: [{ name: 'Helio 440 W panel', quantity: 15, missing: 15, awaited: 0 }, { name: 'Corona 6 kW inverter', quantity: 1, fromStock: 1, missing: 0 }] });
    expect(view.items.find((i) => i.key === 'purchase')).toEqual({ key: 'purchase', label: 'Equipment', done: false, detail: '1 of 2 still to order' });
    // The same line again changes the numbers, and the same numbers again say nothing.
    await need(orderId, panel, 16, 4);
    const entries = await db.activity.count({ where: { orderId } });
    await need(orderId, panel, 16, 4);
    expect(await db.activity.count({ where: { orderId } })).toBe(entries);
    expect((await listOpenNeeds(ops())).map((n) => [n.orderNo.length > 0, n.equipment, n.missing])).toEqual([[true, 'Helio 440 W panel', 12]]);

    // Everything from the shelf: the goods are here without an order.
    await need(orderId, panel, 16, 16);
    view = (await getOperationsView(ops(), orderId))!;
    expect(view).toMatchObject({ waitsForGoods: false, supply: { state: 'ARRIVED' } });
    expect(view.items.find((i) => i.key === 'purchase')).toMatchObject({ done: true, detail: 'In stock' });
    expect(await db.notification.count({ where: { userId: w.ops.id, type: 'ops.goods_arrived' } })).toBe(1);

    // It is operations' side of the order: the managers read it, the salesperson does not.
    const lines = async (who: typeof w.sam) => (await getOrderTimeline(as(who, w.clock), orderId)).filter((a) => a.body.includes('Equipment:')).length;
    expect(await lines(w.manager)).toBe(4);
    expect(await lines(w.sam)).toBe(0);
    expect(await db.auditLog.count({ where: { orderId, action: { in: ['ops.equipment_add', 'ops.equipment_change'] } } })).toBe(4);

    // Once the job is installed the list is closed.
    await markJobDone(ops(), { orderId });
    await expect(need(orderId, battery, 1)).rejects.toMatchObject({ code: 'conflict' });
    await expect(removeJobEquipment(ops(), { orderId, needId: view.supply.needs[0]!.id })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('can lose a line again, and what was ordered for it comes in for stock', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, panel, 15);
    await need(orderId, battery, 1);
    const id = await orderFor([orderId]);
    expect(await state(orderId)).toBe('ORDERED');
    const batteryNeed = (await getOperationsView(ops(), orderId))!.supply.needs.find((n) => n.equipmentId === battery)!;
    await expect(removeJobEquipment(as(w.sam, w.clock), { orderId, needId: batteryNeed.id })).rejects.toMatchObject({ code: 'forbidden' });
    await removeJobEquipment(ops(), { orderId, needId: batteryNeed.id });
    expect((await getOperationsView(ops(), orderId))!.supply.needs.map((n) => n.name)).toEqual(['Helio 440 W panel']);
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

  it('covers what the ticked jobs still need: one customer, or a batch of them', async () => {
    const a = await orderAt(w, 'ACCEPTED');
    const b = await orderAt(w, 'ACCEPTED', second);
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
    // Ticking a line that is covered by now orders nothing twice.
    const again = await createPurchaseOrder(ops(), { ...po({ poNumber: 'PO-2' }), needIds: open.map((n) => n.needId) });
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
    await expect(addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: battery, quantity: 1, orderId })).rejects.toMatchObject({ fieldErrors: { orderId: expect.stringContaining('equipment list') } });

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
    await expect(markPurchaseArrived(as(w.sam, w.clock), { purchaseOrderId: id, lineIds: [panels!], arrivedOn: day('2026-11-10'), freightCents: null })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [], arrivedOn: null, freightCents: -1 })).rejects.toMatchObject({ fieldErrors: { lineIds: expect.any(String), arrivedOn: expect.any(String), freight: expect.any(String) } });
    await expect(arrive(id, [panels!], '2026-11-11')).rejects.toMatchObject({ fieldErrors: { arrivedOn: 'This day is still to come.' } });
    await expect(arrive(id, [panels!], '2026-11-09')).rejects.toMatchObject({ fieldErrors: { arrivedOn: expect.stringContaining('before they were ordered') } });

    // The panels came, the battery did not: the job still waits.
    await markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [panels!], arrivedOn: day('2026-11-10'), freightCents: 9_500 });
    expect(await getPurchaseOrder(ops(), id)).toMatchObject({ freightCents: 9_500, canDelete: false, lines: [{ arrivedOn: day('2026-11-10') }, { arrivedOn: null }] });
    expect((await getOperationsView(ops(), orderId))!).toMatchObject({ waitsForGoods: true, supply: { state: 'ORDERED', needs: [{ awaited: 0 }, { awaited: 1 }] } });
    expect(await db.notification.count({ where: { type: 'ops.goods_arrived' } })).toBe(0);
    await expect(arrive(id, [panels!])).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('already marked') });

    // The battery comes a week later. Freight left empty keeps what was noted.
    at('2026-11-17T01:00:00Z');
    const colleague = await (await import('./helpers')).makeUser(['OPS'], 'Pat Ops');
    await arrive(id, [batteries!], '2026-11-17');
    expect(await getPurchaseOrder(ops(), id)).toMatchObject({ freightCents: 9_500, lines: [{ arrivedOn: day('2026-11-10') }, { arrivedOn: day('2026-11-17') }] });
    expect((await getOperationsView(ops(), orderId))!).toMatchObject({ waitsForGoods: false, supply: { state: 'ARRIVED' } });
    expect((await getOperationsView(ops(), orderId))!.items.find((i) => i.key === 'purchase')).toMatchObject({ done: true, detail: 'Arrived' });
    // Everyone in operations is told, the one who marked it too, in the CRM only. Nobody else is.
    const told = await db.notification.findMany({ where: { type: 'ops.goods_arrived' }, select: { userId: true, emailStatus: true, orderId: true } });
    expect(told.map((n) => n.userId).sort()).toEqual([w.ops.id, colleague.id].sort());
    expect(told.every((n) => n.emailStatus === 'NONE' && n.orderId === orderId)).toBe(true);
    const arrivals = await db.activity.findMany({ where: { orderId, summary: 'Goods arrived' }, orderBy: { id: 'asc' } });
    expect(arrivals.map((a) => a.opsSide)).toEqual([true, true]);
    expect(arrivals[0]!.body).toBe('PO PO-1 from Southern Supply, arrived on 10 Nov 2026: 15 × Helio 440 W panel');
    expect(arrivals[1]!.body).toContain('Everything this job needs is here');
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

  it('leaves a job from before equipment was listed as it was, until something is listed on it', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
    // As the upgrade leaves the jobs that were already there.
    await db.opsJob.update({ where: { orderId }, data: { supplyTracked: false, purchaseStatus: 'ORDERED' } });
    let view = (await getOperationsView(ops(), orderId))!;
    expect(view).toMatchObject({ waitsForGoods: false, supply: { tracked: false, state: null, needs: [] } });
    expect(view.items.find((i) => i.key === 'purchase')).toEqual({ key: 'purchase', label: 'Stock', done: true, detail: 'Ordered' });
    expect((await listOpsJobs(ops(), 'IN_PROGRESS'))[0]!.supply).toBeNull();
    await updateOpsJob(ops(), booking(orderId, joe));
    expect(await listOpenNeeds(ops())).toEqual([]);

    // The first line on its list brings it under the rule. What is booked stays booked.
    await need(orderId, panel, 15);
    view = (await getOperationsView(ops(), orderId))!;
    expect(view).toMatchObject({ waitsForGoods: true, supply: { tracked: true, state: 'TO_ORDER' } });
    expect(view.items.find((i) => i.key === 'purchase')).toMatchObject({ label: 'Equipment', done: false });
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
