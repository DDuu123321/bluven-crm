// Free stock is kept for the jobs that wait for it, by the CRM itself. Whatever puts goods on a
// shelf, or makes a job want some, ends by calling keepStockForJobs for the items it touched: the
// goods lines of jobs being arranged that still have units to order take what is free, the job
// accepted first before the others. So nobody has to look at the shelves before ordering, and
// what the purchasing page lists as still to order is what has to be bought. A line a person has
// taken into their own hands (`stockByHand`) is left alone, and so is a job whose list is still
// to be checked against the quote.
//
// The other way round: when a shelf holds fewer than were kept (an arrival marked by mistake, or
// a count whose taker says the goods are not on a site either), giveBackKeptStock takes kept
// units back from the lines, the job accepted last first, and says so on each job.
import type { DbOrTx, Tx } from '@bluven/db';
import { inTx, systemCtx, type Ctx } from '../context';
import { giveBackKept, keepFreeStock, stockKey, supplyDetail, type FreeUnits, type WaitingLine } from '../domain';
import { ConflictError } from '../errors';
import { audit } from './audit';
import { lockItems, lockJobs, noteOnJobs, times, type JobNote } from './joblist';
import { notifyRoles } from './notify';
import { OPEN_JOB, jobLines, jobSupplies, loadStockBalances, supplyStates } from './supply';

/** The jobs the CRM keeps stock for: being arranged, following their list, and the list checked. */
const SERVED = { stage: 'IN_PROGRESS', sideState: 'NONE', opsJob: { is: { supplyTracked: true, listCheckDue: false } } } as const;

export interface KeptForJobs {
  /** How many jobs got something. */
  jobs: number;
  units: number;
}

const NOTHING: KeptForJobs = { jobs: 0, units: 0 };

const idsOf = (ids: Iterable<string | null | undefined>): string[] => [...new Set([...ids].filter((id): id is string => !!id))].sort();

