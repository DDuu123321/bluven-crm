// The status of orders, for the lists, the workbenches and an order's own page. The facts are
// read here; what they add up to is said by the rules in domain/status.ts.
import type { DbOrTx, Prisma } from '@bluven/db';
import { getConfig } from '../config';
import { nowOf, type Ctx } from '../context';
import {
  CA_STATUSES,
  FOLLOWING_UP_STAGES,
  PURCHASE_STATUSES,
  deliveryState,
  deliveryWords,
  formalityKindOf,
  formalityStateOf,
  idleDays,
  idleTier,
  isIdleTrackedStage,
  milestoneSteps,
  needAwaited,
  needMissing,
  needOnSite,
  nextStep,
  orderStatus,
  rebateApplies,
  supplyState,
  todayDateOnly,
  type CaStatus,
  type FormalityKind,
  type FormalityState,
  type IdleThresholds,
  type JobStatusFacts,
  type JobSupply,
  type JobTrackKey,
  type MilestoneStep,
  type OrderStatus,
  type SalesWorkFacts,
  type SupplyState,
  type TrackLight,
} from '../domain';
import { salesStepsOf } from './followups';
import { customerAskedForBalance, getOperationsSettings, listNotices, type OperationsSettings } from './notices';
import { acceptanceWait, balanceDueOn, dateAnswerWait, datesToldStand, goodsDayWait, jobTracksAtRest, jobTracksOf, type DatesTold } from './operations';
import { requireOrderView } from './orders';
import { CERTIFICATE_DOC_TYPE, CURRENT_DOCUMENT, NEXT_SELECT, STATUS_SELECT } from './reference';
import { rebateShiftsOf } from './rebate-period';
import { getSettings } from './settings';
import { goodsAwaited, jobSupplies, type GoodsAwaited, type JobLine } from './supply';
import { formalitiesOfJobs } from './formalities';
import { variationsOfJobs } from './variations';
import { visitsOfJobs } from './visits';

export type StatusSource = Prisma.OrderGetPayload<{ select: typeof STATUS_SELECT }>;

interface StatusExtras {
  /** What the job needs, with what is ordered and here. Null: nothing is known of it. */
  supply: JobSupply | null;
  /** The goods the job still waits for. */
  awaited: GoodsAwaited | null;
  /** What the last dates e-mail told the customer, and when it went out or was queued. */
  told: { said: DatesTold; at: Date } | null;
}

function jobFacts(o: StatusSource, extras: StatusExtras, settings: OperationsSettings, timeZone: string): JobStatusFacts | null {
  const job = o.opsJob;
  if (!job) return null;
  const purchase = (PURCHASE_STATUSES as readonly string[]).includes(job.purchaseStatus) ? job.purchaseStatus : 'UNDECIDED';
  const supply = job.supplyTracked ? extras.supply : null;
  const delivery = deliveryState({ supply, deliveryMode: job.deliveryMode, deliveryEta: job.deliveryEta, deliveredOn: job.deliveredOn });
  const dateAsked = settings.notices.SCHEDULE.enabled && datesToldStand(extras.told?.said, job, delivery).all;
  return {
    supply: job.supplyTracked ? (supply ? supplyState(supply) : 'UNLISTED') : null,
    goodsToCustomer: extras.awaited?.toCustomer ?? false,
    goodsFromOurs: extras.awaited?.fromOurs ?? false,
    delivery,
    deliveryOn: job.deliveryEta,
    goodsSettled: purchase === 'IN_STOCK' || purchase === 'ORDERED',
    goodsExpectedOn: extras.awaited?.lastExpectedOn ?? null,
    goodsFirstExpectedOn: extras.awaited?.firstExpectedOn ?? null,
    goodsDay: goodsDayWait(extras.awaited, settings),
    installerChosen: !!job.installerId,
    installDate: job.installDate,
    installDateConfirmed: !!job.installDateConfirmedAt,
    dateAsked,
    dateAnswer: dateAsked && extras.told ? dateAnswerWait(extras.told.at, settings, timeZone) : null,
    balanceDueOn: balanceDueOn(o.jobDoneAt, settings, timeZone),
    balanceWithSalesAt: job.balanceChaseAskedAt ? todayDateOnly(job.balanceChaseAskedAt, timeZone) : null,
    balancePaidSaidAt: job.balancePaidSaidAt,
    balanceNothingDue: job.balanceAskedCents === 0,
  };
}

