// Stock the CRM keeps for jobs by itself: what is free on a shelf goes to the jobs that wait for
// it, the job accepted first before the others, so that only what stock does not cover is left to
// order. And the other way round: a shelf that turns out to hold fewer than were kept takes them
// back from the job accepted last. Lines a person decides are in stock-and-cost.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addJobLine,
  addPurchaseLine,
  arrivalGroup,
  cancelOrder,
  changeJobLine,
  createEquipment,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  getOperationsView,
  getPurchaseOrder,
  listOpenNeeds,
  listStock,
  listWarehouses,
  markJobDone,
  markListChecked,
  markPurchaseArrived,
  parseDateOnly,
  recordHeldGoodsOut,
  recordStockCount,
  removeJobLine,
  serveWaitingJobs,
  setJobEquipment,
  takeJobLineFromStock,
  undoPurchaseArrival,
  updatePurchaseLine,
  updateWarehouse,
} from '../src';
import { recordsTranslator } from '../src/i18n/records';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let supplierId: string;
let panel: string;
let inverter: string;
let store: string;
let north: string;
let poSeq = 0;
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const third = { phone: '0400 777 888', email: 'third@example.com', address: '3 Third Rd' };
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
/** Lists goods on a job and leaves what comes from stock to the CRM. */
const list = (orderId: string, equipmentId: string, quantity: number, otherSupply = 0) => setJobEquipment(ops(), { orderId, equipmentId, quantity, otherSupply });
const count = (warehouseId: string, counts: Record<string, number>, takeBackKept = false) => recordStockCount(ops(), { warehouseId, counts: Object.entries(counts).map(([equipmentId, counted]) => ({ equipmentId, counted })), takeBackKept });
const stockAt = async (warehouseId: string, equipmentId: string) => {
  const row = (await listStock(ops())).find((s) => s.warehouse.id === warehouseId)?.items.find((i) => i.equipmentId === equipmentId);
  return row ? { onShelf: row.onShelf, held: row.held, free: row.free } : { onShelf: 0, held: 0, free: 0 };
};
const view = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply;
const state = async (orderId: string) => (await view(orderId)).state;
/** A line of a job as far as stock goes: [from stock, at which warehouse, still to order]. */
const lineOf = async (orderId: string, equipmentId: string) => {
  const l = (await view(orderId)).lines.find((x) => x.equipmentId === equipmentId)!;
  return { id: l.id, fromStock: l.fromStock, at: l.stockWarehouseId, missing: l.missing, byHand: l.stockByHand };
};
const taken = async (orderId: string, equipmentId: string) => {
  const l = await lineOf(orderId, equipmentId);
  return [l.fromStock, l.at, l.missing];
};
/** A purchase order for stock that has come in at a warehouse. Returns the id of its line. */
const stockArrives = async (equipmentId: string, quantity: number, warehouseId: string): Promise<string> => {
  const { id } = await createPurchaseOrder(ops(), { supplierId, poNumber: `PO-${++poSeq}`, quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null });
  await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId, quantity, orderId: null });
  const line = (await getPurchaseOrder(ops(), id)).lines[0]!;
  await markPurchaseArrived(ops(), { purchaseOrderId: id, lineIds: [line.id], arrivedOn: day('2026-11-10'), freightCents: null, places: { [arrivalGroup(null)]: warehouseId } });
  return line.id;
};
const notes = async (orderId: string, summary: string) => (await db.activity.findMany({ where: { orderId, summary }, orderBy: { createdAt: 'asc' } })).map((a) => a.body);
/** The next job accepted a minute after the one before, so that the order they were accepted in is certain. */
const accepted = async (over: Record<string, unknown> = {}) => {
  w.clock.advanceMinutes(1);
  return (await orderAt(w, 'ACCEPTED', over)).orderId;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  poSeq = 0;
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
  inverter = (await createEquipment(ops(), { category: 'INVERTER', name: 'Corona 6 kW inverter', priceCents: 100_000, weightGrams: 15_000 })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  north = (await createWarehouse(ops(), { name: 'North store' })).id;
});

