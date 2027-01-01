// Following a customer up: how often they have been contacted, which day is next, and when it is
// for the salesperson to decide whether to go on. None of it is kept as a task. It is worked out
// from what is on the order's timeline, so that a letter, a call or a proposal that goes out moves
// the next day by itself, and a step that is taken back moves it back.
// Pure functions, safe for browser code.

import { parseDateOnly } from './format';
import { addWorkingDays } from './operations';
import type { IdleThresholds } from './stages';

/** The rhythm: working days from the proposal to the first follow-up, working days between two, and after how many without a result the salesperson decides. */
export interface FollowUpLimits {
  firstDays: number;
  everyDays: number;
  decideAfter: number;
}

export const DEFAULT_FOLLOW_UP_LIMITS: FollowUpLimits = { firstDays: 2, everyDays: 3, decideAfter: 3 };

/** The most follow-ups before a decision that the rules page takes. */
export const FOLLOW_UPS_MAX = 20;

/** The most calendar days that so many working days can take, weekends included. */
export const calendarDaysOf = (workingDays: number): number => workingDays + 2 * Math.ceil(workingDays / 5);

/**
 * How far ahead the next contact can be: until the day before the managers are told that nothing
 * has been done on the order. What is to rest for longer is put on hold, and comes back by itself.
 */
export const followUpAheadMax = (idle: Pick<IdleThresholds, 'remindManagerDays'>): number => Math.max(1, idle.remindManagerDays - 1);

/**
 * What the salesperson says with one press, and what the CRM notes for the count itself. They are
 * entries of the timeline like a call or a letter.
 */
export const FOLLOW_UP_RESULTS = [
  /** Tried to reach the customer, without an answer. */
  'NO_ANSWER',
  /** Reached them: they are still thinking about the proposal. */
  'THINKING',
  /** Reached them while finding out what they need, and agreed to talk again. */
  'TALKED',
  /** They want the proposal changed. */
  'CHANGES',
  /** They said yes, and the deposit is still to come. Marking a version as accepted, or filing the signed copy, says the same. */
  'AGREED',
  /** Go on after as many follow-ups as the rules allow. */
  'GO_ON',
  /** The next contact is put on another day. */
  'MOVED',
  /** The order is worked on again after a hold, or after it had been given up. */
  'AGAIN',
] as const;
export type FollowUpResult = (typeof FOLLOW_UP_RESULTS)[number];

/** The kinds of timeline entries that say something about the contact with the customer. */
export const CONTACT_ENTRY_TYPES = ['CALL', 'MEETING', 'MESSAGE', 'EMAIL_IN', 'EMAIL_OUT', 'FOLLOW_UP'] as const;

export interface FollowUpEvent {
  at: Date;
  /** The day it was where the business is, as a date without a time. */
  day: Date;
  /**
   * WROTE and RANG: the customer got in touch and waits for an answer. SPOKE: they rang and were
   * spoken to. CONTACT: they were written to, or rung without an answer. REACHED: they were
   * spoken to. The rest is what was said with a press.
   */
  kind: 'WROTE' | 'RANG' | 'SPOKE' | 'CONTACT' | 'REACHED' | FollowUpResult;
  /** The day that was chosen for the next contact. */
  nextOn: Date | null;
}

/** What a timeline entry says about the contact with the customer. Null: nothing, such as an automatic reply, or a result that was taken back. */
export function followUpEvent(entry: { type: string; occurredAt: Date; payload: unknown }, day: Date): FollowUpEvent | null {
  const payload = (typeof entry.payload === 'object' && entry.payload !== null ? entry.payload : {}) as Record<string, unknown>;
  const is = (kind: FollowUpEvent['kind'], nextOn: Date | null = null): FollowUpEvent => ({ at: entry.occurredAt, day, kind, nextOn });
  switch (entry.type) {
    case 'EMAIL_IN':
      return payload.automatic === true ? null : is('WROTE');
    case 'EMAIL_OUT':
    case 'MESSAGE':
      return is('CONTACT');
    case 'MEETING':
      return is('REACHED');
    case 'CALL':
      if (payload.direction === 'inbound') return is(payload.outcome === 'connected' ? 'SPOKE' : 'RANG');
      return is(payload.outcome === 'connected' ? 'REACHED' : 'CONTACT');
    case 'FOLLOW_UP': {
      const result = FOLLOW_UP_RESULTS.find((r) => r === payload.result);
      if (!result || payload.undone === true) return null;
      return is(result, typeof payload.nextOn === 'string' ? parseDateOnly(payload.nextOn) : null);
    }
    default:
      return null;
  }
}

/** The two steps in which the customer is followed up. In between, while the proposal is being made, the move is ours. */
export type FollowUpStep = 'FOLLOW_UP' | 'PROPOSAL_SENT';

