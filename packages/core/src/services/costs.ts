// What a job costs us. Worked out when it is looked at, from the prices on the purchase orders, the
// catalogue's prices and weights, and the costs finance enters by hand; only the catalogue's price of
// each item is fixed, when the final payment is confirmed. Finance, operations and the managers see
// it; sales never does.
import type { DbOrTx, Prisma, Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import {
  JOB_COST_KINDS,
  JOB_COST_KIND_LABEL,
  can,
  formatAddress,
  formatCents,
  fullName,
  jobCost,
  parseDateOnly,
  seesCosts,
  stockFreightOf,
  todayDateOnly,
  zonedTimeToUtc,
  type ArrivedFreightOrder,
  type EquipmentCategory,
  type JobClosed,
  type JobCostBreakdown,
  type JobCostKind,
  type ManualCost,
  type OrderStage,
  type SideState,
} from '../domain';
import { FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { lockOrder } from './orders';

function requireFinance(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'finance.costs')) throw new ForbiddenError('Only finance enters the costs of a job.');
  return ctx.actor;
}

export interface JobCostView extends JobCostBreakdown {
  /** When the prices were fixed: the final payment. Null while they follow the catalogue. */
  pricesFixedAt: Date | null;
}

const FREIGHT_LINE = { orderId: true, equipmentId: true, quantity: true, arrivedOn: true, stockSince: true, equipment: { select: { name: true, weightGrams: true } } } as const;

const COSTED_ORDER = { id: true, sideState: true, cancelledAt: true, jobDoneAt: true, completedAt: true } as const;

/** Works out what a job costs. Null for an order operations has never accepted. */
export async function loadJobCost(db: DbOrTx, orderId: string): Promise<JobCostView | null> {
  return (await loadJobCosts(db, [orderId])).get(orderId) ?? null;
}

/**
 * Works out what each of these jobs costs, reading what they need in one go. An order operations
 * has never accepted is left out.
 */
