// The schedule of installations: who sees it, which jobs stand on it and which wait beside it,
// and booking from it, which is the same step as on the job's page with the same rules.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  arrivalGroup,
  bookInstallation,
  confirmInstallDate,
  createEquipment,
  createInstaller,
  createPurchaseOrder,
  createSupplier,
  createWarehouse,
  getPurchaseOrder,
  getSchedule,
  listOpenNeeds,
  markJobDone,
  markPurchaseArrived,
  parseDateOnly,
  setJobEquipment,
  updateOpsJob,
  type ScheduleView,
} from '../src';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let supplierId: string;
let panel: string;
let battery: string;
let store: string;
let joe: string;
let sue: string;
let made = 0;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
// The clock starts on 10 November 2026, a Tuesday, around midday in Sydney.

/** A job that operations accepted, with its goods listed. `here`: everything has arrived, so it can be given a day. */
async function job(name: string, lines: [string, number][], here = true): Promise<string> {
  made++;
  const { orderId } = await orderAt(w, 'ACCEPTED', { firstName: name, lastName: 'Customer', phone: `0400 700 0${String(made).padStart(2, '0')}`, email: `${name.toLowerCase()}@example.com`, address: `${made} Schedule St`, suburb: 'Ryde' });
  for (const [equipmentId, quantity] of lines) await setJobEquipment(ops(), { orderId, equipmentId, quantity, stockByHand: true, fromStock: 0, stockWarehouseId: null });
  const open = (await listOpenNeeds(ops())).filter((n) => n.orderId === orderId && !n.blocked);
  const po = (await createPurchaseOrder(ops(), { supplierId, poNumber: `PO-${made}`, quoteNumber: `SQ-${made}`, orderedOn: day('2026-11-10'), payBy: null, needIds: open.map((n) => n.needId) })).id;
  if (here) {
    const lineIds = (await getPurchaseOrder(ops(), po)).lines.map((l) => l.id);
    await markPurchaseArrived(ops(), { purchaseOrderId: po, lineIds, arrivedOn: day('2026-11-10'), freightCents: null, places: { [arrivalGroup(orderId)]: store } });
  }
  return orderId;
}
const days = (view: ScheduleView) => view.weeks.flat();
const on = (view: ScheduleView, date: string) => days(view).find((d) => d.day.getTime() === day(date).getTime())!;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  made = 0;
  supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel' })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13.5 kWh battery' })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
  sue = (await createInstaller(ops(), { name: 'Sue Spark' })).id;
});

