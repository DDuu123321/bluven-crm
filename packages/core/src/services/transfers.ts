// Goods brought over from one of our warehouses to another, or straight to a customer. A job whose
// own warehouse does not have enough gets the rest from where there is some, instead of a purchase
// order for what stands on another shelf. From the moment a transfer is entered its goods are off
// the shelf they leave. Once they have arrived they are at the other warehouse, held for the job
// they were brought for or free, or they are with the customer. Operations' side only.
import type { DbOrTx, Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import { can, formatDateOnly, fullName, stockKey, supplyDetail, todayDateOnly } from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { lockItems, lockJobs, noteOnJobs, times, transferWords } from './joblist';
import { lockForOperations } from './operations';
import { giveBackKeptStock, jobsKeptFor, keepStockForJobs } from './stockkeep';
import { isOpenJob, jobLines, jobSupplies, loadStockBalances, supplyStates } from './supply';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations keeps the stock.');
  return ctx.actor;
}

const today = (ctx: Ctx): Date => todayDateOnly(nowOf(ctx), getConfig().timeZone);

export interface StockTransferInput {
  equipmentId: string;
  fromWarehouseId: string;
  /** Where they go: the id of a warehouse, or "SITE" for the customer of the job. */
  to: string;
  quantity: number;
  /** The job they are brought over for. Null: for stock at the other warehouse. */
  orderId: string | null;
  /** The day they are to be there. Null: not known. */
  expectedOn: Date | null;
  note?: string;
}

const WITH_NAMES = { equipment: { select: { name: true } }, fromWarehouse: { select: { name: true, isActive: true } }, toWarehouse: { select: { name: true, isActive: true } } } as const;

/** Where goods that are brought over come in, for the timeline. */
const placeWords = (t: { toWarehouse: { name: string } | null }): string => (t.toWarehouse ? `at ${t.toWarehouse.name}` : 'at the customer’s');

/**
 * Sends goods on their way from one warehouse to another, or to the customer. They have to be free
 * on the shelf they leave. For a job that is being arranged, no more than it still has to order:
 * from now on they count for it like goods on a purchase order.
 */