export async function loadJobCosts(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, JobCostView>> {
  const jobs = orderIds.length === 0 ? [] : await db.order.findMany({ where: { id: { in: [...orderIds] }, opsJob: { isNot: null } }, select: COSTED_ORDER });
  if (jobs.length === 0) return new Map();
  const ids = jobs.map((o) => o.id);
  const oldestFirst = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
  const allLines = await db.jobEquipment.findMany({
    where: { orderId: { in: ids }, kind: 'GOODS' },
    select: { orderId: true, equipmentId: true, text: true, quantity: true, fromStock: true, otherSupply: true, unitPriceCents: true, equipment: { select: { name: true, category: true, priceCents: true } }, kept: { where: { warehouseId: null }, select: { quantity: true } } },
    orderBy: oldestFirst,
  });
  // Units of stock are that wherever they are kept for the line: on a shelf, or still on their way to one.
  const keptFor = (l: (typeof allLines)[number]) => l.fromStock + l.kept.reduce((sum, k) => sum + k.quantity, 0);
  const allPurchased = await db.purchaseOrderLine.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, purchaseOrderId: true, equipmentId: true, quantity: true, arrivedOn: true, arrivedPlace: true, unitPriceCents: true }, orderBy: oldestFirst });
  // What left a warehouse for each job, per item: written off, and sent to its site or used.
  const allGone = await db.stockMovement.groupBy({ by: ['orderId', 'equipmentId', 'reason'], where: { orderId: { in: ids }, reason: { in: ['SENT', 'USED', 'LOST'] } }, _sum: { quantity: true } });
  // What was brought over from another warehouse for each job. It came off a shelf of ours, so it costs what goods from stock cost.
  const allMoved = await db.stockTransfer.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, equipmentId: true, quantity: true, toWarehouseId: true, arrivedOn: true } });
  const allManual = await db.jobCost.findMany({ where: { orderId: { in: ids } }, select: { id: true, orderId: true, kind: true, amountCents: true, note: true }, orderBy: oldestFirst });

  const facts = jobs.map((order) => {
    const lines = allLines.filter((l) => l.orderId === order.id);
    const mine = allPurchased.filter((l) => l.orderId === order.id);
    const gone = allGone.filter((g) => g.orderId === order.id);
    const cancelled = order.sideState === 'CANCELLED';
    const out = (equipmentId: string | null, reasons: string[]) => gone.filter((g) => g.equipmentId === equipmentId && reasons.includes(g.reason)).reduce((sum, g) => sum - (g._sum.quantity ?? 0), 0);
    const moved = (equipmentId: string | null, which: 'ALL' | 'AT_CUSTOMER') =>
      allMoved.filter((t) => t.orderId === order.id && t.equipmentId === equipmentId && (which === 'ALL' || (!t.toWarehouseId && t.arrivedOn))).reduce((sum, t) => sum + t.quantity, 0);
    // The items whose units carry the freight of their stock orders: those taken from stock or
    // brought over, and for a cancelled order, those that had left a warehouse for it.
    const fromStock = new Set(
      lines.filter((l) => l.equipmentId && (cancelled ? out(l.equipmentId, ['SENT', 'USED', 'LOST']) + moved(l.equipmentId, 'AT_CUSTOMER') > 0 : keptFor(l) + moved(l.equipmentId, 'ALL') > 0)).map((l) => l.equipmentId!),
    );
    return { order, lines, mine, cancelled, out, moved, fromStock };
  });

  const stocked = [...new Set(facts.flatMap((f) => [...f.fromStock]))];
  const stockLines = stocked.length === 0 ? [] : await db.purchaseOrderLine.findMany({ where: { equipmentId: { in: stocked }, orderId: null, arrivedOn: { not: null } }, select: { purchaseOrderId: true, equipmentId: true } });
  const poIds = [...new Set([...allPurchased, ...stockLines].map((l) => l.purchaseOrderId))];
  const purchaseOrders = poIds.length === 0 ? [] : await db.purchaseOrder.findMany({ where: { id: { in: poIds } }, select: { id: true, poNumber: true, orderedOn: true, freightCents: true, lines: { select: FREIGHT_LINE, orderBy: oldestFirst } } });
  const freightOrders = new Map<string, ArrivedFreightOrder>(
    purchaseOrders.map((po) => [
      po.id,
      {
        poNumber: po.poNumber,
        orderedOn: po.orderedOn,
        freightCents: po.freightCents,
        lines: po.lines.map((l) => ({ orderId: l.orderId, equipmentId: l.equipmentId, equipment: l.equipment.name, quantity: l.quantity, weightGrams: l.equipment.weightGrams, arrivedOn: l.arrivedOn, stockSince: l.stockSince })),
      },
    ]),
  );

  const costs = new Map<string, JobCostView>();
  for (const { order, lines, mine, cancelled, out, moved, fromStock } of facts) {
    const onSite = (equipmentId: string | null) => mine.filter((l) => l.equipmentId === equipmentId && l.arrivedOn && l.arrivedPlace === 'SITE').reduce((sum, l) => sum + l.quantity, 0);
    const ordered = (equipmentId: string | null) => mine.filter((l) => l.equipmentId === equipmentId).reduce((sum, l) => sum + l.quantity, 0);
    const mineIds = new Set(mine.map((l) => l.purchaseOrderId));
    const withStock = new Set([...mineIds, ...stockLines.filter((l) => fromStock.has(l.equipmentId)).map((l) => l.purchaseOrderId)]);
    const among = (wanted: ReadonlySet<string>) => [...freightOrders].filter(([id]) => wanted.has(id)).map(([, po]) => po);
    // A job that is done or cancelled keeps the freight of the stock as it stood when it was closed.
    // A stock line counts for it when it arrived on or before the day the job was closed and, if it
    // was ordered for a job, became stock before the moment it was closed: strictly before it for a
    // job that is done, at that moment or before it for a cancelled order. Goods that become stock
    // later are left out, even the same day: their job is done or cancelled after this one, or their
    // line is taken off its list or turns out not to be that entry. The lines a job sends to stock
    // itself as it is closed carry exactly that moment: a cancelled order counts them, as the units
    // that left a warehouse for it were its goods; a job that is done does not, as they had not come
    // in for it. Three things still change a closed job's figure later: an arrival or a freight from
    // on or before that day, entered or corrected later; and, as the freight is shared out by the
    // catalogue's weights whenever the cost is worked out, a change to an item's weight in the
    // catalogue and a line added to or taken off a purchase order. A job that is done can no longer
    // be cancelled.
    const closed = order.jobDoneAt ? { at: order.jobDoneAt, cancelled: false } : cancelled && order.cancelledAt ? { at: order.cancelledAt, cancelled: true } : null;
    const until: JobClosed | null = closed ? { day: todayDateOnly(closed.at, getConfig().timeZone), ...closed } : null;
    const breakdown = jobCost({
      orderId: order.id,
      goods: lines.map((l) => ({
        name: l.equipment?.name ?? l.text,
        equipmentId: l.equipmentId,
        category: (l.equipment?.category ?? 'OTHER') as EquipmentCategory,
        quantity: l.quantity,
        fromStock: keptFor(l) + (l.equipmentId ? moved(l.equipmentId, 'ALL') : 0),
        otherSupply: l.otherSupply,
        ordered: l.equipmentId ? ordered(l.equipmentId) : 0,
        writtenOff: l.equipmentId ? out(l.equipmentId, ['LOST']) : 0,
        onSite: l.equipmentId ? onSite(l.equipmentId) : 0,
        // What was brought straight to the customer from a warehouse left it for the job as well.
        sentOrUsed: l.equipmentId ? out(l.equipmentId, ['SENT', 'USED']) + moved(l.equipmentId, 'AT_CUSTOMER') : 0,
        priceCents: l.unitPriceCents ?? l.equipment?.priceCents ?? null,
        priceFixed: l.unitPriceCents !== null,
        // What came in first is what the job uses first.
        orderLines: mine
          .filter((m) => m.equipmentId === l.equipmentId)
          .sort((a, b) => Number(!a.arrivedOn) - Number(!b.arrivedOn) || (a.arrivedOn?.getTime() ?? 0) - (b.arrivedOn?.getTime() ?? 0))
          .map((m) => ({ units: m.quantity, priceCents: m.unitPriceCents })),
      })),
      purchaseOrders: among(mineIds),
      stockFreight: stockFreightOf(among(withStock), until),
      manual: allManual.filter((m) => m.orderId === order.id).map((m) => ({ id: m.id, amountCents: m.amountCents, note: m.note, kind: m.kind as JobCostKind })),
      done: !!order.jobDoneAt,
      cancelled,
    });
    costs.set(order.id, { ...breakdown, pricesFixedAt: order.completedAt });
  }
  return costs;
}