describe('free stock is kept for the jobs that wait for it', () => {
  it('as soon as the goods are listed: only what stock does not cover is left to order', async () => {
    await count(store, { [panel]: 12, [inverter]: 1 });
    const a = await accepted();
    await list(a, panel, 20);
    // Twelve were on the shelf: they are the job's now, and eight are to order.
    expect(await taken(a, panel)).toEqual([12, store, 8]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 12, held: 12, free: 0 });
    expect((await listOpenNeeds(ops())).map((n) => [n.equipment, n.missing])).toEqual([['Helio 440 W panel', 8]]);
    expect(await state(a)).toBe('TO_ORDER');
    // The job says so on its own timeline, on operations' side, and it is the CRM that did it.
    const said = await db.activity.findFirstOrThrow({ where: { orderId: a, summary: 'Stock kept for the job' } });
    expect(said).toMatchObject({ opsSide: true, actorId: null, actorLabel: 'System', body: 'Kept at Main warehouse: 12 × Helio 440 W panel\nGoods: Still missing' });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'ops.stock_kept' } })).toMatchObject({ orderId: a, actorId: null, actorLabel: 'System', summary: expect.stringContaining('stock kept for the job') });

    // A line stock covers in full is never to order: the job that needs nothing else can be booked.
    const b = await accepted(second);
    await list(b, inverter, 1);
    expect(await taken(b, inverter)).toEqual([1, store, 0]);
    expect(await state(b)).toBe('ARRIVED');
    expect((await notes(b, 'Stock kept for the job'))[0]).toContain('the electrician and the customer can be booked');
    expect(await db.notification.count({ where: { userId: w.ops.id, type: 'ops.goods_arrived', orderId: b } })).toBe(1);
    // What comes another way is not taken from the shelf as well.
    const c = await accepted(third);
    await count(store, { [panel]: 15 });
    expect(await taken(a, panel)).toEqual([15, store, 5]);
    await count(north, { [inverter]: 4 });
    await list(c, inverter, 3, 2);
    expect(await taken(c, inverter)).toEqual([1, north, 0]);
  });

  it('the job accepted first before the others, whatever was listed first', async () => {
    const a = await accepted();
    const b = await accepted(second);
    await list(b, panel, 10);
    await list(a, panel, 10);
    expect((await listOpenNeeds(ops())).map((n) => [n.orderId, n.missing])).toEqual([[a, 10], [b, 10]]);
    // Fifteen are counted onto the shelf: the job accepted first is covered, the other gets the rest.
    await count(store, { [panel]: 15 });
    expect(await taken(a, panel)).toEqual([10, store, 0]);
    expect(await taken(b, panel)).toEqual([5, store, 5]);
    expect(await state(a)).toBe('ARRIVED');
    expect(await state(b)).toBe('TO_ORDER');
    // A delivery for stock comes in: the job that still waits is served from it, and the rest stays free.
    await stockArrives(panel, 8, store);
    expect(await taken(b, panel)).toEqual([10, store, 0]);
    expect(await state(b)).toBe('ARRIVED');
    expect(await stockAt(store, panel)).toEqual({ onShelf: 23, held: 20, free: 3 });
    expect(await listOpenNeeds(ops())).toEqual([]);
  });

  it('a line takes from one warehouse: the one that covers it, otherwise the fuller, and more from the same one later', async () => {
    await count(store, { [panel]: 6 });
    await count(north, { [panel]: 12 });
    const a = await accepted();
    await list(a, panel, 10);
    // The North store covers the ten; the main warehouse would not.
    expect(await taken(a, panel)).toEqual([10, north, 0]);
    const b = await accepted(second);
    await list(b, panel, 9);
    // Neither covers nine now: the fuller shelf gives what it has, and the rest is to order.
    expect(await taken(b, panel)).toEqual([6, store, 3]);
    expect(await stockAt(north, panel)).toEqual({ onShelf: 12, held: 10, free: 2 });
    // More at the line's own warehouse goes to it. What is free elsewhere is not the CRM's to take for it.
    await count(store, { [panel]: 7 });
    expect(await taken(b, panel)).toEqual([7, store, 2]);
    // The one-click step does not take from a second warehouse either: a line is moved in its Change window, by hand.
    await expect(takeJobLineFromStock(ops(), { orderId: b, lineId: (await lineOf(b, panel)).id, warehouseId: north, count: 2 })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('before the list is checked too, and never for a line a person decides', async () => {
    await count(store, { [panel]: 10, [inverter]: 2 });
    const a = await accepted();
    // A list written from the quote is checked before anything is ordered. What is in stock for it is kept, so whoever checks it sees that.
    await db.opsJob.update({ where: { orderId: a }, data: { listCheckDue: true } });
    await list(a, panel, 4);
    expect(await taken(a, panel)).toEqual([4, store, 0]);
    expect(await state(a)).toBe('TO_CHECK');
    await markListChecked(ops(), { orderId: a });
    expect(await state(a)).toBe('ARRIVED');

    // A person takes a line into their own hands: the CRM leaves it as they set it.
    await setJobEquipment(ops(), { orderId: a, equipmentId: inverter, quantity: 2, stockByHand: true, fromStock: 0, stockWarehouseId: null });
    expect(await lineOf(a, inverter)).toMatchObject({ fromStock: 0, missing: 2, byHand: true });
    await count(store, { [inverter]: 3 });
    expect(await taken(a, inverter)).toEqual([0, null, 2]);
    // Handed back to the CRM, it is served at once.
    await changeJobLine(ops(), { orderId: a, lineId: (await lineOf(a, inverter)).id, quantity: 2, stockByHand: false });
    expect(await lineOf(a, inverter)).toMatchObject({ fromStock: 2, at: store, missing: 0, byHand: false });
    // What a person fills in for a line the CRM keeps stock for is not taken: the line follows the stock.
    await changeJobLine(ops(), { orderId: a, lineId: (await lineOf(a, inverter)).id, quantity: 2, fromStock: 0, stockWarehouseId: null });
    expect(await taken(a, inverter)).toEqual([2, store, 0]);
  });

  it('from a warehouse that serves the job’s state, or jobs anywhere', async () => {
    await expect(createWarehouse(ops(), { name: 'Perth store', states: ['Western Australia'] })).rejects.toMatchObject({ fieldErrors: { states: expect.any(String) } });
    const perth = (await createWarehouse(ops(), { name: 'Perth store', states: ['wa'] })).id;
    expect((await listWarehouses(db)).map((x) => [x.name, x.states])).toEqual([['Main warehouse', []], ['North store', []], ['Perth store', ['WA']]]);
    await count(perth, { [panel]: 10 });
    // A job in New South Wales is not given stock that stands in Perth.
    const nsw = await accepted();
    await list(nsw, panel, 4);
    expect(await taken(nsw, panel)).toEqual([0, null, 4]);
    expect(await serveWaitingJobs(db)).toEqual({ matched: 0, kept: 0 });
    // A job in Western Australia is.
    const wa = await accepted({ ...second, suburb: 'Fremantle', state: 'WA', postcode: '6160' });
    await list(wa, panel, 4);
    expect(await taken(wa, panel)).toEqual([4, perth, 0]);
    // The state's own warehouse comes before one for jobs anywhere, where both cover the line.
    await count(store, { [inverter]: 5 });
    await count(perth, { [inverter]: 2 });
    await list(wa, inverter, 1);
    expect(await taken(wa, inverter)).toEqual([1, perth, 0]);
    // A person can take from Perth for the job in New South Wales all the same, and the line stays there.
    await takeJobLineFromStock(ops(), { orderId: nsw, lineId: (await lineOf(nsw, panel)).id, warehouseId: perth, count: 1 });
    expect(await taken(nsw, panel)).toEqual([1, perth, 3]);
    // Once the warehouse serves jobs in both states, what is free there goes to the jobs that wait in either.
    await updateWarehouse(ops(), { warehouseId: perth, name: 'Perth store', states: ['WA', 'NSW', 'nsw'], isActive: true });
    expect(await taken(nsw, panel)).toEqual([4, perth, 0]);
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'warehouse.update' } })).toMatchObject({ before: expect.objectContaining({ states: ['WA'] }), after: expect.objectContaining({ states: ['NSW', 'WA'] }) });
    // With no state named it serves jobs anywhere.
    await updateWarehouse(ops(), { warehouseId: perth, name: 'Perth store', states: [], isActive: true });
    expect((await listWarehouses(db)).find((x) => x.id === perth)!.states).toEqual([]);
  });

  it('and what a job lets go is passed on to the next one', async () => {
    await count(store, { [panel]: 10 });
    const a = await accepted();
    const b = await accepted(second);
    const c = await accepted(third);
    await list(a, panel, 10);
    await list(b, panel, 6);
    expect(await taken(b, panel)).toEqual([0, null, 6]);
    // The first job needs fewer after all: what it no longer wants is free, and the next job has it.
    await list(a, panel, 4);
    expect(await taken(a, panel)).toEqual([4, store, 0]);
    expect(await taken(b, panel)).toEqual([6, store, 0]);
    // Its line is taken off the list: nobody waits, so the four are free.
    await removeJobLine(ops(), { orderId: a, lineId: (await lineOf(a, panel)).id });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 6, free: 4 });
    await list(c, panel, 8);
    expect(await taken(c, panel)).toEqual([4, store, 4]);
    // A job is cancelled: what it held goes on to the job that still waits.
    await cancelOrder(as(w.manager, w.clock), { orderId: b, note: 'Customer moved away.', refundStatus: 'PENDING' });
    expect(await taken(c, panel)).toEqual([8, store, 0]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 8, free: 2 });
    // A job is done with fewer than it held... what it used leaves the shelf, and a finished job is never served again.
    await markJobDone(ops(), { orderId: c });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 2, held: 0, free: 2 });
    await count(store, { [panel]: 30 });
    expect((await db.jobEquipment.findFirstOrThrow({ where: { orderId: c, equipmentId: panel } })).fromStock).toBe(8);
  });

  it('when a purchase line for a job is corrected to fewer than it was', async () => {
    const a = await accepted();
    await list(a, panel, 15);
    const { id } = await createPurchaseOrder(ops(), { supplierId, poNumber: 'PO-9', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null });
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity: 15, orderId: a });
    // Five come in for stock. The job has all it needs on order, so they stay free.
    await stockArrives(panel, 5, store);
    expect(await taken(a, panel)).toEqual([0, null, 0]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 5, held: 0, free: 5 });

    // The supplier sends ten only. The five the job waits for again are on the shelf: they are its.
    const line = (await getPurchaseOrder(ops(), id)).lines[0]!;
    await updatePurchaseLine(ops(), { lineId: line.id, quantity: 10 });
    expect(await taken(a, panel)).toEqual([5, store, 0]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 5, held: 5, free: 0 });
    expect(await notes(a, 'Stock kept for the job')).toHaveLength(1);
    expect(await listOpenNeeds(ops())).toEqual([]);
  });

  it('for every job at once by the background process, for stock that stood there before', async () => {
    const a = await accepted();
    const b = await accepted(second);
    // As after the change that brought this in: stock on the shelf, and lines that never looked at it.
    await db.stockMovement.create({ data: { id: 'stk_before', equipmentId: panel, warehouseId: store, reason: 'COUNT', quantity: 9, counted: 9, note: '', createdAt: w.clock.now(), createdById: w.ops.id } });
    await db.jobEquipment.createMany({
      data: [a, b].map((orderId, i) => ({ id: `jeq_before_${i}`, orderId, kind: 'GOODS', equipmentId: panel, text: 'Helio 440 W panel', quantity: 6, createdAt: w.clock.now() })),
    });
    expect(await serveWaitingJobs(db)).toEqual({ matched: 0, kept: 9 });
    expect(await taken(a, panel)).toEqual([6, store, 0]);
    expect(await taken(b, panel)).toEqual([3, store, 3]);
    expect(await serveWaitingJobs(db)).toEqual({ matched: 0, kept: 0 });
  });

  it('for a line that found no entry in the catalogue, as soon as there is one it can be', async () => {
    const a = await accepted();
    const b = await accepted(second);
    // As the quote's lines were listed before the catalogue had the goods: the name of an entry and more, something without an entry, and work.
    const words = [['GOODS', 'Helio 440 W panel (black frame)', 6], ['GOODS', 'Stratus 13.5 battery', 1], ['WORK', 'Helio 440 W panel cleaning', 1]] as const;
    await db.jobEquipment.createMany({ data: words.map(([kind, text, quantity], i) => ({ id: `jeq_words_${i}`, orderId: a, kind, text, quantity, source: 'QUOTE', createdAt: w.clock.now() })) });
    const lines = async (orderId: string) => (await view(orderId)).lines.map((l) => [l.kind, l.text, l.equipmentId, l.fromStock]);
    // Goods that are counted in are goods the lists may be waiting for.
    await count(store, { [panel]: 7 });
    expect(await lines(a)).toEqual([['GOODS', 'Helio 440 W panel (black frame)', panel, 6], ['GOODS', 'Stratus 13.5 battery', null, 0], ['WORK', 'Helio 440 W panel cleaning', null, 0]]);
    expect(await notes(a, 'Matched to the catalogue')).toEqual(['In the catalogue as Helio 440 W panel: 6 × Helio 440 W panel (black frame)']);
    // A line somebody writes in other words than the catalogue's is matched at once.
    await addJobLine(ops(), { orderId: b, kind: 'GOODS', text: 'helio 440w PANEL', quantity: 2 });
    expect(await lines(b)).toEqual([['GOODS', 'helio 440w PANEL', panel, 1]]);
    // So is a line that waits, when its entry is added.
    const battery = (await createEquipment(ops(), { name: 'Stratus 13.5 battery', category: 'BATTERY' })).id;
    expect((await lines(a))[1]).toEqual(['GOODS', 'Stratus 13.5 battery', battery, 0]);

    // What no step of a person got to is done by the background process.
    await db.jobEquipment.update({ where: { id: 'jeq_words_1' }, data: { equipmentId: null } });
    await db.stockMovement.create({ data: { id: 'stk_battery', equipmentId: battery, warehouseId: north, reason: 'COUNT', quantity: 3, counted: 3, note: '', createdAt: w.clock.now(), createdById: w.ops.id } });
    expect(await serveWaitingJobs(db)).toEqual({ matched: 1, kept: 1 });
    expect((await lines(a))[1]).toEqual(['GOODS', 'Stratus 13.5 battery', battery, 1]);
    expect(await state(a)).toBe('ARRIVED');
  });
});

