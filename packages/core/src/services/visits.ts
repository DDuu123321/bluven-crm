// Who goes to the customer's house on which day, whether the customer agreed, and what came of it:
// the installation, coming back for what it left open, and visits after the sale. The day of the
// installation is set on the job (operations.ts), which every rule reads; its visit is kept in step
// with it here, so that all of them can be read together and every day that was given up is on
// record.
import type { DbOrTx, Prisma, Tx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, inTx, nowOf, requireUser, type Ctx } from '../context';
import {
  VISIT_KIND_LABEL,
  can,
  formatDateOnly,
  fullName,
  isManager,
  moveReasonOf,
  movesByReason,
  todayDateOnly,
  visitStep,
  wishSideOf,
  wishWords,
  type MoveReason,
  type VisitFacts,
  type VisitKind,
  type VisitState,
  type VisitStep,
  type VisitWish,
  type WishSide,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { managerIds, notifyUsers, userIdsWithRoles, type NotificationInput } from './notify';
import { agreeInstallDate, lockForOperations } from './operations';
import { loadOrderState, lockOrder, readsOpsSide, requireOrderView, type OrderState } from './orders';
import { VISIT_FACTS_SELECT } from './reference';
import { lockRequest, requestAfterVisit, requestAudience, requestHref, requestWaitsForVisit, requireRequest } from './requests';

const MAX_TEXT = 2000;
const WITH_OPERATIONS = ['IN_PROGRESS', 'INSTALLED', 'COMPLETED'] as const;

/** Why a day is moved, where somebody says so. */
export interface MoveWhy {
  reason?: string | null;
  note?: string;
}

// ---------------------------------------------------------------------------
// The installation's own visit, kept in step with the job
// ---------------------------------------------------------------------------

/**
 * Brings the visit of the installation up to date with its job, in the transaction that changed it.
 * A day that was given up is kept with the reason; whoever had said yes to it, or asked for another,
 * is asked anew. With another electrician the link the first one had goes out of use.
 */
export async function keepInstallVisit(tx: Tx, ctx: Ctx, orderId: string, why: MoveWhy = {}): Promise<void> {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { jobDoneAt: true, jobDoneById: true, sideState: true, opsJob: { select: { installDate: true, installerId: true, installDateConfirmedAt: true, installDateConfirmedById: true, commissionedOn: true } }, visits: { where: { kind: 'INSTALL' }, take: 1, include: { link: { select: { id: true, endedAt: true } } } } },
  });
  const job = order.opsJob;
  const was = order.visits[0];
  if (!job || (!was && !job.installDate && !job.installerId)) return;
  const now = nowOf(ctx);
  const state: VisitState = order.sideState === 'CANCELLED' ? 'CANCELLED' : order.jobDoneAt ? 'DONE' : 'BOOKED';
  const moved = !!was && (was.day?.getTime() ?? null) !== (job.installDate?.getTime() ?? null);
  const other = !!was && was.installerId !== job.installerId;
  const data = {
    day: job.installDate,
    installerId: job.installerId,
    agreedAt: job.installDateConfirmedAt,
    agreedById: job.installDateConfirmedById,
    state,
    doneOn: state === 'DONE' ? job.commissionedOn : null,
    closedAt: state === 'BOOKED' ? null : (was?.closedAt ?? now),
    closedById: state === 'BOOKED' ? null : (was?.closedById ?? actorId(ctx)),
    // The customer's yes on their page is over with the yes itself.
    ...(job.installDateConfirmedAt ? {} : { agreedOnPage: false }),
    // Moved, or agreed to after all: nobody asks for another day any more.
    ...(moved || (job.installDateConfirmedAt && !was?.agreedAt) ? NO_WISH : {}),
    ...(moved || other ? { takenAt: null } : {}),
  };
  if (!was) {
    await tx.visit.create({ data: { id: newId('vis'), orderId, kind: 'INSTALL', ...data, createdAt: now, createdById: actorId(ctx) } });
    return;
  }
  await tx.visit.update({ where: { id: was.id }, data });
  if (moved && was.day) await tx.visitMove.create({ data: { id: newId('vmv'), visitId: was.id, fromDay: was.day, toDay: job.installDate, reason: moveReasonOf(why.reason) ?? '', note: (why.note ?? '').trim().slice(0, 500), at: now, byId: actorId(ctx) } });
  if (other && was.link && !was.link.endedAt) await tx.shareLink.update({ where: { id: was.link.id }, data: { endedAt: now, endedById: actorId(ctx) } });
}