export async function startTransfer(ctx: Ctx, input: StockTransferInput): Promise<{ id: string }> {
  const actor = requireOps(ctx);
  const errors = new FieldErrors();
  const note = (input.note ?? '').replace(/\s+/g, ' ').trim();
  const site = input.to === 'SITE';
  if (!input.equipmentId) errors.add('equipmentId', 'Choose the equipment.');
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 9999) errors.add('quantity', 'Enter how many, as a whole number from 1.');
  if (!input.fromWarehouseId) errors.add('from', 'Choose the warehouse they come from.');
  if (!input.to) errors.add('to', 'Choose where they go.');
  else if (site && !input.orderId) errors.add('to', 'Goods for stock go to a warehouse.');
  else if (input.to === input.fromWarehouseId) errors.add('to', 'They are there already. Choose another place.');
  if (input.expectedOn && input.expectedOn.getTime() < today(ctx).getTime()) errors.add('expectedOn', 'This day is past.');
  if (note.length > 500) errors.add('note', 'Use at most 500 characters.');
  errors.throwIfAny();
  return inTx(ctx.db, async (tx) => {
    const order = input.orderId ? await lockForOperations(tx, input.orderId, ['IN_PROGRESS']) : null;
    await lockItems(tx, [input.equipmentId]);
    const equipment = await tx.equipment.findUnique({ where: { id: input.equipmentId }, select: { name: true } });
    if (!equipment) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: 'Choose the equipment from the catalogue.' });
    const warehouses = await tx.warehouse.findMany({ where: { id: { in: [input.fromWarehouseId, input.to] }, isActive: true }, select: { id: true, name: true } });
    const from = warehouses.find((w) => w.id === input.fromWarehouseId);
    const to = site ? null : warehouses.find((w) => w.id === input.to);
    if (!from) throw new ValidationError('Please correct the highlighted fields.', { from: 'Choose a warehouse from the list.' });
    if (to === undefined) throw new ValidationError('Please correct the highlighted fields.', { to: 'Choose a warehouse, or the customer.' });
    if (order) {
      const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { listCheckDue: true } });
      if (job.listCheckDue) throw new ConflictError(`${order.orderNo}: check its list against the quote before bringing goods over for it.`);
      const line = ((await jobLines(tx, [order.id])).get(order.id) ?? []).find((l) => l.equipmentId === input.equipmentId);
      if (!line) throw new ConflictError(`${order.orderNo} does not have this on its list.`);
      if (input.quantity > line.missing) throw new ValidationError('Please correct the highlighted fields.', { quantity: line.missing <= 0 ? 'Nothing of it is missing for this job.' : `The job needs only ${line.missing} more.` });
    }
    const free = (await loadStockBalances(tx, { equipmentIds: [input.equipmentId], warehouseId: from.id })).get(stockKey(input.equipmentId, from.id))?.free ?? 0;
    if (input.quantity > free) throw new ValidationError('Please correct the highlighted fields.', { quantity: free <= 0 ? `None are free at ${from.name}.` : `Only ${free} are free at ${from.name}.` });
    const before = await supplyStates(tx, order ? [order.id] : []);
    const id = newId('trf');
    const sentOn = today(ctx);
    await tx.stockTransfer.create({ data: { id, equipmentId: input.equipmentId, quantity: input.quantity, orderId: order?.id ?? null, fromWarehouseId: from.id, toWarehouseId: to?.id ?? null, sentOn, expectedOn: input.expectedOn, note, createdAt: nowOf(ctx), createdById: actor.id } });
    const words = transferWords({ quantity: input.quantity, equipment, fromWarehouse: from, toWarehouse: to });
    if (order) {
      const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
      await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Goods brought over from another warehouse', body: [`On their way: ${words}`, input.expectedOn ? `Expected on ${formatDateOnly(input.expectedOn)}` : '', `Goods: ${supplyDetail(supply)}`].filter(Boolean).join('\n') }], before);
    }
    await audit(tx, ctx, { action: 'stock.transfer', entityType: 'StockTransfer', entityId: id, orderId: order?.id, customerId: order?.customerId, summary: `${order ? `${order.orderNo}: ` : ''}goods sent on their way: ${words}`, after: { equipment: equipment.name, quantity: input.quantity, from: from.name, to: to?.name ?? 'the customer', orderNo: order?.orderNo ?? null, expectedOn: input.expectedOn, note } });
    return { id };
  });
}

/** Locks the job a transfer is for, those of `also`, and its item, in the one order, and reads the transfer again. */
async function lockTransfer(tx: Tx, transferId: string, also: (t: { equipmentId: string; orderId: string | null; toWarehouseId: string | null }) => Promise<string[]> = async () => []) {
  const found = await tx.stockTransfer.findUnique({ where: { id: transferId }, select: { equipmentId: true, orderId: true, toWarehouseId: true } });
  if (!found) throw new NotFoundError('This transfer is no longer there.');
  const locked = new Set(await lockJobs(tx, [found.orderId, ...(await also(found))]));
  await lockItems(tx, [found.equipmentId]);
  const transfer = await tx.stockTransfer.findUnique({ where: { id: transferId }, include: { ...WITH_NAMES, order: { select: { orderNo: true, sideState: true, jobDoneAt: true, opsJob: { select: { orderId: true } } } } } });
  if (!transfer) throw new NotFoundError('This transfer is no longer there.');
  return { transfer, locked };
}

/** Notes what happened to goods that are brought over on the job they are for. */
async function noteTransfer(tx: Tx, ctx: Ctx, orderId: string | null, before: Awaited<ReturnType<typeof supplyStates>>, summary: string, said: string): Promise<void> {
  if (!orderId) return;
  const supply = (await jobSupplies(tx, [orderId])).get(orderId)!.supply;
  await noteOnJobs(tx, ctx, [{ orderId, summary, body: `${said}\nGoods: ${supplyDetail(supply)}` }], before);
}

