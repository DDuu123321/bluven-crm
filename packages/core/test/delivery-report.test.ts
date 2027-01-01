import { beforeEach, describe, expect, it } from 'vitest';
import { STRETCHES, ageBand, confirmFinalPayment, getDeliveryReport, median, parseDateOnly, setHasRebate, setRebateApplied, setRebateReceived, type DeliveryReport, type Stretch } from '../src';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
const at = (iso: string) => {
  w.clock.current = new Date(iso);
};
const second = { firstName: 'Ben', lastName: 'Brown', phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const third = { firstName: 'Cara', lastName: 'Cole', phone: '0400 555 777', email: 'third@example.com', address: '3 Other Rd' };
const part = (report: DeliveryReport, key: Stretch) => report.stretches.find((s) => s.key === key)!;
/** The moments of an order, written straight to it: the report reads them, whoever recorded them. */
const moments = (orderId: string, data: Record<string, string>) => db.order.update({ where: { id: orderId }, data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, new Date(v)])) });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('the middle of a set of days, and how long something is over', () => {
  it('are worked out plainly', () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([9, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect([-1, 0, 7, 8, 30, 31].map(ageBand)).toEqual(['NOT_DUE', 'UP_TO_7', 'UP_TO_7', 'UP_TO_30', 'UP_TO_30', 'OVER_30']);
  });
});

describe('the report on delivery and on what is owed', () => {
  it('is for the managers and finance', async () => {
    const range = { from: '2026-10-01', to: '2026-11-10' };
    for (const who of [w.sam, w.alex, w.ops]) await expect(getDeliveryReport(as(who, w.clock), range)).rejects.toMatchObject({ code: 'forbidden' });
    for (const who of [w.manager, w.fin]) {
      const report = await getDeliveryReport(as(who, w.clock), range);
      expect(report.stretches.map((s) => s.key)).toEqual([...STRETCHES]);
      expect(report.stretches.every((s) => s.count === 0 && s.medianDays === null && s.longestDays === null)).toBe(true);
      expect(report.balances).toMatchObject({ rows: [], totalCents: 0, unknownAmounts: 0 });
      expect(report.rebates).toEqual({ rows: [], totalCents: 0, unknownAmounts: 0, overdue: 0, notApplied: 0 });
    }
    await expect(getDeliveryReport(as(w.fin, w.clock), { from: 'soon', to: '2026-11-10' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('times each part in calendar days, for the orders that finished it in the period', async () => {
    const a = await orderAt(w, 'INSTALLED');
    const b = await orderAt(w, 'INSTALLED', second);
    const c = await orderAt(w, 'DEPOSIT_PAID', third);
    const ops = as(w.ops, w.clock);
    await setRebateApplied(ops, { orderId: b.orderId, applied: true, amountCents: 140_000, method: 'STANDARD' });
    await setRebateReceived(ops, { orderId: b.orderId, received: true });
    await confirmFinalPayment(as(w.fin, w.clock), { orderId: b.orderId, amountCents: 810_000, receivedOn: parseDateOnly('2026-11-10') });
    await moments(a.orderId, { leadCreatedAt: '2026-10-01T02:00:00Z', depositAt: '2026-10-11T02:00:00Z', firstPushedAt: '2026-10-13T02:00:00Z', handedOverAt: '2026-10-14T02:00:00Z', jobDoneAt: '2026-11-03T02:00:00Z' });
    await moments(b.orderId, { leadCreatedAt: '2026-10-05T02:00:00Z', depositAt: '2026-10-09T02:00:00Z', firstPushedAt: '2026-10-09T05:00:00Z', handedOverAt: '2026-10-12T02:00:00Z', jobDoneAt: '2026-11-05T02:00:00Z', completedAt: '2026-11-08T02:00:00Z' });
    await db.opsJob.update({ where: { orderId: b.orderId }, data: { rebateAppliedAt: new Date('2026-10-20T02:00:00Z'), rebateReceivedAt: new Date('2026-11-09T02:00:00Z') } });
    // An hour apart, and on two days where the business is: half past eleven at night, and half past midnight.
    await moments(c.orderId, { leadCreatedAt: '2026-10-20T12:30:00Z', depositAt: '2026-10-20T13:30:00Z' });

    const fin = as(w.fin, w.clock);
    const report = await getDeliveryReport(fin, { from: '2026-10-01', to: '2026-11-10' });
    expect(part(report, 'LEAD_TO_DEPOSIT')).toEqual({ key: 'LEAD_TO_DEPOSIT', count: 3, medianDays: 4, longestDays: 10 });
    expect(part(report, 'DEPOSIT_TO_PUSH')).toMatchObject({ count: 2, medianDays: 1, longestDays: 2 });
    expect(part(report, 'PUSH_TO_ACCEPT')).toMatchObject({ count: 2, medianDays: 2, longestDays: 3 });
    expect(part(report, 'ACCEPT_TO_DONE')).toMatchObject({ count: 2, medianDays: 22, longestDays: 24 });
    expect(part(report, 'DONE_TO_PAID')).toMatchObject({ count: 1, medianDays: 3, longestDays: 3 });
    expect(part(report, 'DEPOSIT_TO_DONE')).toMatchObject({ count: 2, medianDays: 25, longestDays: 27 });
    expect(part(report, 'REBATE')).toMatchObject({ count: 1, medianDays: 20, longestDays: 20 });
    expect(await getDeliveryReport(as(w.manager, w.clock), { from: '2026-10-01', to: '2026-11-10' })).toEqual(report);

    // A part counts in the period in which it ended, whenever it began.
    const late = await getDeliveryReport(fin, { from: '2026-11-04', to: '2026-11-10' });
    expect(part(late, 'LEAD_TO_DEPOSIT')).toMatchObject({ count: 0, medianDays: null, longestDays: null });
    expect(part(late, 'ACCEPT_TO_DONE')).toMatchObject({ count: 1, medianDays: 24 });
    expect(part(late, 'DEPOSIT_TO_DONE')).toMatchObject({ count: 1, medianDays: 27 });
    expect(part(late, 'DONE_TO_PAID')).toMatchObject({ count: 1, medianDays: 3 });
    // The last day of the period counts to its end.
    expect(part(await getDeliveryReport(fin, { from: '2026-10-21', to: '2026-10-21' }), 'LEAD_TO_DEPOSIT')).toMatchObject({ count: 1, medianDays: 1 });
    expect(part(await getDeliveryReport(fin, { from: '2026-10-22', to: '2026-10-31' }), 'LEAD_TO_DEPOSIT').count).toBe(0);
  });

  it('lists the balances that are open today with how long they are over', async () => {
    // Installed on Tuesday the 10th: the customer has five working days, until Tuesday the 17th.
    const a = await orderAt(w, 'INSTALLED');
    const fin = () => as(w.fin, w.clock);
    const range = { from: '2026-11-01', to: '2026-11-30' };
    let { balances } = await getDeliveryReport(fin(), range);
    expect(balances.rows).toEqual([
      expect.objectContaining({ orderId: a.orderId, customerName: 'Jane Smith', salesperson: 'Sam Sales', amountCents: 810_000, dueOn: parseDateOnly('2026-11-17'), daysOver: 0, band: 'NOT_DUE', withSalesAt: null, paidSaidAt: null }),
    ]);
    expect(balances).toMatchObject({ totalCents: 810_000, unknownAmounts: 0, bands: { NOT_DUE: { count: 1, cents: 810_000 }, UP_TO_7: { count: 0, cents: 0 }, UP_TO_30: { count: 0, cents: 0 }, OVER_30: { count: 0, cents: 0 } } });

    at('2026-11-17T01:00:00Z');
    ({ balances } = await getDeliveryReport(fin(), range));
    expect(balances.rows[0]).toMatchObject({ daysOver: 0, band: 'UP_TO_7' });
    at('2026-11-27T01:00:00Z');
    ({ balances } = await getDeliveryReport(fin(), range));
    expect(balances.rows[0]).toMatchObject({ daysOver: 10, band: 'UP_TO_30' });
    expect(balances.bands).toMatchObject({ NOT_DUE: { count: 0, cents: 0 }, UP_TO_30: { count: 1, cents: 810_000 } });

    // A second one, installed today, with an amount nobody knows: counted, and adding nothing. The longest due comes first.
    const b = await orderAt(w, 'INSTALLED', second);
    await db.opsJob.update({ where: { orderId: b.orderId }, data: { balanceAskedCents: null } });
    await db.quote.updateMany({ where: { orderId: b.orderId }, data: { isAccepted: false } });
    ({ balances } = await getDeliveryReport(fin(), range));
    expect(balances.rows.map((r) => [r.orderId, r.amountCents, r.band])).toEqual([
      [a.orderId, 810_000, 'UP_TO_30'],
      [b.orderId, null, 'NOT_DUE'],
    ]);
    expect(balances).toMatchObject({ totalCents: 810_000, unknownAmounts: 1, bands: { NOT_DUE: { count: 1, cents: 0 } } });

    // Paid: gone from what is owed.
    await confirmFinalPayment(fin(), { orderId: a.orderId, amountCents: 810_000, receivedOn: parseDateOnly('2026-11-27') });
    ({ balances } = await getDeliveryReport(fin(), range));
    expect(balances.rows.map((r) => r.orderId)).toEqual([b.orderId]);
  });

  it('lists the rebates that have not come in, the closed jobs too, with the day each should have come by', async () => {
    const a = await orderAt(w, 'INSTALLED');
    const none = await orderAt(w, 'INSTALLED', second);
    await setHasRebate(as(w.ops, w.clock), { orderId: none.orderId, hasRebate: false });
    const fin = () => as(w.fin, w.clock);
    const ops = () => as(w.ops, w.clock);
    const range = { from: '2026-11-01', to: '2026-12-31' };

    // Nobody has applied yet: listed, with no day and no amount.
    let { rebates } = await getDeliveryReport(fin(), range);
    expect(rebates.rows).toEqual([expect.objectContaining({ orderId: a.orderId, customerName: 'Jane Smith', amountCents: null, method: null, appliedAt: null, dueOn: null, daysOver: 0, closed: false })]);
    expect(rebates).toMatchObject({ totalCents: 0, unknownAmounts: 1, overdue: 0, notApplied: 1 });

    // Applied for the quick way on Friday the 27th: three working days, until Wednesday the 2nd.
    at('2026-11-27T01:00:00Z');
    await setRebateApplied(ops(), { orderId: a.orderId, applied: true, amountCents: 150_000, method: 'NEXT_DAY' });
    at('2026-12-02T01:00:00Z');
    ({ rebates } = await getDeliveryReport(fin(), range));
    expect(rebates.rows[0]).toMatchObject({ amountCents: 150_000, method: 'NEXT_DAY', dueOn: parseDateOnly('2026-12-02'), daysOver: 0 });
    expect(rebates).toMatchObject({ totalCents: 150_000, unknownAmounts: 0, overdue: 0, notApplied: 0 });
    at('2026-12-05T01:00:00Z');
    ({ rebates } = await getDeliveryReport(fin(), range));
    expect(rebates.rows[0]).toMatchObject({ daysOver: 3, closed: false });
    expect(rebates.overdue).toBe(1);

    // The usual way has its own, longer limit: twenty working days from the 27th end on Christmas Day.
    await setRebateApplied(ops(), { orderId: a.orderId, applied: false });
    at('2026-11-27T01:00:00Z');
    await setRebateApplied(ops(), { orderId: a.orderId, applied: true, amountCents: 150_000, method: 'STANDARD' });
    at('2026-12-05T01:00:00Z');
    ({ rebates } = await getDeliveryReport(fin(), range));
    expect(rebates.rows[0]).toMatchObject({ method: 'STANDARD', dueOn: parseDateOnly('2026-12-25'), daysOver: 0 });

    // The balance comes in and the job is closed. The rebate is still owed, and still listed.
    await confirmFinalPayment(fin(), { orderId: a.orderId, amountCents: 810_000, receivedOn: parseDateOnly('2026-12-05') });
    let report = await getDeliveryReport(fin(), range);
    expect(report.balances.rows.map((r) => r.orderId)).toEqual([none.orderId]);
    expect(report.rebates.rows).toEqual([expect.objectContaining({ orderId: a.orderId, closed: true })]);

    // It arrives: nothing is owed, and the wait is timed.
    await setRebateReceived(ops(), { orderId: a.orderId, received: true });
    report = await getDeliveryReport(fin(), range);
    expect(report.rebates.rows).toEqual([]);
    expect(part(report, 'REBATE')).toMatchObject({ count: 1, medianDays: 8, longestDays: 8 });
  });

  it('puts the rebate that is longest over first, then the one that is due soonest, then what nobody has applied for', async () => {
    const a = await orderAt(w, 'INSTALLED');
    const b = await orderAt(w, 'INSTALLED', second);
    const c = await orderAt(w, 'INSTALLED', third);
    const ops = () => as(w.ops, w.clock);
    const rebates = async () => (await getDeliveryReport(as(w.fin, w.clock), { from: '2026-11-01', to: '2026-11-30' })).rebates;
    // The usual way on Tuesday the 10th runs until 8 December; the quick way on Thursday the 12th until the 17th.
    await setRebateApplied(ops(), { orderId: a.orderId, applied: true, amountCents: 100_000, method: 'STANDARD' });
    at('2026-11-12T01:00:00Z');
    await setRebateApplied(ops(), { orderId: b.orderId, applied: true, amountCents: 200_000, method: 'NEXT_DAY' });
    expect((await rebates()).rows.map((r) => [r.orderId, r.dueOn])).toEqual([
      [b.orderId, parseDateOnly('2026-11-17')],
      [a.orderId, parseDateOnly('2026-12-08')],
      [c.orderId, null],
    ]);
    expect(await rebates()).toMatchObject({ totalCents: 300_000, unknownAmounts: 1, overdue: 0, notApplied: 1 });
    at('2026-12-10T01:00:00Z');
    expect((await rebates()).rows.map((r) => [r.orderId, r.daysOver])).toEqual([
      [b.orderId, 23],
      [a.orderId, 2],
      [c.orderId, 0],
    ]);
    expect((await rebates()).overdue).toBe(2);
  });
});
