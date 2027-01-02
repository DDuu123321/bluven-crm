// What changes after the customer has accepted, as pure rules: how a change reads, what the customer
// pays in all, and what is still to be done about it.
import { describe, expect, it } from 'vitest';
import { agreedTotalCents, linesToSee, parseDateOnly, pressingVariation, variationLineWords, variationLines, variationPriceWords, type VariationFacts, type VariationLine } from '../src';

const day = (s: string) => parseDateOnly(s)!;
const TODAY = day('2026-12-10');
const line = (over: Partial<VariationLine> = {}): VariationLine => ({ lineId: null, equipmentId: null, kind: 'GOODS', name: 'Stratus battery', from: 1, to: 2, ...over });
const change = (over: Partial<VariationFacts> = {}): VariationFacts => ({ number: 1, state: 'OPEN', wait: { since: day('2026-12-07'), by: day('2026-12-10') }, toSee: 0, ...over });

describe('a change in words', () => {
  it('says what is added, taken off and changed', () => {
    expect(variationLineWords(line({ from: 0, to: 1 }))).toBe('Added: 1 × Stratus battery');
    expect(variationLineWords(line({ from: 2, to: 0 }))).toBe('Taken off: 2 × Stratus battery');
    expect(variationLineWords(line())).toBe('Stratus battery: 2 instead of 1');
  });

  it('says what becomes of the price', () => {
    expect(variationPriceWords(0)).toBe('The price stays the same.');
    expect(variationPriceWords(125_000)).toBe('$1,250.00 more, including GST');
    expect(variationPriceWords(-30_000)).toBe('$300.00 less, including GST');
  });
});

describe('what the customer pays in all', () => {
  it('is the proposal and every change they agreed to', () => {
    expect(agreedTotalCents({ totalCents: 1_000_000, variations: [{ priceCents: 78_000 }, { priceCents: -20_000 }] })).toBe(1_058_000);
    expect(agreedTotalCents({ totalCents: 1_000_000 })).toBe(1_000_000);
  });

  it('is not known where the price of the proposal is not', () => {
    expect(agreedTotalCents({ totalCents: null, variations: [{ priceCents: 78_000 }] })).toBeNull();
    expect(agreedTotalCents(null)).toBeNull();
  });
});

describe('the stored lines', () => {
  it('are read, and what is none is left out', () => {
    const stored = [{ ...line(), applied: false, why: 'It is on a purchase order.' }, { name: 'no figures' }, null, 7, { ...line(), kind: 'NONSENSE', lineId: 5 }];
    expect(variationLines(stored)).toEqual([{ ...line(), applied: false, why: 'It is on a purchase order.' }, line()]);
    expect(variationLines('nothing')).toEqual([]);
  });

  it('wait for somebody where the list could not follow, until somebody has seen to them', () => {
    const lines = [line({ applied: true }), line({ name: 'A', applied: false }), line({ name: 'B', applied: false, seen: true }), line({ name: 'C' })];
    expect(linesToSee(lines).map((l) => l.name)).toEqual(['A']);
  });
});

describe('what is to be done about the changes of a job', () => {
  it('is to bring the list in line before anything else', () => {
    expect(pressingVariation([change({ number: 1, state: 'AGREED', toSee: 1 }), change({ number: 2 }), change({ number: 3, state: 'AGREED', toSee: 2 })], TODAY)).toEqual({
      state: 'URGENT',
      title: 'Bring the list in line with what the customer agreed to',
      detail: 'Change 1, Change 3',
    });
  });

  it('is to wait for the customer, and to ask once the day is over', () => {
    expect(pressingVariation([change(), change({ number: 2 })], TODAY)).toEqual({ state: 'WAITING', title: 'The customer’s answer to a change', detail: 'Change 1, Change 2' });
    expect(pressingVariation([change()], day('2026-12-11'))).toEqual({ state: 'NOW', title: 'Ask the customer about the change', detail: 'Change 1: put to them on 7 Dec 2026' });
    // No limit: nobody is sent to ask.
    expect(pressingVariation([change({ wait: null })], day('2027-02-11'))).toMatchObject({ state: 'WAITING' });
  });

  it('is nothing once every change is settled', () => {
    expect(pressingVariation([change({ state: 'AGREED' }), change({ state: 'DECLINED', toSee: 1 }), change({ state: 'WITHDRAWN' })], TODAY)).toBeNull();
  });
});
