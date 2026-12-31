// A job that was marked done, or cancelled, and is open again: its goods come back to it.
//
// Marking a job done books what it used off the shelves and lets go of the rest; cancelling an
// order lets go of everything. Both send purchase order lines to stock. Taking either step back
// puts the job's goods where they were, from the record the step left on the order.
//
// Other jobs may have been given what it had let go in the meantime. The CRM takes units back
// from the lines of those jobs it keeps stock for by itself, the job accepted last first, as it
// does when a shelf turns out to hold fewer than were kept. What a person took for another job
// stays there: then the job that is open again gives way, first with what it takes from stock,
// then with what came in for it, and shows what it has to order.
import type { DbOrTx, Tx } from '@bluven/db';
import { nowOf, type Ctx } from '../context';
import { stockKey } from '../domain';
import { lockItems, lockJobs, movePurchaseLinesToStock, times, type StepRecord } from './joblist';
import { giveBackKeptStock, jobsKeptFor } from './stockkeep';
import { countedSince, loadStockBalances } from './supply';

/** The catalogue entries the goods of a job are of, with those of the lines a step sent to stock. */
export async function itemsToReclaim(db: DbOrTx, orderId: string, record: StepRecord | null): Promise<string[]> {
  const listed = await db.jobEquipment.findMany({ where: { orderId, equipmentId: { not: null } }, select: { equipmentId: true } });
  const ordered = await db.purchaseOrderLine.findMany({ where: { OR: [{ orderId }, { id: { in: record?.poLines ?? [] } }] }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  const moved = await db.stockMovement.findMany({ where: { orderId }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  return [...new Set([...listed.flatMap((l) => (l.equipmentId ? [l.equipmentId] : [])), ...ordered.map((l) => l.equipmentId), ...moved.map((m) => m.equipmentId)])].sort();
}

/**
 * Locks the job together with every job the CRM keeps these items for, in the one order jobs are
 * locked in, and then the items: any of those jobs may be asked to give units back. Returns the
 * jobs that are locked, for giveBackKeptStock.
 */
export async function lockForReopening(tx: Tx, orderId: string, items: readonly string[]): Promise<Set<string>> {
  const locked = new Set(await lockJobs(tx, [orderId, ...(await jobsKeptFor(tx, items))]));
  await lockItems(tx, items);
  return locked;
}

export interface GoodsReclaimed {
  /** What to say on the job's timeline. */
  said: string[];
  /** A shelf was counted while the job's goods were booked as used: it is to be counted again. */
  countAgain: boolean;
}

/**
 * Gives a job that is open again its goods back. Run after the job is written as open (not done,
 * not cancelled), with the jobs and the items locked by lockForReopening. `why` is what the other
 * jobs are told when units kept for them go back to it.
 */
export async function reclaimGoods(tx: Tx, ctx: Ctx, orderId: string, record: StepRecord | null, locked: ReadonlySet<string>, why: string): Promise<GoodsReclaimed> {
  const said: string[] = [];
  let countAgain = false;
  const items = await itemsToReclaim(tx, orderId, record);
  if (items.length === 0) return { said, countAgain };
  const itemName = new Map((await tx.equipment.findMany({ where: { id: { in: items } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]));
  const warehouseName = new Map((await tx.warehouse.findMany({ select: { id: true, name: true, isActive: true } })).map((w) => [w.id, w]));
  const what = (quantity: number, equipmentId: string) => times(quantity, itemName.get(equipmentId) ?? '');
  const where = (warehouseId: string) => warehouseName.get(warehouseId)?.name ?? 'the warehouse';
  const balanceAt = async (equipmentId: string, warehouseId: string) => (await loadStockBalances(tx, { equipmentIds: [equipmentId], warehouseId })).get(stockKey(equipmentId, warehouseId));

  // What it used when it was marked done is on the shelf again, and held for it as before.
  const used = await tx.stockMovement.findMany({ where: { orderId, reason: 'USED' }, select: { id: true, equipmentId: true, warehouseId: true, quantity: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (used.length > 0) {
    await tx.stockMovement.deleteMany({ where: { id: { in: used.map((u) => u.id) } } });
    for (const u of used) said.push(`Held for the job again at ${where(u.warehouseId)}: ${what(-u.quantity, u.equipmentId)}`);
    // A shelf counted in between was counted with them on it and taken as gone: its figure no longer says what is there.
    const recount: string[] = [];
    for (const u of used) if (await countedSince(tx, u, u.createdAt)) recount.push(`${what(-u.quantity, u.equipmentId)} at ${where(u.warehouseId)}`);
    if (recount.length > 0) said.push(`Counted since the job was marked done, to be counted again: ${recount.join(', ')}`);
    countAgain = recount.length > 0;
  }

  // What its lines took from stock, where the step put that back.
  for (const s of record?.stock ?? []) {
    const line = await tx.jobEquipment.findFirst({ where: { id: s.lineId, orderId, kind: 'GOODS', equipmentId: { not: null }, fromStock: 0 }, select: { id: true, quantity: true, equipmentId: true } });
    if (!line || !warehouseName.get(s.warehouseId)?.isActive) continue;
    await tx.jobEquipment.update({ where: { id: line.id }, data: { fromStock: Math.min(s.fromStock, line.quantity), stockWarehouseId: s.warehouseId } });
  }

  // The lines that were ordered for it and are still on their way come in for it again.
  const released = record && record.poLines.length > 0 ? await tx.purchaseOrderLine.findMany({ where: { id: { in: record.poLines }, orderId: null }, select: { id: true, equipmentId: true, quantity: true, arrivedOn: true, arrivedPlace: true, arrivedWarehouseId: true, purchaseOrder: { select: { poNumber: true } } }, orderBy: [{ purchaseOrder: { poNumber: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }] }) : [];
  const onOrder = (l: (typeof released)[number]) => `PO ${l.purchaseOrder.poNumber}: ${what(l.quantity, l.equipmentId)}`;
  const coming = released.filter((l) => !l.arrivedOn);
  if (coming.length > 0) {
    await tx.purchaseOrderLine.updateMany({ where: { id: { in: coming.map((l) => l.id) }, orderId: null, arrivedOn: null }, data: { orderId, stockSince: null } });
    said.push(`On order for the job again: ${coming.map(onOrder).join(', ')}`);
  }

  // Where a shelf now holds fewer than its jobs claim, the claims give way in the order said above.
  const short = [...(await loadStockBalances(tx, { equipmentIds: items })).values()].filter((b) => b.free < 0 && b.heldBy.has(orderId));
  const givesWay: string[] = [];
  for (const b of short) {
    let missing = -b.free;
    missing -= await giveBackKeptStock(tx, ctx, { equipmentId: b.equipmentId, warehouseId: b.warehouseId, short: missing, why, notFrom: orderId }, locked);
    if (missing <= 0) continue;
    const mine = await tx.jobEquipment.findMany({ where: { orderId, equipmentId: b.equipmentId, stockWarehouseId: b.warehouseId, fromStock: { gt: 0 } }, select: { id: true, fromStock: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    for (const line of mine) {
      if (missing <= 0) break;
      const less = Math.min(line.fromStock, missing);
      await tx.jobEquipment.update({ where: { id: line.id }, data: { fromStock: line.fromStock - less, ...(line.fromStock - less === 0 ? { stockWarehouseId: null } : {}) } });
      missing -= less;
      givesWay.push(`${what(less, b.equipmentId)} at ${where(b.warehouseId)}`);
    }
    if (missing <= 0) continue;
    const cameIn = await tx.purchaseOrderLine.findMany({ where: { orderId, equipmentId: b.equipmentId, arrivedPlace: 'WAREHOUSE', arrivedWarehouseId: b.warehouseId, arrivedOn: { not: null } }, select: { id: true, quantity: true }, orderBy: [{ arrivedOn: 'desc' }, { id: 'desc' }] });
    const letGo: string[] = [];
    for (const line of cameIn) {
      if (missing <= 0) break;
      letGo.push(line.id);
      missing -= line.quantity;
      givesWay.push(`${what(line.quantity, b.equipmentId)} at ${where(b.warehouseId)}`);
    }
    if (letGo.length > 0) await movePurchaseLinesToStock(tx, ctx, orderId, { lineIds: letGo }, nowOf(ctx));
  }
  if (givesWay.length > 0) said.push(`Taken for other jobs since, and no longer held for this one: ${givesWay.join(', ')}`);

  // The lines that had come in at a warehouse, or came in there since: the job's again while the shelf has them.
  const stays: string[] = [];
  const again: string[] = [];
  for (const l of released.filter((r) => r.arrivedOn && r.arrivedPlace === 'WAREHOUSE' && r.arrivedWarehouseId)) {
    const warehouseId = l.arrivedWarehouseId!;
    let free = (await balanceAt(l.equipmentId, warehouseId))?.free ?? 0;
    if (free < l.quantity) free += await giveBackKeptStock(tx, ctx, { equipmentId: l.equipmentId, warehouseId, short: l.quantity - free, why, notFrom: orderId }, locked);
    if (free >= l.quantity) {
      await tx.purchaseOrderLine.updateMany({ where: { id: l.id, orderId: null }, data: { orderId, stockSince: null } });
      again.push(`${onOrder(l)} at ${where(warehouseId)}`);
    } else {
      stays.push(`${onOrder(l)} at ${where(warehouseId)}`);
    }
  }
  if (again.length > 0) said.push(`Held for the job again: ${again.join(', ')}`);
  if (stays.length > 0) said.push(`Taken for other jobs since, and still stock: ${stays.join(', ')}`);
  return { said, countAgain };
}