describe('the schedule of installations', () => {
  it('is for operations, who book from it, and for the managers, who read it', async () => {
    for (const who of [w.sam, w.fin]) await expect(getSchedule(as(who, w.clock))).rejects.toMatchObject({ code: 'forbidden' });
    expect(await getSchedule(ops())).toMatchObject({ canBook: true, toBook: [], coming: [] });
    expect((await getSchedule(as(w.manager, w.clock))).canBook).toBe(false);
    const orderId = await job('Ann', [[panel, 10]]);
    for (const who of [w.sam, w.manager, w.fin]) await expect(bookInstallation(as(who, w.clock), { orderId, installDate: day('2026-11-18'), installerId: joe })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('starts with the week of today, four weeks long, and from the Monday of any other day asked for', async () => {
    const view = await getSchedule(ops());
    expect(view).toMatchObject({ from: day('2026-11-09'), today: day('2026-11-10'), only: null });
    expect(view.weeks).toHaveLength(4);
    expect(days(view).at(-1)!.day).toEqual(day('2026-12-06'));
    expect((await getSchedule(ops(), { from: day('2027-01-14') })).from).toEqual(day('2027-01-11'));
  });

  it('keeps the jobs without a day beside it: the ones that can be booked, and the ones that still wait', async () => {
    const waiting = await job('Will', [[panel, 10]], false);
    const first = await job('Ann', [[panel, 10]]);
    w.clock.current = new Date(w.clock.current.getTime() + 3_600_000);
    const second = await job('Bea', [[panel, 6]]);
    const view = await getSchedule(ops());
    // The one that was accepted first is first.
    expect(view.toBook.map((r) => r.orderId)).toEqual([first, second]);
    // Its goods are at a warehouse: a day can be set while the delivery to the customer is still to be arranged.
    expect(view.toBook[0]).toMatchObject({ customer: 'Ann Customer', place: 'Ryde NSW', installerId: null, status: { key: 'TO_CUSTOMER', detail: 'In the warehouse, delivery not arranged yet' } });
    expect(view.coming.map((r) => [r.orderId, r.status?.key])).toEqual([[waiting, 'TO_WAREHOUSE']]);
    expect(view.installers.map((i) => i.name)).toEqual(['Joe Volt', 'Sue Spark']);
    expect(days(view).flatMap((d) => d.entries)).toEqual([]);
  });

  it('books a job with the rules of the job’s page: a day is needed, and the goods come first', async () => {
    const waiting = await job('Will', [[panel, 10]], false);
    const orderId = await job('Ann', [[panel, 10]]);
    await expect(bookInstallation(ops(), { orderId, installDate: null, installerId: joe })).rejects.toMatchObject({ fieldErrors: { installDate: 'Choose the day.' } });
    await expect(bookInstallation(ops(), { orderId: waiting, installDate: day('2026-11-18'), installerId: joe })).rejects.toMatchObject({
      message: 'The goods for this job are not all here yet.',
      fieldErrors: { installerId: expect.any(String), installDate: expect.any(String) },
    });
    // Nothing else of the job is touched by a booking.
    await updateOpsJob(ops(), { orderId, caStatus: 'APPLIED', caReference: 'AUS-1', stcPlatform: 'formbay', stcReference: 'FB-1', installerId: '', installDate: null, deliveryMode: 'PICKUP', deliveryEta: null });
    expect(await bookInstallation(ops(), { orderId, installDate: day('2026-11-18'), installerId: joe })).toEqual({ over: null, shift: null });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ installDate: day('2026-11-18'), installerId: joe, caStatus: 'APPLIED', caReference: 'AUS-1', stcPlatform: 'formbay', stcReference: 'FB-1', deliveryMode: 'PICKUP' });

    const view = await getSchedule(ops());
    expect(view.toBook).toEqual([]);
    expect(on(view, '2026-11-18').entries).toMatchObject([{ orderId, customer: 'Ann Customer', place: 'Ryde NSW', installer: 'Joe Volt', state: 'TO_CONFIRM', solar: true, battery: false }]);
    expect(view.loads).toEqual([{ installerId: joe, installer: 'Joe Volt', jobs: 1 }]);
    // Without an electrician it is booked too: who does it can be settled later.
    const other = await job('Bea', [[battery, 1]]);
    await bookInstallation(ops(), { orderId: other, installDate: day('2026-11-19'), installerId: '' });
    expect(on(await getSchedule(ops()), '2026-11-19').entries).toMatchObject([{ orderId: other, installerId: null, installer: null, solar: false, battery: true }]);
  });

  it('shows how each booking stands, and asks the customer again when a day moves', async () => {
    const orderId = await job('Ann', [[panel, 10]]);
    await bookInstallation(ops(), { orderId, installDate: day('2026-11-18'), installerId: joe });
    await confirmInstallDate(ops(), { orderId, confirmed: true });
    expect(on(await getSchedule(ops()), '2026-11-18').entries[0]!.state).toBe('CONFIRMED');
    // Another electrician on the same day: what the customer agreed to stands.
    await bookInstallation(ops(), { orderId, installDate: day('2026-11-18'), installerId: sue });
    expect(on(await getSchedule(ops()), '2026-11-18').entries[0]).toMatchObject({ installer: 'Sue Spark', state: 'CONFIRMED' });
    // Another day: it is to be agreed again.
    await bookInstallation(ops(), { orderId, installDate: day('2026-11-20'), installerId: sue });
    const moved = await getSchedule(ops());
    expect(on(moved, '2026-11-18').entries).toEqual([]);
    expect(on(moved, '2026-11-20').entries[0]!.state).toBe('TO_CONFIRM');
    expect((await db.opsJob.findUniqueOrThrow({ where: { orderId } })).installDateConfirmedAt).toBeNull();

    // On its day it is to be marked as done, and it stays on the calendar once it is.
    await confirmInstallDate(ops(), { orderId, confirmed: true });
    w.clock.current = new Date('2026-11-20T02:00:00Z');
    expect(on(await getSchedule(ops()), '2026-11-20').entries[0]!.state).toBe('DUE');
    await markJobDone(ops(), { orderId });
    expect(on(await getSchedule(ops()), '2026-11-20').entries[0]!.state).toBe('DONE');
    // A day that was on record wrongly can still be corrected, as on the job's page.
    await bookInstallation(ops(), { orderId, installDate: day('2026-11-19'), installerId: sue });
    expect(on(await getSchedule(ops()), '2026-11-19').entries[0]!.state).toBe('DONE');
  });

  it('says when an electrician has more on a day than one installer can claim for, and books all the same', async () => {
    const first = await job('Ann', [[panel, 10], [battery, 1]]);
    const second = await job('Bea', [[panel, 6]]);
    expect(await bookInstallation(ops(), { orderId: first, installDate: day('2026-11-18'), installerId: joe })).toEqual({ over: null, shift: null });
    // Panels and a battery are two; a second job on the day is a third installation.
    expect(await bookInstallation(ops(), { orderId: second, installDate: day('2026-11-18'), installerId: joe })).toEqual({ over: { installerId: joe, installer: 'Joe Volt', installs: 3 }, shift: null });
    const view = await getSchedule(ops());
    expect(on(view, '2026-11-18').over).toEqual([{ installerId: joe, installer: 'Joe Volt', installs: 3 }]);
    // Narrowed to the other electrician the day is empty, and nothing is said about it.
    const sues = await getSchedule(ops(), { installerId: sue });
    expect(sues.only).toBe(sue);
    expect(on(sues, '2026-11-18')).toMatchObject({ entries: [], over: [] });
    expect((await getSchedule(ops(), { installerId: 'ins_nobody' })).only).toBeNull();
  });

  it('leaves out what lies outside its weeks, and jobs that are cancelled', async () => {
    const orderId = await job('Ann', [[panel, 10]]);
    await bookInstallation(ops(), { orderId, installDate: day('2026-12-07'), installerId: joe });
    expect(days(await getSchedule(ops())).flatMap((d) => d.entries)).toEqual([]);
    expect(on(await getSchedule(ops(), { from: day('2026-12-07') }), '2026-12-07').entries).toHaveLength(1);
    await db.order.update({ where: { id: orderId }, data: { sideState: 'CANCELLED' } });
    expect(days(await getSchedule(ops(), { from: day('2026-12-07') })).flatMap((d) => d.entries)).toEqual([]);
  });
});