/** Nobody asks for another day any more: it was moved, or it is said to stay. */
const NO_WISH = { wishBy: null, wishDay: null, wishNote: '', wishAt: null } as const;
/** What the electrician said on their page is dealt with. */
const NOT_SAID = { saidDoneAt: null, saidDoneOn: null, saidComeBack: false, saidNote: '' } as const;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export const VISIT_SELECT = {
  id: true,
  orderId: true,
  kind: true,
  requestId: true,
  deviceId: true,
  day: true,
  installerId: true,
  task: true,
  agreedAt: true,
  agreedById: true,
  agreedOnPage: true,
  takenAt: true,
  wishBy: true,
  wishDay: true,
  wishNote: true,
  wishAt: true,
  saidDoneAt: true,
  saidDoneOn: true,
  saidComeBack: true,
  saidNote: true,
  state: true,
  doneOn: true,
  outcome: true,
  closedAt: true,
  closedById: true,
  createdAt: true,
  createdById: true,
  installer: { select: { name: true, contact: true } },
  request: { select: { id: true, requestNo: true, subject: true, line: true, assigneeId: true, state: true } },
  device: { select: { id: true, name: true, serials: true } },
  moves: { orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { id: true, fromDay: true, toDay: true, reason: true, note: true, at: true, byId: true } },
  link: { select: { id: true, token: true, endedAt: true, openedAt: true, opens: true } },
} satisfies Prisma.VisitSelect;
type VisitSource = Prisma.VisitGetPayload<{ select: typeof VISIT_SELECT }>;

type FactSource = Pick<VisitSource, 'kind' | 'state' | 'day' | 'agreedAt' | 'task' | 'wishBy' | 'wishDay' | 'wishNote' | 'saidDoneAt' | 'saidComeBack'>;

export const wishOf = (v: Pick<FactSource, 'wishBy' | 'wishDay' | 'wishNote'>): VisitWish | null => {
  const by = wishSideOf(v.wishBy);
  return by ? { by, day: v.wishDay, note: v.wishNote } : null;
};

export const visitFacts = (v: FactSource): VisitFacts => ({
  kind: v.kind as VisitKind,
  state: v.state as VisitState,
  day: v.day,
  agreed: !!v.agreedAt,
  task: v.task,
  wish: wishOf(v),
  said: v.saidDoneAt ? { comeBack: v.saidComeBack } : null,
});

/** What the job's list of things to do reads of its visits: what was said about the installation from outside, and the other visits that are operations' own. */
export function visitsForTodo(visits: readonly (FactSource & { requestId: string | null })[]): { outside: { wish: VisitWish | null; saidDone: { comeBack: boolean } | null } | null; visits: VisitFacts[] } {
  const install = visits.find((v) => v.kind === 'INSTALL');
  const facts = install && visitFacts(install);
  return {
    outside: facts && facts.state === 'BOOKED' && (facts.wish || facts.said) ? { wish: facts.wish, saidDone: facts.said } : null,
    // A visit that came from a request is on the desk of whoever has the request.
    visits: visits.filter((v) => v.kind === 'RETURN').map(visitFacts),
  };
}

