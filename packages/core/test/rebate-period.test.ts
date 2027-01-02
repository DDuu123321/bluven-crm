// The federal rebate gets smaller from one period to the next: a job booked into a later one than its
// price was worked out for is pointed out while the day can still be moved. And the day a system
// really was switched on, which the rebate and the warranties go by. Every figure here is made up.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  bookInstallation,
  getOperationsView,
  getOrderPricing,
  markJobDone,
  markJobNotDone,
  parseDateOnly,
  pricingStandardFrom,
  saveOrderPricing,
  setRebatePeriodOk,
  updateOpsJob,
  updatePricingStandard,
  createInstaller,
} from '../src';
import { as, goodsFromStock, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let joe: string;
let orderId: string;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const view = async () => (await getOperationsView(ops(), orderId))!;
const todo = async () => (await view()).todo.find((i) => i.key === 'rebatePeriod');
const book = (installDate: string) => bookInstallation(ops(), { orderId, installDate: day(installDate), installerId: joe });
const told = async (userId: string) => (await db.notification.findMany({ where: { userId, type: 'ops.rebate_period' } })).length;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
  await updatePricingStandard(as(w.fin, w.clock), pricingStandardFrom({
    pvWatts: 6000, batteryKwh: 20, pvRetail: 0.9, batteryRetail: 9000, pvStcPrice: 35, batteryStcPrice: 36, zone: 2, policy: 'PROPOSED',
    pvCost: 0.3, batteryCost: 6000, inverterCost: 1000, installationCost: 1800, logisticsCost: 200, otherCost: 400,
    commissionNew: 700, commissionBatteryAdded: 300, leadCost: 100, warrantyCost: 150, overheadCost: 250, targetProfit: 2000, minMargin: 15,
  }));
  orderId = (await orderAt(w, 'ACCEPTED')).orderId;
  await goodsFromStock(orderId);
  const { inputs } = await getOrderPricing(as(w.manager, w.clock), orderId);
  await saveOrderPricing(as(w.manager, w.clock), orderId, { ...inputs, totalPrice: 15_000, pvWatts: 6000, batteryKwh: 20, batteryNominalKwh: 20, period: '2027-01', policy: 'PROPOSED', zone: 2 });
});

describe('a job booked into another rebate period', () => {
  it('is pointed out to operations, and to the managers once, until somebody says that it goes ahead', async () => {
    expect((await book('2027-02-10')).shift).toBeNull();
    expect(await todo()).toBeUndefined();
    const { shift } = await book('2027-04-14');
    expect(shift).toMatchObject({ from: '2027-01', to: '2027-04', accepted: false });
    expect(shift!.after).toBeLessThan(shift!.before);
    expect(shift!.lessCents).toBe((shift!.before - shift!.after) * 3600);
    expect(await todo()).toMatchObject({ state: 'NOW', title: 'Look at the rebate: the day falls in another period', detail: expect.stringMatching(/^From 1 Apr 2027 the job earns \d+ certificates instead of \d+: about \$[\d,.]+ less\. Move the day, or say that it goes ahead\.$/) });
    expect([await told(w.manager.id), await told(w.sam.id)]).toEqual([1, 0]);
    // Another day in the same period is no news for the managers.
    await book('2027-04-21');
    expect(await told(w.manager.id)).toBe(1);

    for (const who of [w.sam, w.manager, w.fin]) await expect(setRebatePeriodOk(as(who, w.clock), { orderId, ok: true })).rejects.toMatchObject({ code: 'forbidden' });
    await setRebatePeriodOk(ops(), { orderId, ok: true });
    expect([await todo(), (await view()).rebateShift]).toEqual([undefined, expect.objectContaining({ to: '2027-04', accepted: true })]);
    await setRebatePeriodOk(ops(), { orderId, ok: false });
    expect(await todo()).toMatchObject({ state: 'NOW' });
    await setRebatePeriodOk(ops(), { orderId, ok: true });
    // It was said of April. A day in July asks again.
    await book('2027-07-07');
    expect(await todo()).toMatchObject({ detail: expect.stringContaining('From 1 July 2027') });
    expect(await told(w.manager.id)).toBe(2);
    await book('2027-02-17');
    expect(await todo()).toBeUndefined();
    await expect(setRebatePeriodOk(ops(), { orderId, ok: true })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('asks for the price to be settled once no other day brings the rebate back', async () => {
    await book('2027-04-14');
    w.clock.current = new Date('2027-04-02T01:00:00Z');
    expect(await todo()).toMatchObject({ detail: expect.stringContaining('Settle the price with the customer as a change, or say that it goes ahead.') });
  });

  it('is said before a day is chosen, and is over with the installation', async () => {
    expect((await view()).rebateAhead).toMatchObject({ from: '2027-01', to: '2027-03' });
    await book('2027-04-14');
    w.clock.current = new Date('2027-04-14T01:00:00Z');
    await markJobDone(ops(), { orderId });
    expect([await todo(), (await view()).rebateShift, (await view()).rebateAhead]).toEqual([undefined, null, null]);
  });
});

describe('the day a system was switched on', () => {
  const switchedOn = async () => (await db.opsJob.findUniqueOrThrow({ where: { orderId } })).commissionedOn;

  it('is asked for when the job is done, is the booked day unless somebody says otherwise, and can be corrected', async () => {
    await expect(updateOpsJob(ops(), { orderId, commissionedOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict' });
    await book('2026-11-12');
    w.clock.advanceDays(3);
    await expect(markJobDone(ops(), { orderId, commissionedOn: day('2026-11-20') })).rejects.toMatchObject({ fieldErrors: { commissionedOn: expect.any(String) } });
    await markJobDone(ops(), { orderId });
    expect(await switchedOn()).toEqual(day('2026-11-12'));
    await expect(updateOpsJob(ops(), { orderId, commissionedOn: null })).rejects.toMatchObject({ fieldErrors: { commissionedOn: 'Enter the day.' } });
    await updateOpsJob(ops(), { orderId, commissionedOn: day('2026-11-13') });
    expect(await switchedOn()).toEqual(day('2026-11-13'));
    await markJobNotDone(ops(), { orderId });
    expect(await switchedOn()).toBeNull();
    // Booked for a day still to come and done all the same: it was today.
    await book('2026-11-30');
    await markJobDone(ops(), { orderId });
    expect(await switchedOn()).toEqual(day('2026-11-13'));
  });
});
