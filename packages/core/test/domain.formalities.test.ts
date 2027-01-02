// What is settled with others about a job, as pure rules: whose turn it is, and when somebody has to ask.
import { describe, expect, it } from 'vitest';
import { formalityDueBy, formalityStep, networksIn, parseDateOnly, pressingFormality, type FormalityFacts } from '../src';

const day = (s: string) => parseDateOnly(s)!;
const TODAY = day('2026-12-10');
const at = (installed: boolean) => ({ installed, today: TODAY });
const formality = (over: Partial<FormalityFacts> = {}): FormalityFacts => ({ kind: 'RETAILER', title: '', state: 'TODO', appliedOn: null, by: null, ...over });

describe('the next step of a formality', () => {
  it('is to apply, and for what comes after the installation only then', () => {
    expect(formalityStep(formality(), at(false))).toEqual({ state: 'NOW', detail: 'Notice to the electricity retailer' });
    expect(formalityStep(formality({ kind: 'METER' }), at(false))).toEqual({ state: 'LATER', detail: 'Meter change' });
    expect(formalityStep(formality({ kind: 'METER' }), at(true))).toEqual({ state: 'NOW', detail: 'Meter change' });
    // What only its own name tells may be due at any time.
    expect(formalityStep(formality({ kind: 'OTHER', title: 'Heritage permit' }), at(false))).toEqual({ state: 'NOW', detail: 'Heritage permit' });
  });

  it('is to wait, and to ask once the day is over', () => {
    const applied = formality({ kind: 'EWR', state: 'APPLIED', appliedOn: day('2026-12-01'), by: day('2026-12-15') });
    expect(formalityStep(applied, at(true))).toEqual({ state: 'WAITING', detail: 'Electrical work request: expected by 15 Dec 2026' });
    expect(formalityStep({ ...applied, by: day('2026-12-09') }, at(true))).toEqual({ state: 'URGENT', detail: 'Electrical work request: applied for on 1 Dec 2026, expected by 9 Dec 2026' });
    // No limit: it is waited for, and nobody is sent to ask.
    expect(formalityStep({ ...applied, by: null }, at(true))).toEqual({ state: 'WAITING', detail: 'Electrical work request' });
    expect(formalityStep(formality({ state: 'DONE' }), at(true))).toBeNull();
    expect(formalityStep(formality({ state: 'NOT_NEEDED' }), at(true))).toBeNull();
  });

  it('has its day counted in working days, its own number of them before the one in the settings', () => {
    const f = { state: 'APPLIED' as const, appliedOn: day('2026-12-04'), waitDays: null };
    expect(formalityDueBy(f, 2)).toEqual(day('2026-12-08'));
    expect(formalityDueBy({ ...f, waitDays: 1 }, 2)).toEqual(day('2026-12-07'));
    expect(formalityDueBy({ ...f, waitDays: 0 }, 2)).toBeNull();
    expect(formalityDueBy({ ...f, state: 'TODO' }, 2)).toBeNull();
  });
});

describe('several formalities at once', () => {
  it('are one line: the most pressing, and how many more stand like it', () => {
    const late = formality({ kind: 'METER', state: 'APPLIED', appliedOn: day('2026-11-20'), by: day('2026-12-01') });
    const waiting = formality({ kind: 'EWR', state: 'APPLIED', appliedOn: day('2026-12-08'), by: day('2026-12-22') });
    expect(pressingFormality([formality(), waiting, late], at(true))).toMatchObject({ state: 'URGENT', title: 'Ask where a formality stands' });
    expect(pressingFormality([formality(), formality({ kind: 'OTHER', title: 'Heritage permit' }), waiting], at(true))).toEqual({ state: 'NOW', title: 'Deal with the formalities', detail: 'Notice to the electricity retailer, and 1 more' });
    expect(pressingFormality([waiting], at(true))).toMatchObject({ state: 'WAITING', title: 'A formality' });
    // What has its turn after the installation is not asked for before it.
    expect(pressingFormality([formality({ kind: 'METER' })], at(false))).toBeNull();
  });
});

describe('the networks to choose from', () => {
  it('are those of the state, and all of them where the state is not known', () => {
    expect(networksIn('QLD')).toEqual(['Energex', 'Ergon Energy']);
    expect(networksIn(null)).toContain('Western Power');
    expect(networksIn(null)).toEqual([...networksIn(null)].sort());
  });
});
