// What a job costs us. Worked out when it is looked at, from the catalogue's prices and weights,
// the purchase orders and the costs operations enters by hand; only the price of each item is
// fixed, when the final payment is confirmed. Operations and the managers see it; sales never does.
import type { DbOrTx, Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import { JOB_COST_KINDS, JOB_COST_KIND_LABEL, can, formatCents, jobCost, seesOperations, stockFreightOf, todayDateOnly, type ArrivedFreightOrder, type JobClosed, type JobCostBreakdown, type JobCostKind, type ManualCost } from '../domain';
import { FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { lockOrder } from './orders';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations enters the costs of a job.');
  return ctx.actor;
}

export interface JobCostView extends JobCostBreakdown {
  /** When the prices were fixed: the final payment. Null while they follow the catalogue. */
  pricesFixedAt: Date | null;
}

const FREIGHT_LINE = { orderId: true, equipmentId: true, quantity: true, arrivedOn: true, stockSince: true, equipment: { select: { name: true, weightGrams: true } } } as const;

/** Works out what a job costs. Null for an order operations has never accepted. */
export async function loadJobCost(db: DbOrTx, orderId: string): Promise<JobCostView | null> {
  const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true, sideState: true, cancelledAt: true, jobDoneAt: true, completedAt: true, opsJob: { select: { orderId: true } } } });
  if (!order?.opsJob) return null;
  const cancelled = order.sideState === 'CANCELLED';
  const lines = await db.jobEquipment.findMany({
    where: { orderId, kind: 'GOODS' },
    select: { equipmentId: true, text: true, quantity: true, fromStock: true, otherSupply: true, unitPriceCents: true, equipment: { select: { name: true, priceCents: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const mine = await db.purchaseOrderLine.findMany({ where: { orderId }, select: { purchaseOrderId: true, equipmentId: true, quantity: true, arrivedOn: true, arrivedPlace: true } });
  // What left a warehouse for the job, per item: written off, and sent to its site or used.
  const gone = await db.stockMovement.groupBy({ by: ['equipmentId', 'reason'], where: { orderId, reason: { in: ['SENT', 'USED', 'LOST'] } }, _sum: { quantity: true } });
  const out = (equipmentId: string | null, reasons: string[]) => gone.filter((g) => g.equipmentId === equipmentId && reasons.includes(g.reason)).reduce((sum, g) => sum - (g._sum.quantity ?? 0), 0);
  const onSite = (equipmentId: string | null) => mine.filter((l) => l.equipmentId === equipmentId && l.arrivedOn && l.arrivedPlace === 'SITE').reduce((sum, l) => sum + l.quantity, 0);
  const ordered = (equipmentId: string | null) => mine.filter((l) => l.equipmentId === equipmentId).reduce((sum, l) => sum + l.quantity, 0);
  // The items whose units carry the freight of their stock orders: those taken from stock, and
  // for a cancelled order, those that had left a warehouse for it.
  const fromStock = lines.filter((l) => l.equipmentId && (cancelled ? out(l.equipmentId, ['SENT', 'USED', 'LOST']) > 0 : l.fromStock > 0)).map((l) => l.equipmentId!);
  const stockLines = fromStock.length === 0 ? [] : await db.purchaseOrderLine.findMany({ where: { equipmentId: { in: fromStock }, orderId: null, arrivedOn: { not: null } }, select: { purchaseOrderId: true } });
  const poIds = [...new Set([...mine, ...stockLines].map((l) => l.purchaseOrderId))];
  const orders = poIds.length === 0 ? [] : await db.purchaseOrder.findMany({ where: { id: { in: poIds } }, select: { id: true, poNumber: true, orderedOn: true, freightCents: true, lines: { select: FREIGHT_LINE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } });
  const asFreight = (po: (typeof orders)[number]): ArrivedFreightOrder => ({
    poNumber: po.poNumber,
    orderedOn: po.orderedOn,
    freightCents: po.freightCents,
    lines: po.lines.map((l) => ({ orderId: l.orderId, equipmentId: l.equipmentId, equipment: l.equipment.name, quantity: l.quantity, weightGrams: l.equipment.weightGrams, arrivedOn: l.arrivedOn, stockSince: l.stockSince })),
  });
  const mineIds = new Set(mine.map((l) => l.purchaseOrderId));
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
  const manual = await db.jobCost.findMany({ where: { orderId }, select: { id: true, kind: true, amountCents: true, note: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const breakdown = jobCost({
    orderId,
    goods: lines.map((l) => ({
      name: l.equipment?.name ?? l.text,
      equipmentId: l.equipmentId,
      quantity: l.quantity,
      fromStock: l.fromStock,
      otherSupply: l.otherSupply,
      ordered: l.equipmentId ? ordered(l.equipmentId) : 0,
      writtenOff: l.equipmentId ? out(l.equipmentId, ['LOST']) : 0,
      onSite: l.equipmentId ? onSite(l.equipmentId) : 0,
      sentOrUsed: l.equipmentId ? out(l.equipmentId, ['SENT', 'USED']) : 0,
      priceCents: l.unitPriceCents ?? l.equipment?.priceCents ?? null,
      priceFixed: l.unitPriceCents !== null,
    })),
    purchaseOrders: orders.filter((po) => mineIds.has(po.id)).map(asFreight),
    stockFreight: stockFreightOf(orders.map(asFreight), until),
    manual: manual.map((m) => ({ ...m, kind: m.kind as JobCostKind })),
    done: !!order.jobDoneAt,
    cancelled,
  });
  return { ...breakdown, pricesFixedAt: order.completedAt };
}

/** What a job costs, for operations and the managers. */
export async function getJobCost(ctx: Ctx, orderId: string): Promise<JobCostView | null> {
  if (ctx.actor.kind !== 'user' || !seesOperations(ctx.actor)) throw new ForbiddenError();
  return loadJobCost(ctx.db, orderId);
}

/**
 * Fixes the price of each item on the job at what the catalogue says today. Called when the final
 * payment is confirmed. An item without a price keeps following the catalogue, so that the price
 * can still be entered.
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

/** Operations enters a cost of the job that is not goods: the delivery to the customer, the installation, anything else. Late bills are entered the same way. */
export async function addJobCost(ctx: Ctx, input: JobCostEntry & { orderId: string }): Promise<{ id: string }> {
  const actor = requireOps(ctx);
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
  requireOps(ctx);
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
  requireOps(ctx);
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