export const isFollowUpStep = (stage: string): stage is FollowUpStep => stage === 'FOLLOW_UP' || stage === 'PROPOSAL_SENT';

export interface FollowUpFacts {
  step: FollowUpStep;
  /** What happened before this moment belongs to an earlier step and is not counted. */
  from: Date;
  /** The day the step began: the job was opened, or the proposal the customer has went out. */
  startedOn: Date;
  /** The day the order came to its present salesperson. Nothing was due for them before that. */
  ownerSince: Date | null;
  /** The version the customer has is marked as the one they accepted. */
  accepted: boolean;
  /** What is on the timeline about the contact with the customer, oldest first. */
  events: readonly FollowUpEvent[];
  today: Date;
  limits: FollowUpLimits;
}

export interface FollowUp {
  step: FollowUpStep;
  /** CONTACT: get in touch. ANSWER: the customer got in touch and nobody has answered. DECIDE: enough follow-ups without a result, go on or not. */
  next: 'CONTACT' | 'ANSWER' | 'DECIDE';
  /** The day it is for. */
  on: Date;
  /** The day has come, and it has passed. */
  due: boolean;
  past: boolean;
  /** How often the customer was followed up since they were last heard from, or since the proposal went out. */
  tries: number;
  /** How many more follow-ups without a result there are before it is time to decide. */
  left: number;
  /** Today's is on the timeline already, such as a call: saying how it went does not count it a second time. */
  triedToday: boolean;
  /** How often there was contact in this step, whoever began it. */
  times: number;
  /** How long nothing has been heard from them. */
  silentDays: number;
  /** When they were last spoken to they had not decided. */
  thinking: boolean;
  /** They said yes, and the deposit is still to come. */
  accepted: boolean;
  /** The day they said yes, or their signed copy was filed. Null: they have not, or nobody knows the day. */
  acceptedOn: Date | null;
  /** Since when they wait for an answer, and how they got in touch. */
  heard: { on: Date; by: 'letter' | 'call' } | null;
  /** The order is worked on again since this day, and nobody has contacted the customer yet. */
  againSince: Date | null;
  /** The next day was chosen by the salesperson. Null: it follows from the rhythm. */
  chosenOn: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const sameDay = (a: Date | null | undefined, b: Date): boolean => !!a && a.getTime() === b.getTime();

/**
 * Where the follow-ups of an order stand.
 *
 * The rule, in the order it is asked: the customer got in touch and nobody has answered, so that
 * is next, at once. Otherwise it is the day the salesperson chose; or so many working days after
 * the last contact; or, while there was none, so many after the proposal went out, and at once
 * when the job was only opened. Once as many follow-ups as the rules allow have brought no result,
 * what is next on that day is the decision whether to go on. Going on leaves the day as it is, or
 * makes it today when it has passed: what is due on it is another follow-up.
 *
 * A result that was said with a press always counts. A call, a visit or a letter of ours counts
 * once a day, and not on the day the proposal went out: that is part of sending it. The first one
 * after the customer got in touch is the answer, and the count begins again with it.
 */
export function followUpOf(f: FollowUpFacts): FollowUp {
  const { step, today, limits } = f;
  const afterProposal = step === 'PROPOSAL_SENT';
  let quietSince = f.startedOn;
  let tries = 0;
  let undecided = 0;
  let times = 0;
  let thinking = false;
  let saidYes: Date | null = null;
  let last: Date | null = null;
  let chosen: Date | null = null;
  let atOnce: Date | null = null;
  let againSince: Date | null = null;
  let wentOn: Date | null = null;
  let heard: FollowUp['heard'] = null;
  // The day something was last counted on; whether that was a try; and whether a press can still say how it went.
  let counted: { day: Date; tried: boolean; open: boolean } | null = null;

  // The customer is there: the count of what they left unanswered begins again.
  const heardFromThem = (day: Date) => {
    quietSince = day;
    tries = 0;
    undecided = 0;
    thinking = false;
  };
  const contacted = (day: Date) => {
    last = day;
    atOnce = null;
    againSince = null;
  };
  const tried = () => {
    tries++;
    undecided++;
  };
  /** Spoken to, with the proposal in hand and no yes yet. */
  const stillThinking = () => afterProposal && !f.accepted && !saidYes;

  for (const e of f.events) {
    if (e.at.getTime() < f.from.getTime()) continue;
    switch (e.kind) {
      case 'WROTE':
      case 'RANG':
        heardFromThem(e.day);
        heard ??= { on: e.day, by: e.kind === 'WROTE' ? 'letter' : 'call' };
        chosen = null;
        atOnce = null;
        againSince = null;
        break;
      case 'SPOKE':
        heardFromThem(e.day);
        contacted(e.day);
        times++;
        thinking = stillThinking();
        heard = null;
        chosen = null;
        counted = { day: e.day, tried: false, open: true };
        break;
      case 'CONTACT':
      case 'REACHED': {
        if (heard) {
          // The answer to what they wrote: a new beginning, not a follow-up.
          heardFromThem(e.day);
          heard = null;
          chosen = null;
          times++;
          counted = { day: e.day, tried: false, open: true };
        } else if (afterProposal && !counted && sameDay(f.startedOn, e.day)) {
          break; // part of sending the proposal
        } else if (!sameDay(counted?.day, e.day)) {
          tried();
          times++;
          counted = { day: e.day, tried: true, open: true };
        }
        contacted(e.day);
        if (chosen && e.day.getTime() >= (chosen as Date).getTime()) chosen = null;
        if (e.kind === 'REACHED') {
          quietSince = e.day;
          thinking = stillThinking();
          // Somebody who has the proposal has still not decided. Before that, having spoken to them is what it was for.
          if (!afterProposal) {
            tries = 0;
            undecided = 0;
          }
        } else thinking = false;
        break;
      }
      case 'NO_ANSWER':
      case 'THINKING':
      case 'TALKED': {
        // A call that is on the timeline already, on the same day: this says how it went.
        const same = counted?.open && sameDay(counted.day, e.day) ? counted : null;
        if (!same) times++;
        if (!same?.tried) tried();
        counted = { day: e.day, tried: true, open: false };
        if (heard || e.kind !== 'NO_ANSWER') quietSince = e.day;
        heard = null;
        contacted(e.day);
        chosen = e.nextOn;
        thinking = e.kind === 'THINKING';
        if (e.kind === 'THINKING') saidYes = null;
        if (e.kind === 'TALKED') {
          tries = 0;
          undecided = 0;
        }
        break;
      }
      case 'AGREED':
      case 'CHANGES':
        heardFromThem(e.day);
        contacted(e.day);
        times++;
        heard = null;
        chosen = e.nextOn;
        saidYes = e.kind === 'AGREED' ? e.day : null;
        counted = { day: e.day, tried: false, open: false };
        break;
      case 'GO_ON':
        undecided = 0;
        wentOn = e.day;
        break;
      case 'MOVED':
        // Whoever puts the next contact on a day has read what the customer wrote.
        heard = null;
        chosen = e.nextOn;
        atOnce = null;
        break;
      case 'AGAIN':
        heardFromThem(e.day);
        heard = null;
        last = null;
        chosen = null;
        counted = null;
        atOnce = e.day;
        againSince = e.day;
        break;
    }
  }

  const waiting = heard as FollowUp['heard'];
  const onRecord = counted as { day: Date; tried: boolean; open: boolean } | null;
  let on: Date = waiting?.on ?? chosen ?? atOnce ?? (last ? addWorkingDays(last, limits.everyDays) : afterProposal ? addWorkingDays(f.startedOn, limits.firstDays) : f.startedOn);
  for (const since of [f.ownerSince, wentOn]) if (since && on.getTime() < since.getTime()) on = since;
  return {
    step,
    next: waiting ? 'ANSWER' : undecided >= limits.decideAfter ? 'DECIDE' : 'CONTACT',
    on,
    due: today.getTime() >= on.getTime(),
    past: today.getTime() > on.getTime(),
    tries,
    left: Math.max(0, limits.decideAfter - undecided),
    triedToday: !!onRecord?.open && onRecord.tried && sameDay(onRecord.day, today),
    times,
    silentDays: Math.max(0, Math.round((today.getTime() - quietSince.getTime()) / DAY_MS)),
    thinking,
    accepted: afterProposal && (f.accepted || !!saidYes),
    acceptedOn: afterProposal ? saidYes : null,
    heard: waiting,
    againSince,
    chosenOn: waiting ? null : chosen,
  };
}

/** Whether it is for the salesperson to decide how to go on once today's follow-up brings no result either. */
export const decidesAfterToday = (f: Pick<FollowUp, 'left' | 'triedToday'>): boolean => f.left - (f.triedToday ? 0 : 1) <= 0;

/** The day the next contact falls on when the customer is contacted today and no day is chosen. */
export const usualNextDay = (today: Date, limits: FollowUpLimits): Date => addWorkingDays(today, limits.everyDays);

const dateOnly = (d: Date): string => new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);

