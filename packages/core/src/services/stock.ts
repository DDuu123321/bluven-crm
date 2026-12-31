// Stock per warehouse. Operations adds the warehouses, counts what is on their shelves (the first
// count is the opening stock), and says when goods held for a job leave a warehouse: sent to the
// site, or found damaged or lost. Arrivals and the units jobs take from stock are recorded on
// their own lines (purchasing.ts); how much is on the shelf, held and free is worked out from all
// of it (supply.ts). Operations' side only.
import type { DbOrTx } from '@bluven/db';
import { actorId, inTx, nowOf, type Ctx, type UserActor } from '../context';
import { AU_STATES, STOCK_REASON_LABEL, can, fullName, keptWithin, stockKey, supplyDetail, type EquipmentCategory, type StockReason } from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { lockItems, lockJobs, noteOnJobs, times } from './joblist';
import { lockForOperations } from './operations';
import { giveBackKeptStock, itemsWaitedFor, jobsKeptFor, keepStockForJobs, type KeptForJobs } from './stockkeep';
import { countedSince, jobSupplies, loadStockBalances, supplyStates } from './supply';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations keeps the stock.');
  return ctx.actor;
}

const tidy = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// Warehouses
// ---------------------------------------------------------------------------

export interface WarehouseRow {
  id: string;
  name: string;
  /** The state whose jobs the CRM keeps this warehouse's stock for by itself, such as "NSW". Empty: jobs anywhere. */
  state: string;
  isActive: boolean;
}

/** The warehouses, by name. Without `all`, only those goods can come in at or be taken from today. */
export async function listWarehouses(db: DbOrTx, opts: { all?: boolean } = {}): Promise<WarehouseRow[]> {
  return db.warehouse.findMany({ where: opts.all ? {} : { isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, state: true, isActive: true } });
}

/** The state a warehouse serves, as the form has it: one of the states, or empty for jobs anywhere. */
function cleanWarehouseState(value: string | undefined): string {
  const state = (value ?? '').trim().toUpperCase();
  if (state && !(AU_STATES as readonly string[]).includes(state)) throw new ValidationError('Please correct the highlighted fields.', { state: 'Choose a state, or jobs anywhere.' });
  return state;
}

async function cleanWarehouseName(db: DbOrTx, value: string, exceptId: string | null): Promise<string> {
  const name = tidy(value);
  const errors = new FieldErrors();
  if (!name) errors.add('name', 'Enter a name for the warehouse.');
  else if (name.length > 80) errors.add('name', 'Use at most 80 characters.');
  else {
    const same = await db.warehouse.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { isActive: true } });
    if (same) errors.add('name', same.isActive ? 'Already on the list.' : 'Already on the list, switched off. Switch that one on again instead.');
  }
  errors.throwIfAny();
  return name;
}

/** Two people adding the same name at once: the unique index on the lowered name stops the second. */
function sameNameError(err: unknown): never {
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') throw new ValidationError('Please correct the highlighted fields.', { name: 'Already on the list.' });
  throw err;
}

export async function createWarehouse(ctx: Ctx, input: { name: string; state?: string }): Promise<{ id: string; name: string }> {
  requireOps(ctx);
  const name = await cleanWarehouseName(ctx.db, input.name, null);
  const state = cleanWarehouseState(input.state);
  const id = newId('whs');
  await ctx.db.warehouse.create({ data: { id, name, state, createdAt: nowOf(ctx), createdById: actorId(ctx) } }).catch(sameNameError);
  await audit(ctx.db, ctx, { action: 'warehouse.create', entityType: 'Warehouse', entityId: id, summary: `Added the warehouse ${name}`, after: { name, state } });
  return { id, name };
}

/**
 * Renames a warehouse, says which state's jobs it serves, or switches it off or on. One is
 * switched off only once nothing is on its shelves. `state` left out: as it is. A warehouse that
 * serves more jobs than before has its free stock kept for those that wait.
 */