/** What a job costs, for finance, operations and the managers. */
export async function getJobCost(ctx: Ctx, orderId: string): Promise<JobCostView | null> {
  if (ctx.actor.kind !== 'user' || !seesCosts(ctx.actor)) throw new ForbiddenError();
  return loadJobCost(ctx.db, orderId);
}

/**
 * Which jobs the list of costs is about: accepted and not closed yet, done and without a word on
 * what the installation cost, closed, or cancelled after operations had accepted them.
 */
export const JOB_COST_LISTS = ['OPEN', 'MISSING', 'CLOSED', 'CANCELLED'] as const;
export type JobCostList = (typeof JOB_COST_LISTS)[number];

export interface JobCostRow {
  orderId: string;
  orderNo: string;
  stage: OrderStage;
  sideState: SideState;
  customerName: string;
  address: string;
  installDate: Date | null;
  jobDoneAt: Date | null;
  /** When the final payment came in, or when the order was cancelled. Null while the job is open. */
  closedAt: Date | null;
  goodsCents: number;
  freightCents: number;
  /** Entered by hand, per kind. */
  manualCents: Record<JobCostKind, number>;
  /** Whether anything was entered for the kind. An amount of 0 is an entry: it says there was none. */
  entered: Record<JobCostKind, boolean>;
  totalCents: number;
  /** Figures that are missing, and so not in the total. */
  warnings: string[];
}

export interface JobCostFilter {
  list: JobCostList;
  /** Closed jobs: only those closed on or after this day, and on or before that one. Dates without a time, where the business is. */
  from?: string | null;
  to?: string | null;
}

/** As many jobs as one page shows. */
export const JOB_COST_PAGE = 300;

/** The jobs that are done, whether or not they are paid, and for which nobody has entered what the installation cost. */
const INSTALLATION_COST_MISSING = { opsJob: { isNot: null }, sideState: 'NONE', stage: { in: ['INSTALLED', 'COMPLETED'] }, jobCosts: { none: { kind: 'INSTALLATION' } } } satisfies Prisma.OrderWhereInput;

/** The jobs that wait for finance to enter what their installation cost, for the workbench. */
export async function ordersWithoutInstallationCost(db: DbOrTx): Promise<Set<string>> {
  return new Set((await db.order.findMany({ where: INSTALLATION_COST_MISSING, select: { id: true } })).map((o) => o.id));
}

/** How many jobs wait for finance to enter what their installation cost, for the menu. */
export async function installationCostMissingCount(db: DbOrTx): Promise<number> {
  return db.order.count({ where: INSTALLATION_COST_MISSING });
}

/**
 * What every job costs, for finance, operations and the managers: the open ones with the one
 * accepted last first, those without an installation cost with the one done longest ago first,
 * the closed and the cancelled ones with the one closed last first. `more` says that there are
 * more than the page shows.
 */
