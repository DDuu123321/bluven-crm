// Going to the customer's house: the installation itself, coming back for what it left open, and
// after the sale. Each visit has a day, an electrician, the customer's word and a result, and keeps
// every day it was moved from. Pure functions, safe for browser code.
import { formatDateOnly } from './format';

export const VISIT_KINDS = ['INSTALL', 'RETURN', 'SERVICE'] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];
export const VISIT_KIND_LABEL: Record<VisitKind, string> = {
  INSTALL: 'Installation',
  RETURN: 'Return visit',
  SERVICE: 'Service visit',
};

export const VISIT_STATES = ['BOOKED', 'DONE', 'CANCELLED'] as const;
export type VisitState = (typeof VISIT_STATES)[number];

/** Why a day was moved. Asked when it is, and not insisted on. */
export const MOVE_REASONS = ['CUSTOMER', 'ELECTRICIAN', 'GOODS', 'APPROVAL', 'WEATHER', 'OTHER'] as const;
export type MoveReason = (typeof MOVE_REASONS)[number];
export const MOVE_REASON_LABEL: Record<MoveReason, string> = {
  CUSTOMER: 'The customer asked for it',
  ELECTRICIAN: 'The electrician asked for it',
  GOODS: 'The goods were not there',
  APPROVAL: 'The connection approval was not there',
  WEATHER: 'The weather',
  OTHER: 'Something else',
};
export const moveReasonOf = (value: string | null | undefined): MoveReason | null => ((MOVE_REASONS as readonly string[]).includes(value ?? '') ? (value as MoveReason) : null);

/** Who asked for another day on their own page. */
export const WISH_SIDES = ['CUSTOMER', 'ELECTRICIAN'] as const;
export type WishSide = (typeof WISH_SIDES)[number];
export const wishSideOf = (value: string | null | undefined): WishSide | null => ((WISH_SIDES as readonly string[]).includes(value ?? '') ? (value as WishSide) : null);

/** Another day somebody asked for, and why. */
export interface VisitWish {
  by: WishSide;
  day: Date | null;
  note: string;
}

/** What the next step of a visit is worked out from. */
export interface VisitFacts {
  kind: VisitKind;
  state: VisitState;
  day: Date | null;
  /** The customer has agreed to the day as it stands. */
  agreed: boolean;
  /** What is to be done there. */
  task: string;
  wish: VisitWish | null;
  /** The electrician said on their page that the work is finished, and whether they have to come back. */
  said: { comeBack: boolean } | null;
}

/** URGENT and NOW are for the company to do; WAITING is for the day to come. */
export interface VisitStep {
  state: 'URGENT' | 'NOW' | 'WAITING';
  title: string;
  detail: string;
}

const firstLine = (text: string): string => text.trim().split('\n')[0]!.slice(0, 120);

/** What somebody asked for, in words: "They ask for 12 Jan 2027: working that day". */
export function wishWords(wish: VisitWish): string {
  const asks = wish.day ? `They ask for ${formatDateOnly(wish.day)}` : 'They name no other day';
  return wish.note.trim() ? `${asks}: ${firstLine(wish.note)}` : asks;
}

/**
 * What is to be done about a visit that is not the installation itself, or what is waited for.
 * Null: it is over. The same order as with an installation: what somebody outside said comes first,
 * then the day, the customer's word, and once the day is past, what came of it.
 */
export function visitStep(visit: VisitFacts, today: Date): VisitStep | null {
  if (visit.state !== 'BOOKED') return null;
  const service = visit.kind === 'SERVICE';
  const { day, wish, said } = visit;
  if (said) return { state: 'URGENT', title: service ? 'Check what was done on the service visit' : 'Check what was done on the return visit', detail: said.comeBack ? 'The electrician has to come back.' : 'The electrician says the work is finished.' };
  if (wish) return { state: 'URGENT', title: wish.by === 'CUSTOMER' ? 'The customer asks for another day' : 'The electrician asks for another day', detail: wishWords(wish) };
  if (!day) return { state: 'NOW', title: service ? 'Book the service visit' : 'Book the return visit', detail: firstLine(visit.task) };
  const on = formatDateOnly(day);
  if (today > day) return { state: 'URGENT', title: service ? 'Say what came of the service visit' : 'Say what came of the return visit', detail: `It was on ${on}.` };
  if (today.getTime() === day.getTime()) return { state: 'NOW', title: service ? 'Say what came of the service visit' : 'Say what came of the return visit', detail: 'It is today.' };
  if (!visit.agreed) return { state: 'NOW', title: service ? 'Agree the day of the service visit with the customer' : 'Agree the day of the return visit with the customer', detail: on };
  return { state: 'WAITING', title: service ? 'The service visit' : 'The return visit', detail: `On ${on}` };
}

/** The most pressing step of several visits. Null: none of them has one. */
export function pressingVisit(visits: readonly VisitFacts[], today: Date): VisitStep | null {
  const rank = { URGENT: 0, NOW: 1, WAITING: 2 };
  return visits.flatMap((v) => visitStep(v, today) ?? []).sort((a, b) => rank[a.state] - rank[b.state])[0] ?? null;
}

/** A day that was given up. */
export interface VisitMoveFacts {
  from: Date;
  to: Date | null;
  reason: MoveReason | null;
}

/** How often each reason moved a day, the most frequent first. Moves without a reason come last, as null. */
export function movesByReason(moves: readonly Pick<VisitMoveFacts, 'reason'>[]): { reason: MoveReason | null; moves: number }[] {
  const count = new Map<MoveReason | null, number>();
  for (const m of moves) count.set(m.reason, (count.get(m.reason) ?? 0) + 1);
  return [...count].map(([reason, n]) => ({ reason, moves: n })).sort((a, b) => Number(!a.reason) - Number(!b.reason) || b.moves - a.moves);
}