describe('stock that was kept and is not there', () => {
  it('comes back from the job accepted last when a count finds fewer and the goods are on no site, and that job is told', async () => {
    await count(store, { [panel]: 15 });
    const a = await accepted();
    const b = await accepted(second);
    await list(a, panel, 10);
    await list(b, panel, 5);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 15, held: 15, free: 0 });
    // Twelve are counted. The CRM cannot know whether three went to a customer with the electrician and nobody said so,
    // or are gone: the count is refused, and the person counting is asked which.
    await expect(count(store, { [panel]: 12 })).rejects.toMatchObject({
      fieldErrors: { [`count-${panel}`]: expect.stringContaining('15 are held here for'), takeBackKept: 'Or, if none of them went to a customer, tick this and count again.' },
    });
    expect(await taken(b, panel)).toEqual([5, store, 0]);
    // They are not on a site: three of what was kept are not there. The job accepted last gives them up.
    expect(await count(store, { [panel]: 12 }, true)).toEqual({ counted: 1, changed: 1, givenBack: 3 });
    expect(await taken(a, panel)).toEqual([10, store, 0]);
    expect(await taken(b, panel)).toEqual([2, store, 3]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 12, held: 12, free: 0 });
    expect(await state(b)).toBe('TO_ORDER');
    expect(await notes(b, 'Stock no longer kept for the job')).toEqual(['A count found fewer on the shelf than were held for jobs.\nNo longer kept at Main warehouse: 3 × Helio 440 W panel\nGoods: Still missing']);
    expect(await notes(a, 'Stock no longer kept for the job')).toEqual([]);
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'ops.stock_given_back' } })).toMatchObject({ orderId: b, actorId: w.ops.id });
    // Operations hears of it, the person who counted included.
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.ops.id, type: 'ops.stock_short' } })).toMatchObject({ orderId: b, title: expect.stringContaining('stock kept for it is not there after all'), href: `/ops/orders/${b}?tab=goods#equipment` });

    // One on the shelf: the second job gives up all it has, and the first job most of its own.
    expect(await count(store, { [panel]: 1 }, true)).toMatchObject({ givenBack: 11 });
    expect(await taken(b, panel)).toEqual([0, null, 5]);
    expect(await taken(a, panel)).toEqual([1, store, 9]);
    // What a person took for a job is that job's: a count below it is refused either way, and nothing is offered.
    await changeJobLine(ops(), { orderId: a, lineId: (await lineOf(a, panel)).id, quantity: 10, stockByHand: true, fromStock: 1, stockWarehouseId: store });
    const refused = await count(store, { [panel]: 0 }).catch((e: { fieldErrors?: Record<string, string> }) => e.fieldErrors ?? {});
    expect(refused).toEqual({ [`count-${panel}`]: expect.stringContaining('1 are held here for') });
    await expect(count(store, { [panel]: 0 }, true)).rejects.toMatchObject({ fieldErrors: { [`count-${panel}`]: expect.stringContaining('1 are held here for'), takeBackKept: expect.stringContaining('taken for a job by a person') } });
    expect(await taken(a, panel)).toEqual([1, store, 9]);
  });

  it('never takes back what has left the shelf for a job', async () => {
    await count(store, { [panel]: 10 });
    const a = await accepted();
    await list(a, panel, 10);
    // Six went to the site with the electrician: four are still held on the shelf.
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 6, reason: 'SENT' });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 4, held: 4, free: 0 });
    // One is counted, and the other three are on no site: they come back, the six on site stay the job's.
    expect(await count(store, { [panel]: 1 }, true)).toMatchObject({ givenBack: 3 });
    expect(await taken(a, panel)).toEqual([7, store, 3]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 1, held: 1, free: 0 });
  });

  it('comes back when a delivery for stock had not arrived after all', async () => {
    const a = await accepted();
    await list(a, panel, 5);
    const lineId = await stockArrives(panel, 5, store);
    expect(await taken(a, panel)).toEqual([5, store, 0]);
    expect(await state(a)).toBe('ARRIVED');
    // Marked as arrived by mistake: the five were never on the shelf, so the job does not have them.
    await undoPurchaseArrival(ops(), { lineId });
    expect(await taken(a, panel)).toEqual([0, null, 5]);
    expect(await state(a)).toBe('TO_ORDER');
    expect(await stockAt(store, panel)).toEqual({ onShelf: 0, held: 0, free: 0 });
    expect((await notes(a, 'Stock no longer kept for the job'))[0]).toContain('A delivery for stock that was marked as arrived at the warehouse had not arrived after all.');
    // Units a person took for a job stay that job's, and the undoing is refused as before.
    const again = await stockArrives(panel, 5, store);
    expect(await taken(a, panel)).toEqual([5, store, 0]);
    await changeJobLine(ops(), { orderId: a, lineId: (await lineOf(a, panel)).id, quantity: 5, stockByHand: true, fromStock: 5, stockWarehouseId: store });
    await expect(undoPurchaseArrival(ops(), { lineId: again })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Only 0 of these are free') });
  });
});

