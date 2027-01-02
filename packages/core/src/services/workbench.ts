// The workbenches: what each side of the business has in hand, one row per order. What is theirs
// to do on it now, whom they wait for otherwise, and how many orders stand at each status.
// Nothing is stored: every row is worked out from the order as it stands, with the same rules
// its own page uses, so a workbench never says anything the order's page does not.
import type { Prisma } from '@bluven/db';
import { getConfig } from '../config';
import { nowOf, type Ctx, type UserActor } from '../context';
import {
  HOLDER_LABEL,
  OPERATIONS_STAGES,
  STATUS_HOLDERS,
  STC_PLATFORMS,
  can,
  financeWork,
  fullName,
  hasRole,
  isManager,
  isWithOperations,
  opsWork,
  plannedNext,
  salesWork,
  todayDateOnly,
  waitOver,
  workbenchOf,
  type OrderStatus,
  type RequestLists,
  type StatusHolder,
  type WorkAction,
  type WorkRow,
  type Workbench,
} from '../domain';
import { ForbiddenError } from '../errors';
import { poolWhere } from './assignment';
import { ordersWithoutInstallationCost } from './costs';
import { listInvoicesToMake, listUndeliveredInvoices } from './invoices';
import { stoppedInXero } from './xero';
import { orderNews } from './news';
import { getOperationsSettings, type NoticeView } from './notices';
import { OPS_JOB_WITH_INSTALLER, jobTodo, jobWaits, type JobNotice } from './operations';
import { rebateShiftsOf } from './rebate-period';
import { CERTIFICATE_DOC_TYPE, CURRENT_DOCUMENT, NEXT_SELECT, STATUS_SELECT } from './reference';
import { requestsOfSide, type RequestSide } from './requests';
import { getSettings } from './settings';
import { arrangingOf, plansOf, statusesOf } from './status';
import { goodsAwaited, jobSupplies } from './supply';
import { formalitiesOfJobs } from './formalities';
import { variationsOfJobs } from './variations';
import { visitsOfJobs } from './visits';

function user(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user') throw new ForbiddenError();
  return ctx.actor;
}

/** What every row says of its order, whoever reads it. */
const ROW_SELECT = {
  id: true,
  orderNo: true,
  stage: true,
  sideState: true,
  ownerId: true,
  onHoldUntil: true,
  pushedAt: true,
  jobDoneAt: true,
  customer: { select: { firstName: true, lastName: true } },
  property: { select: { suburb: true, state: true } },
  owner: { select: { name: true } },
} satisfies Prisma.OrderSelect;

type RowSource = Prisma.OrderGetPayload<{ select: typeof ROW_SELECT }>;

/** The orders somebody still has to do something about: open, or put on hold until a day. */
const OPEN: Prisma.OrderWhereInput = { OR: [{ sideState: 'NONE', stage: { not: 'COMPLETED' } }, { sideState: 'ON_HOLD' }] };

/** More than this many orders are not read for one workbench: it is a page to work from, not a report. */
const MOST = 1000;
const DAY_MS = 86_400_000;

const rowOf = (o: RowSource, status: OrderStatus, more: Pick<WorkRow, 'actions' | 'waitingFor' | 'heardFrom' | 'next' | 'since'>): WorkRow => ({
  orderId: o.id,
  orderNo: o.orderNo,
  customer: fullName(o.customer),
  place: [o.property?.suburb, o.property?.state].filter(Boolean).join(' '),
  salesperson: o.owner?.name ?? null,
  status,
  ...more,
});

