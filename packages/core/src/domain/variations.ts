// What changes after the customer has accepted a proposal: another battery, fewer panels, a dearer
// inverter, work that turned out to be needed. Each change is one record: who wanted it, what is
// added and taken off, what it does to the price, and how the customer agreed. Once they have,
// the job's list, the balance, the invoice and the figures all follow from that record.
// Pure functions, safe for browser code.
import { formatCents, formatDateOnly } from './format';
import { LINE_KINDS, type LineKind } from './purchasing';
import { waitOver, type Wait } from './waits';

export const VARIATION_STATES = ['OPEN', 'AGREED', 'DECLINED', 'WITHDRAWN'] as const;
export type VariationState = (typeof VARIATION_STATES)[number];
export const VARIATION_STATE_LABEL: Record<VariationState, string> = {
  OPEN: 'Waits for the customer',
  AGREED: 'Agreed',
  DECLINED: 'Declined',
  WITHDRAWN: 'Withdrawn',
};
export const variationStateOf = (value: string | null | undefined): VariationState => ((VARIATION_STATES as readonly string[]).includes(value ?? '') ? (value as VariationState) : 'OPEN');

/** Who wanted it. */
export const VARIATION_ASKERS = ['CUSTOMER', 'US'] as const;
export type VariationAsker = (typeof VARIATION_ASKERS)[number];
export const VARIATION_ASKER_LABEL: Record<VariationAsker, string> = { CUSTOMER: 'The customer asked for it', US: 'We suggested it' };

/** How the customer agreed: on their own page, in a letter or on paper, or by word of mouth. */
export const AGREED_HOW = ['PAGE', 'WRITING', 'SPOKEN'] as const;
export type AgreedHow = (typeof AGREED_HOW)[number];
export const AGREED_HOW_LABEL: Record<AgreedHow, string> = { PAGE: 'On their own page', WRITING: 'In writing', SPOKEN: 'By word of mouth' };

/** A line of the job's list that changes, with how many there were and how many there are to be. */
export interface VariationLine {
  /** The line on the list. Null: it is not on it, because it is new or was taken off. */
  lineId: string | null;
  equipmentId: string | null;
  kind: LineKind;
  name: string;
  from: number;
  to: number;
  /** Once the customer has agreed: whether the list was brought in line with it. */
  applied?: boolean;
  /** Why it was not. Somebody has to see to it by hand. */
  why?: string;
  /** Somebody has. */
  seen?: boolean;
}

/** Reads the stored lines. What is not a line is left out. */
export function variationLines(value: unknown): VariationLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v: unknown) => {
    const l = v as Partial<Record<keyof VariationLine, unknown>> | null;
    if (!l || typeof l !== 'object' || typeof l.name !== 'string' || typeof l.from !== 'number' || typeof l.to !== 'number') return [];
    return [
      {
        lineId: typeof l.lineId === 'string' ? l.lineId : null,
        equipmentId: typeof l.equipmentId === 'string' ? l.equipmentId : null,
        kind: (LINE_KINDS as readonly unknown[]).includes(l.kind) ? (l.kind as LineKind) : 'GOODS',
        name: l.name,
        from: l.from,
        to: l.to,
        ...(typeof l.applied === 'boolean' ? { applied: l.applied } : {}),
        ...(typeof l.why === 'string' ? { why: l.why } : {}),
        ...(typeof l.seen === 'boolean' ? { seen: l.seen } : {}),
      },
    ];
  });
}

/** A line of a change in words, as the customer and the timeline read it. */
export function variationLineWords(l: Pick<VariationLine, 'name' | 'from' | 'to'>): string {
  if (l.from === 0) return `Added: ${l.to} × ${l.name}`;
  if (l.to === 0) return `Taken off: ${l.from} × ${l.name}`;
  return `${l.name}: ${l.to} instead of ${l.from}`;
}

/** What a change does to the price, in words. */
export const variationPriceWords = (cents: number): string => (cents === 0 ? 'The price stays the same.' : cents > 0 ? `${formatCents(cents)} more, including GST` : `${formatCents(-cents)} less, including GST`);

/** The lines the list could not be brought in line with, as long as nobody has seen to them. */
export const linesToSee = (lines: readonly VariationLine[]): VariationLine[] => lines.filter((l) => l.applied === false && !l.seen);

/**
 * What the customer pays in all: the proposal they accepted and every change they agreed to since.
 * Every page, letter and sum that speaks of the price of a job asks here. Null: the proposal's
 * price is not known, and then no change can make it known.
 */
export function agreedTotalCents(quote: { totalCents: number | null; variations?: readonly { priceCents: number }[] } | null | undefined): number | null {
  if (!quote || quote.totalCents === null) return null;
  return quote.totalCents + (quote.variations ?? []).reduce((sum, v) => sum + v.priceCents, 0);
}

/** What the lists of things to do have to know of a change. */
export interface VariationFacts {
  number: number;
  state: VariationState;
  /** From the day it was put to the customer until the day their answer should have come. */
  wait: Wait | null;
  /** Lines of an agreed change that are still to be brought in line by hand. */
  toSee: number;
}

/** The most pressing of a job's changes, in words: to bring the list in line, to ask the customer again, or to wait for them. Null: nothing is open. */
export function pressingVariation(all: readonly VariationFacts[], today: Date): { state: 'URGENT' | 'NOW' | 'WAITING'; title: string; detail: string } | null {
  const unseen = all.filter((v) => v.state === 'AGREED' && v.toSee > 0);
  if (unseen.length > 0) return { state: 'URGENT', title: 'Bring the list in line with what the customer agreed to', detail: unseen.map((v) => `Change ${v.number}`).join(', ') };
  const open = all.filter((v) => v.state === 'OPEN');
  const late = open.find((v) => waitOver(v.wait, today));
  if (late) return { state: 'NOW', title: 'Ask the customer about the change', detail: `Change ${late.number}: put to them on ${formatDateOnly(late.wait!.since)}` };
  return open[0] ? { state: 'WAITING', title: 'The customer’s answer to a change', detail: open.map((v) => `Change ${v.number}`).join(', ') } : null;
}
