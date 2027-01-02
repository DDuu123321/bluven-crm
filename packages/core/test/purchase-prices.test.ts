// What one costs on a purchase order: entered with the order, line by line or for all lines of a
// thing, before and after it has arrived, and what the job and the catalogue make of it.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addPurchaseLine,
  createEquipment,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  confirmFinalPayment,
  getJobCost,
  getPurchaseOrder,
  listEquipment,
  listOpenNeeds,
  markJobDone,
  markPurchaseArrived,
  arrivalGroup,
  parseDateOnly,
  setJobEquipment,
  takePriceIntoCatalogue,
  updatePurchaseLine,
} from '../src';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let supplierId: string;
let panel: string;
let battery: string;
let store: string;
let orderId: string;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const need = (job: string, equipmentId: string, quantity: number, fromStock = 0) => setJobEquipment(ops(), { orderId: job, equipmentId, quantity, stockByHand: true, fromStock, stockWarehouseId: fromStock > 0 ? store : null });
/** Orders everything the jobs need, with what one costs by the name of the thing and the job. */
const order = async (price: (n: { equipment: string; orderId: string }) => number | null | undefined) => {
  const open = await listOpenNeeds(ops());
  const prices = Object.fromEntries(open.flatMap((n) => { const p = price(n); return p === undefined ? [] : [[n.needId, p]]; }));
  return (await createPurchaseOrder(ops(), { supplierId, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null, needIds: open.map((n) => n.needId), prices })).id;
};
const costOf = async (job = orderId) => (await getJobCost(as(w.fin, w.clock), job))!;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440', priceCents: 10_000 })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13' })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  orderId = (await orderAt(w, 'ACCEPTED')).orderId;
  await need(orderId, panel, 20);
  await need(orderId, battery, 1);
});

