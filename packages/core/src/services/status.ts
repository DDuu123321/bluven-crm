// The status of orders, for the lists, the workbenches and an order's own page. The facts are
// read here; what they add up to is said by the rules in domain/status.ts.
import type { DbOrTx, Prisma } from '@bluven/db';
import { getConfig } from '../config';
import { nowOf, type Ctx } from '../context';
import {
  CA_STATUSES,
  PURCHASE_STATUSES,
  milestoneSteps,
  needAwaited,
  needMissing,
  orderStatus,
  rebateApplies,
  supplyState,
  todayDateOnly,
  type CaStatus,
  type JobStatusFacts,
  type JobTrackKey,
  type MilestoneStep,
  type OrderStatus,
  type SupplyState,
  type TrackLight,
} from '../domain';
import { customerAskedForBalance, describeDelivery, getOperationsSettings, listNotices, type OperationsSettings } from './notices';
import { balanceDueOn, jobTracksAtRest, jobTracksOf } from './operations';
import { requireOrderView } from './orders';
import { CERTIFICATE_DOC_TYPE, CURRENT_DOCUMENT } from './reference';
import { jobSupplies, type JobLine } from './supply';

/** What of an order and its job the status is worked out from. */
export const STATUS_SELECT = {
  id: true,
  stage: true,
  sideState: true,
  ownerId: true,
  onHoldUntil: true,
  jobDoneAt: true,
  opsJob: {
    select: {
      supplyTracked: true,
      purchaseStatus: true,
      installerId: true,
      installDate: true,
      installDateConfirmedAt: true,
      deliveryMode: true,
      deliveryEta: true,
      balanceAskedCents: true,
      balanceChaseAskedAt: true,
      balancePaidSaidAt: true,
    },
  },
} satisfies Prisma.OrderSelect;
export type StatusSource = Prisma.OrderGetPayload<{ select: typeof STATUS_SELECT }>;

const dayOf = (d: Date | null): string | null => d?.toISOString().slice(0, 10) ?? null;

/** What the last dates e-mail that went out, or is on its way, told the customer. */
export interface DatesTold {
  installDate?: string | null;
  deliveryMode?: string | null;
  deliveryEta?: string | null;
}

/** Whether the customer has been sent the installation date and the delivery as they stand now. */
export function datesToldStand(told: DatesTold | null | undefined, job: { installDate: Date | null; deliveryMode: string | null; deliveryEta: Date | null }): { date: boolean; all: boolean } {
  const date = !!told && told.installDate === dayOf(job.installDate);
  return { date, all: date && (told.deliveryMode ?? null) === job.deliveryMode && (told.deliveryEta ?? null) === dayOf(job.deliveryEta) };
}

interface StatusExtras {
  supply: SupplyState | null;
  goodsExpectedOn: Date | null;
  told: DatesTold | null;
}