/** The visits of several jobs, for their lists of things to do. */
export async function visitsOfJobs(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, ReturnType<typeof visitsForTodo>>> {
  const rows = orderIds.length === 0 ? [] : await db.visit.findMany({ where: { orderId: { in: [...orderIds] } }, select: { orderId: true, requestId: true, ...VISIT_FACTS_SELECT }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const byOrder = new Map<string, typeof rows>();
  for (const r of rows) byOrder.set(r.orderId, [...(byOrder.get(r.orderId) ?? []), r]);
  return new Map([...byOrder].map(([id, visits]) => [id, visitsForTodo(visits)]));
}

export interface VisitView {
  id: string;
  kind: VisitKind;
  orderId: string;
  request: { id: string; requestNo: string; subject: string } | null;
  device: { id: string; name: string; serials: string[] } | null;
  day: Date | null;
  installerId: string | null;
  installer: string | null;
  installerContact: string;
  task: string;
  agreedAt: Date | null;
  /** The customer said so on their own page. */
  agreedOnPage: boolean;
  /** The electrician said on their page that they come. */
  takenAt: Date | null;
  wish: (VisitWish & { at: Date | null }) | null;
  /** The electrician said on their page that the work is finished. */
  said: { at: Date; on: Date | null; comeBack: boolean; note: string } | null;
  state: VisitState;
  doneOn: Date | null;
  outcome: string;
  closedBy: string | null;
  createdBy: string | null;
  createdAt: Date;
  /** Every day that was given up, the first one first. */
  moves: { id: string; from: Date; to: Date | null; reason: MoveReason | null; note: string; at: Date; by: string | null }[];
  /** What is to be done about it, or what is waited for. Null for the installation, whose steps are those of the job, and for one that is over. */
  step: VisitStep | null;
  /** The electrician's page for it. Null: none was made, or it was switched off. */
  link: { token: string; openedAt: Date | null; opens: number } | null;
}

export async function visitViews(db: DbOrTx, where: Prisma.VisitWhereInput, today: Date): Promise<VisitView[]> {
  const rows = await db.visit.findMany({ where, select: VISIT_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 200 });
  const ids = [...new Set(rows.flatMap((v) => [v.closedById, v.createdById, ...v.moves.map((m) => m.byId)]).filter((id): id is string => !!id))];
  const names = new Map((ids.length === 0 ? [] : await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((v) => {
    const facts = visitFacts(v);
    return {
      id: v.id,
      kind: facts.kind,
      orderId: v.orderId,
      request: v.request ? { id: v.request.id, requestNo: v.request.requestNo, subject: v.request.subject } : null,
      device: v.device,
      day: v.day,
      installerId: v.installerId,
      installer: v.installer?.name ?? null,
      installerContact: v.installer?.contact ?? '',
      task: v.task,
      agreedAt: v.agreedAt,
      agreedOnPage: v.agreedOnPage,
      takenAt: v.takenAt,
      wish: facts.wish ? { ...facts.wish, at: v.wishAt } : null,
      said: v.saidDoneAt ? { at: v.saidDoneAt, on: v.saidDoneOn, comeBack: v.saidComeBack, note: v.saidNote } : null,
      state: facts.state,
      doneOn: v.doneOn,
      outcome: v.outcome,
      closedBy: (v.closedById && names.get(v.closedById)) ?? null,
      createdBy: (v.createdById && names.get(v.createdById)) ?? null,
      createdAt: v.createdAt,
      moves: v.moves.map((m) => ({ id: m.id, from: m.fromDay, to: m.toDay, reason: moveReasonOf(m.reason), note: m.note, at: m.at, by: (m.byId && names.get(m.byId)) ?? null })),
      step: facts.kind === 'INSTALL' ? null : visitStep(facts, today),
      link: v.link && !v.link.endedAt ? { token: v.link.token, openedAt: v.link.openedAt, opens: v.link.opens } : null,
    };
  });
}

/** The visits of an order or of a request, for those who read operations' side of it. Empty for everybody else. */
export async function listVisits(ctx: Ctx, of: { orderId: string } | { requestId: string }): Promise<VisitView[]> {
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  if ('requestId' in of) {
    await requireRequest(ctx.db, ctx, of.requestId);
    return visitViews(ctx.db, { requestId: of.requestId }, today);
  }
  const { order, view } = await requireOrderView(ctx.db, ctx, of.orderId);
  if ((view !== 'FULL' && view !== 'OPS') || !readsOpsSide(ctx)) return [];
  return visitViews(ctx.db, { orderId: order.id }, today);
}

/** Whether somebody may arrange and move visits for an order, and for whom a request's visit is arranged. */
export const arrangesVisits = (ctx: Ctx): boolean => ctx.actor.kind === 'user' && (can(ctx.actor, 'ops.handoffs') || can(ctx.actor, 'support.work'));

// ---------------------------------------------------------------------------
// Arranging, moving and closing one
// ---------------------------------------------------------------------------

type Locked = VisitSource & { order: { id: string; orderNo: string; customerId: string; sideState: string; customer: { firstName: string; lastName: string } } };

/**
 * Locks a visit with its order, for somebody who may change it: operations, which keeps the
 * calendar, and for a visit that came from a request also whoever has the request.
 */
export async function lockVisit(tx: Tx, ctx: Ctx, visitId: string, opts: { install?: boolean } = {}): Promise<Locked> {
  const before = await tx.visit.findUnique({ where: { id: visitId }, select: { orderId: true } });
  if (!before) throw new NotFoundError('Visit not found.');
  await lockOrder(tx, before.orderId);
  const visit = await tx.visit.findUnique({ where: { id: visitId }, select: { ...VISIT_SELECT, order: { select: { id: true, orderNo: true, customerId: true, sideState: true, customer: { select: { firstName: true, lastName: true } } } } } });
  if (!visit) throw new NotFoundError('Visit not found.');
  const actor = requireUser(ctx);
  if (!can(actor, 'ops.handoffs')) {
    if (visit.kind !== 'SERVICE' || !can(actor, 'support.work')) throw new ForbiddenError('Only operations can do this.');
    if (visit.requestId) await lockRequest(tx, ctx, visit.requestId);
  }
  if (visit.kind === 'INSTALL' && !opts.install) throw new ConflictError('The installation is booked and moved on the job itself.');
  return visit;
}

/** Writes about a visit on the order's timeline, and on that of the request it came from. */
async function note(tx: Tx, ctx: Ctx, v: Pick<Locked, 'requestId' | 'kind'> & { order: { id: string; customerId: string } }, summary: string, body: string): Promise<void> {
  await addActivity(tx, ctx, { customerId: v.order.customerId, orderId: v.order.id, requestId: v.requestId, type: v.requestId ? 'REQUEST' : 'HANDOFF', summary, body, payload: { visit: v.kind }, opsSide: true });
}

const auditOf = (v: { id: string; order: { id: string; orderNo: string; customerId: string } }, action: string, summary: string) => ({ action, entityType: 'Visit', entityId: v.id, orderId: v.order.id, customerId: v.order.customerId, summary: `${v.order.orderNo}: ${summary}` });

/** Who looks after a visit: operations for the installation and for coming back, and whoever has the request for one that came from it. */
export async function visitAudience(db: DbOrTx, v: { kind: string; request: { line: string; assigneeId: string | null } | null }): Promise<string[]> {
  if (v.kind === 'SERVICE' && v.request) return requestAudience(db, v.request as Parameters<typeof requestAudience>[1]);
  const ops = await userIdsWithRoles(db, ['OPS']);
  return ops.length > 0 ? ops : managerIds(db);
}

/** Where a visit is looked after. */
export const visitHref = (v: { kind: string; orderId: string; requestId: string | null }): string => (v.kind === 'SERVICE' && v.requestId ? `${requestHref(v.requestId)}#visits` : v.kind === 'INSTALL' ? `/ops/orders/${v.orderId}#job-item-install` : `/ops/orders/${v.orderId}#job-item-visits`);

/** Tells those who look after a visit what somebody outside said about it. */
export async function tellVisitAudience(tx: Tx, ctx: Ctx, v: { kind: string; orderId: string; requestId: string | null; request: { line: string; assigneeId: string | null } | null }, n: Omit<NotificationInput, 'href'>): Promise<void> {
  await notifyUsers(tx, ctx, await visitAudience(tx, v), { ...n, href: visitHref(v), orderId: v.orderId });
}

export interface VisitInput {
  day: Date | null;
  /** Empty: nobody chosen yet. */
  installerId: string;
  /** What is to be done there. */
  task: string;
  /** The piece of equipment it is about. Empty: none in particular. */
  deviceId?: string | null;
}

/** Checks what was typed about a visit. The electrician has to be one who can be booked, or the one it has already. */
async function checkVisit(tx: Tx, orderId: string, input: VisitInput, before: { installerId: string | null } | null): Promise<{ day: Date | null; installerId: string | null; task: string; deviceId: string | null }> {
  const errors = new FieldErrors();
  const task = input.task.trim();
  if (!task) errors.add('task', 'Say what is to be done there.');
  if (task.length > MAX_TEXT) errors.add('task', 'Use at most 2,000 characters.');
  const installerId = input.installerId || null;
  if (installerId) {
    const installer = await tx.installer.findUnique({ where: { id: installerId }, select: { isActive: true } });
    if (!installer || (!installer.isActive && installerId !== before?.installerId)) errors.add('installerId', 'Choose an electrician from the list.');
  }
  const deviceId = input.deviceId || null;
  if (deviceId && !(await tx.installedDevice.count({ where: { id: deviceId, property: { is: { orders: { some: { id: orderId } } } } } }))) errors.add('deviceId', 'Choose a piece of equipment at this address.');
  errors.throwIfAny();
  return { day: input.day, installerId, task, deviceId };
}

/** When and by whom, in words, for the timeline. */
async function bookedWords(tx: Tx, v: { day: Date | null; installerId: string | null; task: string }): Promise<string[]> {
  const installer = v.installerId ? await tx.installer.findUnique({ where: { id: v.installerId }, select: { name: true } }) : null;
  return [`Day: ${v.day ? formatDateOnly(v.day) : 'not set yet'}`, `Electrician: ${installer?.name ?? 'not chosen yet'}`, `To be done: ${v.task}`];
}

/**
 * Arranges a visit besides the installation: for what the installation left open, by operations, or
 * for what a customer got in touch about, by whoever has the request. The day and the electrician
 * can follow later.
 */
export async function arrangeVisit(ctx: Ctx, input: VisitInput & { orderId: string; requestId?: string | null }): Promise<{ id: string }> {
  requireUser(ctx);
  return inTx(ctx.db, async (tx) => {
    let request: { id: string; requestNo: string; orderId: string | null; state: string; deviceId: string | null } | null = null;
    if (input.requestId) {
      const r = await lockRequest(tx, ctx, input.requestId);
      if (r.state === 'CLOSED') throw new ConflictError('This request is closed. Open it again first.');
      if (!r.orderId) throw new ConflictError('Say which order this request is about first: a visit belongs to an order.');
      request = { id: r.id, requestNo: r.requestNo, orderId: r.orderId, state: r.state, deviceId: r.deviceId };
    } else if (!can(requireUser(ctx), 'ops.handoffs')) throw new ForbiddenError('Only operations can do this.');
    const order = await lockForOperations(tx, request?.orderId ?? input.orderId, [...WITH_OPERATIONS]);
    const data = await checkVisit(tx, order.id, { ...input, deviceId: input.deviceId === undefined ? request?.deviceId : input.deviceId }, null);
    const id = newId('vis');
    const kind: VisitKind = request ? 'SERVICE' : 'RETURN';
    await tx.visit.create({ data: { id, orderId: order.id, kind, requestId: request?.id ?? null, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
    // The request is about what the electrician goes to see, where nobody had said so yet.
    if (request && !request.deviceId && data.deviceId) await tx.serviceRequest.update({ where: { id: request.id }, data: { deviceId: data.deviceId } });
    await note(tx, ctx, { kind, requestId: request?.id ?? null, order }, `${VISIT_KIND_LABEL[kind]} arranged`, (await bookedWords(tx, data)).join('\n'));
    await audit(tx, ctx, { ...auditOf({ id, order }, 'visit.create', `${VISIT_KIND_LABEL[kind].toLowerCase()} arranged`), after: { kind, request: request?.requestNo ?? null, ...data } });
    return { id };
  });
}

/** Changes a visit: its day, its electrician or what is to be done. A day that moves has to be agreed with the customer again, and the one given up stays on record. */
export async function changeVisit(ctx: Ctx, input: VisitInput & MoveWhy & { visitId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId);
    if (v.state !== 'BOOKED') throw new ConflictError('This visit is over. Open it again first.');
    const data = await checkVisit(tx, v.orderId, { ...input, deviceId: input.deviceId === undefined ? v.deviceId : input.deviceId }, v);
    const moved = (v.day?.getTime() ?? null) !== (data.day?.getTime() ?? null);
    const other = v.installerId !== data.installerId;
    if (!moved && !other && v.task === data.task && v.deviceId === data.deviceId) return;
    const now = nowOf(ctx);
    await tx.visit.update({ where: { id: v.id }, data: { ...data, ...(moved ? { agreedAt: null, agreedById: null, agreedOnPage: false, ...NO_WISH } : {}), ...(moved || other ? { takenAt: null } : {}) } });
    const reason = moveReasonOf(input.reason);
    if (moved && v.day) await tx.visitMove.create({ data: { id: newId('vmv'), visitId: v.id, fromDay: v.day, toDay: data.day, reason: reason ?? '', note: (input.note ?? '').trim().slice(0, 500), at: now, byId: actorId(ctx) } });
    if (other && v.link && !v.link.endedAt) await tx.shareLink.update({ where: { id: v.link.id }, data: { endedAt: now, endedById: actorId(ctx) } });
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, moved && v.day ? `${kind} moved` : `${kind} changed`, [...(moved && v.day ? [`Before: ${formatDateOnly(v.day)}`] : []), ...(await bookedWords(tx, data))].join('\n'));
    await audit(tx, ctx, { ...auditOf(v, 'visit.update', `${kind.toLowerCase()} changed`), before: { day: v.day, installerId: v.installerId, task: v.task, deviceId: v.deviceId }, after: { ...data, ...(moved ? { reason, note: input.note ?? '' } : {}) } });
  });
}

/** The customer has agreed to the day of a visit, or it turns out they have not after all. */
export async function setVisitAgreed(ctx: Ctx, input: { visitId: string; agreed: boolean }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId);
    if (v.state !== 'BOOKED') throw new ConflictError('This visit is over. Open it again first.');
    if (input.agreed && !v.day) throw new ConflictError('Set the day first.');
    if (!!v.agreedAt === input.agreed) return;
    await tx.visit.update({ where: { id: v.id }, data: { agreedAt: input.agreed ? nowOf(ctx) : null, agreedById: input.agreed ? actorId(ctx) : null, agreedOnPage: false, ...(input.agreed ? NO_WISH : {}) } });
    if (input.agreed) await requestWaitsForVisit(tx, ctx, v.requestId);
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, `${kind}: ${input.agreed ? 'the customer agreed to the day' : 'the customer has not agreed to the day after all'}`, v.day ? `Day: ${formatDateOnly(v.day)}` : '');
    await audit(tx, ctx, { ...auditOf(v, 'visit.agreed', `day of the ${kind.toLowerCase()} ${input.agreed ? 'agreed with the customer' : 'not agreed with the customer after all'}`), before: { agreed: !input.agreed }, after: { agreed: input.agreed, day: v.day } });
  });
}

/**
 * What came of a visit: on which day it was, and what was found and done. When somebody has to come
 * back for the rest, a new visit is opened for that at once, still without a day.
 */
export async function finishVisit(ctx: Ctx, input: { visitId: string; doneOn: Date | null; outcome: string; comeBack?: string }): Promise<{ nextId: string | null }> {
  const errors = new FieldErrors();
  const outcome = input.outcome.trim();
  const comeBack = (input.comeBack ?? '').trim();
  const now = nowOf(ctx);
  if (!input.doneOn) errors.add('doneOn', 'Enter the day.');
  else if (input.doneOn > todayDateOnly(now, getConfig().timeZone)) errors.add('doneOn', 'This day is still to come.');
  if (!outcome) errors.add('outcome', 'Say what was found and done.');
  if (outcome.length > MAX_TEXT) errors.add('outcome', 'Use at most 2,000 characters.');
  if (comeBack.length > MAX_TEXT) errors.add('comeBack', 'Use at most 2,000 characters.');
  errors.throwIfAny();
  return inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId);
    if (v.state !== 'BOOKED') throw new ConflictError('This visit is over already.');
    await tx.visit.update({ where: { id: v.id }, data: { state: 'DONE', doneOn: input.doneOn, outcome, closedAt: now, closedById: actorId(ctx), ...NO_WISH } });
    const nextId = comeBack ? newId('vis') : null;
    if (nextId) await tx.visit.create({ data: { id: nextId, orderId: v.orderId, kind: v.kind, requestId: v.requestId, deviceId: v.deviceId, installerId: v.installerId, task: comeBack, createdAt: now, createdById: actorId(ctx) } });
    await requestAfterVisit(tx, ctx, v.requestId);
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, `${kind} done`, [`Day: ${formatDateOnly(input.doneOn!)}`, outcome, ...(comeBack ? [`Somebody has to come back: ${comeBack}`] : [])].join('\n'));
    await audit(tx, ctx, { ...auditOf(v, 'visit.done', `${kind.toLowerCase()} done`), after: { doneOn: input.doneOn, outcome, comeBack } });
    return { nextId };
  });
}