/**
 * The goods have arrived where they were going. At a warehouse they are held for the job they were
 * brought for; without one they are free there, and kept for the jobs that wait for them.
 */
export async function markTransferArrived(ctx: Ctx, input: { transferId: string; arrivedOn: Date | null }): Promise<void> {
  const actor = requireOps(ctx);
  const { arrivedOn } = input;
  if (!arrivedOn) throw new ValidationError('Please correct the highlighted fields.', { arrivedOn: 'Enter the day the goods arrived.' });
  if (arrivedOn.getTime() > today(ctx).getTime()) throw new ValidationError('Please correct the highlighted fields.', { arrivedOn: 'This day is still to come.' });
  const forStock = await inTx(ctx.db, async (tx) => {
    const { transfer: t } = await lockTransfer(tx, input.transferId);
    if (t.arrivedOn) throw new ConflictError('These are already marked as arrived.');
    if (arrivedOn.getTime() < t.sentOn.getTime()) throw new ValidationError('Please correct the highlighted fields.', { arrivedOn: `They left on ${formatDateOnly(t.sentOn)}. They cannot have arrived before that.` });
    if (t.toWarehouse && !t.toWarehouse.isActive) throw new ConflictError(`${t.toWarehouse.name} is no longer in use. Switch it on again first.`);
    const before = await supplyStates(tx, t.orderId ? [t.orderId] : []);
    await tx.stockTransfer.update({ where: { id: t.id }, data: { arrivedOn, arrivedMarkedById: actor.id } });
    await noteTransfer(tx, ctx, t.orderId, before, 'Goods arrived', `Brought over from ${t.fromWarehouse.name}, arrived ${placeWords(t)} on ${formatDateOnly(arrivedOn)}: ${times(t.quantity, t.equipment.name)}`);
    await audit(tx, ctx, { action: 'stock.transfer_arrived', entityType: 'StockTransfer', entityId: t.id, orderId: t.orderId, summary: `${t.order ? `${t.order.orderNo}: ` : ''}goods brought over arrived: ${transferWords(t)}`, after: { arrivedOn } });
    return t.orderId ? null : t.equipmentId;
  });
  await keepStockForJobs(ctx, [forStock]);
}

/**
 * The goods have not arrived after all: they are on their way again. What came in at a warehouse
 * goes off its shelf, so it has to be there still. What the CRM kept of it for jobs by itself
 * comes back first, and those jobs are told; what a person took for a job stays.
 */
export async function undoTransferArrival(ctx: Ctx, input: { transferId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { transfer: t, locked } = await lockTransfer(tx, input.transferId, async (f) => (!f.orderId && f.toWarehouseId ? jobsKeptFor(tx, [f.equipmentId], f.toWarehouseId) : []));
    if (!t.arrivedOn) return;
    if (t.order && !isOpenJob(t.order)) throw new ConflictError(`${t.order.orderNo} is ${t.order.sideState === 'CANCELLED' ? 'cancelled' : 'done'}: what was brought over for it has been used, or is free stock by now.`);
    if (t.toWarehouseId) {
      const warehouseId = t.toWarehouseId;
      const balance = async () => (await loadStockBalances(tx, { equipmentIds: [t.equipmentId], warehouseId })).get(stockKey(t.equipmentId, warehouseId));
      let b = await balance();
      if (!t.orderId && (b?.free ?? 0) < t.quantity) {
        const back = await giveBackKeptStock(tx, ctx, { equipmentId: t.equipmentId, warehouseId, short: t.quantity - (b?.free ?? 0), why: 'Goods from another warehouse that were marked as arrived had not arrived after all.' }, locked);
        if (back > 0) b = await balance();
      }
      const there = t.orderId ? (b?.heldBy.get(t.orderId) ?? 0) : (b?.free ?? 0);
      if (there < t.quantity) throw new ConflictError(t.orderId ? `Some of these have already left ${t.toWarehouse!.name} for the job, so they cannot be taken off its shelf.` : `Only ${Math.max(0, there)} of these are free at ${t.toWarehouse!.name}: the rest has been taken for jobs since.`);
    }
    const before = await supplyStates(tx, t.orderId ? [t.orderId] : []);
    await tx.stockTransfer.update({ where: { id: t.id }, data: { arrivedOn: null, arrivedMarkedById: null } });
    await noteTransfer(tx, ctx, t.orderId, before, 'Operations updated the job', `Not arrived after all: ${transferWords(t)}`);
    await audit(tx, ctx, { action: 'stock.transfer_arrival_undone', entityType: 'StockTransfer', entityId: t.id, orderId: t.orderId, summary: `${t.order ? `${t.order.orderNo}: ` : ''}goods brought over not arrived after all: ${transferWords(t)}`, before: { arrivedOn: t.arrivedOn }, after: { arrivedOn: null } });
  });
}