export async function listJobCosts(ctx: Ctx, filter: JobCostFilter): Promise<{ rows: JobCostRow[]; more: boolean }> {
  if (ctx.actor.kind !== 'user' || !seesCosts(ctx.actor)) throw new ForbiddenError();
  const { list } = filter;
  const timeZone = getConfig().timeZone;
  const from = filter.from ? zonedTimeToUtc(`${filter.from}T00:00`, timeZone) : null;
  const dayAfter = filter.to ? parseDateOnly(filter.to) : null;
  const before = dayAfter ? zonedTimeToUtc(`${new Date(dayAfter.getTime() + 86_400_000).toISOString().slice(0, 10)}T00:00`, timeZone) : null;
  const lists: Record<JobCostList, { where: Prisma.OrderWhereInput; orderBy: Prisma.OrderOrderByWithRelationInput[] }> = {
    OPEN: { where: { opsJob: { isNot: null }, sideState: { in: ['NONE', 'ON_HOLD'] }, stage: { not: 'COMPLETED' } }, orderBy: [{ handedOverAt: 'desc' }, { id: 'desc' }] },
    MISSING: { where: INSTALLATION_COST_MISSING, orderBy: [{ jobDoneAt: 'asc' }, { id: 'asc' }] },
    CLOSED: { where: { opsJob: { isNot: null }, sideState: 'NONE', stage: 'COMPLETED', completedAt: { ...(from ? { gte: from } : {}), ...(before ? { lt: before } : {}) } }, orderBy: [{ completedAt: 'desc' }, { id: 'desc' }] },
    CANCELLED: { where: { opsJob: { isNot: null }, sideState: 'CANCELLED' }, orderBy: [{ cancelledAt: 'desc' }, { id: 'desc' }] },
  };
  const orders = await ctx.db.order.findMany({
    where: lists[list].where,
    select: {
      id: true, orderNo: true, stage: true, sideState: true, jobDoneAt: true, completedAt: true, cancelledAt: true,
      customer: { select: { firstName: true, lastName: true } },
      property: { select: { addressLine1: true, addressLine2: true, suburb: true, state: true, postcode: true } },
      opsJob: { select: { installDate: true } },
    },
    orderBy: lists[list].orderBy,
    take: JOB_COST_PAGE + 1,
  });
  const shown = orders.slice(0, JOB_COST_PAGE);
  const costs = await loadJobCosts(ctx.db, shown.map((o) => o.id));
  return {
    more: orders.length > shown.length,
    rows: shown.map((o) => {
      const cost = costs.get(o.id)!;
      const manualOf = (kind: JobCostKind) => cost.manual.filter((m) => m.kind === kind).reduce((sum, m) => sum + m.amountCents, 0);
      const enteredOf = (kind: JobCostKind) => cost.manual.some((m) => m.kind === kind);
      return {
        orderId: o.id,
        orderNo: o.orderNo,
        stage: o.stage,
        sideState: o.sideState,
        customerName: fullName(o.customer),
        address: formatAddress(o.property),
        installDate: o.opsJob?.installDate ?? null,
        jobDoneAt: o.jobDoneAt,
        closedAt: o.sideState === 'CANCELLED' ? o.cancelledAt : o.completedAt,
        goodsCents: cost.goods.reduce((sum, g) => sum + (g.amountCents ?? 0), 0),
        freightCents: cost.freight.reduce((sum, f) => sum + f.amountCents, 0),
        manualCents: { DELIVERY: manualOf('DELIVERY'), INSTALLATION: manualOf('INSTALLATION'), OTHER: manualOf('OTHER') },
        entered: { DELIVERY: enteredOf('DELIVERY'), INSTALLATION: enteredOf('INSTALLATION'), OTHER: enteredOf('OTHER') },
        totalCents: cost.totalCents,
        warnings: cost.warnings,
      };
    }),
  };
}

/**
 * Fixes the price of each item on the job at what the catalogue says today. Called when the final
 * payment is confirmed. An item without a price keeps following the catalogue, so that the price
 * can still be entered. What a purchase order says one costs is on the order and counts before it.
 */
export async function fixJobPrices(tx: Tx, orderId: string): Promise<void> {
  const lines = await tx.jobEquipment.findMany({ where: { orderId, kind: 'GOODS', equipmentId: { not: null }, unitPriceCents: null }, select: { id: true, equipment: { select: { priceCents: true } } } });
  for (const l of lines) if (l.equipment?.priceCents !== null && l.equipment?.priceCents !== undefined) await tx.jobEquipment.update({ where: { id: l.id }, data: { unitPriceCents: l.equipment.priceCents } });
}