/** The jobs among these orders that are being arranged: the ones whose status reads their goods and their dates e-mail. */
export const arrangingOf = (rows: readonly Pick<StatusSource, 'id' | 'stage' | 'sideState' | 'opsJob'>[]): string[] => rows.filter((o) => o.stage === 'IN_PROGRESS' && o.sideState === 'NONE' && o.opsJob).map((o) => o.id);

/**
 * The status of each of the given orders, as they are read here or as the caller already has
 * them. Jobs that are being arranged cost three more reads, however many there are, and so do
 * orders whose customer is followed up; a caller that has read what those jobs need, or the
 * deliveries they wait for, hands that over as `supplies` and `awaited`, and saves those reads.
 */
export async function statusesOf(db: DbOrTx, rows: readonly StatusSource[], now: Date, supplies?: ReadonlyMap<string, { supply: JobSupply }>, awaited?: ReadonlyMap<string, GoodsAwaited>): Promise<Map<string, OrderStatus>> {
  return new Map([...(await standingsOf(db, rows, now, supplies, awaited))].map(([id, standing]) => [id, standing.status]));
}

/** The same with the facts of the job the status was said from, for a page that says more about the job than its status. */
export async function standingsOf(
  db: DbOrTx,
  rows: readonly StatusSource[],
  now: Date,
  supplies?: ReadonlyMap<string, { supply: JobSupply }>,
  awaited?: ReadonlyMap<string, GoodsAwaited>,
): Promise<Map<string, { status: OrderStatus; job: JobStatusFacts | null }>> {
  const settings = await getOperationsSettings(db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(now, timeZone);
  const arranging = arrangingOf(rows);
  supplies ??= arranging.length > 0 ? await jobSupplies(db, arranging) : new Map<string, { supply: JobSupply }>();
  awaited ??= await goodsAwaited(db, arranging);
  const steps = await salesStepsOf(db, rows, now);
  const told = new Map<string, { said: DatesTold; at: Date }>();
  if (arranging.length > 0) {
    // Newest first: the first of an order is the last that went out, or is on its way.
    const notices = await db.customerNotice.findMany({ where: { orderId: { in: arranging }, kind: 'SCHEDULE', status: { in: ['SENT', 'PENDING'] } }, select: { orderId: true, payload: true, createdAt: true, sentAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    for (const n of notices) if (!told.has(n.orderId)) told.set(n.orderId, { said: (typeof n.payload === 'object' && n.payload !== null ? n.payload : {}) as DatesTold, at: n.sentAt ?? n.createdAt });
  }
  return new Map(
    rows.map((o) => {
      const extras: StatusExtras = { supply: supplies.get(o.id)?.supply ?? null, awaited: awaited.get(o.id) ?? null, told: told.get(o.id) ?? null };
      // Only an order that is pushed and on the line waits to be accepted.
      const acceptance = o.stage === 'PUSHED' && o.sideState === 'NONE' ? acceptanceWait(o.pushedAt, settings, timeZone) : null;
      const job = jobFacts(o, extras, settings, timeZone);
      return [o.id, { status: orderStatus({ stage: o.stage, sideState: o.sideState, assigned: !!o.ownerId, onHoldUntil: o.onHoldUntil, followUp: steps.get(o.id)?.followUp ?? null, design: steps.get(o.id)?.design ?? null, acceptance, job, today }), job }];
    }),
  );
}

/** The status of each of the given orders. An order that is not there has none. */
export async function orderStatuses(db: DbOrTx, orderIds: readonly string[], now: Date): Promise<Map<string, OrderStatus>> {
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) return new Map();
  return statusesOf(db, await db.order.findMany({ where: { id: { in: ids } }, select: STATUS_SELECT }), now);
}

/** What of an order the salesperson's work on it is worked out from: what is planned, and how long nothing has been done. */
export function plansOf(o: Pick<StatusSource, 'stage' | 'sideState' | 'ownerId'> & Prisma.OrderGetPayload<{ select: typeof NEXT_SELECT }>, now: Date, thresholds: IdleThresholds): Pick<SalesWorkFacts, 'tasks' | 'today' | 'idle'> {
  const timeZone = getConfig().timeZone;
  return {
    today: todayDateOnly(now, timeZone),
    tasks: o.tasks.map((task) => ({ title: task.title, kind: task.kind, dueOn: todayDateOnly(task.dueAt, timeZone) })),
    idle: o.sideState === 'NONE' && isIdleTrackedStage(o.stage) ? { days: Math.floor(idleDays(o.lastStaffActivityAt, now)), tier: idleTier(o, now, thresholds) } : null,
  };
}

/**
 * The orders between opening the job and the deposit that somebody is to do something about
 * today: the follow-up is due, or a reminder is. The number on the list, the list behind it and
 * the morning's notification all read this.
 */
export async function ordersToFollowUp(db: DbOrTx, where: Prisma.OrderWhereInput, now: Date): Promise<{ id: string; orderNo: string; ownerId: string | null }[]> {
  const orders = await db.order.findMany({
    where: { AND: [where, { sideState: 'NONE', stage: { in: [...FOLLOWING_UP_STAGES] } }] },
    select: { ...STATUS_SELECT, ...NEXT_SELECT, orderNo: true },
    orderBy: [{ id: 'asc' }],
    take: 5000,
  });
  if (orders.length === 0) return [];
  const [statuses, { idle }] = [await statusesOf(db, orders, now), await getSettings(db)];
  return orders.filter((o) => nextStep({ status: statuses.get(o.id)!, ...plansOf(o, now, idle) })?.due).map((o) => ({ id: o.id, orderNo: o.orderNo, ownerId: o.ownerId }));
}

/** Where an order stands: its status, and the milestones it has passed and works towards. */
export interface OrderStanding {
  status: OrderStatus;
  milestones: MilestoneStep[];
}

/** What the milestones of an order are read from, besides its status. */
const MILESTONE_SELECT = { leadCreatedAt: true, quotedAt: true, depositAt: true, handedOverAt: true, completedAt: true } satisfies Prisma.OrderSelect;

function standingOf(row: Prisma.OrderGetPayload<{ select: typeof MILESTONE_SELECT }> & { jobDoneAt: Date | null }, status: OrderStatus): OrderStanding {
  return { status, milestones: milestoneSteps(status, { leadAt: row.leadCreatedAt, proposalAt: row.quotedAt, depositAt: row.depositAt, handoverAt: row.handedOverAt, installedAt: row.jobDoneAt, balanceAt: row.completedAt }) };
}

/**
 * Where an order stands, for the top of its page, whoever reads it: the salesperson, operations,
 * finance and after-sales each have a page of their own for an order, and all of them say the
 * same about how far it is. For everybody who may see the order at all.
 */
export async function getOrderStanding(ctx: Ctx, orderId: string): Promise<OrderStanding> {
  const { order } = await requireOrderView(ctx.db, ctx, orderId);
  const row = await ctx.db.order.findUniqueOrThrow({ where: { id: order.id }, select: { ...STATUS_SELECT, ...MILESTONE_SELECT } });
  return standingOf(row, (await statusesOf(ctx.db, [row], nowOf(ctx))).get(row.id)!);
}

/** How one line of goods stands, for somebody who only wants to know where it is: not ordered, on its way, at our warehouse, or with the customer. */
export type GoodsLineState = 'TO_ORDER' | 'ON_ORDER' | 'HERE' | 'DELIVERED';

/** The lines of a job that somebody outside operations reads: all of them but the platform for the certificates, which is operations' own. */
export type ProgressLineKey = Exclude<JobTrackKey, 'stc'>;

export interface OrderProgress extends OrderStanding {
  /** What operations has arranged, without what it costs and without their notes. Null before they have accepted the order. */
  job: {
    acceptedAt: Date | null;
    /**
     * The lines of the job with the lights operations has on them, so that the salesperson and
     * operations say the same about it. What there is to do on a line is not passed on: that is
     * for operations. While nobody is working on the job (off the line, or back with sales), each
     * line is settled as far as it got, or not on.
     */
    tracks: { key: ProgressLineKey; light: TrackLight }[];
    /** Operations is working on the job now. */
    withOperations: boolean;
    /** The goods the job needs. Work and fees are not listed: nothing of them is waited for. */
    goods: { id: string; name: string; quantity: number; state: GoodsLineState }[];
    /** How the goods stand as a whole. Null for a job from before its goods were listed here. */
    goodsState: SupplyState | null;
    goodsExpectedOn: Date | null;
    connectionApproval: CaStatus;
    installer: string | null;
    installDate: Date | null;
    installDateConfirmed: boolean;
    /** How and when the equipment gets to the customer, in words. Goods at a warehouse are not delivered. */
    delivery: string;
    jobDoneAt: Date | null;
    /** The day the system was switched on. Null: not yet. */
    switchedOn: Date | null;
    /** When somebody comes back to the job, and what was done then. What was called off is left out. */
    visits: { id: string; day: Date | null; agreed: boolean; doneOn: Date | null }[];
    /** What is settled with somebody outside besides what every job has, and how it stands. */
    formalities: { id: string; kind: FormalityKind; title: string; state: FormalityState }[];
    certificateOnFile: boolean;
    rebate: { applies: boolean; appliedAt: Date | null; receivedAt: Date | null };
    balance: {
      /** What the customer was asked for. Null: asked without an amount. */
      askedCents: number | null;
      /** The thank-you e-mail asked the customer for it, or will when it goes out. False: nobody has asked them in writing. */
      customerAsked: boolean;
      dueOn: Date | null;
      withSalesAt: Date | null;
      paidSaidAt: Date | null;
      receivedOn: Date | null;
      receivedCents: number | null;
    };
    completedAt: Date | null;
  } | null;
}

/** What comes another way is no goods of ours on a shelf, and with the customer as far as anybody is concerned. */
const goodsLineState = (line: JobLine): GoodsLineState => (needMissing(line) > 0 ? 'TO_ORDER' : needAwaited(line) > 0 ? 'ON_ORDER' : line.onSite >= needOnSite(line) ? 'DELIVERED' : 'HERE');

/**
 * Where an order stands, for everybody who may see the order at all: the salesperson reads here
 * how far operations has got, so that they can answer the customer. Nothing in it says what the
 * job costs, and operations' notes and their letters are not part of it.
 */
export async function getOrderProgress(ctx: Ctx, orderId: string): Promise<OrderProgress> {
  const { order } = await requireOrderView(ctx.db, ctx, orderId);
  const row = await ctx.db.order.findUniqueOrThrow({
    where: { id: order.id },
    select: {
      ...STATUS_SELECT,
      ...MILESTONE_SELECT,
      hasRebate: true,
      opsJob: { include: { installer: { select: { name: true } } } },
    },
  });
  const now = nowOf(ctx);
  const { status, milestones } = standingOf(row, (await statusesOf(ctx.db, [row], now)).get(row.id)!);
  const job = row.opsJob;
  if (!job) return { status, milestones, job: null };
  const settings = await getOperationsSettings(ctx.db);
  const timeZone = getConfig().timeZone;
  const supply = job.supplyTracked ? (await jobSupplies(ctx.db, [row.id])).get(row.id) : undefined;
  const awaited = (await goodsAwaited(ctx.db, [row.id])).get(row.id) ?? null;
  const asked = await customerAskedForBalance(ctx.db, row.id, row.jobDoneAt);
  const certificate = await ctx.db.document.findFirst({ where: { orderId: row.id, type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT }, select: { id: true } });
  const source = { order: { stage: row.stage, sideState: row.sideState, jobDoneAt: row.jobDoneAt, hasRebate: row.hasRebate }, job, supply: supply?.supply ?? null, notices: await listNotices(ctx.db, row.id), certificateOnFile: !!certificate, awaited, rebateShift: (await rebateShiftsOf(ctx.db, [row.id])).get(row.id), visits: (await visitsOfJobs(ctx.db, [row.id])).get(row.id), formalities: (await formalitiesOfJobs(ctx.db, [row.id], settings)).get(row.id), variations: (await variationsOfJobs(ctx.db, [row.id], settings)).get(row.id) };
  const working = jobTracksOf(source, settings, now);
  const tracks = working.length > 0 ? working : jobTracksAtRest(source);
  const [back, outside] = await Promise.all([
    ctx.db.visit.findMany({ where: { orderId: row.id, kind: 'RETURN', state: { not: 'CANCELLED' } }, select: { id: true, day: true, agreedAt: true, doneOn: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    ctx.db.formality.findMany({ where: { orderId: row.id }, select: { id: true, kind: true, title: true, state: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
  ]);
  return {
    status,
    milestones,
    job: {
      acceptedAt: row.handedOverAt,
      tracks: tracks.flatMap(({ key, light }) => (key === 'stc' ? [] : [{ key, light }])),
      withOperations: working.length > 0,
      goods: (supply?.lines ?? []).filter((l) => l.kind === 'GOODS').map((l) => ({ id: l.id, name: l.name, quantity: l.quantity, state: goodsLineState(l) })),
      goodsState: supply ? supplyState(supply.supply) : null,
      goodsExpectedOn: awaited?.lastExpectedOn ?? null,
      connectionApproval: (CA_STATUSES as readonly string[]).includes(job.caStatus) ? (job.caStatus as CaStatus) : 'TODO',
      installer: job.installer?.name.trim() || null,
      installDate: job.installDate,
      installDateConfirmed: !!job.installDateConfirmedAt,
      delivery: deliveryWords(deliveryState({ supply: supply?.supply ?? null, deliveryMode: job.deliveryMode, deliveryEta: job.deliveryEta, deliveredOn: job.deliveredOn }), job),
      jobDoneAt: row.jobDoneAt,
      switchedOn: job.commissionedOn,
      visits: back.map((v) => ({ id: v.id, day: v.day, agreed: !!v.agreedAt, doneOn: v.doneOn })),
      formalities: outside.map((f) => ({ id: f.id, kind: formalityKindOf(f.kind) ?? 'OTHER', title: f.title, state: formalityStateOf(f.state) ?? 'TODO' })),
      certificateOnFile: !!certificate,
      rebate: { applies: rebateApplies(row.hasRebate), appliedAt: job.rebateAppliedAt, receivedAt: job.rebateReceivedAt },
      balance: {
        askedCents: job.balanceAskedCents,
        customerAsked: asked,
        dueOn: balanceDueOn(row.jobDoneAt, settings, timeZone),
        withSalesAt: job.balanceChaseAskedAt,
        paidSaidAt: job.balancePaidSaidAt,
        receivedOn: job.finalReceivedOn,
        receivedCents: job.finalAmountCents,
      },
      completedAt: row.completedAt,
    },
  };
}