/** Changes the day goods that are on their way are expected on. */
export async function setTransferDay(ctx: Ctx, input: { transferId: string; expectedOn: Date | null }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { transfer: t } = await lockTransfer(tx, input.transferId);
    if (t.arrivedOn) throw new ConflictError('These are already marked as arrived.');
    if (input.expectedOn && input.expectedOn.getTime() < t.sentOn.getTime()) throw new ValidationError('Please correct the highlighted fields.', { expectedOn: 'They cannot be expected before they left.' });
    if ((t.expectedOn?.getTime() ?? null) === (input.expectedOn?.getTime() ?? null)) return;
    await tx.stockTransfer.update({ where: { id: t.id }, data: { expectedOn: input.expectedOn } });
    await audit(tx, ctx, { action: 'stock.transfer_update', entityType: 'StockTransfer', entityId: t.id, orderId: t.orderId, summary: `${t.order ? `${t.order.orderNo}: ` : ''}new day for goods brought over: ${transferWords(t)}`, before: { expectedOn: t.expectedOn }, after: { expectedOn: input.expectedOn } });
  });
}

/**
 * The goods never left, or came back: the entry is taken out, and they are on the shelf they were
 * taken from again, free. The job they were for waits for them again, and what is free is kept for
 * the jobs that wait.
 */
