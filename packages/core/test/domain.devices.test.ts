// What stands at a customer's address, as pure rules: how serial numbers are read from what was
// pasted, what of a job's goods is written down, and how long what is under warranty.
import { describe, expect, it } from 'vitest';
import { devicesToKeep, papersInOrder, parseDateOnly, serialsFrom, warrantiesOf, yearsAfter } from '../src';

const day = (s: string) => parseDateOnly(s)!;

describe('serial numbers that were pasted', () => {
  it('are read one on a line, or as a spreadsheet and the platforms give them', () => {
    expect(serialsFrom('A-1\nA-2\r\nA-3').serials).toEqual(['A-1', 'A-2', 'A-3']);
    expect(serialsFrom('A-1, A-2;A-3\tA-4,,').serials).toEqual(['A-1', 'A-2', 'A-3', 'A-4']);
    expect(serialsFrom('"A-1"\n" A-2 "').serials).toEqual(['A-1', 'A-2']);
    expect(serialsFrom(' \n ')).toEqual({ serials: [], problem: null });
  });

  it('are kept once each, and a heading is not one', () => {
    expect(serialsFrom('Serial numbers\nab-1\nAB-1\nab-2').serials).toEqual(['AB-1', 'ab-2']);
    for (const heading of ['Serial', 'Serial No.', 'serial-number', 'Serial numbers:']) expect(serialsFrom(heading).serials).toEqual([]);
    // A number that only begins like the heading is one.
    expect(serialsFrom('SERIAL77').serials).toEqual(['SERIAL77']);
  });

  it('are refused in words when they cannot be what was meant', () => {
    expect(serialsFrom('x'.repeat(65)).problem).toBe(`“${'x'.repeat(40)}…” is too long for a serial number. Put each on a line of its own.`);
    expect(serialsFrom(Array.from({ length: 201 }, (_, i) => `N${i}`).join('\n'))).toEqual({ serials: [], problem: 'Enter at most 200 serial numbers.' });
    expect(serialsFrom(Array.from({ length: 200 }, (_, i) => `N${i}`).join('\n')).serials).toHaveLength(200);
  });
});

describe('what is written down for a job that is done', () => {
  it('is every inverter and battery by itself and the panels as one lot, and no rails', () => {
    expect(
      devicesToKeep([
        { equipmentId: 'p', name: 'Helio 440 W panel', category: 'PANEL', quantity: 18 },
        { equipmentId: 'b', name: 'Stratus battery', category: 'BATTERY', quantity: 2 },
        { equipmentId: 'i', name: 'Corona inverter', category: 'INVERTER', quantity: 1 },
        { equipmentId: 'r', name: 'Rail', category: 'OTHER', quantity: 12 },
        // A line nobody matched to the catalogue, and one that is not needed after all.
        { equipmentId: null, name: 'An inverter of some kind', category: null, quantity: 1 },
        { equipmentId: 'i', name: 'Corona inverter', category: 'INVERTER', quantity: 0 },
      ]),
    ).toEqual([
      { equipmentId: 'p', name: 'Helio 440 W panel', category: 'PANEL', quantity: 18 },
      { equipmentId: 'b', name: 'Stratus battery', category: 'BATTERY', quantity: 1 },
      { equipmentId: 'b', name: 'Stratus battery', category: 'BATTERY', quantity: 1 },
      { equipmentId: 'i', name: 'Corona inverter', category: 'INVERTER', quantity: 1 },
    ]);
  });
});

describe('a warranty', () => {
  it('runs until the same day so many years later, that day included', () => {
    expect(yearsAfter(day('2026-12-10'), 10)).toEqual(day('2036-12-10'));
    expect(yearsAfter(day('2028-02-29'), 1)).toEqual(day('2029-02-28'));
    expect(yearsAfter(day('2028-02-29'), 4)).toEqual(day('2032-02-29'));
  });

  it('is told for the product, for what it yields and for our own work, each from its own day', () => {
    const device = { warrantyFrom: day('2030-03-01'), workFrom: day('2026-12-10'), productYears: 10, outputYears: 25 };
    const w = warrantiesOf(device, 5, day('2031-12-10'));
    expect(w.product).toEqual({ years: 10, until: day('2040-03-01'), inside: true });
    expect(w.output).toEqual({ years: 25, until: day('2055-03-01'), inside: true });
    expect(w.work).toEqual({ years: 5, until: day('2031-12-10'), inside: true });
    expect(warrantiesOf(device, 5, day('2031-12-11')).work).toMatchObject({ inside: false });
  });

  it('is not claimed where nobody knows it', () => {
    const w = warrantiesOf({ warrantyFrom: day('2026-12-10'), workFrom: day('2026-12-10'), productYears: null, outputYears: 0 }, 5, day('2026-12-11'));
    expect([w.product, w.output]).toEqual([null, null]);
  });
});

describe('the papers of an entry', () => {
  it('stand in the order they are needed in', () => {
    expect(papersInOrder([{ kind: 'DISPOSAL' as const }, { kind: 'WARRANTY' as const }, { kind: 'MANUAL' as const }, { kind: 'DATASHEET' as const }]).map((f) => f.kind)).toEqual(['MANUAL', 'WARRANTY', 'DATASHEET', 'DISPOSAL']);
  });
});
