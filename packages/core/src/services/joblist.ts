// What a job's list, the purchase orders and the stock share: the locks, taken in one order so
// that two changes at once cannot wait for each other; the notes on a job's timeline; and what
// happens to the goods a job holds at a warehouse when it is marked done or cancelled.
//
// Lock order, everywhere: a purchase order, then the jobs (by id), then the catalogue entries whose
// stock changes (by id).
import type { Tx } from '@bluven/db';
import { nowOf, actorId, type Ctx } from '../context';
import { getConfig } from '../config';
import { supplyState, todayDateOnly, usedAtJobDone, type SourceRef, type SupplyState } from '../domain';
import { addActivity } from './activity';
import { KEPT_SELECT, changeKept, keptOfRows, noLongerWaits, placeOfKept } from './kept';
import { book } from './ledger';
import { notifyRoles } from './notify';
import { lockOrder } from './orders';
import { jobLines, jobSupplies, loadStockBalances } from './supply';

export const times = (quantity: number, name: string): string => `${quantity} × ${name}`;

/** The jobs a change touches, locked in one order. */
export async function lockJobs(tx: Tx, orderIds: Iterable<string | null>): Promise<string[]> {
  const ids = [...new Set([...orderIds].filter((id): id is string => !!id))].sort();
  for (const id of ids) await lockOrder(tx, id);
  return ids;
}

/**
 * Locks the catalogue entries whose stock is about to change or be checked, always after the
 * jobs. FOR NO KEY UPDATE: rows that refer to the entry can still be written meanwhile.
 */
export async function lockItems(tx: Tx, equipmentIds: Iterable<string | null>): Promise<void> {
  const ids = [...new Set([...equipmentIds].filter((id): id is string => !!id))].sort();
  for (const id of ids) await tx.$queryRaw`SELECT "id" FROM "Equipment" WHERE "id" = ${id} FOR NO KEY UPDATE`;
}

export interface JobNote {
  orderId: string;
  /** The heading on the timeline. */
  summary: string;
  body: string;
  /** Goods the job waited for came in with this step. Where nothing is said, it goes by what was ordered for the job. */
  cameIn?: boolean;
}

/**
 * Writes on each job's timeline what happened to what it needs, on operations' side. A job that
 * can be booked from this moment says so, and operations is told: the electrician and the customer
 * have been waiting for exactly that.
 */
export async function noteOnJobs(tx: Tx, ctx: Ctx, notes: JobNote[], before: Map<string, SupplyState>): Promise<void> {
  if (notes.length === 0) return;
  const after = await jobSupplies(tx, notes.map((n) => n.orderId));
  for (const note of notes) {
    const order = await tx.order.findUnique({ where: { id: note.orderId }, select: { id: true, orderNo: true, customerId: true, stage: true, sideState: true, opsJob: { select: { supplyTracked: true } } } });
    if (!order) continue;
    const supply = after.get(order.id)?.supply;
    const ready = !!supply && !!order.opsJob?.supplyTracked && order.stage === 'IN_PROGRESS' && order.sideState === 'NONE' && supplyState(supply) === 'ARRIVED' && before.get(order.id) !== 'ARRIVED';
    // Whether goods came in for the job, or it never had anything to wait for.
    const goodsCame = note.cameIn || (!!supply && supply.needs.some((n) => n.ordered > 0));
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'HANDOFF',
      summary: note.summary,
      body: ready ? `${note.body}\n${goodsCame ? 'The goods this job needs are here' : 'Nothing has to come in for this job'}: the electrician and the customer can be booked.` : note.body,
      payload: { items: ['purchase'] },
      opsSide: true,
    });
    if (ready) {
      await notifyRoles(tx, ctx, ['OPS'], {
        type: 'ops.goods_arrived',
        title: goodsCame ? `${order.orderNo}: the goods are here` : `${order.orderNo}: ready to book`,
        body: goodsCame ? 'The goods this job needs have arrived. The electrician and the customer can be booked.' : 'The list is checked and nothing has to come in. The electrician and the customer can be booked.',
        href: `/ops/orders/${order.id}#job`,
        orderId: order.id,
        inAppOnly: true,
        // What comes next is as much for the person who did this as for their colleagues.
        includeActor: true,
      });
    }
  }
}