function jobFacts(o: StatusSource, extras: StatusExtras, settings: OperationsSettings, timeZone: string): JobStatusFacts | null {
  const job = o.opsJob;
  if (!job) return null;
  const purchase = (PURCHASE_STATUSES as readonly string[]).includes(job.purchaseStatus) ? job.purchaseStatus : 'UNDECIDED';
  return {
    supply: job.supplyTracked ? (extras.supply ?? 'UNLISTED') : null,
    goodsSettled: purchase === 'IN_STOCK' || purchase === 'ORDERED',
    goodsExpectedOn: extras.goodsExpectedOn,
    installerChosen: !!job.installerId,
    installDate: job.installDate,
    installDateConfirmed: !!job.installDateConfirmedAt,
    dateAsked: settings.notices.SCHEDULE.enabled && datesToldStand(extras.told, job).all,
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
 * them. Jobs that are being arranged cost three more reads, however many there are; a caller
 * that has read what those jobs need hands it over as `supplies`, and saves one of the three.
 */
export async function statusesOf(db: DbOrTx, rows: readonly StatusSource[], now: Date, supplies?: ReadonlyMap<string, { supply: Parameters<typeof supplyState>[0] }>): Promise<Map<string, OrderStatus>> {
  const settings = await getOperationsSettings(db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(now, timeZone);
  const arranging = arrangingOf(rows);
  supplies ??= arranging.length > 0 ? await jobSupplies(db, arranging) : new Map<string, { supply: Parameters<typeof supplyState>[0] }>();
  const expected = new Map<string, Date>();
  const told = new Map<string, DatesTold>();
  if (arranging.length > 0) {
    const awaited = await db.purchaseOrderLine.findMany({ where: { orderId: { in: arranging }, arrivedOn: null, purchaseOrder: { expectedOn: { not: null } } }, select: { orderId: true, purchaseOrder: { select: { expectedOn: true } } } });
    for (const l of awaited) {
      const day = l.purchaseOrder.expectedOn!;
      if (l.orderId && (expected.get(l.orderId)?.getTime() ?? 0) < day.getTime()) expected.set(l.orderId, day);
    }
    // Newest first: the first of an order is the last that went out, or is on its way.
    const notices = await db.customerNotice.findMany({ where: { orderId: { in: arranging }, kind: 'SCHEDULE', status: { in: ['SENT', 'PENDING'] } }, select: { orderId: true, payload: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    for (const n of notices) if (!told.has(n.orderId)) told.set(n.orderId, (typeof n.payload === 'object' && n.payload !== null ? n.payload : {}) as DatesTold);
  }
  return new Map(
    rows.map((o) => {
      const supply = supplies.get(o.id)?.supply;
      const extras: StatusExtras = { supply: supply ? supplyState(supply) : null, goodsExpectedOn: expected.get(o.id) ?? null, told: told.get(o.id) ?? null };
      return [o.id, orderStatus({ stage: o.stage, sideState: o.sideState, assigned: !!o.ownerId, onHoldUntil: o.onHoldUntil, job: jobFacts(o, extras, settings, timeZone), today })];
    }),
  );
}

/** The status of each of the given orders. An order that is not there has none. */
export async function orderStatuses(db: DbOrTx, orderIds: readonly string[], now: Date): Promise<Map<string, OrderStatus>> {
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) return new Map();
  return statusesOf(db, await db.order.findMany({ where: { id: { in: ids } }, select: STATUS_SELECT }), now);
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

/** How one line of goods stands, for somebody who only wants to know whether it is here. */
export type GoodsLineState = 'TO_ORDER' | 'ON_ORDER' | 'HERE';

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
    /** How and when the equipment gets to the site, in words. */
    delivery: string;
    jobDoneAt: Date | null;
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

const goodsLineState = (line: JobLine): GoodsLineState => (needMissing(line) > 0 ? 'TO_ORDER' : needAwaited(line) > 0 ? 'ON_ORDER' : 'HERE');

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
  const expected = await ctx.db.purchaseOrderLine.findFirst({ where: { orderId: row.id, arrivedOn: null, purchaseOrder: { expectedOn: { not: null } } }, select: { purchaseOrder: { select: { expectedOn: true } } }, orderBy: { purchaseOrder: { expectedOn: 'desc' } } });
  const asked = await customerAskedForBalance(ctx.db, row.id, row.jobDoneAt);
  const certificate = await ctx.db.document.findFirst({ where: { orderId: row.id, type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT }, select: { id: true } });
  const source = { order: { stage: row.stage, sideState: row.sideState, jobDoneAt: row.jobDoneAt, hasRebate: row.hasRebate }, job, supply: supply?.supply ?? null, notices: await listNotices(ctx.db, row.id), certificateOnFile: !!certificate };
  const working = jobTracksOf(source, settings, now);
  const tracks = working.length > 0 ? working : jobTracksAtRest(source);
  return {
    status,
    milestones,
    job: {
      acceptedAt: row.handedOverAt,
      tracks: tracks.flatMap(({ key, light }) => (key === 'stc' ? [] : [{ key, light }])),
      withOperations: working.length > 0,
      goods: (supply?.lines ?? []).filter((l) => l.kind === 'GOODS').map((l) => ({ id: l.id, name: l.name, quantity: l.quantity, state: goodsLineState(l) })),
      goodsState: supply ? supplyState(supply.supply) : null,
      goodsExpectedOn: expected?.purchaseOrder.expectedOn ?? null,
      connectionApproval: (CA_STATUSES as readonly string[]).includes(job.caStatus) ? (job.caStatus as CaStatus) : 'TODO',
      installer: job.installer?.name.trim() || null,
      installDate: job.installDate,
      installDateConfirmed: !!job.installDateConfirmedAt,
      delivery: describeDelivery(job),
      jobDoneAt: row.jobDoneAt,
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
