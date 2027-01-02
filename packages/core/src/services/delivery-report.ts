// How long the parts of a job take, and what is still owed to the company: the report the
// managers and finance read beside the one on sales. Everything in it is read from what the
// orders already record; nothing is kept for it.
import { getConfig } from '../config';
import { nowOf, requireUser, type Ctx } from '../context';
import { REBATE_METHODS, addDays, endOfLocalDay, formalityKindOf, fullName, parseDateOnly, rebateApplies, seesDeliveryReport, todayDateOnly, waitFrom, zonedTimeToUtc, type FormalityKind, type RebateMethod } from '../domain';
import { ForbiddenError, NotFoundError } from '../errors';
import { listFinalPayments } from './operations';
import { getOperationsSettings } from './notices';
import type { DashboardRange } from './queries';
import { visitFigures, type VisitFigures } from './visits';

const DAY_MS = 86_400_000;

/**
 * The parts of an order's way that are timed: from one recorded moment to the next, then the
 * customer's whole wait from the deposit to the installation, and the rebate.
 */
export const STRETCHES = ['LEAD_TO_DEPOSIT', 'DEPOSIT_TO_PUSH', 'PUSH_TO_ACCEPT', 'ACCEPT_TO_DONE', 'DONE_TO_PAID', 'DEPOSIT_TO_DONE', 'REBATE'] as const;
export type Stretch = (typeof STRETCHES)[number];
export const STRETCH_LABEL: Record<Stretch, string> = {
  LEAD_TO_DEPOSIT: 'From the enquiry to the deposit',
  DEPOSIT_TO_PUSH: 'From the deposit to the push to operations',
  PUSH_TO_ACCEPT: 'From the push until operations accept',
  ACCEPT_TO_DONE: 'From the acceptance to the installation',
  DONE_TO_PAID: 'From the installation to the final payment',
  DEPOSIT_TO_DONE: 'The customer’s wait: from the deposit to the installation',
  REBATE: 'From applying for the rebate until it arrives',
};

export interface StretchFigures {
  key: Stretch;
  /** How many orders finished this part in the period. */
  count: number;
  /** In calendar days of the business time zone. Half of them took no longer than the median. Null: none finished. */
  medianDays: number | null;
  longestDays: number | null;
}

/** How long something has been due: not yet, then by how many days. */
export const AGE_BANDS = ['NOT_DUE', 'UP_TO_7', 'UP_TO_30', 'OVER_30'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];
export const AGE_BAND_LABEL: Record<AgeBand, string> = {
  NOT_DUE: 'Not due yet',
  UP_TO_7: 'Due, up to 7 days',
  UP_TO_30: '8 to 30 days over',
  OVER_30: 'More than 30 days over',
};

/** The band of something that is so many days past its day. Negative: its day has not come. */
export function ageBand(daysPast: number): AgeBand {
  return daysPast < 0 ? 'NOT_DUE' : daysPast <= 7 ? 'UP_TO_7' : daysPast <= 30 ? 'UP_TO_30' : 'OVER_30';
}

/** The earlier day first, and what has no day last. */
function byDay(a: Date | null, b: Date | null): number {
  if (!a || !b) return Number(!a) - Number(!b);
  return a.getTime() - b.getTime();
}

/** The middle of a set of numbers: of an even count, halfway between the two in the middle. Null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface OwedBalance {
  orderId: string;
  orderNo: string;
  customerName: string;
  salesperson: string | null;
  /** What the customer was asked to pay, else the total less the deposit. Null: the CRM knows neither. */
  amountCents: number | null;
  jobDoneAt: Date | null;
  dueOn: Date | null;
  /** Calendar days since the day it was due. Zero on that day and before it. */
  daysOver: number;
  band: AgeBand;
  /** When it went to the salesperson to collect. Null: the customer's days still run. */
  withSalesAt: Date | null;
  /** When the salesperson said the customer has paid. */
  paidSaidAt: Date | null;
}

export interface OwedRebate {
  orderId: string;
  orderNo: string;
  customerName: string;
  /** As operations entered it. Null: not entered. */
  amountCents: number | null;
  method: RebateMethod | null;
  jobDoneAt: Date;
  /** Null: operations has not applied for it yet. */
  appliedAt: Date | null;
  /** The day it should have arrived by, as the rules page has it for the way it was applied for. Null: not applied for. */
  dueOn: Date | null;
  /** Calendar days since that day. Zero on that day, before it, and while it is not applied for. */
  daysOver: number;
  /** The job is closed: its balance is in, and only the rebate is still to come. */
  closed: boolean;
}

/** How long somebody outside took from the day something was applied for until it was settled. */
export interface OutsideFigures {
  /** The connection approvals stand by network, everything else by what it is. */
  kind: FormalityKind | 'CONNECTION';
  /** The network. Empty: nobody entered which one, or it is not a connection approval. */
  network: string;
  /** How many were settled in the period. */
  count: number;
  medianDays: number | null;
  longestDays: number | null;
  /** How many have been applied for and are still open today. */
  open: number;
}

