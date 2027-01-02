// Free stock is kept for the jobs that wait for it, by the CRM itself: what is on a shelf first,
// then what is on its way to one, and only what neither has is left to order. Whatever puts goods on
// a shelf or on their way, or makes a job want some, ends by calling keepStockForJobs for the items
// it touched: the goods lines of jobs being arranged that still wait for units take what is free,
// the job accepted first before the others. So nobody has to look at the shelves before ordering,
// and what the purchasing page lists as still to order is what has to be bought. That begins as soon
// as a job has a list: what is in stock for it is seen while the list is still to be checked against
// the quote. A line a person has taken into their own hands (`stockByHand`) is left alone.
//
// The other way round: when a shelf holds fewer than were kept (an arrival marked by mistake, or
// a count whose taker says the goods are not on a site either), giveBackKeptStock takes kept
// units back from the lines, the job accepted last first, and says so on each job. And when goods
// that are on their way do not come after all, or go elsewhere, letGoOfComing does the same.
import type { DbOrTx, Prisma, Tx } from '@bluven/db';
import { inTx, systemCtx, type Ctx } from '../context';
import { formatDateOnly, giveBackKept, keepFreeStock, onTheWay, servesState, sourceKey, stockKey, supplyDetail, type KeptChange, type SourceRef, type StockSource, type WaitingLine } from '../domain';
import { ConflictError } from '../errors';
import { audit } from './audit';
import { lockItems, lockJobs, noteOnJobs, times, type JobNote } from './joblist';
import { changeKept, keptOf, noLongerWaits, placeOfKept, type KeptForLine } from './kept';
import { notifyRoles } from './notify';
import { OPEN_JOB, jobLines, jobSupplies, loadStockBalances, supplyStates } from './supply';

/** The jobs the CRM keeps stock for: being arranged, and following their list. */
const SERVED = { stage: 'IN_PROGRESS', sideState: 'NONE', opsJob: { is: { supplyTracked: true } } } as const;

/** A line of a purchase order that is on its way to a warehouse of ours, for stock: a job that waits can have it. */
export const COMING_FOR_STOCK = { orderId: null, arrivedOn: null, purchaseOrder: { shipTo: 'WAREHOUSE', shipToWarehouse: { isActive: true } } } as const satisfies Prisma.PurchaseOrderLineWhereInput;

export interface KeptForJobs {
  /** How many jobs got something. */
  jobs: number;
  units: number;
}

const NOTHING: KeptForJobs = { jobs: 0, units: 0 };

const idsOf = (ids: Iterable<string | null | undefined>): string[] => [...new Set([...ids].filter((id): id is string => !!id))].sort();

/** Goods of one item at one place, with what a page and the timeline say of the place. */
export interface NamedSource extends StockSource {
  /** The warehouse they are at, or on their way to. */
  warehouse: string;
  warehouseId: string;
  /** The purchase order they are on. Null: they are on a shelf, or come from another warehouse. */
  order: { id: string; poNumber: string; supplier: string; orderedOn: Date } | null;
  /** The warehouse they come from, for goods that are brought over. */
  from: string | null;
  /** Where they come from, as placeOfKept has it. */
  words: string;
}

/** What is said of a place. */
const placed = (at: Pick<NamedSource, 'kind' | 'warehouse' | 'warehouseId' | 'order' | 'from'>) => ({ ...at, words: placeOfKept(at) });

/**
 * Every place the CRM keeps the given items at: the shelves of the warehouses in use, by name, then
 * what is on its way to them for stock. `free` is what nobody has a claim on, and can be nothing.
 */