/**
 * Moves purchase order lines of a job to stock: all its lines of one item, or the lines given.
 * What came in at a warehouse and what is still on its way become stock at the moment `at`, kept
 * on each line (`stockSince`): now, or, when the job is being done or cancelled, the moment written
 * on it as such, so that its own lines carry exactly that moment. Their freight counts in the
 * stock's for a job done strictly after that moment and for an order cancelled at that moment or
 * after it: a job closed before it keeps the figure it had, even when this happens later the same
 * day. So the lines an order sends to stock as it is cancelled are in its own figure, as the units
 * that left a warehouse for it were its goods; those a job sends to stock as it is done are not,
 * as they had not come in for it. The moment stays when a line is marked as not arrived and then
 * as arrived again, whatever day it is given. What came in on the job's site is the job's, and
 * stays as it is. Run with the job locked. Returns how many lines were moved.
 */
export async function movePurchaseLinesToStock(tx: Tx, ctx: Ctx, orderId: string, which: { equipmentId: string } | { lineIds: readonly string[] }, at: Date = nowOf(ctx)): Promise<number> {
  const lines = { orderId, ...('lineIds' in which ? { id: { in: [...which.lineIds] } } : { equipmentId: which.equipmentId }) };
  const moved = await tx.purchaseOrderLine.updateMany({ where: { ...lines, OR: [{ arrivedPlace: 'WAREHOUSE' }, { arrivedOn: null }] }, data: { orderId: null, stockSince: at } });
  return moved.count;
}

/** Goods that were being brought over for a job from another warehouse, as they stood before a step sent them elsewhere. */
export interface MovedTransfer {
  id: string;
  /** Where they were going. Null: to the customer. */
  toWarehouseId: string | null;
  arrived: boolean;
  /** What to say of them, such as "1 × Panel from South to West". */
  words: string;
}

const TRANSFER_SELECT = { id: true, equipmentId: true, quantity: true, arrivedOn: true, fromWarehouseId: true, toWarehouseId: true, equipment: { select: { name: true } }, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } } } as const;

/** What is said of goods that are brought over, such as "1 × Panel from South to West". */
export const transferWords = (t: { quantity: number; equipment: { name: string }; fromWarehouse: { name: string }; toWarehouse: { name: string } | null }): string =>
  `${times(t.quantity, t.equipment.name)} from ${t.fromWarehouse.name} to ${t.toWarehouse?.name ?? 'the customer'}`;

/**
 * Goods brought over for a job from another warehouse that the job no longer wants: those of one
 * item, or all of them. What is on its way to a warehouse, or has arrived at one, is stock from
 * now on. What is on its way to the customer turns round: it goes back to the warehouse it left.
 * What has arrived at the customer's is the job's, and stays as it is. Run with the job locked.
 * Returns what was moved, as it stood before.
 */