/** Calls a visit off: nobody goes. It stays on record with the reason. */
export async function cancelVisit(ctx: Ctx, input: { visitId: string; why: string }): Promise<void> {
  const why = input.why.trim();
  if (!why) throw new ValidationError('Say why.', { why: 'Say why.' });
  if (why.length > MAX_TEXT) throw new ValidationError('Use at most 2,000 characters.', { why: 'Use at most 2,000 characters.' });
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId);
    if (v.state !== 'BOOKED') throw new ConflictError('This visit is over already.');
    await tx.visit.update({ where: { id: v.id }, data: { state: 'CANCELLED', outcome: why, closedAt: nowOf(ctx), closedById: actorId(ctx), ...NO_WISH } });
    await requestAfterVisit(tx, ctx, v.requestId);
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, `${kind} called off`, [...(v.day ? [`It was to be on ${formatDateOnly(v.day)}.`] : []), why].join('\n'));
    await audit(tx, ctx, { ...auditOf(v, 'visit.cancel', `${kind.toLowerCase()} called off`), before: { day: v.day, installerId: v.installerId }, after: { why } });
  });
}

/** Opens a visit again that was closed or called off by mistake, as it was before. */
export async function reopenVisit(ctx: Ctx, input: { visitId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId);
    if (v.state === 'BOOKED') return;
    if (v.request?.state === 'CLOSED') throw new ConflictError('The request this visit came from is closed. Open it again first.');
    await tx.visit.update({ where: { id: v.id }, data: { state: 'BOOKED', doneOn: null, outcome: '', closedAt: null, closedById: null } });
    // The customer had agreed to its day: the request waits for it again.
    if (v.agreedAt) await requestWaitsForVisit(tx, ctx, v.requestId);
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, `${kind} open again`, v.outcome ? `It had said: ${v.outcome}` : '');
    await audit(tx, ctx, { ...auditOf(v, 'visit.reopen', `${kind.toLowerCase()} open again`), before: { state: v.state, doneOn: v.doneOn, outcome: v.outcome }, after: { state: 'BOOKED' } });
  });
}

