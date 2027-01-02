// A job that was marked done, or cancelled, and is open again: its goods come back to it.
//
// Marking a job done books what it used off the shelves and lets go of the rest; cancelling an
// order lets go of everything. Both send purchase order lines to stock. Taking either step back
// puts the job's goods where they were, from the record the step left on the order.
//
// Other jobs may have been given what it had let go in the meantime: goods on a shelf, and goods
// that are on their way. The CRM takes units back from the lines of those jobs it keeps stock for
// by itself, the job accepted last first, as it does when a shelf turns out to hold fewer than were
// kept. What a person took for another job stays there: then the job that is open again gives way,
// first with what it takes from stock, then with what came in for it, and shows what it has to order.
import type { DbOrTx, Tx } from '@bluven/db';
import { nowOf, type Ctx } from '../context';
import { onShelves, onTheWay, stockKey, type SourceRef } from '../domain';
import { lockItems, lockJobs, movePurchaseLinesToStock, times, transferWords, type StepRecord } from './joblist';
import { changeKept, placeOfKept, type KeptStep } from './kept';
import { STANDING, takeBack } from './ledger';
import { giveBackKeptStock, jobsKeptFor, jobsKeptOn, letGoOfComing } from './stockkeep';
import { countedSince, jobLines, loadStockBalances } from './supply';