export async function moveTransfersToStock(tx: Tx, orderId: string, equipmentId?: string): Promise<MovedTransfer[]> {
  const rows = await tx.stockTransfer.findMany({ where: { orderId, ...(equipmentId ? { equipmentId } : {}), OR: [{ toWarehouseId: { not: null } }, { arrivedOn: null }] }, select: TRANSFER_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  for (const t of rows) await tx.stockTransfer.update({ where: { id: t.id }, data: { orderId: null, ...(t.toWarehouseId ? {} : { toWarehouseId: t.fromWarehouseId }) } });
  return rows.map((t) => ({ id: t.id, toWarehouseId: t.toWarehouseId, arrived: !!t.arrivedOn, words: transferWords(t) }));
}

/** What the timeline says of goods that were moved to stock while they were on their way. */
export function movedTransferWords(moved: readonly MovedTransfer[]): string[] {
  const list = (which: (t: MovedTransfer) => boolean) => moved.filter((t) => !t.arrived && which(t)).map((t) => t.words);
  const coming = list((t) => !!t.toWarehouseId);
  const turned = list((t) => !t.toWarehouseId);
  return [...(coming.length > 0 ? [`Still on its way from another warehouse, now for stock: ${coming.join(', ')}`] : []), ...(turned.length > 0 ? [`On its way to the customer, now going back: ${turned.join(', ')}`] : [])];
}

/**
 * What marking a job done, or cancelling an order, changed elsewhere. Kept on the order while the
 * step stands (`Order.undo`), so that taking the step back puts things where they were.
 */
export interface StepRecord {
  step: 'DONE' | 'CANCELLED';
  /** The purchase order lines that were for the job and became stock with the step. */
  poLines: string[];
  /** What was being brought over for the job from another warehouse, and the step sent elsewhere or took as arrived: where it was going. Null: to the customer. */
  transfers: { id: string; toWarehouseId: string | null }[];
  /** What the lines of the job's list had on the shelves of warehouses, where the step put it back. */
  stock: { lineId: string; fromStock: number; warehouseId: string }[];
  /** What was kept for the lines of goods that were still on their way for stock, and the step let go. */
  coming: (SourceRef & { lineId: string; quantity: number })[];
  /** The tasks the step closed. */
  tasks: string[];
  /** The submission the step took out of operations' inbox. */
  handoffId: string | null;
  /** The e-mails to the customer that were waiting to go out, and that the step held back. */
  notices: string[];
}

const atLeastOne = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Reads what is kept on an order as the record of the given step. Null when it holds none, or that of another step. */
export function stepRecord(value: unknown, step: StepRecord['step']): StepRecord | null {
  if (typeof value !== 'object' || value === null || (value as { step?: unknown }).step !== step) return null;
  const v = value as Record<string, unknown>;
  const stock = (Array.isArray(v.stock) ? v.stock : []).flatMap((s) => {
    const row = s as { lineId?: unknown; fromStock?: unknown; warehouseId?: unknown } | null;
    return row && typeof row.lineId === 'string' && typeof row.warehouseId === 'string' && atLeastOne(row.fromStock) ? [{ lineId: row.lineId, fromStock: row.fromStock, warehouseId: row.warehouseId }] : [];
  });
  // Not on a record from before goods could be kept while they were on their way.
  const coming = (Array.isArray(v.coming) ? v.coming : []).flatMap((c) => {
    const row = c as { lineId?: unknown; kind?: unknown; id?: unknown; quantity?: unknown } | null;
    return row && typeof row.lineId === 'string' && (row.kind === 'ORDER' || row.kind === 'TRANSFER') && typeof row.id === 'string' && atLeastOne(row.quantity) ? [{ lineId: row.lineId, kind: row.kind, id: row.id, quantity: row.quantity } as const] : [];
  });
  const transfers = (Array.isArray(v.transfers) ? v.transfers : []).flatMap((t) => {
    const row = t as { id?: unknown; toWarehouseId?: unknown } | null;
    return row && typeof row.id === 'string' ? [{ id: row.id, toWarehouseId: typeof row.toWarehouseId === 'string' ? row.toWarehouseId : null }] : [];
  });
  return { step, poLines: strings(v.poLines), transfers, stock, coming, tasks: strings(v.tasks), handoffId: typeof v.handoffId === 'string' ? v.handoffId : null, notices: strings(v.notices) };
}

/**
 * The catalogue entries a job has on its list, on purchase orders, or being brought over from
 * another warehouse. Read before the job lets its goods go (done, or cancelled): what it frees is of these, and is then kept for the jobs that
 * wait for it.
 */
export async function itemsOfJob(tx: Tx, orderId: string): Promise<string[]> {
  const listed = await tx.jobEquipment.findMany({ where: { orderId, equipmentId: { not: null } }, select: { equipmentId: true } });
  const ordered = await tx.purchaseOrderLine.findMany({ where: { orderId }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  const transferred = await tx.stockTransfer.findMany({ where: { orderId }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  return [...new Set([...listed.flatMap((l) => (l.equipmentId ? [l.equipmentId] : [])), ...ordered.map((l) => l.equipmentId), ...transferred.map((t) => t.equipmentId)])];
}

/** The warehouses' names, for the notes. */
async function warehouseNames(tx: Tx, ids: Iterable<string>): Promise<Map<string, string>> {
  const list = [...new Set(ids)];
  if (list.length === 0) return new Map();
  const rows = await tx.warehouse.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
  return new Map(rows.map((w) => [w.id, w.name]));
}

/**
 * When the installation is marked done: what the job still holds at warehouses is used, up to
 * what it needed, and the rest becomes free stock. What is still on order for it now comes in for
 * stock, from `doneAt`, the moment the job is marked done: not in the job's own stock freight, as
 * it had not come in for it. What was kept for it of goods still on their way for stock is free
 * for other jobs. Goods on their way to it from another warehouse: what goes to a warehouse is
 * stock now, and what goes to the customer is taken as arrived. Run before the job is marked done,
 * while it still holds its goods. Returns what to say on the job's timeline, and what was moved,
 * for taking the step back.
 */
export async function settleStockAtJobDone(tx: Tx, ctx: Ctx, orderId: string, doneAt: Date): Promise<{ said: string[]; released: string[]; transfers: StepRecord['transfers']; coming: StepRecord['coming'] }> {
  const lines = ((await jobLines(tx, [orderId])).get(orderId) ?? []).filter((l) => l.kind === 'GOODS' && l.equipmentId);
  const poLines = await tx.purchaseOrderLine.findMany({ where: { orderId }, select: { id: true, equipmentId: true, quantity: true, arrivedOn: true, arrivedPlace: true, equipment: { select: { name: true } }, purchaseOrder: { select: { poNumber: true } } } });
  const transfers = await tx.stockTransfer.findMany({ where: { orderId }, select: TRANSFER_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const sentRows = await tx.stockMovement.findMany({ where: { orderId, reason: 'SENT' }, select: { equipmentId: true, quantity: true } });
  const items = [...lines.map((l) => l.equipmentId), ...poLines.map((l) => l.equipmentId), ...transfers.map((t) => t.equipmentId)];
  await lockItems(tx, items);
  const said: string[] = [];
  const balances = await loadStockBalances(tx, { equipmentIds: items.filter((id): id is string => !!id) });
  const held = [...balances.values()].filter((b) => (b.heldBy.get(orderId) ?? 0) > 0);
  const names = await warehouseNames(tx, held.map((b) => b.warehouseId));
  for (const line of lines) {
    const mine = held.filter((b) => b.equipmentId === line.equipmentId);
    if (mine.length === 0) continue;
    // The warehouses the job took from come first, the one it took the most from before the rest, then the others by name.
    const took = line.kept.filter((k) => k.kind === 'SHELF').map((k) => k.id);
    const turn = (id: string) => (took.includes(id) ? took.indexOf(id) : took.length);
    const order = mine
      .map((b) => ({ warehouseId: b.warehouseId, quantity: b.heldBy.get(orderId) ?? 0 }))
      .sort((a, b) => turn(a.warehouseId) - turn(b.warehouseId) || (names.get(a.warehouseId) ?? '').localeCompare(names.get(b.warehouseId) ?? ''));
    // What goes straight to the customer from another warehouse is there by now.
    const onSite = [...poLines.filter((l) => l.arrivedOn && l.arrivedPlace === 'SITE'), ...transfers.filter((t) => !t.toWarehouseId)].filter((l) => l.equipmentId === line.equipmentId).reduce((sum, l) => sum + l.quantity, 0);
    const sent = -sentRows.filter((m) => m.equipmentId === line.equipmentId).reduce((sum, m) => sum + m.quantity, 0);
    const used = usedAtJobDone({ quantity: line.quantity, otherSupply: line.otherSupply, onSite, sent }, order);
    await book(tx, ctx, used.map((u) => ({ equipmentId: line.equipmentId!, warehouseId: u.warehouseId, orderId, reason: 'USED' as const, quantity: -u.quantity, note: 'The job was marked done.' })), doneAt);
    for (const u of used) said.push(`Used from ${names.get(u.warehouseId) ?? 'the warehouse'}: ${times(u.quantity, line.name)}`);
    for (const h of order) {
      const left = h.quantity - (used.find((u) => u.warehouseId === h.warehouseId)?.quantity ?? 0);
      if (left > 0) said.push(`Back in free stock at ${names.get(h.warehouseId) ?? 'the warehouse'}: ${times(left, line.name)}`);
    }
  }
  const waiting = poLines.filter((l) => !l.arrivedOn);
  if (waiting.length > 0) {
    await movePurchaseLinesToStock(tx, ctx, orderId, { lineIds: waiting.map((l) => l.id) }, doneAt);
    said.push(`Still on order, now for stock: ${waiting.map((l) => `PO ${l.purchaseOrder.poNumber}: ${times(l.quantity, l.equipment.name)}`).join(', ')}`);
  }
  const kept = lines.flatMap((line) => line.kept.filter((k) => k.kind !== 'SHELF').map((k) => ({ line, k })));
  await changeKept(tx, ctx, kept.map(({ line, k }) => ({ lineId: line.id, kind: k.kind, id: k.id, quantity: -k.quantity })));
  for (const { line, k } of kept) said.push(noLongerWaits(placeOfKept(k), times(k.quantity, line.name)));
  const moving = transfers.filter((t) => !t.arrivedOn);
  for (const t of moving) {
    await tx.stockTransfer.update({ where: { id: t.id }, data: t.toWarehouseId ? { orderId: null } : { arrivedOn: todayDateOnly(doneAt, getConfig().timeZone), arrivedMarkedById: actorId(ctx) } });
  }
  said.push(...movedTransferWords(moving.filter((t) => t.toWarehouseId).map((t) => ({ id: t.id, toWarehouseId: t.toWarehouseId, arrived: false, words: transferWords(t) }))));
  return {
    said,
    released: waiting.map((l) => l.id),
    transfers: moving.map((t) => ({ id: t.id, toWarehouseId: t.toWarehouseId })),
    coming: kept.map(({ line, k }) => ({ lineId: line.id, kind: k.kind, id: k.id, quantity: k.quantity })),
  };
}

/**
 * When an order that operations has accepted at some point is cancelled, whatever its stage and
 * whoever cancels it: what it took from stock goes back, and what was ordered for it and did not
 * arrive on site comes in, or stays, as stock, from `cancelledAt`, the moment the order is marked
 * cancelled. Those lines count in the order's own stock freight like any stock line that came in
 * by that day: the units that left a warehouse for it were its goods. What arrived on site, and
 * what was sent there, stays with the job. Run before the order is marked cancelled, while it
 * still holds its goods. Goods on their way to it from another warehouse are let go as
 * moveTransfersToStock says, and so is what was kept for it of goods on their way for stock.
 * Returns what to say on the job's timeline: what it still held, per item and warehouse, is what
 * goes back to free stock; what had left a warehouse for it before is said apart. And, for taking
 * the cancellation back, what was moved and what was kept for the lines of the list.
 */
export async function releaseStockOfCancelledJob(tx: Tx, ctx: Ctx, orderId: string, cancelledAt: Date): Promise<{ said: string[]; released: string[]; transfers: StepRecord['transfers']; stock: StepRecord['stock']; coming: StepRecord['coming'] }> {
  const job = await tx.opsJob.findUnique({ where: { orderId }, select: { orderId: true } });
  if (!job) return { said: [], released: [], transfers: [], stock: [], coming: [] };
  const taken = (await tx.jobEquipment.findMany({ where: { orderId, kept: { some: {} } }, select: { id: true, equipmentId: true, kept: { select: KEPT_SELECT } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).flatMap((l) => keptOfRows(l.kept).map((k) => ({ lineId: l.id, equipmentId: l.equipmentId, k })));
  const poLines = await tx.purchaseOrderLine.findMany({
    where: { orderId },
    select: { id: true, equipmentId: true, quantity: true, arrivedOn: true, arrivedPlace: true, equipment: { select: { name: true } }, purchaseOrder: { select: { poNumber: true } } },
    orderBy: [{ purchaseOrder: { poNumber: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const gone = await tx.stockMovement.groupBy({ by: ['equipmentId', 'warehouseId', 'reason'], where: { orderId, reason: { in: ['SENT', 'LOST'] } }, _sum: { quantity: true } });
  const transfers = await tx.stockTransfer.findMany({ where: { orderId }, select: TRANSFER_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const items = [...new Set([...taken.flatMap((t) => (t.equipmentId ? [t.equipmentId] : [])), ...poLines.map((l) => l.equipmentId), ...gone.map((g) => g.equipmentId), ...transfers.map((t) => t.equipmentId)])];
  await lockItems(tx, items);
  const balances = await loadStockBalances(tx, { equipmentIds: items });
  const held = [...balances.values()].flatMap((b) => {
    const quantity = b.heldBy.get(orderId) ?? 0;
    return quantity > 0 ? [{ equipmentId: b.equipmentId, warehouseId: b.warehouseId, quantity }] : [];
  });
  const names = await warehouseNames(tx, [...held.map((h) => h.warehouseId), ...gone.map((g) => g.warehouseId)]);
  const itemNames = new Map((items.length === 0 ? [] : await tx.equipment.findMany({ where: { id: { in: items } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]));
  const what = (quantity: number, equipmentId: string) => times(quantity, itemNames.get(equipmentId) ?? '');
  const where = (warehouseId: string) => names.get(warehouseId) ?? 'the warehouse';
  const byName = <T extends { equipmentId: string; warehouseId: string }>(list: T[]): T[] =>
    [...list].sort((a, b) => (itemNames.get(a.equipmentId) ?? '').localeCompare(itemNames.get(b.equipmentId) ?? '') || where(a.warehouseId).localeCompare(where(b.warehouseId)));

  // What it holds goes back to free stock: first what it had taken from there, then what came in for it.
  const back: string[] = [];
  const nowFree: string[] = [];
  for (const h of byName(held)) {
    const fromStock = taken.filter((t) => t.equipmentId === h.equipmentId && t.k.kind === 'SHELF' && t.k.id === h.warehouseId).reduce((sum, t) => sum + t.k.quantity, 0);
    const again = Math.min(fromStock, h.quantity);
    if (again > 0) back.push(`${what(again, h.equipmentId)} at ${where(h.warehouseId)}`);
    if (h.quantity > again) nowFree.push(`${what(h.quantity - again, h.equipmentId)} at ${where(h.warehouseId)}`);
  }
  await changeKept(tx, ctx, taken.map(({ lineId, k }) => ({ lineId, kind: k.kind, id: k.id, quantity: -k.quantity })));
  const toStock = poLines.filter((l) => l.arrivedPlace !== 'SITE');
  if (toStock.length > 0) await movePurchaseLinesToStock(tx, ctx, orderId, { lineIds: toStock.map((l) => l.id) }, cancelledAt);
  const coming = toStock.filter((l) => !l.arrivedOn);
  const moved = await moveTransfersToStock(tx, orderId);

  const left = (reason: 'SENT' | 'LOST') =>
    byName(gone.filter((g) => g.reason === reason).map((g) => ({ equipmentId: g.equipmentId, warehouseId: g.warehouseId, quantity: -(g._sum.quantity ?? 0) }))).filter((g) => g.quantity > 0);
  const onSite = [
    ...poLines.filter((l) => l.arrivedOn && l.arrivedPlace === 'SITE').map((l) => `PO ${l.purchaseOrder.poNumber}: ${times(l.quantity, l.equipment.name)}`),
    ...left('SENT').map((g) => `${what(g.quantity, g.equipmentId)} from ${where(g.warehouseId)}`),
    ...transfers.filter((t) => t.arrivedOn && !t.toWarehouseId).map((t) => `${times(t.quantity, t.equipment.name)} from ${t.fromWarehouse.name}`),
  ];
  const writtenOff = left('LOST').map((g) => `${what(g.quantity, g.equipmentId)} at ${where(g.warehouseId)}`);

  const said: string[] = [];
  if (back.length > 0) said.push(`Back in free stock: ${back.join(', ')}`);
  if (nowFree.length > 0) said.push(`Now free stock: ${nowFree.join(', ')}`);
  if (coming.length > 0) said.push(`Still on order, now for stock: ${coming.map((l) => `PO ${l.purchaseOrder.poNumber}: ${times(l.quantity, l.equipment.name)}`).join(', ')}`);
  for (const { equipmentId, k } of taken.filter((t) => t.k.kind !== 'SHELF')) said.push(noLongerWaits(placeOfKept(k), what(k.quantity, equipmentId ?? '')));
  said.push(...movedTransferWords(moved));
  if (onSite.length > 0) said.push(`Already at the site: ${onSite.join(', ')}`);
  if (writtenOff.length > 0) said.push(`Already written off: ${writtenOff.join(', ')}`);
  return {
    said,
    released: toStock.map((l) => l.id),
    transfers: moved.map((t) => ({ id: t.id, toWarehouseId: t.toWarehouseId })),
    stock: taken.filter((t) => t.k.kind === 'SHELF').map(({ lineId, k }) => ({ lineId, fromStock: k.quantity, warehouseId: k.id })),
    coming: taken.filter((t) => t.k.kind !== 'SHELF').map(({ lineId, k }) => ({ lineId, kind: k.kind, id: k.id, quantity: k.quantity })),
  };
}