export interface JobCostEntry {
  kind: string;
  amountCents: number | null;
  note?: string;
}

function cleanCost(input: JobCostEntry): { kind: JobCostKind; amountCents: number; note: string } {
  const errors = new FieldErrors();
  if (!(JOB_COST_KINDS as readonly string[]).includes(input.kind)) errors.add('kind', 'Choose what the cost is for.');
  if (input.amountCents === null || !Number.isInteger(input.amountCents) || input.amountCents < 0 || input.amountCents > 100_000_000) errors.add('amount', 'Enter the amount without GST.');
  const note = (input.note ?? '').replace(/\s+/g, ' ').trim();
  if (note.length > 300) errors.add('note', 'Use at most 300 characters.');
  errors.throwIfAny();
  return { kind: input.kind as JobCostKind, amountCents: input.amountCents!, note };
}

/** The order the cost belongs to, locked: one operations has accepted at some point. */
async function lockJobOrder(tx: Tx, orderId: string) {
  await lockOrder(tx, orderId);
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, orderNo: true, customerId: true, opsJob: { select: { orderId: true } } } });
  if (!order?.opsJob) throw new NotFoundError('Order not found.');
  return order;
}

const costWords = (c: { kind: JobCostKind; amountCents: number; note: string }): string => `${JOB_COST_KIND_LABEL[c.kind]}: ${formatCents(c.amountCents)} ex GST${c.note ? ` (${c.note})` : ''}`;

/** Finance enters a cost of the job that is not goods: the delivery to the customer, the installation, anything else. Late bills are entered the same way. */
export async function addJobCost(ctx: Ctx, input: JobCostEntry & { orderId: string }): Promise<{ id: string }> {
  const actor = requireFinance(ctx);
  const data = cleanCost(input);
  return inTx(ctx.db, async (tx) => {
    const order = await lockJobOrder(tx, input.orderId);
    const id = newId('jco');
    await tx.jobCost.create({ data: { id, orderId: order.id, ...data, createdAt: nowOf(ctx), createdById: actor.id } });
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Cost entered', body: costWords(data), opsSide: true });
    await audit(tx, ctx, { action: 'ops.cost_add', entityType: 'JobCost', entityId: id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: cost entered: ${costWords(data)}`, after: data });
    return { id };
  });
}

export async function updateJobCost(ctx: Ctx, input: JobCostEntry & { costId: string }): Promise<void> {
  requireFinance(ctx);
  const data = cleanCost(input);
  const found = await ctx.db.jobCost.findUnique({ where: { id: input.costId }, select: { orderId: true } });
  if (!found) throw new NotFoundError('This cost is no longer there.');
  await inTx(ctx.db, async (tx) => {
    const order = await lockJobOrder(tx, found.orderId);
    const current = await tx.jobCost.findUnique({ where: { id: input.costId } });
    if (!current) throw new NotFoundError('This cost is no longer there.');
    const before = { kind: current.kind as JobCostKind, amountCents: current.amountCents, note: current.note };
    if (JSON.stringify(before) === JSON.stringify(data)) return;
    await tx.jobCost.update({ where: { id: current.id }, data });
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Cost changed', body: `${costWords(before)}\nNow: ${costWords(data)}`, opsSide: true });
    await audit(tx, ctx, { action: 'ops.cost_change', entityType: 'JobCost', entityId: current.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: cost changed: ${costWords(data)}`, before, after: data });
  });
}

export async function removeJobCost(ctx: Ctx, input: { costId: string }): Promise<void> {
  requireFinance(ctx);
  const found = await ctx.db.jobCost.findUnique({ where: { id: input.costId }, select: { orderId: true } });
  if (!found) return;
  await inTx(ctx.db, async (tx) => {
    const order = await lockJobOrder(tx, found.orderId);
    const current = await tx.jobCost.findUnique({ where: { id: input.costId } });
    if (!current) return;
    const before = { kind: current.kind as JobCostKind, amountCents: current.amountCents, note: current.note };
    await tx.jobCost.delete({ where: { id: current.id } });
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Cost removed', body: costWords(before), opsSide: true });
    await audit(tx, ctx, { action: 'ops.cost_remove', entityType: 'JobCost', entityId: current.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: cost removed: ${costWords(before)}`, before });
  });
}

export type { ManualCost };
