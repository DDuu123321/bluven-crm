// What a job needs from somebody outside besides the approval of its connection, the platform for the
// certificates, the federal rebate and the certificate of compliance, which every job has: the
// electrical work request, a new meter, a state's own rebate and whatever else a network or an
// authority asks for. They are kept as rows, each with whom it is with and how it stands, because
// what is asked for differs from state to state and changes. Pure functions, safe for browser code.
import { addWorkingDays } from './operations';
import { formatDateOnly } from './format';
import { waitOver } from './waits';

export const FORMALITY_KINDS = ['EWR', 'METER', 'STATE_REBATE', 'REGULATOR', 'RETAILER', 'OTHER'] as const;
export type FormalityKind = (typeof FORMALITY_KINDS)[number];
export const FORMALITY_KIND_LABEL: Record<FormalityKind, string> = {
  EWR: 'Electrical work request',
  METER: 'Meter change',
  STATE_REBATE: 'State rebate',
  REGULATOR: 'Notice to the electrical regulator',
  RETAILER: 'Notice to the electricity retailer',
  OTHER: 'Something else',
};
export const formalityKindOf = (value: string | null | undefined): FormalityKind | null => ((FORMALITY_KINDS as readonly string[]).includes(value ?? '') ? (value as FormalityKind) : null);

export const FORMALITY_STATES = ['TODO', 'APPLIED', 'DONE', 'NOT_NEEDED'] as const;
export type FormalityState = (typeof FORMALITY_STATES)[number];
export const FORMALITY_STATE_LABEL: Record<FormalityState, string> = {
  TODO: 'To apply for',
  APPLIED: 'Applied for',
  DONE: 'Settled',
  NOT_NEEDED: 'Not needed',
};
export const formalityStateOf = (value: string | null | undefined): FormalityState | null => ((FORMALITY_STATES as readonly string[]).includes(value ?? '') ? (value as FormalityState) : null);

/** What is only applied for once the system is in. Anything else can be at once. */
const AFTER_THE_INSTALLATION: ReadonlySet<FormalityKind> = new Set(['EWR', 'METER', 'STATE_REBATE', 'REGULATOR']);

/** What the next step of a formality is worked out from. */
export interface FormalityFacts {
  kind: FormalityKind;
  /** Its own name, where the kind does not say enough. */
  title: string;
  state: FormalityState;
  appliedOn: Date | null;
  /** The day it should have come through by. Null: no day runs for it. */
  by: Date | null;
}

export const formalityName = (f: Pick<FormalityFacts, 'kind' | 'title'>): string => f.title.trim() || FORMALITY_KIND_LABEL[f.kind];
export const formalityOpen = (f: Pick<FormalityFacts, 'state'>): boolean => f.state === 'TODO' || f.state === 'APPLIED';

/** The day a formality should have come through by: so many working days after it was applied for. Zero days: no limit. */
export function formalityDueBy(f: { state: FormalityState; appliedOn: Date | null; waitDays: number | null }, limit: number): Date | null {
  const days = f.waitDays ?? limit;
  return f.state === 'APPLIED' && f.appliedOn && days > 0 ? addWorkingDays(f.appliedOn, days) : null;
}

/** URGENT and NOW are operations' to do, WAITING is for somebody outside, LATER has its turn once the system is in. */
export interface FormalityStep {
  state: 'URGENT' | 'NOW' | 'WAITING' | 'LATER';
  detail: string;
}

/** What is to be done about one. Null: it is settled, or not needed. */
export function formalityStep(f: FormalityFacts, at: { installed: boolean; today: Date }): FormalityStep | null {
  if (!formalityOpen(f)) return null;
  const name = formalityName(f);
  if (f.state === 'TODO') return AFTER_THE_INSTALLATION.has(f.kind) && !at.installed ? { state: 'LATER', detail: name } : { state: 'NOW', detail: name };
  const late = f.by && f.appliedOn ? waitOver({ since: f.appliedOn, by: f.by }, at.today) : null;
  if (late) return { state: 'URGENT', detail: `${name}: applied for on ${formatDateOnly(late.since)}, expected by ${formatDateOnly(late.by)}` };
  return { state: 'WAITING', detail: f.by ? `${name}: expected by ${formatDateOnly(f.by)}` : name };
}

/** What the list of things to do says for several of them at once. */
export interface FormalitiesTodo {
  state: 'URGENT' | 'NOW' | 'WAITING';
  title: string;
  detail: string;
}

const TITLE: Record<FormalitiesTodo['state'], string> = { URGENT: 'Ask where a formality stands', NOW: 'Deal with the formalities', WAITING: 'A formality' };

/** The most pressing of several formalities, and how many more stand like it. Null: nothing is open that has its turn. */
export function pressingFormality(all: readonly FormalityFacts[], at: { installed: boolean; today: Date }): FormalitiesTodo | null {
  const steps = all.flatMap((f) => formalityStep(f, at) ?? []);
  for (const state of ['URGENT', 'NOW', 'WAITING'] as const) {
    const same = steps.filter((s) => s.state === state);
    if (same.length > 0) return { state, title: TITLE[state], detail: same.length > 1 ? `${same[0]!.detail}, and ${same.length - 1} more` : same[0]!.detail };
  }
  return null;
}

/** The networks a home can be connected to, by state, for choosing one: the name can be typed as well. */
export const NETWORKS: Partial<Record<string, readonly string[]>> = {
  ACT: ['Evoenergy'],
  NSW: ['Ausgrid', 'Endeavour Energy', 'Essential Energy'],
  NT: ['Power and Water'],
  QLD: ['Energex', 'Ergon Energy'],
  SA: ['SA Power Networks'],
  TAS: ['TasNetworks'],
  VIC: ['AusNet Services', 'CitiPower', 'Jemena', 'Powercor', 'United Energy'],
  WA: ['Western Power', 'Horizon Power'],
};
export const networksIn = (state: string | null | undefined): readonly string[] => NETWORKS[state ?? ''] ?? [...new Set(Object.values(NETWORKS).flatMap((n) => n ?? []))].sort();
