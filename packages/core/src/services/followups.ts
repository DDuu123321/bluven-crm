// Following customers up: where each order stands between opening the job and the deposit, and
// what the salesperson says with one press after they have been in touch. The press is an entry of
// the timeline; what follows from it is worked out by the rules in domain/followups.ts.
import type { DbOrTx, OrderStage, Prisma, SideState, Tx } from '@bluven/db';
import { getConfig } from '../config';
import { inTx, nowOf, type Ctx } from '../context';
import {
  CONTACT_ENTRY_TYPES,
  FOLLOWING_UP_STAGES,
  dateOnlyString,
  designWork,
  followUpAheadMax,
  followUpEvent,
  followUpOf,
  formatDateOnly,
  isFollowUpStep,
  proposalInHand,
  todayDateOnly,
  type DesignWork,
  type FollowUp,
  type FollowUpEvent,
  type FollowUpResult,
  type FollowUpStep,
} from '../domain';
import { ConflictError, FieldErrors, NotFoundError, ValidationError } from '../errors';
import { addActivity } from './activity';
import { audit } from './audit';
import { lockOrderForWork, markDesignStarted, syncOrderStage, touchStaffActivity, type OrderState } from './orders';
import { getSettings } from './settings';

/** Where an order stands between opening the job and the deposit. */
export interface SalesStep {
  /** While the customer is followed up. */
  followUp: FollowUp | null;
  /** While the proposal is being made. */
  design: DesignWork | null;
}

/** What of an order its step is worked out from. */
const STEP_SELECT = {
  id: true,
  stage: true,
  createdAt: true,
  openedAt: true,
  quotedAt: true,
  assignedAt: true,
  quotes: { select: { id: true, version: true, createdAt: true, sentAt: true, changesWantedAt: true, isAccepted: true, acceptedAt: true } },
} satisfies Prisma.OrderSelect;

/** When the step the order is at began: the job was opened, or the proposal the customer has went out. */
function stepBegan(o: Prisma.OrderGetPayload<{ select: typeof STEP_SELECT }>): Date {
  const opened = o.openedAt ?? o.createdAt;
  return o.stage === 'PROPOSAL_SENT' ? (proposalInHand(o.quotes)?.sentAt ?? o.quotedAt ?? opened) : opened;
}

/**
 * Where each of the given orders stands between opening the job and the deposit. Orders at any
 * other step, and ones that are off the line, are left out. Three reads, however many there are.
 */