export async function updateWarehouse(ctx: Ctx, input: { warehouseId: string; name: string; state?: string; isActive: boolean }): Promise<void> {
  requireOps(ctx);
  const serves = await inTx(ctx.db, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Warehouse" WHERE "id" = ${input.warehouseId} FOR UPDATE`;
    const current = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
    if (!current) throw new NotFoundError('Warehouse not found.');
    const name = await cleanWarehouseName(tx, input.name, current.id);
    const state = input.state === undefined ? current.state : cleanWarehouseState(input.state);
    if (name === current.name && state === current.state && input.isActive === current.isActive) return false;
    // What open jobs take from here is held here, so a warehouse with nothing on its shelves has nothing to give either.
    // Finished jobs keep its name on their lists.
    if (!input.isActive && current.isActive) {
      const balances = await loadStockBalances(tx, { warehouseId: current.id });
      if ([...balances.values()].some((b) => b.onShelf !== 0 || b.held !== 0)) throw new ConflictError('Goods are on record at this warehouse. Count them out, or wait until they are gone, before switching it off.');
    }
    await tx.warehouse.update({ where: { id: current.id }, data: { name, state, isActive: input.isActive } }).catch(sameNameError);
    await audit(tx, ctx, {
      action: 'warehouse.update',
      entityType: 'Warehouse',
      entityId: current.id,
      summary: `Updated the warehouse ${name}${input.isActive === current.isActive ? '' : input.isActive ? ': switched on again' : ': switched off'}`,
      before: { name: current.name, state: current.state, isActive: current.isActive },
      after: { name, state, isActive: input.isActive },
    });
    return input.isActive && (state !== current.state || !current.isActive);
  });
  if (serves) await keepStockForJobs(ctx, (await loadStockBalancesAt(ctx.db, input.warehouseId)).map((b) => b.equipmentId));
}

/** What is free at a warehouse, item by item. */
async function loadStockBalancesAt(db: DbOrTx, warehouseId: string) {
  return [...(await loadStockBalances(db, { warehouseId })).values()].filter((b) => b.free > 0);
}

// ---------------------------------------------------------------------------
// How the stock stands
// ---------------------------------------------------------------------------

export interface StockRow {
  equipmentId: string;
  equipment: string;
  category: EquipmentCategory;
  isActive: boolean;
  onShelf: number;
  held: number;
  free: number;
}

export interface WarehouseStock {
  warehouse: WarehouseRow;
  items: StockRow[];
}

const CATEGORY_PLACE: Record<string, number> = { PANEL: 0, INVERTER: 1, BATTERY: 2, OTHER: 3 };

/** Every warehouse with what is on record there, item by item. */
export async function listStock(ctx: Ctx): Promise<WarehouseStock[]> {
  requireOps(ctx);
  const warehouses = await listWarehouses(ctx.db, { all: true });
  const balances = await loadStockBalances(ctx.db);
  const items = await ctx.db.equipment.findMany({ select: { id: true, name: true, category: true, isActive: true } });
  const itemOf = new Map(items.map((i) => [i.id, i]));
  return warehouses
    .map((warehouse) => ({
      warehouse,
      items: [...balances.values()]
        .filter((b) => b.warehouseId === warehouse.id && (b.onShelf !== 0 || b.held !== 0))
        .map((b) => {
          const item = itemOf.get(b.equipmentId)!;
          return { equipmentId: b.equipmentId, equipment: item.name, category: item.category as EquipmentCategory, isActive: item.isActive, onShelf: b.onShelf, held: b.held, free: b.free };
        })
        .sort((a, b) => (CATEGORY_PLACE[a.category] ?? 9) - (CATEGORY_PLACE[b.category] ?? 9) || a.equipment.localeCompare(b.equipment)),
    }))
    .filter((w) => w.warehouse.isActive || w.items.length > 0);
}

/**
 * Keeps what is free in stock for every job that waits for it: the step the purchasing page
 * offers. The same rule as after every step that moves goods, over all the items at once.
 */
export async function keepStockForWaitingJobs(ctx: Ctx): Promise<KeptForJobs> {
  requireOps(ctx);
  return keepStockForJobs(ctx, await itemsWaitedFor(ctx.db));
}

export interface WarehouseView {
  warehouse: WarehouseRow;
  /** Every item in the catalogue that is on record here or can be counted. */
  items: (StockRow & { heldBy: { orderId: string; orderNo: string; customerName: string; quantity: number }[] })[];
  /** Counts and goods gone out, latest first. */
  movements: { id: string; reason: StockReason; label: string; equipment: string; quantity: number; counted: number | null; orderNo: string | null; orderId: string | null; note: string; at: Date; by: string | null }[];
  /** Arrivals here, latest first. */
  arrivals: { purchaseOrderId: string; poNumber: string; equipment: string; quantity: number; orderNo: string | null; arrivedOn: Date }[];
}