export interface DeliveryReport {
  range: DashboardRange;
  stretches: StretchFigures[];
  /** The visits that were done in the period: how often their day was moved and why, and who had to go back. */
  visits: VisitFigures;
  /** The approvals and other formalities, the ones with the longest median first. */
  outside: OutsideFigures[];
  /** The balances of the jobs that are installed and not paid, the longest due first. As they stand today, whatever the period. */
  balances: {
    rows: OwedBalance[];
    bands: Record<AgeBand, { count: number; cents: number }>;
    totalCents: number;
    /** How many have no amount the CRM knows: they are counted, and add nothing to the sums. */
    unknownAmounts: number;
  };
  /** The rebates of the jobs that are installed and have not come in, the longest due first. As they stand today. */
  rebates: { rows: OwedRebate[]; totalCents: number; unknownAmounts: number; overdue: number; notApplied: number };
}

/**
 * The report on delivery and on what is owed, for the managers and finance. The times are of the
 * parts that ended in the period; the balances and rebates are the ones open today.
 */
export async function getDeliveryReport(ctx: Ctx, range: DashboardRange): Promise<DeliveryReport> {
  const actor = requireUser(ctx);
  if (!seesDeliveryReport(actor)) throw new ForbiddenError();
  const tz = getConfig().timeZone;
  const start = zonedTimeToUtc(range.from, tz);
  const end = endOfLocalDay(range.to, tz);
  if (!start || !end) throw new NotFoundError('Invalid date range.');
  const within = { gte: start, lt: end };
  const inRange = (at: Date | null | undefined): at is Date => !!at && at >= start && at < end;
  const today = todayDateOnly(nowOf(ctx), tz);
  const day = (at: Date) => todayDateOnly(at, tz);
  const daysFrom = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY_MS);

  // The days a visit was done and a formality was settled are calendar dates as entered.
  const firstDay = parseDateOnly(range.from);
  const lastDay = parseDateOnly(range.to);
  if (!firstDay || !lastDay) throw new NotFoundError('Invalid date range.');
  const onDays = { gte: firstDay, lte: lastDay };

  const [timed, settings, due, waiting, visits, approvals, formalities] = await Promise.all([
    ctx.db.order.findMany({
      where: { OR: [{ depositAt: within }, { firstPushedAt: within }, { handedOverAt: within }, { jobDoneAt: within }, { completedAt: within }, { opsJob: { is: { rebateReceivedAt: within } } }] },
      select: { leadCreatedAt: true, depositAt: true, firstPushedAt: true, handedOverAt: true, jobDoneAt: true, completedAt: true, opsJob: { select: { rebateAppliedAt: true, rebateReceivedAt: true } } },
    }),
    getOperationsSettings(ctx.db),
    listFinalPayments(ctx, 'DUE'),
    ctx.db.order.findMany({
      where: { jobDoneAt: { not: null }, sideState: { not: 'CANCELLED' }, OR: [{ hasRebate: true }, { hasRebate: null }], opsJob: { is: { rebateReceivedAt: null } } },
      select: {
        id: true,
        orderNo: true,
        stage: true,
        hasRebate: true,
        jobDoneAt: true,
        customer: { select: { firstName: true, lastName: true } },
        opsJob: { select: { rebateAppliedAt: true, rebateAmountCents: true, rebateMethod: true } },
      },
      // The oldest jobs are kept if there should ever be more than the page can show.
      orderBy: [{ jobDoneAt: 'asc' }],
      take: 500,
    }),
    visitFigures(ctx.db, firstDay, addDays(lastDay, 1)),
    ctx.db.opsJob.findMany({
      where: { caAppliedAt: { not: null }, OR: [{ caStatus: 'APPROVED', caApprovedOn: onDays }, { caStatus: 'APPLIED', order: { is: { stage: { not: 'COMPLETED' }, sideState: 'NONE' } } }] },
      select: { caStatus: true, caParty: true, caAppliedAt: true, caApprovedOn: true },
    }),
    ctx.db.formality.findMany({
      where: { appliedOn: { not: null }, OR: [{ state: 'DONE', doneOn: onDays }, { state: 'APPLIED', order: { is: { sideState: 'NONE' } } }] },
      select: { kind: true, state: true, appliedOn: true, doneOn: true },
    }),
  ]);

  // A part counts in the period in which it ended. One that ended before it began, by a correction, took no time.
  const spans: Record<Stretch, number[]> = { LEAD_TO_DEPOSIT: [], DEPOSIT_TO_PUSH: [], PUSH_TO_ACCEPT: [], ACCEPT_TO_DONE: [], DONE_TO_PAID: [], DEPOSIT_TO_DONE: [], REBATE: [] };
  const span = (key: Stretch, from: Date | null | undefined, to: Date | null | undefined) => {
    if (from && inRange(to)) spans[key].push(Math.max(0, daysFrom(day(from), day(to))));
  };
  for (const o of timed) {
    span('LEAD_TO_DEPOSIT', o.leadCreatedAt, o.depositAt);
    span('DEPOSIT_TO_PUSH', o.depositAt, o.firstPushedAt);
    span('PUSH_TO_ACCEPT', o.firstPushedAt, o.handedOverAt);
    span('ACCEPT_TO_DONE', o.handedOverAt, o.jobDoneAt);
    span('DONE_TO_PAID', o.jobDoneAt, o.completedAt);
    span('DEPOSIT_TO_DONE', o.depositAt, o.jobDoneAt);
    span('REBATE', o.opsJob?.rebateAppliedAt, o.opsJob?.rebateReceivedAt);
  }
  const stretches = STRETCHES.map((key) => ({ key, count: spans[key].length, medianDays: median(spans[key]), longestDays: spans[key].length > 0 ? Math.max(...spans[key]) : null }));

  // What has no day it was settled on is still open.
  const byOutsider = new Map<string, { kind: OutsideFigures['kind']; network: string; took: number[]; open: number }>();
  const outsider = (kind: OutsideFigures['kind'], network: string, applied: Date, settled: Date | null) => {
    const key = `${kind} ${network.toLowerCase()}`;
    const entry = byOutsider.get(key) ?? { kind, network, took: [], open: 0 };
    if (settled) entry.took.push(Math.max(0, daysFrom(applied, settled)));
    else entry.open += 1;
    byOutsider.set(key, entry);
  };
  for (const a of approvals) outsider('CONNECTION', a.caParty.trim(), day(a.caAppliedAt!), a.caStatus === 'APPROVED' ? a.caApprovedOn : null);
  for (const f of formalities) outsider(formalityKindOf(f.kind) ?? 'OTHER', '', f.appliedOn!, f.state === 'DONE' ? f.doneOn : null);
  const outside: OutsideFigures[] = [...byOutsider.values()]
    .map(({ took, ...o }) => ({ ...o, count: took.length, medianDays: median(took), longestDays: took.length > 0 ? Math.max(...took) : null }))
    .sort((a, b) => (b.medianDays ?? -1) - (a.medianDays ?? -1) || b.open - a.open || a.network.localeCompare(b.network));

  const balanceRows: OwedBalance[] = due
    .map((r) => {
      const past = r.balanceDueOn ? daysFrom(r.balanceDueOn, today) : -1;
      return {
        orderId: r.orderId,
        orderNo: r.orderNo,
        customerName: r.customerName,
        salesperson: r.salesperson,
        amountCents: r.askedCents ?? r.balanceCents,
        jobDoneAt: r.jobDoneAt,
        dueOn: r.balanceDueOn,
        daysOver: Math.max(0, past),
        band: ageBand(past),
        withSalesAt: r.withSalesAt,
        paidSaidAt: r.paidSaidAt,
      };
    })
    .sort((a, b) => byDay(a.dueOn, b.dueOn) || a.orderNo.localeCompare(b.orderNo));
  const bands = Object.fromEntries(AGE_BANDS.map((b) => [b, { count: 0, cents: 0 }])) as Record<AgeBand, { count: number; cents: number }>;
  for (const r of balanceRows) {
    bands[r.band].count++;
    bands[r.band].cents += r.amountCents ?? 0;
  }

  const rebateRows: OwedRebate[] = waiting
    .filter((o) => rebateApplies(o.hasRebate) && o.opsJob && o.jobDoneAt)
    .map((o) => {
      const job = o.opsJob!;
      const method = REBATE_METHODS.find((m) => m === job.rebateMethod) ?? null;
      const wait = waitFrom(job.rebateAppliedAt ? day(job.rebateAppliedAt) : null, method === 'NEXT_DAY' ? settings.waits.rebateQuick : settings.waits.rebate);
      return {
        orderId: o.id,
        orderNo: o.orderNo,
        customerName: fullName(o.customer),
        amountCents: job.rebateAmountCents,
        method,
        jobDoneAt: o.jobDoneAt!,
        appliedAt: job.rebateAppliedAt,
        dueOn: wait?.by ?? null,
        daysOver: wait ? Math.max(0, daysFrom(wait.by, today)) : 0,
        closed: o.stage === 'COMPLETED',
      };
    })
    // What is longest past its day first, then what waits within its days by the day it should come, then what nobody has applied for, the oldest job first.
    .sort((a, b) => b.daysOver - a.daysOver || byDay(a.dueOn, b.dueOn) || a.jobDoneAt.getTime() - b.jobDoneAt.getTime() || a.orderNo.localeCompare(b.orderNo));

  const sum = (rows: readonly { amountCents: number | null }[]) => rows.reduce((total, r) => total + (r.amountCents ?? 0), 0);
  const unknown = (rows: readonly { amountCents: number | null }[]) => rows.filter((r) => r.amountCents === null).length;
  return {
    range,
    stretches,
    visits,
    outside,
    balances: { rows: balanceRows, bands, totalCents: sum(balanceRows), unknownAmounts: unknown(balanceRows) },
    rebates: { rows: rebateRows, totalCents: sum(rebateRows), unknownAmounts: unknown(rebateRows), overdue: rebateRows.filter((r) => r.daysOver > 0).length, notApplied: rebateRows.filter((r) => !r.appliedAt).length },
  };
}
