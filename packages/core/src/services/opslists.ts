// The jobs operations has, as lists: being arranged, installed and waiting for the balance, or
// closed. Each row says where its job stands in the words every page uses (services/status.ts).
import type { Db } from '@bluven/db';
import { getConfig } from '../config';
import { nowOf, type Ctx } from '../context';
import { addWorkingDays, can, formatAddress, fullName, opsItems, rebateApplies, supplyLabel, supplyState, todayDateOnly, type JobSupply, type OrderStage, type OrderStatus, type SupplyState } from '../domain';
import { ForbiddenError } from '../errors';
import { getOperationsSettings } from './notices';
import { OPS_JOB_WITH_INSTALLER, balanceDueOn, opsJobFacts } from './operations';
import { CERTIFICATE_DOC_TYPE, CURRENT_DOCUMENT } from './reference';
import { statusesOf } from './status';
import { jobSupplies } from './supply';

export interface OpsJobRow {
  orderId: string;
  orderNo: string;
  stage: OrderStage;
  customerName: string;
  address: string;
  salesperson: string | null;
  acceptedAt: Date | null;
  /** How many of the items are settled, and which are still open. */
  itemsDone: number;
  itemsTotal: number;
  openItems: string[];
  /** Where the job stands, as every page says it. */
  status: OrderStatus;
  /** How the job stands for what it needs. Null for a job that does not follow its list. */
  supply: SupplyState | null;
  /** What the badge says about it. */
  supplyLabel: string | null;
  installDate: Date | null;
  jobDoneAt: Date | null;
  completedAt: Date | null;
  /** False for a job that comes without a rebate. */
  rebateApplies: boolean;
  rebateApplied: boolean;
  rebateReceived: boolean;
  rebateOverdue: boolean;
  /** The certificate of compliance is on the order. Only looked up for installed jobs. */
  certificateOnFile: boolean;
  /** The day by which the customer is asked to pay the balance. */
  balanceDueOn: Date | null;
  balanceOverdue: boolean;
  /** When the balance went to the salesperson to collect. Null: the customer's days still run. */
  balanceWithSalesAt: Date | null;
  /** When the salesperson said the customer has paid. Null: nobody has. */
  balancePaidSaidAt: Date | null;
  /** The customer was told that nothing is left to pay. */
  balanceNothingDue: boolean;
}

/**
 * The jobs operations has in one stage: being arranged (soonest installation first, undated ones
 * at the end), installed and waiting for the balance (longest first), or closed (latest first).
 */
export async function listOpsJobs(ctx: Ctx, stage: 'IN_PROGRESS' | 'INSTALLED' | 'COMPLETED'): Promise<OpsJobRow[]> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can do this.');
  const rows = await ctx.db.order.findMany({
    where: { stage, sideState: 'NONE', opsJob: { isNot: null } },
    select: {
      id: true,
      orderNo: true,
      stage: true,
      handedOverAt: true,
      jobDoneAt: true,
      completedAt: true,
      customer: { select: { firstName: true, lastName: true } },
      property: { select: { addressLine1: true, addressLine2: true, suburb: true, state: true, postcode: true } },
      owner: { select: { name: true } },
      hasRebate: true,
      sideState: true,
      ownerId: true,
      onHoldUntil: true,
      pushedAt: true,
      opsJob: { include: OPS_JOB_WITH_INSTALLER },
    },
    orderBy: stage === 'IN_PROGRESS' ? [{ opsJob: { installDate: { sort: 'asc', nulls: 'last' } } }, { handedOverAt: 'asc' }] : stage === 'INSTALLED' ? [{ jobDoneAt: 'asc' }] : [{ completedAt: 'desc' }],
    take: stage === 'COMPLETED' ? 100 : 500,
  });
  const settings = await getOperationsSettings(ctx.db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(nowOf(ctx), timeZone);
  // Only a job that is being arranged is still waiting for anything.
  const supplies = stage === 'IN_PROGRESS' ? await jobSupplies(ctx.db, rows.map((o) => o.id)) : new Map<string, { supply: JobSupply }>();
  const withCertificate =
    stage === 'INSTALLED'
      ? new Set((await ctx.db.document.findMany({ where: { orderId: { in: rows.map((o) => o.id) }, type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT }, select: { orderId: true }, distinct: ['orderId'] })).map((d) => d.orderId))
      : new Set<string | null>();
  const statuses = await statusesOf(ctx.db, rows, nowOf(ctx), supplies);
  return rows.map((o) => {
    const job = o.opsJob!;
    const supply = supplies.get(o.id)?.supply ?? { lines: 0, checkDue: job.listCheckDue, needs: [] };
    const items = opsItems(opsJobFacts(job, supply, o.jobDoneAt ? 'DONE' : null));
    const applies = rebateApplies(o.hasRebate);
    const doneOn = o.jobDoneAt ? todayDateOnly(o.jobDoneAt, timeZone) : null;
    const rebateDue = doneOn ? addWorkingDays(doneOn, settings.rebateReminderDays) : null;
    const balanceDue = balanceDueOn(o.jobDoneAt, settings, timeZone);
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      stage: o.stage,
      customerName: fullName(o.customer),
      address: formatAddress(o.property),
      salesperson: o.owner?.name ?? null,
      acceptedAt: o.handedOverAt,
      itemsDone: items.filter((i) => i.done).length,
      itemsTotal: items.length,
      openItems: items.filter((i) => !i.done).map((i) => i.label),
      status: statuses.get(o.id)!,
      supply: job.supplyTracked ? supplyState(supply) : null,
      supplyLabel: job.supplyTracked ? supplyLabel(supply) : null,
      installDate: job.installDate,
      jobDoneAt: o.jobDoneAt,
      completedAt: o.completedAt,
      rebateApplies: applies,
      rebateApplied: !!job.rebateAppliedAt,
      rebateReceived: !!job.rebateReceivedAt,
      rebateOverdue: applies && !!rebateDue && !job.rebateAppliedAt && today >= rebateDue,
      certificateOnFile: withCertificate.has(o.id),
      balanceDueOn: balanceDue,
      balanceOverdue: !!balanceDue && !o.completedAt && today >= balanceDue,
      balanceWithSalesAt: job.balanceChaseAskedAt,
      balancePaidSaidAt: job.balancePaidSaidAt,
      balanceNothingDue: job.balanceAskedCents === 0,
    };
  });
}

/** How many accepted jobs are being arranged, and how many are installed and waiting for the balance. */
export async function opsJobCounts(db: Db): Promise<{ inProgress: number; installed: number }> {
  const groups = await db.order.groupBy({ by: ['stage'], where: { stage: { in: ['IN_PROGRESS', 'INSTALLED'] }, sideState: 'NONE' }, _count: { _all: true } });
  const of = (stage: OrderStage) => groups.find((g) => g.stage === stage)?._count._all ?? 0;
  return { inProgress: of('IN_PROGRESS'), installed: of('INSTALLED') };
}
