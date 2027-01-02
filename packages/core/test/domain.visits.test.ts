// Going to the customer's house, and the day the rebate goes by, as pure rules: what is to be done
// about a visit, and what a job loses when its day slips into a later period.
import { describe, expect, it } from 'vitest';
import { movesByReason, parseDateOnly, periodStart, pressingVisit, rebateShift, rebateShiftAhead, rebateShiftWords, visitStep, wishWords, type RebateBasis, type VisitFacts } from '../src';

const day = (s: string) => parseDateOnly(s)!;
const TODAY = day('2026-12-10');
const visit = (over: Partial<VisitFacts> = {}): VisitFacts => ({ kind: 'SERVICE', state: 'BOOKED', day: day('2026-12-15'), agreed: true, task: 'Check the clamps', wish: null, said: null, ...over });

describe('the next step of a visit', () => {
  it('books it, agrees the day, waits for it, and asks what came of it', () => {
    expect(visitStep(visit({ day: null, agreed: false, task: 'Check the clamps\nand the cable' }), TODAY)).toEqual({ state: 'NOW', title: 'Book the service visit', detail: 'Check the clamps' });
    expect(visitStep(visit({ agreed: false }), TODAY)).toEqual({ state: 'NOW', title: 'Agree the day of the service visit with the customer', detail: '15 Dec 2026' });
    expect(visitStep(visit(), TODAY)).toEqual({ state: 'WAITING', title: 'The service visit', detail: 'On 15 Dec 2026' });
    expect(visitStep(visit({ day: TODAY }), TODAY)).toMatchObject({ state: 'NOW', title: 'Say what came of the service visit', detail: 'It is today.' });
    // Nobody had to agree to a day that is over.
    expect(visitStep(visit({ day: day('2026-12-09'), agreed: false }), TODAY)).toMatchObject({ state: 'URGENT', detail: 'It was on 9 Dec 2026.' });
  });

  it('says it in the words of a return visit as well, and nothing of one that is over', () => {
    expect(visitStep(visit({ kind: 'RETURN', day: null }), TODAY)!.title).toBe('Book the return visit');
    expect(visitStep(visit({ state: 'DONE' }), TODAY)).toBeNull();
    expect(visitStep(visit({ state: 'CANCELLED' }), TODAY)).toBeNull();
  });

  it('puts what somebody outside said before everything else', () => {
    const wish = { by: 'ELECTRICIAN' as const, day: day('2026-12-17'), note: 'The van is in for service.' };
    expect(visitStep(visit({ wish }), TODAY)).toEqual({ state: 'URGENT', title: 'The electrician asks for another day', detail: 'They ask for 17 Dec 2026: The van is in for service.' });
    expect(visitStep(visit({ wish, said: { comeBack: true } }), TODAY)).toEqual({ state: 'URGENT', title: 'Check what was done on the service visit', detail: 'The electrician has to come back.' });
    expect(wishWords({ by: 'CUSTOMER', day: null, note: '' })).toBe('They name no other day');
  });

  it('takes the most pressing of several', () => {
    expect(pressingVisit([visit(), visit({ kind: 'RETURN', day: null })], TODAY)!.title).toBe('Book the return visit');
    expect(pressingVisit([visit({ state: 'DONE' })], TODAY)).toBeNull();
  });
});

describe('the days that were given up', () => {
  it('are counted by reason, those without one last', () => {
    expect(movesByReason([{ reason: null }, { reason: null }, { reason: 'WEATHER' }, { reason: 'GOODS' }, { reason: 'GOODS' }])).toEqual([
      { reason: 'GOODS', moves: 2 },
      { reason: 'WEATHER', moves: 1 },
      { reason: null, moves: 2 },
    ]);
  });
});

// Invented sizes and prices.
const basis = (over: Partial<RebateBasis> = {}): RebateBasis => ({
  pvWatts: 10_000,
  batteryKwh: 10,
  batteryNominalKwh: 11,
  period: '2026-12',
  policy: 'CURRENT',
  zone: 3,
  pvEligible: true,
  batteryEligible: true,
  pvStcPrice: 30,
  batteryStcPrice: 30,
  ...over,
});

describe('a job whose day falls into a later rebate period', () => {
  it('loses what the certificates of that period are fewer', () => {
    expect(rebateShift(basis(), '2026-12-31')).toBeNull();
    const shift = rebateShift(basis(), day('2027-01-01'))!;
    expect(shift).toMatchObject({ from: '2026-12', to: '2027-01' });
    expect(shift.after).toBeLessThan(shift.before);
    expect(shift.lessCents).toBe((shift.before - shift.after) * 3_000);
    expect(periodStart(shift.to)).toEqual(day('2027-01-01'));
  });

  it('says what nobody has put a price on without a sum', () => {
    const shift = rebateShift(basis({ batteryStcPrice: null }), '2027-01-01')!;
    expect(shift.lessCents).toBeNull();
    expect(rebateShiftWords(shift)).toBe(`From 1 Jan 2027 the job earns ${shift.after} certificates instead of ${shift.before}.`);
    expect(rebateShiftWords({ from: '2026-12', to: '2027-01', before: 60, after: 52, lessCents: 32_000 })).toBe('From 1 Jan 2027 the job earns 52 certificates instead of 60: about $320.00 less.');
  });

  it('is told ahead, from the first period on that brings in less', () => {
    expect(rebateShiftAhead(basis(), day('2026-12-10'))).toMatchObject({ to: '2027-01' });
    // The later period has begun already: that is what the job earns now.
    expect(rebateShiftAhead(basis(), day('2027-01-05'))).toMatchObject({ to: '2027-01' });
    // Nothing that earns certificates: nothing can be lost.
    expect(rebateShiftAhead(basis({ pvEligible: false, batteryEligible: false }), day('2026-12-10'))).toBeNull();
  });
});