/** What is free of the given items at the warehouses in use, the warehouses by name. */
async function freeUnitsOf(db: DbOrTx, items: readonly string[]): Promise<(FreeUnits & { warehouse: string })[]> {
  const balances = await loadStockBalances(db, { equipmentIds: items });
  if (![...balances.values()].some((b) => b.free > 0)) return [];
  const warehouses = await db.warehouse.findMany({ where: { isActive: true }, select: { id: true, name: true, state: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  return warehouses.flatMap((w) =>
    items.flatMap((equipmentId) => {
      const free = balances.get(stockKey(equipmentId, w.id))?.free ?? 0;
      return free > 0 ? [{ equipmentId, warehouseId: w.id, warehouse: w.name, state: w.state, free }] : [];
    }),
  );
}

/** The lines of the given items that wait for stock, the job accepted first at the top, each job's lines in the order of its list. */
async function waitingLines(db: DbOrTx, items: readonly string[], among?: readonly string[]): Promise<(WaitingLine & { name: string })[]> {
  const orders = await db.order.findMany({
    where: { ...SERVED, ...(among ? { id: { in: [...among] } } : {}), equipment: { some: { equipmentId: { in: [...items] }, kind: 'GOODS', stockByHand: false } } },
    select: { id: true, property: { select: { state: true } } },
    // By the first time operations accepted it: a job that went back to sales and came again keeps its place.
    orderBy: [{ opsJob: { createdAt: 'asc' } }, { id: 'asc' }],
  });
  if (orders.length === 0) return [];
  const lines = await jobLines(db, orders.map((o) => o.id));
  return orders.flatMap((o) =>
    (lines.get(o.id) ?? []).flatMap((l) =>
      l.kind === 'GOODS' && l.equipmentId && items.includes(l.equipmentId) && !l.stockByHand && l.missing > 0
        ? [{ lineId: l.id, orderId: o.id, equipmentId: l.equipmentId, missing: l.missing, warehouseId: l.fromStock > 0 ? l.stockWarehouseId : null, state: o.property.state, name: l.name }]
        : [],
    ),
  );
}

/**
 * Keeps what is free of the given items for the jobs that wait for them. Called after the step
 * that touched the items has been written, in a transaction of its own: it locks every job that
 * waits, and a step that already holds one job could not take the others in the order locks are
 * taken in. Each job is told on its timeline, by the system; one that can be booked from this
 * moment says so, and operations is told. Nothing here is passed on to the caller as an error: the
 * step that led here is done, and the jobs are served the next time something moves these items,
 * or from the purchasing page.
 */
export async function keepStockForJobs(ctx: Ctx, equipmentIds: Iterable<string | null | undefined>): Promise<KeptForJobs> {
  const items = idsOf(equipmentIds);
  if (items.length === 0) return NOTHING;
  try {
    // Looked at before anything is locked: most of the time nothing is free, or nobody waits.
    if ((await freeUnitsOf(ctx.db, items)).length === 0) return NOTHING;
    const candidates = await waitingLines(ctx.db, items);
    if (candidates.length === 0) return NOTHING;
    const system = systemCtx(ctx.db, 'System', ctx.now);
    return await inTx(ctx.db, async (tx) => {
      const orderIds = await lockJobs(tx, candidates.map((c) => c.orderId));
      await lockItems(tx, items);
      // Read again now that the jobs and the items are locked.
      const free = await freeUnitsOf(tx, items);
      const waiting = await waitingLines(tx, items, orderIds);
      const kept = keepFreeStock(waiting, free);
      if (kept.length === 0) return NOTHING;
      const before = await supplyStates(tx, orderIds);
      for (const k of kept) await tx.jobEquipment.update({ where: { id: k.lineId }, data: { fromStock: { increment: k.quantity }, stockWarehouseId: k.warehouseId } });
      const nameOf = new Map(waiting.map((w) => [w.lineId, w.name]));
      const warehouseOf = new Map(free.map((f) => [f.warehouseId, f.warehouse]));
      const jobIds = [...new Set(kept.map((k) => k.orderId))];
      const supplies = await jobSupplies(tx, jobIds);
      const orders = await tx.order.findMany({ where: { id: { in: jobIds } }, select: { id: true, orderNo: true, customerId: true } });
      const notes: JobNote[] = [];
      for (const order of orders) {
        const mine = kept.filter((k) => k.orderId === order.id).map((k) => ({ goods: times(k.quantity, nameOf.get(k.lineId) ?? ''), warehouse: warehouseOf.get(k.warehouseId) ?? '' }));
        const said = mine.map((m) => `Kept at ${m.warehouse}: ${m.goods}`);
        notes.push({ orderId: order.id, summary: 'Stock kept for the job', body: [...said, `Goods: ${supplyDetail(supplies.get(order.id)!.supply)}`].join('\n') });
        await audit(tx, system, { action: 'ops.stock_kept', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: stock kept for the job`, after: { kept: mine } });
      }
      await noteOnJobs(tx, system, notes, before);
      return { jobs: jobIds.length, units: kept.reduce((sum, k) => sum + k.quantity, 0) };
    });
  } catch (e) {
    console.error('[stock] free stock was not kept for the jobs that wait for it', e);
    return NOTHING;
  }
}

/** Every item some job waits for. For the step on the purchasing page that serves all of them at once. */
export async function itemsWaitedFor(db: DbOrTx): Promise<string[]> {
  const rows = await db.jobEquipment.findMany({ where: { kind: 'GOODS', stockByHand: false, equipmentId: { not: null }, order: SERVED }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  return idsOf(rows.map((r) => r.equipmentId));
}

/**
 * What keepStockForJobs would keep today, over every item some job waits for. The purchasing page
 * offers the step while this is not nothing: free stock stands beside jobs that wait for it only
 * for stock and jobs from before the CRM kept stock by itself, or after a step that did not get
 * that far.
 */
export async function stockToKeep(db: DbOrTx): Promise<KeptForJobs> {
  const items = await itemsWaitedFor(db);
  if (items.length === 0) return NOTHING;
  const free = await freeUnitsOf(db, items);
  if (free.length === 0) return NOTHING;
  const kept = keepFreeStock(await waitingLines(db, items), free);
  return { jobs: new Set(kept.map((k) => k.orderId)).size, units: kept.reduce((sum, k) => sum + k.quantity, 0) };
}

/**
 * The open jobs with a line the CRM keeps stock for that takes one of the given items at the
 * warehouse, or at any warehouse when none is given. Whoever is about to take units off that shelf
 * locks these jobs first, before the items, and hands what was locked to giveBackKeptStock.
 */
export async function jobsKeptFor(db: DbOrTx, equipmentIds: readonly string[], warehouseId?: string): Promise<string[]> {
  if (equipmentIds.length === 0) return [];
  const rows = await db.jobEquipment.findMany({
    where: { equipmentId: { in: [...equipmentIds] }, ...(warehouseId ? { stockWarehouseId: warehouseId } : { stockWarehouseId: { not: null } }), fromStock: { gt: 0 }, stockByHand: false, kind: 'GOODS', order: OPEN_JOB },
    select: { orderId: true },
    distinct: ['orderId'],
  });
  return rows.map((r) => r.orderId);
}

/**
 * A shelf holds `short` fewer of an item than are held there for jobs. Takes that many back from
 * the lines the CRM keeps stock for, the job accepted last first: never from a line a person
 * decides, and never units that have left the shelf. Each job is told on its timeline why, and
 * operations hears of every job that has to order again. Returns how many came back; the caller
 * refuses its step when that is not enough. Run with the item locked, and the jobs of `locked`
 * locked before it. `notFrom` is a job that is not asked: the one the units are wanted for.
 */
export async function giveBackKeptStock(tx: Tx, ctx: Ctx, input: { equipmentId: string; warehouseId: string; short: number; why: string; notFrom?: string }, locked: ReadonlySet<string>): Promise<number> {
  if (!(input.short > 0)) return 0;
  const rows = await tx.jobEquipment.findMany({
    where: { equipmentId: input.equipmentId, stockWarehouseId: input.warehouseId, fromStock: { gt: 0 }, stockByHand: false, kind: 'GOODS', order: OPEN_JOB, ...(input.notFrom ? { orderId: { not: input.notFrom } } : {}) },
    select: { id: true, orderId: true, fromStock: true, text: true, equipment: { select: { name: true } }, order: { select: { orderNo: true, customerId: true, opsJob: { select: { createdAt: true } } } } },
  });
  if (rows.length === 0) return 0;
  const heldBy = (await loadStockBalances(tx, { equipmentIds: [input.equipmentId], warehouseId: input.warehouseId })).get(stockKey(input.equipmentId, input.warehouseId))?.heldBy ?? new Map<string, number>();
  // The job accepted last gives up first.
  const lines = rows
    .sort((a, b) => (b.order.opsJob?.createdAt.getTime() ?? 0) - (a.order.opsJob?.createdAt.getTime() ?? 0) || (a.orderId < b.orderId ? 1 : a.orderId > b.orderId ? -1 : 0))
    .map((r) => ({ lineId: r.id, canGiveBack: Math.min(r.fromStock, heldBy.get(r.orderId) ?? 0) }));
  const back = giveBackKept(lines, input.short);
  if (back.length === 0) return 0;
  const rowOf = new Map(rows.map((r) => [r.id, r]));
  // A line that took stock after the jobs were locked: its job has to be locked before the item, so this step starts again.
  if (back.some((b) => !locked.has(rowOf.get(b.lineId)!.orderId))) throw new ConflictError('Something changed on the jobs that hold these goods. Try again.');
  const jobIds = [...new Set(back.map((b) => rowOf.get(b.lineId)!.orderId))];
  const before = await supplyStates(tx, jobIds);
  const warehouse = (await tx.warehouse.findUnique({ where: { id: input.warehouseId }, select: { name: true } }))?.name ?? '';
  for (const b of back) {
    const row = rowOf.get(b.lineId)!;
    await tx.jobEquipment.update({ where: { id: row.id }, data: { fromStock: row.fromStock - b.quantity, ...(row.fromStock - b.quantity === 0 ? { stockWarehouseId: null } : {}) } });
  }
  const supplies = await jobSupplies(tx, jobIds);
  const notes: JobNote[] = [];
  for (const orderId of jobIds) {
    const mine = back.filter((b) => rowOf.get(b.lineId)!.orderId === orderId);
    const order = rowOf.get(mine[0]!.lineId)!.order;
    const goods = mine.map((b) => times(b.quantity, rowOf.get(b.lineId)!.equipment?.name ?? rowOf.get(b.lineId)!.text));
    const said = goods.map((g) => `No longer kept at ${warehouse}: ${g}`);
    notes.push({ orderId, summary: 'Stock no longer kept for the job', body: [input.why, ...said, `Goods: ${supplyDetail(supplies.get(orderId)!.supply)}`].join('\n') });
    await audit(tx, ctx, { action: 'ops.stock_given_back', entityType: 'OpsJob', entityId: orderId, orderId, customerId: order.customerId, summary: `${order.orderNo}: stock no longer kept for the job`, after: { warehouse, goods, why: input.why } });
    await notifyRoles(tx, ctx, ['OPS'], {
      type: 'ops.stock_short',
      title: `${order.orderNo}: stock kept for it is not there after all`,
      body: 'Fewer are on the shelf than were kept for this job. What is missing has to be ordered, or taken from another warehouse.',
      href: `/ops/orders/${orderId}?tab=goods#equipment`,
      orderId,
      inAppOnly: true,
      includeActor: true,
    });
  }
  await noteOnJobs(tx, ctx, notes, before);
  return back.reduce((sum, b) => sum + b.quantity, 0);
}