/** How the customer stands, in a few words beside the name of the step. */
export function followUpWords(f: FollowUp): string {
  if (f.heard) return f.heard.by === 'letter' ? `The customer wrote on ${dateOnly(f.heard.on)}, not answered yet` : `The customer rang on ${dateOnly(f.heard.on)}, not called back yet`;
  if (f.againSince) return `Active again since ${dateOnly(f.againSince)}`;
  if (f.step === 'FOLLOW_UP') {
    if (f.times === 0) return 'Not contacted yet';
    const contacted = f.times === 1 ? 'Contacted once' : `Contacted ${f.times} times`;
    return f.tries > 0 ? `${contacted} · no answer yet` : contacted;
  }
  const words = f.accepted
    ? f.acceptedOn
      ? `Said yes on ${dateOnly(f.acceptedOn)}`
      : 'Said yes'
    : f.thinking
      ? 'Still thinking'
      : f.tries === 0 && !f.due
        ? f.times === 0
          ? 'Just sent, waiting for an answer'
          : 'Waiting for an answer'
        : f.silentDays === 0
          ? 'No answer yet'
          : f.silentDays === 1
            ? 'No answer for 1 day'
            : `No answer for ${f.silentDays} days`;
  return f.tries === 0 ? words : f.tries === 1 ? `${words} · followed up once` : `${words} · followed up ${f.tries} times`;
}