describe('what one costs on a purchase order', () => {
  it('is offered from the catalogue, kept with the line, and what the job counts', async () => {
    const open = await listOpenNeeds(ops());
    expect(open.map((n) => [n.equipment, n.priceCents]).sort()).toEqual([['Helio 440', 10_000], ['Stratus 13', null]]);
    await expect(order((n) => (n.equipment === 'Helio 440' ? -5 : null))).rejects.toMatchObject({ fieldErrors: { [`price-${open.find((n) => n.equipment === 'Helio 440')!.needId}`]: expect.any(String) } });
    const id = await order((n) => (n.equipment === 'Helio 440' ? 9_500 : undefined));
    const view = await getPurchaseOrder(ops(), id);
    expect(view.lines.map((l) => [l.equipment, l.quantity, l.unitPriceCents, l.cataloguePriceCents]).sort()).toEqual([['Helio 440', 20, 9_500, 10_000], ['Stratus 13', 1, null, null]]);
    expect([view.goodsCents, view.unpriced]).toEqual([190_000, 1]);
    expect(await costOf()).toMatchObject({ goods: expect.arrayContaining([expect.objectContaining({ name: 'Helio 440', priceCents: 9_500, amountCents: 190_000 })]), warnings: expect.arrayContaining(['No price for Stratus 13 in the catalogue.']) });
    // What was ordered at which price can be read afterwards.
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'purchase.create' } })).toMatchObject({ after: { lines: expect.arrayContaining([expect.objectContaining({ equipment: 'Helio 440', unitPriceCents: 9_500 })]) } });
  });

  it('can be put right at any time, after the goods have come as well, for one line or for all of the thing', async () => {
    const other = (await orderAt(w, 'ACCEPTED', second)).orderId;
    await need(other, panel, 10);
    const id = await order(() => null);
    const lines = async () => (await getPurchaseOrder(ops(), id)).lines.filter((l) => l.equipment === 'Helio 440').map((l) => [l.quantity, l.unitPriceCents, l.alike]);
    const first = (await getPurchaseOrder(ops(), id)).lines.find((l) => l.equipment === 'Helio 440' && l.quantity === 20)!;
    await updatePurchaseLine(ops(), { lineId: first.id, quantity: 20, unitPriceCents: 9_000 });
    expect(await lines()).toEqual([[20, 9_000, 1], [10, null, 1]]);
    await markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [first.id], arrivedOn: day('2026-11-10'), freightCents: null, places: { [arrivalGroup(orderId)]: store } });
    await expect(updatePurchaseLine(ops(), { lineId: first.id, quantity: 19, unitPriceCents: 9_000 })).rejects.toMatchObject({ code: 'conflict' });
    await updatePurchaseLine(ops(), { lineId: first.id, quantity: 20, unitPriceCents: 9_200, othersToo: true });
    expect(await lines()).toEqual([[20, 9_200, 1], [10, 9_200, 1]]);
    expect([(await costOf()).goods.find((g) => g.name === 'Helio 440')!.amountCents, (await costOf(other)).goods[0]!.amountCents]).toEqual([184_000, 92_000]);
    // Emptied, it costs what the catalogue says again. A change of the number alone leaves the price.
    await updatePurchaseLine(ops(), { lineId: first.id, quantity: 20, unitPriceCents: null });
    expect((await costOf()).goods.find((g) => g.name === 'Helio 440')!.amountCents).toBe(200_000);
    const second10 = (await getPurchaseOrder(ops(), id)).lines.find((l) => l.quantity === 10)!;
    await updatePurchaseLine(ops(), { lineId: second10.id, quantity: 12 });
    expect(await lines()).toEqual([[20, null, 1], [12, 9_200, 1]]);
    // What things cost is not on the timeline, which the salesperson reads.
    expect(await db.activity.count({ where: { OR: [{ body: { contains: '92.00' } }, { body: { contains: '90.00' } }] } })).toBe(0);
    for (const who of [w.sam, w.fin]) await expect(updatePurchaseLine(as(who, w.clock), { lineId: first.id, quantity: 20, unitPriceCents: 1 })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('can become the price in the catalogue', async () => {
    const id = await order((n) => (n.equipment === 'Stratus 13' ? 655_000 : null));
    const line = (name: string) => getPurchaseOrder(ops(), id).then((v) => v.lines.find((l) => l.equipment === name)!);
    await expect(takePriceIntoCatalogue(ops(), { lineId: (await line('Helio 440')).id })).rejects.toMatchObject({ code: 'conflict' });
    await takePriceIntoCatalogue(ops(), { lineId: (await line('Stratus 13')).id });
    expect((await listEquipment(db)).find((e) => e.id === battery)).toMatchObject({ priceCents: 655_000 });
    expect(await line('Stratus 13')).toMatchObject({ unitPriceCents: 655_000, cataloguePriceCents: 655_000 });
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: battery, quantity: 2, orderId: null, unitPriceCents: 640_000 });
    const view = await getPurchaseOrder(ops(), id);
    expect([view.goodsCents, view.unpriced]).toEqual([655_000 + 2 * 640_000 + 20 * 10_000, 0]);
  });

  it('stays what it was for a job that is paid, whatever the catalogue says later', async () => {
    const id = await order((n) => (n.equipment === 'Helio 440' ? 9_500 : 600_000));
    const view = await getPurchaseOrder(ops(), id);
    await markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: view.lines.map((l) => l.id), arrivedOn: day('2026-11-10'), freightCents: null, places: { [arrivalGroup(orderId)]: store } });
    await markJobDone(ops(), { orderId });
    await confirmFinalPayment(ops(), { orderId, amountCents: 810_000, receivedOn: day('2026-11-10'), note: '' });
    await db.equipment.updateMany({ data: { priceCents: 1 } });
    expect((await costOf()).goods.map((g) => [g.name, g.amountCents]).sort()).toEqual([['Helio 440', 190_000], ['Stratus 13', 600_000]]);
  });
});