/** The day stays although somebody asked for another one: they were spoken to. Who has to say yes again does so as before. */
export async function keepVisitDay(ctx: Ctx, input: { visitId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId, { install: true });
    const wish = wishOf(v);
    if (!wish) return;
    await tx.visit.update({ where: { id: v.id }, data: NO_WISH });
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, `${kind}: the day stays`, [...(v.day ? [`Day: ${formatDateOnly(v.day)}`] : []), wish.by === 'CUSTOMER' ? 'The customer had asked for another day.' : 'The electrician had asked for another day.'].join('\n'));
    await audit(tx, ctx, { ...auditOf(v, 'visit.keep_day', `day of the ${kind.toLowerCase()} stays`), before: { wishBy: v.wishBy, wishDay: v.wishDay, wishNote: v.wishNote }, after: {} });
  });
}

/** What the electrician said on their page was looked at, and the work is not finished after all. */
export async function notFinishedAfterAll(ctx: Ctx, input: { visitId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId, { install: true });
    if (!v.saidDoneAt) return;
    await tx.visit.update({ where: { id: v.id }, data: NOT_SAID });
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, `${kind}: not finished after all`, 'The electrician had said that the work was finished.');
    await audit(tx, ctx, { ...auditOf(v, 'visit.not_finished', `${kind.toLowerCase()} not finished after all`), before: { saidDoneAt: v.saidDoneAt, saidDoneOn: v.saidDoneOn, saidNote: v.saidNote }, after: {} });
  });
}