/** What is to be done next, as a thing to do. */
export function followUpTitle(f: FollowUp): string {
  if (f.next === 'ANSWER') return f.heard?.by === 'call' ? 'Call the customer back' : 'Answer the customer';
  if (f.next === 'DECIDE') return 'Decide how to go on';
  if (f.againSince) return 'Contact the customer again';
  if (f.step === 'PROPOSAL_SENT') return f.accepted ? 'Ask about the deposit' : `Follow-up ${f.tries + 1}`;
  return f.times === 0 ? 'Contact the customer' : 'Contact the customer again';
}

// ---------------------------------------------------------------------------
// The proposal between the two steps
// ---------------------------------------------------------------------------

/** A version of the proposal, as far as the step of the order goes. */
export interface ProposalVersion {
  version: number;
  createdAt: Date;
  sentAt: Date | null;
  /** When the customer, who has it, asked for changes. */
  changesWantedAt: Date | null;
  isAccepted: boolean;
}

type Sent<T> = T & { sentAt: Date };
const isSent = <T extends Pick<ProposalVersion, 'sentAt'>>(v: T): v is Sent<T> => !!v.sentAt;

/** The version the customer has in hand and is to answer: the last that went out, unless they want it changed. */
export function proposalInHand<T extends Pick<ProposalVersion, 'version' | 'sentAt' | 'changesWantedAt'>>(versions: readonly T[]): Sent<T> | null {
  const open = versions.filter(isSent).filter((v) => !v.changesWantedAt);
  return open.sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime() || b.version - a.version)[0] ?? null;
}

/**
 * The version a yes or a deposit is about, where it can be no other: the accepted one, the only
 * one there is, or the newest, when every earlier one never went out or was to be changed. Null
 * where the salesperson has to say which.
 */
export function proposalMeant<T extends Pick<ProposalVersion, 'version' | 'sentAt' | 'changesWantedAt' | 'isAccepted'>>(versions: readonly T[]): T | null {
  const accepted = versions.find((v) => v.isAccepted);
  if (accepted || versions.length < 2) return accepted ?? versions[0] ?? null;
  const newest = versions.reduce((a, b) => (b.version > a.version ? b : a));
  return isSent(newest) && versions.every((v) => v === newest || !v.sentAt || !!v.changesWantedAt) ? newest : null;
}

/**
 * A proposal went out and is being worked on again: the customer wants it changed, or a newer
 * version has been made since and has not gone to them. A customer who accepted what they have is
 * not sent back to the design by a version that is made afterwards.
 */
export function proposalReworked(versions: readonly ProposalVersion[]): boolean {
  if (!versions.some(isSent)) return false;
  const inHand = proposalInHand(versions);
  if (!inHand) return true;
  if (versions.some((v) => v.isAccepted && !v.changesWantedAt)) return false;
  return versions.some((v) => !v.sentAt && v.createdAt.getTime() > inHand.sentAt.getTime());
}

/** The proposal that is being made while the order is at the design. */
export interface DesignWork {
  version: number;
  /** It is on record, and has not gone to the customer. */
  onRecord: boolean;
  /** An earlier version went out before. */
  again: boolean;
  /** The customer asked for changes to it. */
  asked: boolean;
}

export function designWork(versions: readonly ProposalVersion[]): DesignWork {
  const sent = versions.filter(isSent);
  const highestSent = Math.max(0, ...sent.map((v) => v.version));
  const highest = Math.max(0, ...versions.map((v) => v.version));
  const onRecord = highest > highestSent;
  return { version: onRecord ? highest : highest + 1, onRecord, again: sent.length > 0, asked: sent.length > 0 && !proposalInHand(versions) };
}

export function designWords(d: DesignWork): string {
  if (d.onRecord) return d.again ? `Version ${d.version} is not sent yet` : 'The proposal is not sent yet';
  return d.again ? `The customer wants changes: version ${d.version}` : '';
}

export const designTitle = (d: DesignWork | null): string => (d?.again ? `Finish version ${d.version} and send it to the customer` : 'Finish the design and send the proposal');