/** What customers asked after the sale, as far as it waits for one side or is followed by it. */
async function requestsFor(ctx: Ctx, side: RequestSide): Promise<RequestLists> {
  const { todo, waiting } = await requestsOfSide(ctx, side);
  const row = (r: (typeof todo)[number]) => ({ id: r.id, requestNo: r.requestNo, subject: r.subject, who: r.who, orderNo: r.orderNo, line: r.line, state: r.state, assignee: r.assignee, visit: r.visit });
  return { todo: todo.map(row), waiting: waiting.map(row) };
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

const OPS_SELECT = {
  ...ROW_SELECT,
  returnedAt: true,
  handedOverAt: true,
  hasRebate: true,
  lastStaffActivityAt: true,
  opsJob: { include: OPS_JOB_WITH_INSTALLER },
} satisfies Prisma.OrderSelect;

/**
 * A closed job that may still have something open on it: the certificate is not on file, the
 * rebate has not come in, somebody is still to go back, something is not settled outside, or the
 * approval, the platform or the electrician was never recorded.
 * Wider than the rule itself, which is applied to what this finds.
 */
const CLOSED_WITH_LOOSE_ENDS = {
  stage: 'COMPLETED',
  sideState: 'NONE',
  opsJob: { isNot: null },
  OR: [
    { documents: { none: { type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT } } },
    { AND: [{ OR: [{ hasRebate: null }, { hasRebate: true }] }, { opsJob: { is: { rebateReceivedAt: null } } }] },
    { visits: { some: { kind: 'RETURN', state: 'BOOKED' } } },
    { formalities: { some: { state: { in: ['TODO', 'APPLIED'] } } } },
    { opsJob: { is: { OR: [{ caStatus: { notIn: ['APPROVED', 'NOT_REQUIRED'] } }, { stcPlatform: null }, { stcPlatform: { notIn: [...STC_PLATFORMS] } }, { installerId: null }] } } },
  ],
} satisfies Prisma.OrderWhereInput;

/**
 * What operations has in hand: the orders that wait to be accepted, every job that is being
 * arranged or waits for its balance, the orders that are back with sales, and the closed jobs
 * that still have something open, such as a certificate that came after the balance. Jobs are
 * not personal, so every one of operations reads the same.
 */
export async function opsWorkbench(ctx: Ctx): Promise<Workbench> {
  if (!can(user(ctx), 'ops.handoffs')) throw new ForbiddenError();
  const now = nowOf(ctx);
  const [open, closed] = await Promise.all([
    ctx.db.order.findMany({ where: { stage: { in: ['PUSHED', 'IN_PROGRESS', 'INSTALLED', 'RETURNED'] }, sideState: 'NONE' }, select: OPS_SELECT, orderBy: [{ id: 'asc' }], take: MOST }),
    ctx.db.order.findMany({ where: CLOSED_WITH_LOOSE_ENDS, select: OPS_SELECT, orderBy: [{ id: 'asc' }], take: MOST }),
  ]);
  const orders = [...open, ...closed];
  const ids = orders.map((o) => o.id);
  const jobs = orders.filter((o) => isWithOperations(o.stage) && o.opsJob).map((o) => o.id);
  const arranging = arrangingOf(orders);
  const [supplies, awaited, shifts, visits] = await Promise.all([jobSupplies(ctx.db, arranging), goodsAwaited(ctx.db, arranging), rebateShiftsOf(ctx.db, arranging), visitsOfJobs(ctx.db, jobs)]);
  const [statuses, settings, news, requests, notices, certificates] = await Promise.all([
    statusesOf(ctx.db, orders, now, supplies, awaited),
    getOperationsSettings(ctx.db),
    orderNews(ctx, ids),
    requestsFor(ctx, 'OPERATIONS'),
    // Newest first: the first of a kind is its last attempt.
    ctx.db.customerNotice.findMany({ where: { orderId: { in: jobs } }, select: { orderId: true, kind: true, status: true, payload: true, createdAt: true, sentAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    ctx.db.document.findMany({ where: { orderId: { in: jobs }, type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT }, select: { orderId: true }, distinct: ['orderId'] }),
  ]);
  const formalities = await formalitiesOfJobs(ctx.db, jobs, settings);
  const variations = await variationsOfJobs(ctx.db, jobs, settings);
  const noticesOf = new Map<string, JobNotice[]>();
  for (const n of notices) {
    const list = noticesOf.get(n.orderId) ?? [];
    list.push({ kind: n.kind as NoticeView['kind'], status: n.status as NoticeView['status'], payload: (typeof n.payload === 'object' && n.payload !== null ? n.payload : {}) as NoticeView['payload'], createdAt: n.createdAt, sentAt: n.sentAt });
    noticesOf.set(n.orderId, list);
  }
  const withCertificate = new Set(certificates.map((d) => d.orderId));

  const rows = orders.map((o): WorkRow => {
    const status = statuses.get(o.id)!;
    const heardFrom = news.has(o.id);
    const letter: WorkAction[] = heardFrom ? [{ key: 'answer', urgent: false, title: 'Read what the customer wrote', detail: '' }] : [];
    if (o.stage === 'PUSHED') {
      // An order that has waited longer than the rules allow is decided before anything else, and says by when it
      // was to be answered in place of what accepting asks for.
      const accept: WorkAction = { key: 'accept', urgent: status.late, title: 'Accept or refuse the order', detail: status.late ? status.detail : 'Check the handover and that the deposit has arrived.' };
      return rowOf(o, status, { actions: [accept, ...letter], waitingFor: [], heardFrom, next: null, since: o.pushedAt ?? o.lastStaffActivityAt });
    }
    // Back with sales: theirs to sort out. A letter from the customer is still read.
    if (o.stage === 'RETURNED' || !o.opsJob) return rowOf(o, status, { actions: letter, waitingFor: [], heardFrom, next: null, since: o.returnedAt ?? o.lastStaffActivityAt });
    const todo = jobTodo(
      { order: { stage: o.stage, sideState: o.sideState, jobDoneAt: o.jobDoneAt, hasRebate: o.hasRebate }, job: o.opsJob, supply: supplies.get(o.id)?.supply ?? null, notices: noticesOf.get(o.id) ?? [], certificateOnFile: withCertificate.has(o.id), awaited: awaited.get(o.id) ?? null, rebateShift: shifts.get(o.id), visits: visits.get(o.id), formalities: formalities.get(o.id), variations: variations.get(o.id) },
      settings,
      now,
    );
    return rowOf(o, status, { ...opsWork(todo, heardFrom), heardFrom, next: null, since: (o.stage === 'IN_PROGRESS' ? o.handedOverAt : o.jobDoneAt) ?? o.lastStaffActivityAt });
  });
  // A closed job is on the desk only for what is still open on it.
  return workbenchOf(rows.filter((r, i) => orders[i]!.stage !== 'COMPLETED' || r.actions.length > 0 || r.waitingFor.length > 0), requests);
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

const SALES_SELECT = {
  ...ROW_SELECT,
  ...NEXT_SELECT,
  opsJob: { select: STATUS_SELECT.opsJob.select },
} satisfies Prisma.OrderSelect;

/** What an order that waits has planned for a later day: a reminder, or the next follow-up. */
function plannedLater(status: OrderStatus, { tasks, today, idle }: ReturnType<typeof plansOf>): WorkRow['next'] {
  const next = plannedNext(status, tasks, idle);
  return next && today < next.dueOn ? next : null;
}

/**
 * What a salesperson has in hand: every open order that is theirs, from the new lead to the job
 * whose balance has not come in. What is theirs to do, and the ones that wait for the customer,
 * for operations or for a day that was planned. An order that is over comes back for a reminder
 * they wrote on it, on its day. A manager reads their own orders here too; the whole business is
 * in the overview.
 */
export async function salesWorkbench(ctx: Ctx): Promise<Workbench> {
  const actor = user(ctx);
  if (!can(actor, 'orders.work')) throw new ForbiddenError();
  const now = nowOf(ctx);
  // Due today or before, by the calendar of the business. The day itself is looked at below.
  const reminder: Prisma.OrderWhereInput = { tasks: { some: { status: 'OPEN', kind: 'MANUAL', dueAt: { lt: new Date(now.getTime() + DAY_MS) } } } };
  const orders = await ctx.db.order.findMany({ where: { AND: [{ ownerId: actor.id }, { OR: [OPEN, reminder] }] }, select: SALES_SELECT, orderBy: [{ id: 'asc' }], take: MOST });
  const [statuses, news, settings, requests] = await Promise.all([statusesOf(ctx.db, orders, now), orderNews(ctx, orders.map((o) => o.id)), getSettings(ctx.db), requestsFor(ctx, 'SALES')]);
  const rows = orders.map((o): WorkRow => {
    const status = statuses.get(o.id)!;
    const heardFrom = news.has(o.id);
    const plans = plansOf(o, now, settings.idle);
    return rowOf(o, status, { actions: salesWork({ status, heardFrom, ...plans }), waitingFor: [], heardFrom, next: plannedLater(status, plans), since: o.lastStaffActivityAt });
  });
  const over = (i: number) => orders[i]!.sideState !== 'ON_HOLD' && (orders[i]!.sideState !== 'NONE' || orders[i]!.stage === 'COMPLETED');
  return workbenchOf(rows.filter((r, i) => !over(i) || r.actions.length > 0), requests);
}

// ---------------------------------------------------------------------------
// Finance
// ---------------------------------------------------------------------------

const FINANCE_SELECT = {
  ...ROW_SELECT,
  cancelledAt: true,
  refundStatus: true,
  lastStaffActivityAt: true,
  opsJob: { select: STATUS_SELECT.opsJob.select },
} satisfies Prisma.OrderSelect;

/**
 * What finance has in hand: the jobs that are done and wait for their balance, the cancelled
 * orders whose deposit is to be paid back, and the jobs whose invoice or installation cost is
 * still to be done, whether or not they are paid. An invoice that is stuck on its way into Xero or
 * out of it counts on a cancelled order too. To do is what the Payments, Invoices and Costs
 * pages count in the menu; a balance the customer or the salesperson still has is waited for.
 */
export async function financeWorkbench(ctx: Ctx): Promise<Workbench> {
  if (!can(user(ctx), 'finance.deposits')) throw new ForbiddenError();
  const now = nowOf(ctx);
  const timeZone = getConfig().timeZone;
  const [toMake, notDelivered, inXero, withoutCost] = await Promise.all([listInvoicesToMake(ctx), listUndeliveredInvoices(ctx), stoppedInXero(ctx.db), ordersWithoutInstallationCost(ctx.db)]);
  // Only the invoices that need a hand: the others the CRM makes with the final payment.
  const invoiceToMake = new Map(toMake.rows.flatMap((r) => (r.missing ? [[r.orderId, r.missing] as const] : [])));
  const invoiceNotDelivered = new Map(notDelivered.map((i) => [i.orderId, i.reason] as const));
  const stuckInXero = new Map(inXero.map((i) => [i.orderId, i] as const));
  const withSomething = [...new Set([...invoiceToMake.keys(), ...invoiceNotDelivered.keys(), ...withoutCost])];
  const orders = await ctx.db.order.findMany({
    where: { OR: [{ stage: 'INSTALLED', sideState: 'NONE' }, { sideState: 'CANCELLED', refundStatus: 'PENDING' }, { id: { in: withSomething }, sideState: 'NONE' }, { id: { in: [...stuckInXero.keys()] } }] },
    select: FINANCE_SELECT,
    orderBy: [{ id: 'asc' }],
    take: MOST,
  });
  const statuses = await statusesOf(ctx.db, orders, now);
  const rows = orders.map((o): WorkRow => {
    const status = statuses.get(o.id)!;
    const refund = o.sideState === 'CANCELLED' && o.refundStatus === 'PENDING';
    const actions = financeWork({
      status,
      refundSince: refund ? todayDateOnly(o.cancelledAt ?? now, timeZone) : null,
      paidSaid: !!o.opsJob?.balancePaidSaidAt,
      nothingDue: o.opsJob?.balanceAskedCents === 0,
      invoiceNotDelivered: invoiceNotDelivered.get(o.id) ?? null,
      invoiceToMake: invoiceToMake.get(o.id) ?? null,
      invoiceStuckInXero: stuckInXero.get(o.id) ?? null,
      installationCostMissing: withoutCost.has(o.id),
    });
    return rowOf(o, status, { actions, waitingFor: [], heardFrom: false, next: null, since: (refund ? o.cancelledAt : o.jobDoneAt) ?? o.lastStaffActivityAt });
  });
  return workbenchOf(rows);
}

// ---------------------------------------------------------------------------
// After-sales
// ---------------------------------------------------------------------------

/**
 * What after-sales has in hand. Their work is not orders but what customers ask: the requests
 * that wait for after-sales, and the ones they follow while a colleague or the customer has the
 * next move.
 */
export async function supportWorkbench(ctx: Ctx): Promise<Workbench> {
  if (!hasRole(user(ctx), 'SUPPORT')) throw new ForbiddenError();
  return workbenchOf([], await requestsFor(ctx, 'SUPPORT'));
}

// ---------------------------------------------------------------------------
// The whole business, for the managers
// ---------------------------------------------------------------------------

export interface BusinessOverview {
  /**
   * Every open order somebody has. To do: the ones to look at, because a day that was set has
   * passed, operations sent them back, or nothing has been done for long. Waiting: all the others.
   */
  bench: Workbench;
  /** Whose move the open orders wait for. */
  holders: { holder: StatusHolder; label: string; count: number; late: number }[];
  /** Leads and orders nobody has: the pool the managers hand out from. */
  unassigned: number;
  open: number;
}

/** What the overview reads of a job beyond its status: the waits that run beside it, the approval and the rebate. */
const OVERVIEW_SELECT = {
  ...SALES_SELECT,
  returnedAt: true,
  hasRebate: true,
  opsJob: { select: { ...SALES_SELECT.opsJob.select, caStatus: true, caAppliedAt: true, rebateAppliedAt: true, rebateReceivedAt: true, rebateMethod: true } },
} satisfies Prisma.OrderSelect;

const dateOnly = (d: Date): string => new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);

/**
 * Where everything stands, for the managers: how many orders are at each status, whose move
 * they wait for, and the ones that are stuck. A manager does none of that work here: every row
 * leads to the order, and says why it is on the list. A wait that has passed its day is a reason,
 * whether it is the order's status or runs beside it, as the approval and the rebate do.
 */
export async function businessOverview(ctx: Ctx): Promise<BusinessOverview> {
  if (!isManager(user(ctx))) throw new ForbiddenError();
  const now = nowOf(ctx);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(now, timeZone);
  // An order nobody has is counted on its own: the pool has a page, and it is for the managers to hand it out.
  const taken: Prisma.OrderWhereInput = { NOT: { ownerId: null, stage: { notIn: OPERATIONS_STAGES } } };
  const orders = await ctx.db.order.findMany({ where: { AND: [OPEN, taken] }, select: OVERVIEW_SELECT, orderBy: [{ id: 'asc' }], take: 5 * MOST });
  const [statuses, settings, operations, unassigned, requests] = await Promise.all([statusesOf(ctx.db, orders, now), getSettings(ctx.db), getOperationsSettings(ctx.db), ctx.db.order.count({ where: poolWhere() }), requestsFor(ctx, 'MANAGERS')]);
  const rows = orders.map((o): WorkRow => {
    const status = statuses.get(o.id)!;
    const why: WorkAction[] = [];
    if (status.late) why.push({ key: 'late', urgent: true, title: status.overdue, detail: status.detail });
    if (o.opsJob && o.sideState === 'NONE' && isWithOperations(o.stage)) {
      const waits = jobWaits({ order: o, job: o.opsJob, supply: null, notices: [], awaited: null }, operations, timeZone);
      const approval = waitOver(waits.approval, today);
      const rebate = waitOver(waits.rebate, today);
      if (approval) why.push({ key: 'approval', urgent: true, title: 'The connection approval has not come in time', detail: `Applied for on ${dateOnly(approval.since)}` });
      if (rebate) why.push({ key: 'rebate', urgent: true, title: 'The rebate has not come in in time', detail: `Applied for on ${dateOnly(rebate.since)}` });
    }
    if (status.key === 'RETURNED') why.push({ key: 'returned', urgent: false, title: 'Sent back by operations', detail: 'With the salesperson, to sort out and push again.' });
    const plans = plansOf(o, now, settings.idle);
    if (plans.idle && plans.idle.tier >= 2) why.push({ key: 'idle', urgent: plans.idle.tier >= 3, title: 'Nothing has been done for long', detail: `Nothing done for ${plans.idle.days} days` });
    // What the salesperson has planned for a later day is said on an order that runs as planned.
    return rowOf(o, status, { actions: why, waitingFor: [], heardFrom: false, next: plannedLater(status, plans), since: (status.key === 'RETURNED' ? o.returnedAt : null) ?? o.lastStaffActivityAt });
  });
  const holders = STATUS_HOLDERS.map((holder) => {
    const held = rows.filter((r) => r.status.holder === holder);
    return { holder, label: HOLDER_LABEL[holder], count: held.length, late: held.filter((r) => r.status.late).length };
  }).filter((h) => h.count > 0);
  return { bench: workbenchOf(rows, requests), holders, unassigned, open: rows.length };
}