// ---------------------------------------------------------------------------
// What the customer and the electrician say on their own pages
// ---------------------------------------------------------------------------

/** Locks a visit for somebody outside. The caller has made sure that the page is theirs; what may be said there is settled here. */
async function lockOutside(tx: Tx, visitId: string): Promise<{ v: Locked; order: OrderState }> {
  const found = await tx.visit.findUnique({ where: { id: visitId }, select: { orderId: true } });
  if (!found) throw new ConflictError(NO_LONGER);
  await lockOrder(tx, found.orderId);
  const v = await tx.visit.findUnique({ where: { id: visitId }, select: { ...VISIT_SELECT, order: { select: { id: true, orderNo: true, customerId: true, sideState: true, customer: { select: { firstName: true, lastName: true } } } } } });
  const order = await loadOrderState(tx, found.orderId);
  if (!v || !order || v.state !== 'BOOKED' || order.sideState === 'CANCELLED') throw new ConflictError(NO_LONGER);
  return { v, order };
}
const NO_LONGER = 'This visit is over, or it was called off. Please call us if something is not right.';

/** The day suits: the customer agrees to it, or the electrician comes on it. Asking for another day is over with that. */
export async function sayDaySuits(ctx: Ctx, input: { visitId: string; by: WishSide }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const { v, order } = await lockOutside(tx, input.visitId);
    if (!v.day) throw new ConflictError('There is no day for it yet.');
    const now = nowOf(ctx);
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    const day = formatDateOnly(v.day);
    const mine = v.wishBy === input.by ? NO_WISH : {};
    if (input.by === 'CUSTOMER') {
      if (v.agreedAt && !v.wishBy) return;
      // The customer's word on the day of the installation is kept on the job, which every rule reads.
      if (v.kind === 'INSTALL') await agreeInstallDate(tx, ctx, order, true);
      await tx.visit.update({ where: { id: v.id }, data: { agreedAt: v.agreedAt ?? now, agreedById: null, agreedOnPage: true, ...mine } });
      await requestWaitsForVisit(tx, ctx, v.requestId);
      await note(tx, ctx, v, `${kind}: the customer agreed to the day`, [`Day: ${day}`, 'Said on their own page.'].join('\n'));
      await tellVisitAudience(tx, ctx, v, { type: 'visit.agreed', title: `${v.order.orderNo}: the customer agreed to the day`, body: `${kind}: ${day}`, inAppOnly: true });
    } else {
      if (v.takenAt && !v.wishBy) return;
      await tx.visit.update({ where: { id: v.id }, data: { takenAt: v.takenAt ?? now, ...mine } });
      await note(tx, ctx, v, `${kind}: the electrician comes on the day`, [`Day: ${day}`, 'Said on their own page.'].join('\n'));
      await tellVisitAudience(tx, ctx, v, { type: 'visit.taken', title: `${v.order.orderNo}: the electrician comes on the day`, body: `${kind}: ${day}`, inAppOnly: true });
    }
    await audit(tx, ctx, { ...auditOf(v, input.by === 'CUSTOMER' ? 'visit.agreed' : 'visit.taken', `day of the ${kind.toLowerCase()} suits the ${input.by === 'CUSTOMER' ? 'customer' : 'electrician'}, said on their own page`), after: { day: v.day } });
  });
}