export async function stockSources(db: DbOrTx, items: readonly string[]): Promise<NamedSource[]> {
  if (items.length === 0) return [];
  const balances = await loadStockBalances(db, { equipmentIds: items });
  const warehouses = await db.warehouse.findMany({ where: { isActive: true }, select: { id: true, name: true, states: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  const shelves = warehouses.flatMap((w) =>
    items.flatMap((equipmentId): NamedSource[] => {
      const b = balances.get(stockKey(equipmentId, w.id));
      return b && (b.free > 0 || b.held !== 0) ? [{ id: w.id, equipmentId, states: w.states, free: b.free, expectedOn: null, ...placed({ kind: 'SHELF', warehouse: w.name, warehouseId: w.id, order: null, from: null }) }] : [];
    }),
  );
  const ordered = await db.purchaseOrderLine.findMany({
    where: { ...COMING_FOR_STOCK, equipmentId: { in: [...items] } },
    select: { id: true, equipmentId: true, quantity: true, kept: { select: { quantity: true } }, purchaseOrder: { select: { id: true, poNumber: true, orderedOn: true, expectedOn: true, supplier: { select: { name: true } }, shipToWarehouse: { select: { id: true, name: true, states: true } } } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const moving = await db.stockTransfer.findMany({
    where: { orderId: null, arrivedOn: null, equipmentId: { in: [...items] }, toWarehouse: { is: { isActive: true } } },
    select: { id: true, equipmentId: true, quantity: true, expectedOn: true, kept: { select: { quantity: true } }, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { id: true, name: true, states: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const notKept = (row: { quantity: number; kept: { quantity: number }[] }) => row.quantity - row.kept.reduce((sum, k) => sum + k.quantity, 0);
  return [
    ...shelves,
    ...ordered.map((l): NamedSource => {
      const { shipToWarehouse: to, supplier, expectedOn, ...po } = l.purchaseOrder;
      return { id: l.id, equipmentId: l.equipmentId, states: to!.states, free: notKept(l), expectedOn, ...placed({ kind: 'ORDER', warehouse: to!.name, warehouseId: to!.id, order: { ...po, supplier: supplier.name }, from: null }) };
    }),
    ...moving.map((t): NamedSource => ({ id: t.id, equipmentId: t.equipmentId, states: t.toWarehouse!.states, free: notKept(t), expectedOn: t.expectedOn, ...placed({ kind: 'TRANSFER', warehouse: t.toWarehouse!.name, warehouseId: t.toWarehouse!.id, order: null, from: t.fromWarehouse.name }) })),
  ];
}

/**
 * The lines of the given items that wait for stock: something is missing, or they wait for goods
 * that are on their way for stock and could have some that are here. The job accepted first at the
 * top, each job's lines in the order of its list.
 */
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
      l.kind === 'GOODS' && l.equipmentId && items.includes(l.equipmentId) && !l.stockByHand && (l.missing > 0 || onTheWay(l.kept) > 0)
        ? [{ lineId: l.id, orderId: o.id, equipmentId: l.equipmentId, missing: l.missing, kept: l.kept, state: o.property.state, name: l.name }]
        : [],
    ),
  );
}

/** What the timeline of a job says of a change in what is kept for it. */
function keptWords(k: KeptChange, source: NamedSource | undefined, name: string): string {
  const place = source?.words ?? '';
  const goods = times(Math.abs(k.quantity), name);
  if (k.quantity < 0) return noLongerWaits(place, goods);
  if (k.kind === 'SHELF') return `Kept ${place}: ${goods}`;
  return source?.expectedOn ? `Kept on its way, ${place}, expected on ${formatDateOnly(source.expectedOn)}: ${goods}` : `Kept on its way, ${place}: ${goods}`;
}

/**
 * Keeps what is free of the given items for the jobs that wait for them. Called after the step
 * that touched the items has been written, in a transaction of its own: it locks every job that
 * waits, and a step that already holds one job could not take the others in the order locks are
 * taken in. Each job is told on its timeline, by the system; one that can be booked from this
 * moment says so, and operations is told. Nothing here is passed on to the caller as an error: the
 * step that led here is done, and the jobs are served the next time something moves these items,
 * or a few minutes later by the background process.
 */
export async function keepStockForJobs(ctx: Ctx, equipmentIds: Iterable<string | null | undefined>): Promise<KeptForJobs> {
  const items = idsOf(equipmentIds);
  if (items.length === 0) return NOTHING;
  try {
    // Looked at before anything is locked: most of the time nothing is free, or nobody waits.
    const places = await stockSources(ctx.db, items);
    if (!places.some((p) => p.free > 0)) return NOTHING;
    const candidates = await waitingLines(ctx.db, items);
    if (keepFreeStock(candidates, places).length === 0) return NOTHING;
    const system = systemCtx(ctx.db, 'System', ctx.now);
    return await inTx(ctx.db, async (tx) => {
      const orderIds = await lockJobs(tx, candidates.map((c) => c.orderId));
      await lockItems(tx, items);
      // Read again now that the jobs and the items are locked.
      const sources = await stockSources(tx, items);
      const waiting = await waitingLines(tx, items, orderIds);
      const changes = keepFreeStock(waiting, sources);
      if (changes.length === 0) return NOTHING;
      const before = await supplyStates(tx, orderIds);
      await changeKept(tx, system, changes);
      const nameOf = new Map(waiting.map((w) => [w.lineId, w.name]));
      const sourceAt = new Map(sources.map((s) => [`${s.equipmentId}|${sourceKey(s)}`, s]));
      const jobIds = [...new Set(changes.map((k) => k.orderId))];
      const supplies = await jobSupplies(tx, jobIds);
      const orders = await tx.order.findMany({ where: { id: { in: jobIds } }, select: { id: true, orderNo: true, customerId: true } });
      const notes: JobNote[] = [];
      for (const order of orders) {
        // What it has now first, then what it no longer waits for.
        const mine = changes.filter((k) => k.orderId === order.id).sort((a, b) => Number(a.quantity < 0) - Number(b.quantity < 0));
        const said = mine.map((k) => keptWords(k, sourceAt.get(`${k.equipmentId}|${sourceKey(k)}`), nameOf.get(k.lineId) ?? ''));
        notes.push({ orderId: order.id, summary: 'Stock kept for the job', body: [...said, `Goods: ${supplyDetail(supplies.get(order.id)!.supply)}`].join('\n'), cameIn: mine.some((k) => k.quantity < 0) });
        await audit(tx, system, { action: 'ops.stock_kept', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: stock kept for the job`, after: { kept: mine.map((k) => ({ goods: times(k.quantity, nameOf.get(k.lineId) ?? ''), place: sourceAt.get(`${k.equipmentId}|${sourceKey(k)}`)?.words ?? '' })) } });
      }
      await noteOnJobs(tx, system, notes, before);
      return { jobs: jobIds.length, units: changes.reduce((sum, k) => sum + Math.max(0, k.quantity), 0) };
    });
  } catch (e) {
    console.error('[stock] free stock was not kept for the jobs that wait for it', e);
    return NOTHING;
  }
}

/** Every item some job waits for, for the background process, which serves all of them at once. */
export async function itemsWaitedFor(db: DbOrTx): Promise<string[]> {
  const rows = await db.jobEquipment.findMany({ where: { kind: 'GOODS', stockByHand: false, equipmentId: { not: null }, order: SERVED }, select: { equipmentId: true }, distinct: ['equipmentId'] });
  return idsOf(rows.map((r) => r.equipmentId));
}

// ---------------------------------------------------------------------------
// Taking back what was kept
// ---------------------------------------------------------------------------

/**
 * The open jobs with a line the CRM keeps stock for that takes one of the given items at the
 * warehouse, or at any warehouse when none is given. Whoever is about to take units off that shelf
 * locks these jobs first, before the items, and hands what was locked to giveBackKeptStock.
 * `byHandToo`: with those a person decides.
 */
export async function jobsKeptFor(db: DbOrTx, equipmentIds: readonly string[], warehouseId?: string, byHandToo: boolean = false): Promise<string[]> {
  if (equipmentIds.length === 0) return [];
  const rows = await db.jobEquipment.findMany({
    where: { equipmentId: { in: [...equipmentIds] }, kept: { some: { warehouseId: warehouseId ?? { not: null } } }, ...(byHandToo ? {} : { stockByHand: false }), kind: 'GOODS', order: OPEN_JOB },
    select: { orderId: true },
    distinct: ['orderId'],
  });
  return rows.map((r) => r.orderId);
}

/** The open jobs something of these goods on their way is kept for. Locked before the items by whoever is about to change those goods. */
export async function jobsKeptOn(db: DbOrTx, places: readonly SourceRef[]): Promise<string[]> {
  return [...new Set((await keptOf(db, places, OPEN_JOB)).map((k) => k.orderId))];
}

/** A line that took stock after the jobs were locked: its job has to be locked before the item, so the step starts again. */
export function allLocked(lines: readonly { orderId: string }[], locked: ReadonlySet<string>): void {
  if (lines.some((l) => !locked.has(l.orderId))) throw new ConflictError('Something changed on the jobs that hold these goods. Try again.');
}

/** Who gives up first: the lines the CRM keeps stock for, the job accepted last first, and after them those a person decides. */
export const givesUpFirst = (lines: readonly KeptForLine[]): KeptForLine[] => [...lines.filter((l) => !l.byHand).reverse(), ...lines.filter((l) => l.byHand).reverse()];

/** Tells jobs that what was kept for them is not any more, and operations of every one that has to order again. */
async function tellGivenBack(tx: Tx, ctx: Ctx, input: { back: { line: KeptForLine; quantity: number }[]; place: string; why: string; title: (orderNo: string) => string; body: string }, before: Awaited<ReturnType<typeof supplyStates>>): Promise<void> {
  const jobIds = [...new Set(input.back.map((b) => b.line.orderId))];
  const supplies = await jobSupplies(tx, jobIds);
  const notes: JobNote[] = [];
  for (const orderId of jobIds) {
    const mine = input.back.filter((b) => b.line.orderId === orderId);
    const { orderNo, customerId } = mine[0]!.line;
    const goods = mine.map((b) => times(b.quantity, b.line.equipment));
    notes.push({ orderId, summary: 'Stock no longer kept for the job', body: [input.why, ...goods.map((g) => `No longer kept ${input.place}: ${g}`), `Goods: ${supplyDetail(supplies.get(orderId)!.supply)}`].join('\n') });
    await audit(tx, ctx, { action: 'ops.stock_given_back', entityType: 'OpsJob', entityId: orderId, orderId, customerId, summary: `${orderNo}: stock no longer kept for the job`, after: { place: input.place, goods, why: input.why } });
    await notifyRoles(tx, ctx, ['OPS'], {
      type: 'ops.stock_short',
      title: input.title(orderNo),
      body: input.body,
      href: `/ops/orders/${orderId}?tab=goods#equipment`,
      orderId,
      inAppOnly: true,
      includeActor: true,
    });
  }
  await noteOnJobs(tx, ctx, notes, before);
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
  const lines = givesUpFirst((await keptOf(tx, [{ kind: 'SHELF', id: input.warehouseId }], OPEN_JOB)).filter((l) => l.equipmentId === input.equipmentId && !l.byHand && l.orderId !== input.notFrom));
  if (lines.length === 0) return 0;
  const heldBy = (await loadStockBalances(tx, { equipmentIds: [input.equipmentId], warehouseId: input.warehouseId })).get(stockKey(input.equipmentId, input.warehouseId))?.heldBy ?? new Map<string, number>();
  const lineOf = new Map(lines.map((l) => [l.lineId, l]));
  const back = giveBackKept(lines.map((l) => ({ lineId: l.lineId, canGiveBack: Math.min(l.quantity, heldBy.get(l.orderId) ?? 0) })), input.short).map((b) => ({ line: lineOf.get(b.lineId)!, quantity: b.quantity }));
  if (back.length === 0) return 0;
  allLocked(back.map((b) => b.line), locked);
  const before = await supplyStates(tx, back.map((b) => b.line.orderId));
  const warehouse = (await tx.warehouse.findUnique({ where: { id: input.warehouseId }, select: { name: true } }))?.name ?? '';
  await changeKept(tx, ctx, back.map((b) => ({ lineId: b.line.lineId, kind: 'SHELF' as const, id: input.warehouseId, quantity: -b.quantity })));
  await tellGivenBack(
    tx,
    ctx,
    {
      back,
      place: placeOfKept({ kind: 'SHELF', warehouse, order: null, from: null }),
      why: input.why,
      title: (orderNo) => `${orderNo}: stock kept for it is not there after all`,
      body: 'Fewer are on the shelf than were kept for this job. What is missing has to be ordered, or taken from another warehouse.',
    },
    before,
  );
  return back.reduce((sum, b) => sum + b.quantity, 0);
}

/**
 * Goods that are on their way for stock are fewer from now on, or do not come: takes back what was
 * kept of them for jobs beyond `upTo`, the job accepted last first, and last those a person decided
 * on. Each job is told why. `only`: just the lines it picks. Run with the item locked, and the jobs
 * of `locked` locked before it. Returns how many came back.
 */
export async function letGoOfComing(tx: Tx, ctx: Ctx, input: { source: SourceRef; place: string; upTo: number; why: string; only?: (line: KeptForLine) => boolean }, locked: ReadonlySet<string>): Promise<number> {
  const all = await keptOf(tx, [input.source], OPEN_JOB);
  const lines = givesUpFirst(input.only ? all.filter(input.only) : all);
  const back = giveBackKept(lines.map((l) => ({ lineId: l.lineId, canGiveBack: l.quantity })), all.reduce((sum, l) => sum + l.quantity, 0) - input.upTo).map((b) => ({ line: lines.find((l) => l.lineId === b.lineId)!, quantity: b.quantity }));
  if (back.length === 0) return 0;
  allLocked(back.map((b) => b.line), locked);
  const before = await supplyStates(tx, back.map((b) => b.line.orderId));
  await changeKept(tx, ctx, back.map((b) => ({ lineId: b.line.lineId, kind: input.source.kind, id: input.source.id, quantity: -b.quantity })));
  await tellGivenBack(
    tx,
    ctx,
    {
      back,
      place: input.place,
      why: input.why,
      title: (orderNo) => `${orderNo}: goods kept for it do not come after all`,
      body: 'They were on their way for stock and kept for this job. What is missing has to be ordered, or taken from another warehouse.',
    },
    before,
  );
  return back.reduce((sum, b) => sum + b.quantity, 0);
}

// ---------------------------------------------------------------------------
// Goods kept on their way that come in, or had not come in after all
// ---------------------------------------------------------------------------

/** What an arrival, or taking one back, meant for a job something of the goods was kept for. */
export interface KeptTurned {
  orderId: string;
  /** "8 × Panel" */
  goods: string;
  /** False: they came in at another warehouse than they were meant for, which does not serve the job, so they are not kept for it any more. */
  stillKept: boolean;
}

/**
 * Goods that were on their way for stock are on a shelf now: what was kept of them for jobs is kept
 * there. Where they came in somewhere else than they were meant to, and that warehouse does not
 * serve a job, they are not kept for it any more: a line a person decides keeps them all the same.
 * Run with the item locked, and the jobs of `locked` locked before it.
 */
export async function keptCameIn(tx: Tx, ctx: Ctx, input: { source: SourceRef; meantFor: string | null; warehouse: { id: string; states: readonly string[] } }, locked: ReadonlySet<string>): Promise<KeptTurned[]> {
  const lines = await keptOf(tx, [input.source], OPEN_JOB);
  allLocked(lines, locked);
  const turned = lines.map((l) => ({ ...l, stillKept: l.byHand || input.meantFor === input.warehouse.id || servesState(input.warehouse.states, l.state) }));
  await changeKept(
    tx,
    ctx,
    turned.flatMap((l) => [{ lineId: l.lineId, kind: l.kind, id: l.id, quantity: -l.quantity }, ...(l.stillKept ? [{ lineId: l.lineId, kind: 'SHELF' as const, id: input.warehouse.id, quantity: l.quantity }] : [])]),
  );
  return turned.map((l) => ({ orderId: l.orderId, goods: times(l.quantity, l.equipment), stillKept: l.stillKept }));
}

/**
 * Goods for stock had not come in after all: they are off the shelf, and on their way again. What
 * is free on the shelf goes first. For the rest, what is kept for jobs there is kept on the way
 * instead: for the lines the CRM keeps stock for, the job accepted last first, then for those a
 * person decides. Never units that have left the shelf. Returns what turned, and how many are still
 * missing on the shelf: the caller refuses its step then. Run like keptCameIn.
 */
export async function keptNotIn(tx: Tx, ctx: Ctx, input: { source: SourceRef; equipmentId: string; warehouseId: string; quantity: number }, locked: ReadonlySet<string>): Promise<{ turned: KeptTurned[]; short: number }> {
  const balance = (await loadStockBalances(tx, { equipmentIds: [input.equipmentId], warehouseId: input.warehouseId })).get(stockKey(input.equipmentId, input.warehouseId));
  const short = input.quantity - Math.max(0, balance?.free ?? 0);
  if (short <= 0) return { turned: [], short: 0 };
  const lines = givesUpFirst((await keptOf(tx, [{ kind: 'SHELF', id: input.warehouseId }], OPEN_JOB)).filter((l) => l.equipmentId === input.equipmentId));
  const back = giveBackKept(lines.map((l) => ({ lineId: l.lineId, canGiveBack: Math.min(l.quantity, balance?.heldBy.get(l.orderId) ?? 0) })), short).map((b) => ({ line: lines.find((l) => l.lineId === b.lineId)!, quantity: b.quantity }));
  const found = back.reduce((sum, b) => sum + b.quantity, 0);
  if (found < short) return { turned: [], short: short - found };
  allLocked(back.map((b) => b.line), locked);
  await changeKept(
    tx,
    ctx,
    back.flatMap((b) => [
      { lineId: b.line.lineId, kind: 'SHELF' as const, id: input.warehouseId, quantity: -b.quantity },
      { lineId: b.line.lineId, kind: input.source.kind, id: input.source.id, quantity: b.quantity },
    ]),
  );
  return { turned: back.map((b) => ({ orderId: b.line.orderId, goods: times(b.quantity, b.line.equipment), stillKept: true })), short: 0 };
}