export async function salesStepsOf(db: DbOrTx, rows: readonly { id: string; stage: OrderStage; sideState: SideState }[], now: Date): Promise<Map<string, SalesStep>> {
  const out = new Map<string, SalesStep>();
  const ids = rows.filter((o) => o.sideState === 'NONE' && FOLLOWING_UP_STAGES.includes(o.stage)).map((o) => o.id);
  if (ids.length === 0) return out;
  const timeZone = getConfig().timeZone;
  const orders = await db.order.findMany({ where: { id: { in: ids } }, select: STEP_SELECT });
  const followed = new Map<string, { step: FollowUpStep; from: Date; inHand: string | null }>();
  for (const o of orders) {
    if (isFollowUpStep(o.stage)) followed.set(o.id, { step: o.stage, from: stepBegan(o), inHand: proposalInHand(o.quotes)?.id ?? null });
    else out.set(o.id, { followUp: null, design: designWork(o.quotes) });
  }
  if (followed.size === 0) return out;

  const events = new Map<string, FollowUpEvent[]>();
  const entries = await db.activity.findMany({
    where: { orderId: { in: [...followed.keys()] }, opsSide: false, type: { in: [...CONTACT_ENTRY_TYPES] }, occurredAt: { gte: new Date(Math.min(...[...followed.values()].map((f) => f.from.getTime()))) } },
    select: { orderId: true, type: true, occurredAt: true, payload: true },
    orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const entry of entries) {
    if (ofAnEarlierVersion(payloadOf(entry.payload), followed.get(entry.orderId!)!.inHand)) continue;
    const event = followUpEvent(entry, todayDateOnly(entry.occurredAt, timeZone));
    if (event) events.set(entry.orderId!, [...(events.get(entry.orderId!) ?? []), event]);
  }
  // A version marked as accepted, or the signed copy filed, is the customer's yes, at the moment it was recorded.
  for (const o of orders) {
    const accepted = o.quotes.find((q) => q.isAccepted && q.acceptedAt && !q.changesWantedAt);
    if (!accepted || !followed.has(o.id)) continue;
    const yes: FollowUpEvent = { at: accepted.acceptedAt!, day: todayDateOnly(accepted.acceptedAt!, timeZone), kind: 'AGREED', nextOn: null };
    events.set(o.id, [...(events.get(o.id) ?? []), yes].sort((a, b) => a.at.getTime() - b.at.getTime()));
  }
  const limits = (await getSettings(db)).followUp;
  const today = todayDateOnly(now, timeZone);
  for (const o of orders) {
    const at = followed.get(o.id);
    if (!at) continue;
    const followUp = followUpOf({
      ...at,
      startedOn: todayDateOnly(at.from, timeZone),
      ownerSince: o.assignedAt ? todayDateOnly(o.assignedAt, timeZone) : null,
      accepted: o.quotes.some((q) => q.isAccepted && !q.changesWantedAt),
      events: events.get(o.id) ?? [],
      today,
      limits,
    });
    out.set(o.id, { followUp, design: null });
  }
  return out;
}

/** How the follow-ups of one order stand now. Null: it is not at a step that has them. */
async function followUpNow(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id' | 'stage' | 'sideState'>): Promise<FollowUp | null> {
  return (await salesStepsOf(tx, [order], nowOf(ctx))).get(order.id)?.followUp ?? null;
}

/** What can be said with one press, at which step, and how it reads on the timeline. */
const PRESSES = {
  NO_ANSWER: { steps: ['FOLLOW_UP', 'PROPOSAL_SENT'], summary: 'Followed up: no answer' },
  THINKING: { steps: ['PROPOSAL_SENT'], summary: 'Followed up: the customer is still thinking' },
  TALKED: { steps: ['FOLLOW_UP'], summary: 'Followed up: spoke with the customer' },
  CHANGES: { steps: ['PROPOSAL_SENT'], summary: 'The customer wants changes to the proposal' },
  AGREED: { steps: ['PROPOSAL_SENT'], summary: 'The customer said yes to the proposal' },
  GO_ON: { steps: ['FOLLOW_UP', 'PROPOSAL_SENT'], summary: 'Decided to go on following up' },
} as const satisfies Partial<Record<FollowUpResult, { steps: readonly FollowUpStep[]; summary: string }>>;
export type FollowUpPress = keyof typeof PRESSES;

/** What is kept with the entry: what it says, and what it changed besides, for taking it back. */
interface FollowUpPayload {
  result: FollowUpResult;
  /** The day that was chosen for the next contact. */
  nextOn?: string;
  /** It was the first time anybody was in touch with the customer. */
  firstContact?: true;
  /** The versions of the proposal the customer wants changed. */
  quoteIds?: string[];
  undone?: true;
}

const payloadOf = (value: unknown): FollowUpPayload => (typeof value === 'object' && value !== null ? value : {}) as FollowUpPayload;

/** The customer wanted a version changed that is not the one they have now: the wish was met, whatever the times on record say. */
const ofAnEarlierVersion = (said: FollowUpPayload, inHand: string | null): boolean => said.result === 'CHANGES' && !!inHand && !said.quoteIds?.includes(inHand);

/** A day for the next contact: after today, and before the managers are told that nothing happens on the order. */
async function checkNextOn(tx: Tx, ctx: Ctx, nextOn: Date): Promise<void> {
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  const most = followUpAheadMax((await getSettings(tx)).idle);
  const errors = new FieldErrors();
  if (nextOn.getTime() <= today.getTime()) errors.add('nextOn', 'Choose a date after today.');
  else if (nextOn.getTime() > today.getTime() + most * 86_400_000) errors.add('nextOn', `Choose a day within the next ${most} days. What is to rest for longer is put on hold.`);
  errors.throwIfAny();
}

const withNextDay = (summary: string, nextOn: Date | null): string => (nextOn ? `${summary} · next contact on ${formatDateOnly(nextOn)}` : summary);

/**
 * Records how following the customer up went. The count, the step and the day of the next contact
 * follow from it. Without a day of its own the next contact falls on the usual day.
 */
export async function recordFollowUp(ctx: Ctx, input: { orderId: string; result: string; note?: string; nextOn?: Date | null }): Promise<{ id: string }> {
  const result = (Object.keys(PRESSES) as FollowUpPress[]).find((p) => p === input.result);
  if (!result) throw new ValidationError('Choose how it went.', { result: 'Choose one.' });
  const press = PRESSES[result];
  const note = (input.note ?? '').trim();
  if (note.length > 2000) throw new ValidationError('The note is too long.', { note: 'Use at most 2,000 characters.' });
  // Only what ends with talking again has a day for it.
  const nextOn = result === 'THINKING' || result === 'TALKED' ? (input.nextOn ?? null) : null;

  return inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, input.orderId);
    if (order.sideState === 'ON_HOLD') throw new ConflictError('Take the order off hold first.');
    if (!(press.steps as readonly OrderStage[]).includes(order.stage)) throw new ConflictError('The order has moved on since this page was opened. Reload the page.');
    if (nextOn) await checkNextOn(tx, ctx, nextOn);
    if (result === 'GO_ON' && (await followUpNow(tx, ctx, order))?.next !== 'DECIDE') throw new ConflictError('There is nothing to decide on this order now.');

    const now = nowOf(ctx);
    const payload: FollowUpPayload = { result, ...(nextOn ? { nextOn: dateOnlyString(nextOn) } : {}) };
    if (result !== 'GO_ON' && !order.firstContactedAt) {
      await tx.order.update({ where: { id: order.id }, data: { firstContactedAt: now } });
      payload.firstContact = true;
    }
    if (result === 'CHANGES') {
      // Everything they have been sent: whichever they had in hand, the next version is what they are to answer.
      const versions = await tx.quote.findMany({ where: { orderId: order.id, sentAt: { not: null }, changesWantedAt: null }, select: { id: true } });
      payload.quoteIds = versions.map((v) => v.id);
      await tx.quote.updateMany({ where: { id: { in: payload.quoteIds } }, data: { changesWantedAt: now } });
      await markDesignStarted(tx, ctx, order.id);
    }
    const summary = withNextDay(press.summary, nextOn);
    const id = await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'FOLLOW_UP', summary, body: note, occurredAt: now, payload });
    await touchStaffActivity(tx, ctx, order);
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, { action: 'order.follow_up', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${lower(summary)}`, after: { result, nextOn: payload.nextOn, note } });
    return { id };
  });
}

const lower = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`;

/**
 * Puts the next contact on another day, without having been in touch. It is planning: the idle
 * clock does not restart with it. A letter that needs no answer is settled by it as well.
 */
export async function moveFollowUp(ctx: Ctx, input: { orderId: string; nextOn: Date | null }): Promise<void> {
  const { nextOn } = input;
  if (!nextOn) throw new ValidationError('Choose the day.', { nextOn: 'Choose the day.' });
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, input.orderId);
    if (order.sideState === 'ON_HOLD') throw new ConflictError('Take the order off hold first.');
    if (!isFollowUpStep(order.stage)) throw new ConflictError('The order has moved on since this page was opened. Reload the page.');
    await checkNextOn(tx, ctx, nextOn);
    const payload: FollowUpPayload = { result: 'MOVED', nextOn: dateOnlyString(nextOn) };
    const summary = `Next contact put on ${formatDateOnly(nextOn)}`;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'FOLLOW_UP', summary, payload });
    await audit(tx, ctx, { action: 'order.follow_up', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${lower(summary)}`, after: { result: 'MOVED', nextOn: payload.nextOn } });
  });
}

/** What was said last on an order, for showing it and for taking it back. */
export interface LastFollowUp {
  id: string;
  summary: string;
  note: string;
  at: Date;
  by: string | null;
}

/**
 * What was said last about following the customer up, as long as the order is at the step it was
 * said at, or at the one it has led to. Null: nothing to take back.
 */
export async function lastFollowUp(db: DbOrTx, orderId: string): Promise<LastFollowUp | null> {
  const order = await db.order.findUnique({ where: { id: orderId }, select: { ...STEP_SELECT, sideState: true } });
  if (!order || order.sideState !== 'NONE' || !FOLLOWING_UP_STAGES.includes(order.stage)) return null;
  const entries = await db.activity.findMany({
    where: { orderId, type: 'FOLLOW_UP', occurredAt: { gte: stepBegan(order) } },
    orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, summary: true, body: true, occurredAt: true, payload: true, actor: { select: { name: true } } },
  });
  const last = entries.find((e) => !payloadOf(e.payload).undone);
  if (!last) return null;
  const said = payloadOf(last.payload);
  const inHand = proposalInHand(order.quotes)?.id ?? null;
  // That the order is worked on again was not said by anybody. At the design there is only the wish for changes to take back, until the next version has met it.
  if (said.result === 'AGAIN' || ofAnEarlierVersion(said, inHand) || (order.stage === 'DESIGN' && (said.result !== 'CHANGES' || inHand))) return null;
  return { id: last.id, summary: last.summary, note: last.body, at: last.occurredAt, by: last.actor?.name ?? null };
}

/**
 * Takes back what was said last about following the customer up: a wrong press, or the wrong
 * order. The entry stays on the timeline and says so; the count, the step and the next day are
 * what they were before it.
 */
export async function undoFollowUp(ctx: Ctx, input: { orderId: string; entryId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, input.orderId);
    if (order.sideState === 'ON_HOLD') throw new ConflictError('Take the order off hold first.');
    const entry = await tx.activity.findFirst({ where: { id: input.entryId, orderId: order.id, type: 'FOLLOW_UP' }, select: { id: true, summary: true, payload: true, occurredAt: true } });
    if (!entry) throw new NotFoundError('This entry was not found.');
    if (entry.id !== (await lastFollowUp(tx, order.id))?.id) throw new ConflictError('Only what was said last can be taken back. Reload the page.');
    const payload = payloadOf(entry.payload);
    await tx.activity.update({ where: { id: entry.id }, data: { summary: `${entry.summary} · taken back`.slice(0, 500), payload: { ...payload, undone: true } as unknown as Prisma.InputJsonValue } });
    if (payload.firstContact) await tx.order.updateMany({ where: { id: order.id, firstContactedAt: entry.occurredAt }, data: { firstContactedAt: null } });
    if (payload.quoteIds?.length) await tx.quote.updateMany({ where: { id: { in: payload.quoteIds }, orderId: order.id }, data: { changesWantedAt: null } });
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, { action: 'order.follow_up_undo', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: taken back: ${lower(entry.summary)}`, before: { result: payload.result, nextOn: payload.nextOn } });
  });
}

/**
 * The order is worked on again after it rested: following the customer up begins anew, and the
 * first contact is due at once. Not when it rested for less than a day: that was a wrong press,
 * and the count goes on from where it was. Says whether the entry was made, which then stands for
 * the line the caller would write.
 */
export async function beginFollowUpsAgain(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id' | 'customerId' | 'stage'>, restedSince: Date | null, summary: string): Promise<boolean> {
  if (!isFollowUpStep(order.stage)) return false;
  const timeZone = getConfig().timeZone;
  if (restedSince && todayDateOnly(restedSince, timeZone).getTime() === todayDateOnly(nowOf(ctx), timeZone).getTime()) return false;
  await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'FOLLOW_UP', summary, payload: { result: 'AGAIN' } satisfies FollowUpPayload });
  return true;
}