/** The day does not suit: they say which one does, or why. The day itself stays until the company moves it; a yes that was given to it is over. */
export async function askForAnotherDay(ctx: Ctx, input: { visitId: string; by: WishSide; day: Date | null; note: string }): Promise<void> {
  const errors = new FieldErrors();
  const why = input.note.trim();
  const now = nowOf(ctx);
  if (input.day && input.day <= todayDateOnly(now, getConfig().timeZone)) errors.add('day', 'Choose a day that is still to come.');
  if (!input.day && !why) errors.add('day', 'Say which day suits you, or write why this one does not.');
  if (why.length > 1000) errors.add('note', 'Use at most 1,000 characters.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const { v, order } = await lockOutside(tx, input.visitId);
    if (!v.day) throw new ConflictError('There is no day for it yet.');
    if (input.day && input.day.getTime() === v.day.getTime()) throw new ValidationError('Please correct the highlighted fields.', { day: 'This is the day it is booked for.' });
    if (input.by === 'CUSTOMER' && v.agreedAt) {
      if (v.kind === 'INSTALL') await agreeInstallDate(tx, ctx, order, false);
      else await tx.visit.update({ where: { id: v.id }, data: { agreedAt: null, agreedById: null, agreedOnPage: false } });
    }
    await tx.visit.update({ where: { id: v.id }, data: { wishBy: input.by, wishDay: input.day, wishNote: why, wishAt: now, ...(input.by === 'ELECTRICIAN' ? { takenAt: null } : {}) } });
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    const wish = wishWords({ by: input.by, day: input.day, note: why });
    const asks = input.by === 'CUSTOMER' ? 'the customer asks for another day' : 'the electrician asks for another day';
    await note(tx, ctx, v, `${kind}: ${asks}`, [`Day: ${formatDateOnly(v.day)}`, input.day ? `They ask for ${formatDateOnly(input.day)}` : 'They name no other day', ...(why ? [why] : [])].join('\n'));
    await tellVisitAudience(tx, ctx, v, { type: 'visit.other_day', title: `${v.order.orderNo}: ${asks}`, body: `${kind}: ${formatDateOnly(v.day)}\n${wish}` });
    await audit(tx, ctx, { ...auditOf(v, 'visit.other_day', `${asks} of the ${kind.toLowerCase()}`), before: { day: v.day, agreed: !!v.agreedAt }, after: { wishDay: input.day, note: why } });
  });
}

/** The electrician says that the work is finished, or that they have to come back. Nothing is closed by it: the company looks at it first. */
export async function sayFinished(ctx: Ctx, input: { visitId: string; on: Date | null; comeBack: boolean; note: string }): Promise<void> {
  const errors = new FieldErrors();
  const now = nowOf(ctx);
  const text = input.note.trim();
  if (!input.on) errors.add('on', 'Enter the day.');
  else if (input.on > todayDateOnly(now, getConfig().timeZone)) errors.add('on', 'This day is still to come.');
  if (input.comeBack && !text) errors.add('note', 'Write what is left to do.');
  if (text.length > MAX_TEXT) errors.add('note', 'Use at most 2,000 characters.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const { v } = await lockOutside(tx, input.visitId);
    await tx.visit.update({ where: { id: v.id }, data: { saidDoneAt: now, saidDoneOn: input.on, saidComeBack: input.comeBack, saidNote: text, ...(v.wishBy === 'ELECTRICIAN' ? NO_WISH : {}) } });
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    const said = [`Day: ${formatDateOnly(input.on!)}`, input.comeBack ? 'The electrician has to come back.' : 'The electrician says the work is finished.', ...(text ? [text] : [])].join('\n');
    await note(tx, ctx, v, `${kind}: the electrician says what was done`, said);
    await tellVisitAudience(tx, ctx, v, { type: 'visit.said_done', title: input.comeBack ? `${v.order.orderNo}: the electrician has to come back` : `${v.order.orderNo}: the electrician says the work is finished`, body: [`${kind}: ${fullName(v.order.customer)}`, ...(text ? [text] : [])].join('\n') });
    await audit(tx, ctx, { ...auditOf(v, 'visit.said_done', `the electrician says the ${kind.toLowerCase()} is ${input.comeBack ? 'not finished yet' : 'finished'}`), after: { on: input.on, comeBack: input.comeBack, note: text } });
  });
}