export async function getWarehouse(ctx: Ctx, warehouseId: string): Promise<WarehouseView> {
  requireOps(ctx);
  const warehouse = await ctx.db.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true, name: true, state: true, isActive: true } });
  if (!warehouse) throw new NotFoundError('Warehouse not found.');
  const balances = await loadStockBalances(ctx.db, { warehouseId });
  const items = await ctx.db.equipment.findMany({ select: { id: true, name: true, category: true, isActive: true } });
  const orderIds = [...new Set([...balances.values()].flatMap((b) => [...b.heldBy.keys()]))];
  const orders = orderIds.length === 0 ? [] : await ctx.db.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNo: true, customer: { select: { firstName: true, lastName: true } } } });
  const orderOf = new Map(orders.map((o) => [o.id, o]));
  const rows = items
    .filter((i) => i.isActive || balances.has(stockKey(i.id, warehouseId)))
    .map((i) => {
      const b = balances.get(stockKey(i.id, warehouseId));
      return {
        equipmentId: i.id,
        equipment: i.name,
        category: i.category as EquipmentCategory,
        isActive: i.isActive,
        onShelf: b?.onShelf ?? 0,
        held: b?.held ?? 0,
        free: b?.free ?? 0,
        heldBy: [...(b?.heldBy ?? new Map<string, number>())]
          .filter(([, quantity]) => quantity !== 0)
          .map(([orderId, quantity]) => ({ orderId, orderNo: orderOf.get(orderId)?.orderNo ?? '', customerName: orderOf.get(orderId) ? fullName(orderOf.get(orderId)!.customer) : '', quantity }))
          .sort((a, b) => a.orderNo.localeCompare(b.orderNo)),
      };
    })
    .sort((a, b) => (CATEGORY_PLACE[a.category] ?? 9) - (CATEGORY_PLACE[b.category] ?? 9) || a.equipment.localeCompare(b.equipment));
  const moves = await ctx.db.stockMovement.findMany({
    where: { warehouseId },
    select: { id: true, reason: true, quantity: true, counted: true, note: true, createdAt: true, createdById: true, orderId: true, equipment: { select: { name: true } }, order: { select: { orderNo: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  const people = await ctx.db.user.findMany({ where: { id: { in: [...new Set(moves.flatMap((m) => (m.createdById ? [m.createdById] : [])))] } }, select: { id: true, name: true } });
  const personOf = new Map(people.map((p) => [p.id, p.name]));
  const arrived = await ctx.db.purchaseOrderLine.findMany({
    where: { arrivedWarehouseId: warehouseId },
    select: { quantity: true, arrivedOn: true, equipment: { select: { name: true } }, order: { select: { orderNo: true } }, purchaseOrder: { select: { id: true, poNumber: true } } },
    orderBy: [{ arrivedOn: 'desc' }, { id: 'desc' }],
    take: 50,
  });
  return {
    warehouse,
    items: rows,
    movements: moves.map((m) => ({
      id: m.id,
      reason: m.reason as StockReason,
      label: STOCK_REASON_LABEL[m.reason as StockReason] ?? m.reason,
      equipment: m.equipment.name,
      quantity: m.quantity,
      counted: m.counted,
      orderNo: m.order?.orderNo ?? null,
      orderId: m.orderId,
      note: m.note,
      at: m.createdAt,
      by: m.createdById ? (personOf.get(m.createdById) ?? null) : null,
    })),
    arrivals: arrived.map((a) => ({ purchaseOrderId: a.purchaseOrder.id, poNumber: a.purchaseOrder.poNumber, equipment: a.equipment.name, quantity: a.quantity, orderNo: a.order?.orderNo ?? null, arrivedOn: a.arrivedOn! })),
  };
}

// ---------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------

export interface StockCountInput {
  warehouseId: string;
  /** What was counted on the shelf, item by item: goods held for jobs included. Items left out were not counted. */
  counts: { equipmentId: string; counted: number }[];
  note?: string;
  /**
   * Fewer are on the shelf than are held for jobs, and none of them went to a site: take the
   * difference back from what the CRM kept for jobs by itself. Without it such a count is
   * refused, because nothing here can tell goods that are gone from goods the electrician
   * took along without anybody saying so.
   */
  takeBackKept?: boolean;
}

/**
 * Operations counts what is on a warehouse's shelves, goods held for jobs included. The
 * difference to what is on record goes to free stock. The first count of a warehouse is its
 * opening stock. What a count adds to free stock is kept for the jobs that wait for it.
 *
 * A count below what is held for jobs is refused: most of the time the goods went to a site and
 * nobody said so, and that is said on the job. Where they did not, the person counting says so
 * (`takeBackKept`): what the CRM kept for jobs by itself then comes back, the job accepted last
 * first, and those jobs are told. What a person took for a job, and what came in for one, stays
 * that job's either way, so a count that is still below it is refused.
 */
export async function recordStockCount(ctx: Ctx, input: StockCountInput): Promise<{ counted: number; changed: number; givenBack: number }> {
  const actor = requireOps(ctx);
  const note = tidy(input.note).slice(0, 500);
  const errors = new FieldErrors();
  const counts = input.counts.filter((c) => c.equipmentId);
  for (const c of counts) if (!Number.isInteger(c.counted) || c.counted < 0 || c.counted > 1_000_000) errors.add(`count-${c.equipmentId}`, 'Enter what is on the shelf, as a whole number.');
  if (new Set(counts.map((c) => c.equipmentId)).size !== counts.length) errors.add('counts', 'Each item is counted once.');
  if (counts.length === 0) errors.add('counts', 'Enter what you counted.');
  errors.throwIfAny();
  const result = await inTx(ctx.db, async (tx) => {
    const warehouse = await tx.warehouse.findUnique({ where: { id: input.warehouseId }, select: { id: true, name: true, isActive: true } });
    if (!warehouse) throw new NotFoundError('Warehouse not found.');
    if (!warehouse.isActive) throw new ConflictError('This warehouse is switched off.');
    const items = await tx.equipment.findMany({ where: { id: { in: counts.map((c) => c.equipmentId) } }, select: { id: true, name: true } });
    const nameOf = new Map(items.map((i) => [i.id, i.name]));
    if (items.length !== counts.length) throw new ValidationError('Please correct the highlighted fields.', { counts: 'Count items from the catalogue.' });
    const counted = counts.map((c) => c.equipmentId);
    // The jobs the CRM keeps these for are locked before the items, where they may be asked to give units back.
    const locked = new Set(input.takeBackKept ? await lockJobs(tx, await jobsKeptFor(tx, counted, warehouse.id)) : []);
    await lockItems(tx, counted);
    const balancesNow = () => loadStockBalances(tx, { equipmentIds: counted, warehouseId: warehouse.id });
    let balances = await balancesNow();
    let cameBack = 0;
    if (input.takeBackKept) {
      for (const c of counts) {
        const b = balances.get(stockKey(c.equipmentId, warehouse.id));
        if (b && c.counted < b.held) cameBack += await giveBackKeptStock(tx, ctx, { equipmentId: c.equipmentId, warehouseId: warehouse.id, short: b.held - c.counted, why: 'A count found fewer on the shelf than were held for jobs.' }, locked);
      }
      if (cameBack > 0) balances = await balancesNow();
    }
    const short = new FieldErrors();
    const below: string[] = [];
    for (const c of counts) {
      const b = balances.get(stockKey(c.equipmentId, warehouse.id));
      if (b && c.counted < b.held) {
        const jobs = await tx.order.findMany({ where: { id: { in: [...b.heldBy.keys()] } }, select: { orderNo: true }, orderBy: { orderNo: 'asc' } });
        short.add(`count-${c.equipmentId}`, `${b.held} are held here for ${jobs.map((j) => j.orderNo).join(', ')}. Say on the job what went to the site, or what is damaged or lost, then count again.`);
        below.push(c.equipmentId);
      }
    }
    // The other way out goes with the refusal, where it leads somewhere: some of what is held was kept by the CRM itself.
    if (input.takeBackKept && below.length > 0) short.add('takeBackKept', 'What is still held here was taken for a job by a person, or came in for that job. Say on the job what happened to it.');
    else if (below.length > 0 && (await jobsKeptFor(tx, below, warehouse.id)).length > 0) short.add('takeBackKept', 'Or, if none of them went to a site, tick this and count again.');
    short.throwIfAny();
    const now = nowOf(ctx);
    let changed = 0;
    for (const c of counts) {
      const onShelf = balances.get(stockKey(c.equipmentId, warehouse.id))?.onShelf ?? 0;
      const difference = c.counted - onShelf;
      if (difference !== 0) changed++;
      await tx.stockMovement.create({ data: { id: newId('stk'), equipmentId: c.equipmentId, warehouseId: warehouse.id, reason: 'COUNT', quantity: difference, counted: c.counted, note, createdAt: now, createdById: actor.id } });
    }
    await audit(tx, ctx, {
      action: 'stock.count',
      entityType: 'Warehouse',
      entityId: warehouse.id,
      summary: `Counted ${counts.length} item${counts.length === 1 ? '' : 's'} at ${warehouse.name}${changed > 0 ? `, ${changed} different from the record` : ''}`,
      after: { counts: counts.map((c) => ({ equipment: nameOf.get(c.equipmentId), counted: c.counted, was: balances.get(stockKey(c.equipmentId, warehouse.id))?.onShelf ?? 0 })), note },
    });
    return { counted: counts.length, changed, givenBack: cameBack };
  });
  await keepStockForJobs(ctx, counts.map((c) => c.equipmentId));
  return result;
}

// ---------------------------------------------------------------------------
// Goods held for a job that leave the warehouse
// ---------------------------------------------------------------------------

export interface HeldGoodsOutInput {
  orderId: string;
  equipmentId: string;
  warehouseId: string;
  quantity: number;
  /** "SENT": they went to the site (delivered, or picked up by the electrician). "LOST": damaged or lost. */
  reason: string;
  note?: string;
}

/**
 * Goods held for a job leave the warehouse: they went to the site, or they were found damaged or
 * lost. What went to the site is the job's from now on. What is damaged or lost has to be
 * replaced: the job needs that many again. What is free in stock is kept for it at once; without
 * any, it goes back to To order.
 */
export async function recordHeldGoodsOut(ctx: Ctx, input: HeldGoodsOutInput): Promise<void> {
  const actor = requireOps(ctx);
  const errors = new FieldErrors();
  if (input.reason !== 'SENT' && input.reason !== 'LOST') errors.add('reason', 'Say whether they went to the site, or are damaged or lost.');
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 9999) errors.add('quantity', 'Enter how many, as a whole number from 1.');
  const note = tidy(input.note).slice(0, 500);
  if (input.reason === 'LOST' && !note) errors.add('note', 'Say what happened to them.');
  errors.throwIfAny();
  const reason = input.reason as 'SENT' | 'LOST';
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    await lockItems(tx, [input.equipmentId]);
    const line = await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: input.equipmentId } }, include: { equipment: { select: { name: true } } } });
    if (!line) throw new NotFoundError('This is not on the job’s list.');
    const warehouse = await tx.warehouse.findUnique({ where: { id: input.warehouseId }, select: { id: true, name: true } });
    if (!warehouse) throw new NotFoundError('Warehouse not found.');
    const held = (await loadStockBalances(tx, { equipmentIds: [input.equipmentId], warehouseId: warehouse.id })).get(stockKey(input.equipmentId, warehouse.id))?.heldBy.get(order.id) ?? 0;
    if (input.quantity > held) throw new ValidationError('Please correct the highlighted fields.', { quantity: held <= 0 ? `Nothing is held for this job at ${warehouse.name}.` : `Only ${held} are held for this job at ${warehouse.name}.` });
    const before = await supplyStates(tx, [order.id]);
    await tx.stockMovement.create({ data: { id: newId('stk'), equipmentId: input.equipmentId, warehouseId: warehouse.id, orderId: order.id, reason, quantity: -input.quantity, note, createdAt: nowOf(ctx), createdById: actor.id } });
    const name = line.equipment?.name ?? line.text;
    const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
    const words = reason === 'SENT' ? `Sent to the site from ${warehouse.name}: ${times(input.quantity, name)}` : `Damaged or lost at ${warehouse.name}: ${times(input.quantity, name)}${note ? ` (${note})` : ''}\nThey have to be replaced. Goods: ${supplyDetail(supply)}`;
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: reason === 'SENT' ? 'Goods sent to the site' : 'Goods damaged or lost', body: words }], before);
    await audit(tx, ctx, {
      action: reason === 'SENT' ? 'stock.sent' : 'stock.lost',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: ${reason === 'SENT' ? 'sent to the site' : 'damaged or lost'} from ${warehouse.name}: ${times(input.quantity, name)}`,
      after: { equipment: name, warehouse: warehouse.name, quantity: input.quantity, note },
    });
  });
  if (reason === 'LOST') await keepStockForJobs(ctx, [input.equipmentId]);
}

export interface GoodsOutTakenBack {
  warehouse: string;
  /** The shelf was counted after the goods were said to have left it: it is to be counted again. */
  countAgain: boolean;
}

/**
 * Goods were said to have left a warehouse for a job by mistake: sent to the site, or damaged or
 * lost. The entry is taken out, so they are on the shelf again and held for the job. A write-off
 * taken back: the job no longer needs that many again, so what its line took from stock to
 * replace them is free again, as far as it has not left the shelf, and goes to the jobs that wait
 * for it. While the job is being arranged: a job that is done has used its goods, and "done" is
 * taken back first. A count is not rewritten: where the shelf was counted since, the result says
 * to count it again.
 */
export async function takeBackGoodsOut(ctx: Ctx, input: { orderId: string; movementId: string }): Promise<GoodsOutTakenBack> {
  const actor = requireOps(ctx);
  const where = { id: input.movementId, orderId: input.orderId, reason: { in: ['SENT', 'LOST'] } };
  let replaced: string | null = null;
  const result = await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    const found = await tx.stockMovement.findFirst({ where, select: { equipmentId: true } });
    if (!found) throw new NotFoundError('This entry is no longer there.');
    await lockItems(tx, [found.equipmentId]);
    // Read again now that the item is locked.
    const movement = await tx.stockMovement.findFirst({ where, include: { equipment: { select: { name: true } }, warehouse: { select: { name: true, isActive: true } } } });
    if (!movement) throw new NotFoundError('This entry is no longer there.');
    if (!movement.warehouse.isActive) throw new ConflictError(`${movement.warehouse.name} is no longer in use. Switch it on again first.`);
    const lost = movement.reason === 'LOST';
    const quantity = 0 - movement.quantity;
    const before = await supplyStates(tx, [order.id]);
    await tx.stockMovement.delete({ where: { id: movement.id } });

    // A write-off taken back: the line takes no more from stock than the job needs now. Never units that have left the shelf.
    let freed = 0;
    const line = lost ? await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: movement.equipmentId } } }) : null;
    if (line && line.fromStock > 0 && line.stockWarehouseId) {
      const stillLost = await tx.stockMovement.aggregate({ where: { orderId: order.id, equipmentId: movement.equipmentId, reason: 'LOST' }, _sum: { quantity: true } });
      const wanted = keptWithin({ quantity: line.quantity, fromStock: line.fromStock, otherSupply: line.otherSupply }, 0 - (stillLost._sum.quantity ?? 0));
      const held = (await loadStockBalances(tx, { equipmentIds: [movement.equipmentId], warehouseId: line.stockWarehouseId })).get(stockKey(movement.equipmentId, line.stockWarehouseId))?.heldBy.get(order.id) ?? 0;
      freed = Math.max(0, Math.min(line.fromStock - wanted, held));
      if (freed > 0) await tx.jobEquipment.update({ where: { id: line.id }, data: { fromStock: line.fromStock - freed, ...(line.fromStock - freed === 0 ? { stockWarehouseId: null } : {}), updatedById: actor.id } });
    }

    const countAgain = await countedSince(tx, movement, movement.createdAt);
    const goods = times(quantity, movement.equipment.name);
    const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
    const body = [
      `Back on the shelf at ${movement.warehouse.name}, held for the job: ${goods}`,
      ...(freed > 0 ? [`No longer taken from stock to replace them: ${times(freed, movement.equipment.name)}`] : []),
      ...(lost ? [`Goods: ${supplyDetail(supply)}`] : []),
      ...(countAgain ? [`${movement.warehouse.name} was counted since they were said to have left: count them there again.`] : []),
    ];
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: lost ? 'Goods not damaged or lost after all' : 'Goods not sent to the site after all', body: body.join('\n') }], before);
    await audit(tx, ctx, {
      action: lost ? 'stock.lost_undone' : 'stock.sent_undone',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: ${lost ? 'not damaged or lost after all' : 'not sent to the site after all'}, back at ${movement.warehouse.name}: ${goods}`,
      before: { equipment: movement.equipment.name, warehouse: movement.warehouse.name, quantity, note: movement.note, at: movement.createdAt },
      after: { freed, countAgain },
    });
    if (freed > 0) replaced = movement.equipmentId;
    return { warehouse: movement.warehouse.name, countAgain };
  });
  // What the line no longer takes is free: for the jobs that wait for it.
  if (replaced) await keepStockForJobs(ctx, [replaced]);
  return result;
}