describe('what the CRM writes about kept stock', () => {
  it('reads in Chinese', () => {
    const { retell } = recordsTranslator('zh');
    expect(retell('Kept at Main warehouse: 12 × Helio 440 W panel\nGoods: Still missing')).toBe('在 Main warehouse 留了：12 × Helio 440 W panel\n货：还缺货');
    expect(retell('A count found fewer on the shelf than were held for jobs.\nNo longer kept at Main warehouse: 3 × Helio 440 W panel')).toBe('盘点发现，架上的货比留给工单的少。\n不再在 Main warehouse 留：3 × Helio 440 W panel');
    expect(retell('BLV-2026-00002: stock kept for it is not there after all')).toBe('BLV-2026-00002：留给它的库存其实不在架上');
    expect(retell('BLV-2026-00001: nothing of Stratus 13.5 kWh battery is left to order. Look at what is to order again.')).toBe('BLV-2026-00001：Stratus 13.5 kWh battery 已经没有要订的了。请重新看一下要订的货。');
    expect(retell('BLV-2026-00001: 1 of Stratus 13.5 kWh battery are left to order now, not 2. Look at what is to order again.')).toBe('BLV-2026-00001：Stratus 13.5 kWh battery 现在要订 1 件，不是 2 件。请重新看一下要订的货。');
    expect(retell('3 items counted. 1 differed from the record, which now reads as counted. Kept for jobs but not on the shelf: 2. Those jobs are told, and what they miss is to order again.')).toBe('盘点了 3 种。1 种和记录不符，记录已改成盘点的数量。留给工单但架上没有的：2 件。已通知这些工单，缺的部分要重新订货。');
    expect(retell('Kept 9 from stock for 2 jobs.')).toBe('已从库存给 2 张工单留了 9 件。');
  });
});