/** The catalogue entries the goods of a job are of, with those of the lines a step sent to stock. */
export async function itemsToReclaim(db: DbOrTx, orderId: string, record: StepRecord | null): Promise<string[]> {
  const listed = await db.jobEquipment.findMany({ where: { orderId, equipmentId: { not: null } }, select: { equipmentId: true } });
  const ordered = await db.purchaseOrderLine.findMany({ where: { OR: [{ orderId }, { id: { in: record?.poLines ?? [] } }] }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  const moved = await db.stockMovement.findMany({ where: { orderId }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  const transferred = await db.stockTransfer.findMany({ where: { OR: [{ orderId }, { id: { in: (record?.transfers ?? []).map((t) => t.id) } }] }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  return [...new Set([...listed.flatMap((l) => (l.equipmentId ? [l.equipmentId] : [])), ...[...ordered, ...moved, ...transferred].map((r) => r.equipmentId)])].sort();
}

/** The goods a step let go of that may still be on their way: other jobs can have been given some since. */
const letGoBy = (record: StepRecord | null): SourceRef[] => [
  ...(record?.poLines ?? []).map((id) => ({ kind: 'ORDER' as const, id })),
  ...(record?.transfers ?? []).map(({ id }) => ({ kind: 'TRANSFER' as const, id })),
  ...(record?.coming ?? []),
];

/**
 * Locks the job together with every job the CRM keeps these items for, in the one order jobs are
 * locked in, and then the items: any of those jobs may be asked to give units back. Returns the
 * jobs that are locked, for giveBackKeptStock and letGoOfComing.
 */
export async function lockForReopening(tx: Tx, orderId: string, items: readonly string[], record: StepRecord | null): Promise<Set<string>> {
  const locked = new Set(await lockJobs(tx, [orderId, ...(await jobsKeptFor(tx, items)), ...(await jobsKeptOn(tx, letGoBy(record)))]));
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
  const used = await tx.stockMovement.findMany({ where: { orderId, reason: 'USED', ...STANDING }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (used.length > 0) {
    await takeBack(tx, ctx, used, 'The job is open again.');
    for (const u of used) said.push(`Held for the job again at ${where(u.warehouseId)}: ${what(-u.quantity, u.equipmentId)}`);
    // A shelf counted in between was counted with them on it and taken as gone: its figure no longer says what is there.
    const recount: string[] = [];
    for (const u of used) if (await countedSince(tx, u, u.createdAt)) recount.push(`${what(-u.quantity, u.equipmentId)} at ${where(u.warehouseId)}`);
    if (recount.length > 0) said.push(`Counted since the job was marked done, to be counted again: ${recount.join(', ')}`);
    countAgain = recount.length > 0;
  }

  /**
   * How many of goods that are on their way for stock nobody else has: what the CRM kept of them for
   * other jobs comes back first, as far as they are wanted here.
   */
  const freeOnTheWay = async (source: SourceRef, place: string, quantity: number, wanted: number): Promise<number> => {
    await letGoOfComing(tx, ctx, { source, place, upTo: quantity - wanted, why, only: (k) => !k.byHand && k.orderId !== orderId }, locked);
    const kept = await tx.jobStock.aggregate({ where: source.kind === 'ORDER' ? { purchaseOrderLineId: source.id } : { transferId: source.id }, _sum: { quantity: true } });
    return Math.max(0, quantity - (kept._sum.quantity ?? 0));
  };

  // What its lines took from stock, where the step put that back: what was on a shelf first, then
  // what was still on its way. That may have come in by now, and is on a shelf then.
  const taken: KeptStep[] = [];
  const lines = new Map(((await jobLines(tx, [orderId])).get(orderId) ?? []).filter((l) => l.kind === 'GOODS' && l.equipmentId).map((l) => [l.id, { ...l, room: Math.max(0, l.quantity + l.lost - l.otherSupply - onShelves(l.kept) - onTheWay(l.kept)) }]));
  const takes = (lineId: string, source: SourceRef, quantity: number) => {
    const line = lines.get(lineId)!;
    const units = Math.min(quantity, line.room);
    if (units <= 0) return;
    line.room -= units;
    taken.push({ ...source, lineId, quantity: units });
  };
  for (const s of record?.stock ?? []) if (lines.has(s.lineId) && warehouseName.get(s.warehouseId)?.isActive) takes(s.lineId, { kind: 'SHELF', id: s.warehouseId }, s.fromStock);
  for (const c of record?.coming ?? []) {
    const line = lines.get(c.lineId);
    if (!line || line.room <= 0) continue;
    const row =
      c.kind === 'ORDER'
        ? await tx.purchaseOrderLine.findFirst({ where: { id: c.id, orderId: null, equipmentId: line.equipmentId! }, select: { quantity: true, arrivedOn: true, arrivedWarehouseId: true, purchaseOrder: { select: { id: true, poNumber: true, orderedOn: true, supplier: { select: { name: true } } } } } })
        : await tx.stockTransfer.findFirst({ where: { id: c.id, orderId: null, equipmentId: line.equipmentId! }, select: { quantity: true, arrivedOn: true, toWarehouseId: true, fromWarehouse: { select: { name: true } } } });
    if (!row) continue;
    const warehouseId = 'purchaseOrder' in row ? row.arrivedWarehouseId : row.toWarehouseId;
    if (row.arrivedOn) {
      if (warehouseId && warehouseName.get(warehouseId)?.isActive) takes(c.lineId, { kind: 'SHELF', id: warehouseId }, c.quantity);
      continue;
    }
    const place = placeOfKept('purchaseOrder' in row ? { kind: 'ORDER', warehouse: null, order: { ...row.purchaseOrder, supplier: row.purchaseOrder.supplier.name }, from: null } : { kind: 'TRANSFER', warehouse: null, order: null, from: row.fromWarehouse.name });
    const wanted = Math.min(c.quantity, line.room);
    takes(c.lineId, c, Math.min(wanted, await freeOnTheWay(c, place, row.quantity, wanted)));
  }
  await changeKept(tx, ctx, taken);

  // The lines that were ordered for it and are still on their way come in for it again, unless a
  // person has taken some of them for another job since.
  const stays: string[] = [];
  const released = record && record.poLines.length > 0 ? await tx.purchaseOrderLine.findMany({ where: { id: { in: record.poLines }, orderId: null }, select: { id: true, equipmentId: true, quantity: true, arrivedOn: true, arrivedPlace: true, arrivedWarehouseId: true, purchaseOrder: { select: { poNumber: true } } }, orderBy: [{ purchaseOrder: { poNumber: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }] }) : [];
  const onOrder = (l: (typeof released)[number]) => `PO ${l.purchaseOrder.poNumber}: ${what(l.quantity, l.equipmentId)}`;
  const coming: string[] = [];
  for (const l of released.filter((r) => !r.arrivedOn)) {
    if ((await freeOnTheWay({ kind: 'ORDER', id: l.id }, `on PO ${l.purchaseOrder.poNumber}`, l.quantity, l.quantity)) < l.quantity) {
      stays.push(onOrder(l));
      continue;
    }
    await tx.purchaseOrderLine.updateMany({ where: { id: l.id, orderId: null, arrivedOn: null }, data: { orderId, stockSince: null } });
    coming.push(onOrder(l));
  }
  if (coming.length > 0) said.push(`On order for the job again: ${coming.join(', ')}`);

  // So are the goods that were on their way to it from another warehouse. What the step took as
  // arrived at the customer's is on its way again, and what it turned round goes to the customer
  // again, unless it is back on the shelf it left by now.
  const sentElsewhere = await tx.stockTransfer.findMany({ where: { id: { in: (record?.transfers ?? []).map((t) => t.id) } }, include: { equipment: { select: { name: true } }, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const wasGoingTo = new Map((record?.transfers ?? []).map((t) => [t.id, t.toWarehouseId]));
  const moving: string[] = [];
  const atAWarehouse: (typeof sentElsewhere)[number][] = [];
  for (const t of sentElsewhere) {
    const to = wasGoingTo.get(t.id) ?? null;
    if (t.orderId === orderId && !to) {
      await tx.stockTransfer.update({ where: { id: t.id }, data: { arrivedOn: null, arrivedMarkedById: null } });
      moving.push(transferWords({ ...t, toWarehouse: null }));
    } else if (t.orderId) {
      continue;
    } else if (!t.arrivedOn) {
      if ((await freeOnTheWay({ kind: 'TRANSFER', id: t.id }, placeOfKept({ kind: 'TRANSFER', warehouse: null, order: null, from: t.fromWarehouse.name }), t.quantity, t.quantity)) < t.quantity) {
        stays.push(transferWords(t));
        continue;
      }
      await tx.stockTransfer.update({ where: { id: t.id }, data: { orderId, toWarehouseId: to } });
      moving.push(transferWords(to ? t : { ...t, toWarehouse: null }));
    } else if (to) {
      atAWarehouse.push(t);
    } else {
      stays.push(`${what(t.quantity, t.equipmentId)} at ${t.toWarehouse?.name ?? t.fromWarehouse.name}`);
    }
  }
  if (moving.length > 0) said.push(`On its way for the job again: ${moving.join(', ')}`);

  // Where a shelf now holds fewer than its jobs claim, the claims give way in the order said above.
  const short = [...(await loadStockBalances(tx, { equipmentIds: items })).values()].filter((b) => b.free < 0 && b.heldBy.has(orderId));
  const givesWay: string[] = [];
  for (const b of short) {
    let missing = -b.free;
    missing -= await giveBackKeptStock(tx, ctx, { equipmentId: b.equipmentId, warehouseId: b.warehouseId, short: missing, why, notFrom: orderId }, locked);
    if (missing <= 0) continue;
    const mine = await tx.jobStock.findMany({ where: { warehouseId: b.warehouseId, line: { orderId, equipmentId: b.equipmentId } }, select: { jobEquipmentId: true, quantity: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    for (const row of mine) {
      if (missing <= 0) break;
      const less = Math.min(row.quantity, missing);
      await changeKept(tx, ctx, [{ lineId: row.jobEquipmentId, kind: 'SHELF', id: b.warehouseId, quantity: -less }]);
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
    const broughtOver = await tx.stockTransfer.findMany({ where: { orderId, equipmentId: b.equipmentId, toWarehouseId: b.warehouseId, arrivedOn: { not: null } }, select: { id: true, quantity: true }, orderBy: [{ arrivedOn: 'desc' }, { id: 'desc' }] });
    for (const t of broughtOver) {
      if (missing <= 0) break;
      await tx.stockTransfer.update({ where: { id: t.id }, data: { orderId: null } });
      missing -= t.quantity;
      givesWay.push(`${what(t.quantity, b.equipmentId)} at ${where(b.warehouseId)}`);
    }
  }
  if (givesWay.length > 0) said.push(`Taken for other jobs since, and no longer held for this one: ${givesWay.join(', ')}`);

  // The lines that had come in at a warehouse, or came in there since: the job's again while the shelf has them.
  const again: string[] = [];
  /** Whether the shelf has that many free for the job, with what the CRM kept of them for other jobs. */
  const freeAt = async (equipmentId: string, warehouseId: string, quantity: number): Promise<boolean> => {
    let free = (await balanceAt(equipmentId, warehouseId))?.free ?? 0;
    if (free < quantity) free += await giveBackKeptStock(tx, ctx, { equipmentId, warehouseId, short: quantity - free, why, notFrom: orderId }, locked);
    return free >= quantity;
  };
  for (const l of released.filter((r) => r.arrivedOn && r.arrivedPlace === 'WAREHOUSE' && r.arrivedWarehouseId)) {
    const words = `${onOrder(l)} at ${where(l.arrivedWarehouseId!)}`;
    if (await freeAt(l.equipmentId, l.arrivedWarehouseId!, l.quantity)) {
      await tx.purchaseOrderLine.updateMany({ where: { id: l.id, orderId: null }, data: { orderId, stockSince: null } });
      again.push(words);
    } else {
      stays.push(words);
    }
  }
  for (const t of atAWarehouse) {
    const words = `${what(t.quantity, t.equipmentId)} at ${where(t.toWarehouseId!)}`;
    if (await freeAt(t.equipmentId, t.toWarehouseId!, t.quantity)) {
      await tx.stockTransfer.update({ where: { id: t.id }, data: { orderId } });
      again.push(words);
    } else {
      stays.push(words);
    }
  }
  if (again.length > 0) said.push(`Held for the job again: ${again.join(', ')}`);
  if (stays.length > 0) said.push(`Taken for other jobs since, and still stock: ${stays.join(', ')}`);
  return { said, countAgain };
}