/** The electrician takes that back, as long as the company has not closed the visit over it. */
export async function takeBackFinished(ctx: Ctx, input: { visitId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const { v } = await lockOutside(tx, input.visitId);
    if (!v.saidDoneAt) return;
    await tx.visit.update({ where: { id: v.id }, data: NOT_SAID });
    const kind = VISIT_KIND_LABEL[v.kind as VisitKind];
    await note(tx, ctx, v, `${kind}: not finished after all`, 'The electrician took it back on their own page.');
    await tellVisitAudience(tx, ctx, v, { type: 'visit.said_done_undone', title: `${v.order.orderNo}: the work is not finished after all`, body: `${kind}: ${fullName(v.order.customer)}`, inAppOnly: true });
    await audit(tx, ctx, { ...auditOf(v, 'visit.said_done_undone', `the electrician took back that the ${kind.toLowerCase()} is finished`), before: { saidDoneOn: v.saidDoneOn, saidComeBack: v.saidComeBack, saidNote: v.saidNote }, after: {} });
  });
}

/** What the electrician should know about a visit, written for their page. For the installation, whose day and electrician are kept on the job. */
export async function setVisitTask(ctx: Ctx, input: { visitId: string; task: string }): Promise<void> {
  const task = input.task.trim();
  if (task.length > MAX_TEXT) throw new ValidationError('Use at most 2,000 characters.', { task: 'Use at most 2,000 characters.' });
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId, { install: true });
    if (v.state !== 'BOOKED') throw new ConflictError('This visit is over. Open it again first.');
    if (v.kind !== 'INSTALL' && !task) throw new ValidationError('Say what is to be done there.', { task: 'Say what is to be done there.' });
    if (v.task === task) return;
    await tx.visit.update({ where: { id: v.id }, data: { task } });
    await audit(tx, ctx, { ...auditOf(v, 'visit.update', `note for the electrician changed`), before: { task: v.task }, after: { task } });
  });
}

/** Whether a request still has a visit that is to take place. It is not closed over that. */
export const openVisitsOf = (db: DbOrTx, requestId: string): Promise<number> => db.visit.count({ where: { requestId, state: 'BOOKED' } });

// ---------------------------------------------------------------------------
// The report on days that were moved
// ---------------------------------------------------------------------------

export interface VisitFigures {
  /** Installations that were done in the time, and how many of their days were moved before. */
  installs: number;
  movedOnce: number;
  movedMore: number;
  /** Why the days of all these visits were moved, the most frequent reason first. Null: no reason was given. */
  reasons: ReturnType<typeof movesByReason>;
  /** Visits to come back for what the installation left open, and visits after the sale, that were done in the time. */
  returns: number;
  services: number;
  /** The same by electrician, the one with the most installations first. */
  electricians: { installerId: string; name: string; installs: number; returns: number; services: number }[];
}

/** How the visits of a time went, for those who read the delivery report. `from` is included, `to` is not. */
export async function visitFigures(db: DbOrTx, from: Date, to: Date): Promise<VisitFigures> {
  const rows = await db.visit.findMany({ where: { state: 'DONE', doneOn: { gte: from, lt: to } }, select: { kind: true, installerId: true, installer: { select: { name: true } }, moves: { select: { reason: true } } } });
  const installs = rows.filter((v) => v.kind === 'INSTALL');
  const by = new Map<string, VisitFigures['electricians'][number]>();
  for (const v of rows) {
    if (!v.installerId || !v.installer) continue;
    const e = by.get(v.installerId) ?? { installerId: v.installerId, name: v.installer.name, installs: 0, returns: 0, services: 0 };
    if (v.kind === 'INSTALL') e.installs += 1;
    else if (v.kind === 'RETURN') e.returns += 1;
    else e.services += 1;
    by.set(v.installerId, e);
  }
  return {
    installs: installs.length,
    movedOnce: installs.filter((v) => v.moves.length === 1).length,
    movedMore: installs.filter((v) => v.moves.length > 1).length,
    reasons: movesByReason(rows.flatMap((v) => v.moves.map((m) => ({ reason: moveReasonOf(m.reason) })))),
    returns: rows.filter((v) => v.kind === 'RETURN').length,
    services: rows.filter((v) => v.kind === 'SERVICE').length,
    electricians: [...by.values()].sort((a, b) => b.installs - a.installs || a.name.localeCompare(b.name)),
  };
}

/** Whether somebody reads the calendar: operations and the managers, and after-sales for the visits they book. */
export const readsSchedule = (ctx: Ctx): boolean => ctx.actor.kind === 'user' && (can(ctx.actor, 'ops.handoffs') || can(ctx.actor, 'support.work') || isManager(ctx.actor));
/** The name on a visit, for the calendar and for letters. */
export const visitCustomer = (v: { order: { customer: { firstName: string; lastName: string } } }): string => fullName(v.order.customer);