export async function cancelTransfer(ctx: Ctx, input: { transferId: string }): Promise<void> {
  requireOps(ctx);
  const item = await inTx(ctx.db, async (tx) => {
    const { transfer: t } = await lockTransfer(tx, input.transferId);
    if (t.arrivedOn) throw new ConflictError('These have arrived. Mark them as not arrived first.');
    if (!t.fromWarehouse.isActive) throw new ConflictError(`${t.fromWarehouse.name} is no longer in use. Switch it on again first.`);
    const before = await supplyStates(tx, t.orderId ? [t.orderId] : []);
    await tx.stockTransfer.delete({ where: { id: t.id } });
    await noteTransfer(tx, ctx, t.orderId, before, 'Operations updated the job', `Not brought over after all, back at ${t.fromWarehouse.name}: ${times(t.quantity, t.equipment.name)}`);
    await audit(tx, ctx, { action: 'stock.transfer_cancel', entityType: 'StockTransfer', entityId: t.id, orderId: t.orderId, summary: `${t.order ? `${t.order.orderNo}: ` : ''}goods not brought over after all: ${transferWords(t)}`, before: { equipment: t.equipment.name, quantity: t.quantity, from: t.fromWarehouse.name, to: t.toWarehouse?.name ?? 'the customer', expectedOn: t.expectedOn } });
    return t.equipmentId;
  });
  await keepStockForJobs(ctx, [item]);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface TransferRow {
  id: string;
  equipment: string;
  quantity: number;
  from: { id: string; name: string };
  /** Null: to the customer. */
  to: { id: string; name: string } | null;
  /** The job they are brought over for. Null: for stock. */
  job: { orderId: string; orderNo: string; customerName: string } | null;
  sentOn: Date;
  expectedOn: Date | null;
  arrivedOn: Date | null;
  /** On their way, and the day they were expected on has passed. */
  late: boolean;
  note: string;
  /** They have arrived and can be marked as not arrived after all. */
  canUndo: boolean;
}

/** Goods brought over: everything on its way, the day it is expected first, then the latest that arrived. With `warehouseId`, only from or to that warehouse. */
export async function transferRows(ctx: Ctx, filter: { warehouseId?: string; openOnly?: boolean } = {}): Promise<TransferRow[]> {
  const where = filter.warehouseId ? { OR: [{ fromWarehouseId: filter.warehouseId }, { toWarehouseId: filter.warehouseId }] } : {};
  const include = { equipment: { select: { name: true } }, fromWarehouse: { select: { id: true, name: true } }, toWarehouse: { select: { id: true, name: true } }, order: { select: { id: true, orderNo: true, sideState: true, jobDoneAt: true, opsJob: { select: { orderId: true } }, customer: { select: { firstName: true, lastName: true } } } } } as const;
  const open = await ctx.db.stockTransfer.findMany({ where: { ...where, arrivedOn: null }, include, orderBy: [{ expectedOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }], take: 200 });
  const done = filter.openOnly ? [] : await ctx.db.stockTransfer.findMany({ where: { ...where, arrivedOn: { not: null } }, include, orderBy: [{ arrivedOn: 'desc' }, { id: 'desc' }], take: 30 });
  const day = today(ctx).getTime();
  return [...open, ...done].map((t) => ({
    id: t.id,
    equipment: t.equipment.name,
    quantity: t.quantity,
    from: t.fromWarehouse,
    to: t.toWarehouse,
    job: t.order ? { orderId: t.order.id, orderNo: t.order.orderNo, customerName: fullName(t.order.customer) } : null,
    sentOn: t.sentOn,
    expectedOn: t.expectedOn,
    arrivedOn: t.arrivedOn,
    late: !t.arrivedOn && !!t.expectedOn && t.expectedOn.getTime() < day,
    note: t.note,
    canUndo: !!t.arrivedOn && (!t.order || isOpenJob(t.order)),
  }));
}

/** What is on its way from one of our warehouses, for the stock page. */
export async function listTransfers(ctx: Ctx): Promise<TransferRow[]> {
  requireOps(ctx);
  return transferRows(ctx, { openOnly: true });
}

/** Where units of an item stand free that a job could get from: a warehouse in use, and how many. */
export interface FreeAt {
  warehouseId: string;
  warehouse: string;
  free: number;
}

/** What is free of each of the given items, by warehouse in use, the one with the most first. */
export async function freeStockOf(db: DbOrTx, equipmentIds: readonly string[]): Promise<Map<string, FreeAt[]>> {
  const out = new Map<string, FreeAt[]>();
  const ids = [...new Set(equipmentIds)];
  if (ids.length === 0) return out;
  const balances = [...(await loadStockBalances(db, { equipmentIds: ids })).values()].filter((b) => b.free > 0);
  if (balances.length === 0) return out;
  const names = new Map((await db.warehouse.findMany({ where: { isActive: true }, select: { id: true, name: true } })).map((w) => [w.id, w.name]));
  for (const b of balances) {
    const warehouse = names.get(b.warehouseId);
    if (!warehouse) continue;
    out.set(b.equipmentId, [...(out.get(b.equipmentId) ?? []), { warehouseId: b.warehouseId, warehouse, free: b.free }]);
  }
  for (const list of out.values()) list.sort((a, b) => b.free - a.free || a.warehouse.localeCompare(b.warehouse));
  return out;
}
