// What is done with the stock. Operations adds the warehouses, counts what is on their shelves (the
// first count is the opening stock), and says when goods held for a job leave a warehouse: delivered
// to the customer, or found damaged or lost. Arrivals are marked on the purchase orders
// (purchasing.ts), goods brought over from one warehouse to another in transfers.ts. Each of these
// writes what came and went into the ledger (ledger.ts), and how much is on the shelf, held and free
// is worked out from that (supply.ts). The pages that show it are read in stockview.ts.
// Operations' side only.
import type { DbOrTx, Tx } from '@bluven/db';
import { actorId, inTx, nowOf, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import { AU_STATES, can, deliveryState, formatDateOnly, keptWithin, onShelves, onTheWay, stockKey, supplyDetail, supplyState, todayDateOnly, trimKept, usedAtJobDone } from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { lockItems, lockJobs, noteOnJobs, times } from './joblist';
import { KEPT_SELECT, keptOfRows, setKept } from './kept';
import { STANDING, book, takeBack } from './ledger';
import { matchWaitingLines } from './matching';
import { lockForOperations } from './operations';
import type { OrderState } from './orders';
import { giveBackKeptStock, jobsKeptFor, keepStockForJobs } from './stockkeep';
import { countedSince, jobLines, jobSupplies, loadStockBalances, supplyOfJob, supplyStates } from './supply';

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
  /** The states whose jobs the CRM keeps this warehouse's stock for by itself, such as "NSW". None: jobs anywhere. */
  states: string[];
  /** Where it is, for an electrician who picks goods up there. Empty: not on record. */
  address: string;
  isActive: boolean;
}

/** The warehouses, by name. Without `all`, only those goods can come in at or be taken from today. */
export async function listWarehouses(db: DbOrTx, opts: { all?: boolean } = {}): Promise<WarehouseRow[]> {
  return db.warehouse.findMany({ where: opts.all ? {} : { isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, states: true, address: true, isActive: true } });
}

/** Where a warehouse is, on one line, as it is shown to an electrician. */
function cleanWarehouseAddress(value: string | undefined): string {
  const address = tidy(value ?? '');
  if (address.length > 200) throw new ValidationError('Please correct the highlighted fields.', { address: 'Use at most 200 characters.' });
  return address;
}

/** The states a warehouse serves, as the form has them, in the usual order. None: jobs anywhere. */
function cleanWarehouseStates(values: readonly string[] | undefined): string[] {
  const chosen = new Set((values ?? []).map((v) => v.trim().toUpperCase()).filter(Boolean));
  if ([...chosen].some((v) => !(AU_STATES as readonly string[]).includes(v))) throw new ValidationError('Please correct the highlighted fields.', { states: 'Choose from the states, or none for jobs anywhere.' });
  return AU_STATES.filter((s) => chosen.has(s));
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

export async function createWarehouse(ctx: Ctx, input: { name: string; states?: readonly string[]; address?: string }): Promise<{ id: string; name: string }> {
  requireOps(ctx);
  const name = await cleanWarehouseName(ctx.db, input.name, null);
  const states = cleanWarehouseStates(input.states);
  const address = cleanWarehouseAddress(input.address);
  const id = newId('whs');
  await ctx.db.warehouse.create({ data: { id, name, states, address, createdAt: nowOf(ctx), createdById: actorId(ctx) } }).catch(sameNameError);
  await audit(ctx.db, ctx, { action: 'warehouse.create', entityType: 'Warehouse', entityId: id, summary: `Added the warehouse ${name}`, after: { name, states, address } });
  return { id, name };
}

/**
 * Renames a warehouse, says where it is and which states' jobs it serves, or switches it off or on.
 * One is switched off only once nothing is on its shelves or on its way there. `states` or `address`
 * left out: as they are. A warehouse that serves more jobs than before has what is free there, and
 * what is on its way there for stock, kept for those that wait.
 */
export async function updateWarehouse(ctx: Ctx, input: { warehouseId: string; name: string; states?: readonly string[]; address?: string; isActive: boolean }): Promise<void> {
  requireOps(ctx);
  const serves = await inTx(ctx.db, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Warehouse" WHERE "id" = ${input.warehouseId} FOR UPDATE`;
    const current = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
    if (!current) throw new NotFoundError('Warehouse not found.');
    const name = await cleanWarehouseName(tx, input.name, current.id);
    const states = input.states === undefined ? current.states : cleanWarehouseStates(input.states);
    const address = input.address === undefined ? current.address : cleanWarehouseAddress(input.address);
    const sameStates = states.join() === current.states.join();
    if (name === current.name && sameStates && address === current.address && input.isActive === current.isActive) return false;
    // What open jobs take from here is held here, so a warehouse with nothing on its shelves has nothing to give either.
    // Finished jobs keep its name on their lists.
    if (!input.isActive && current.isActive) {
      const balances = await loadStockBalances(tx, { warehouseId: current.id });
      if ([...balances.values()].some((b) => b.onShelf !== 0 || b.held !== 0)) throw new ConflictError('Goods are on record at this warehouse. Count them out, or wait until they are gone, before switching it off.');
      if ((await tx.stockTransfer.count({ where: { toWarehouseId: current.id, arrivedOn: null } })) > 0) throw new ConflictError('Goods are on their way to this warehouse. Mark them as arrived, or take the transfer back, before switching it off.');
      const ordered = await tx.purchaseOrder.findFirst({ where: { shipToWarehouseId: current.id, lines: { some: { arrivedOn: null } } }, select: { poNumber: true }, orderBy: [{ orderedOn: 'asc' }, { id: 'asc' }] });
      if (ordered) throw new ConflictError(`PO ${ordered.poNumber} is on its way to this warehouse. Change where it goes, or mark it as arrived, before switching it off.`);
    }
    await tx.warehouse.update({ where: { id: current.id }, data: { name, states, address, isActive: input.isActive } }).catch(sameNameError);
    await audit(tx, ctx, {
      action: 'warehouse.update',
      entityType: 'Warehouse',
      entityId: current.id,
      summary: `Updated the warehouse ${name}${input.isActive === current.isActive ? '' : input.isActive ? ': switched on again' : ': switched off'}`,
      before: { name: current.name, states: current.states, address: current.address, isActive: current.isActive },
      after: { name, states, address, isActive: input.isActive },
    });
    return input.isActive && (!sameStates || !current.isActive);
  });
  if (serves) await keepStockForJobs(ctx, await itemsToHave(ctx.db, input.warehouseId));
}

/** The items something is free of at a warehouse, and those that are on their way there for stock. */
async function itemsToHave(db: DbOrTx, warehouseId: string): Promise<string[]> {
  const free = [...(await loadStockBalances(db, { warehouseId })).values()].filter((b) => b.free > 0);
  const ordered = await db.purchaseOrderLine.findMany({ where: { orderId: null, arrivedOn: null, purchaseOrder: { shipToWarehouseId: warehouseId } }, select: { equipmentId: true } });
  const moving = await db.stockTransfer.findMany({ where: { orderId: null, arrivedOn: null, toWarehouseId: warehouseId }, select: { equipmentId: true } });
  return [...free, ...ordered, ...moving].map((i) => i.equipmentId);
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
   * Fewer are on the shelf than are held for jobs, and none of them went to a customer: take the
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
 * A count below what is held for jobs is refused: most of the time the goods went to a customer and
 * nobody said so, and that is said on the job. Where they did not, the person counting says so
 * (`takeBackKept`): what the CRM kept for jobs by itself then comes back, the job accepted last
 * first, and those jobs are told. What a person took for a job, and what came in for one, stays
 * that job's either way, so a count that is still below it is refused.
 */
export async function recordStockCount(ctx: Ctx, input: StockCountInput): Promise<{ counted: number; changed: number; givenBack: number }> {
  requireOps(ctx);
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
        short.add(`count-${c.equipmentId}`, `${b.held} are held here for ${jobs.map((j) => j.orderNo).join(', ')}. Say on the job what went to the customer already, or what is damaged or lost, then count again.`);
        below.push(c.equipmentId);
      }
    }
    // The other way out goes with the refusal, where it leads somewhere: some of what is held was kept by the CRM itself.
    if (input.takeBackKept && below.length > 0) short.add('takeBackKept', 'What is still held here was taken for a job by a person, or came in for that job. Say on the job what happened to it.');
    else if (below.length > 0 && (await jobsKeptFor(tx, below, warehouse.id)).length > 0) short.add('takeBackKept', 'Or, if none of them went to a customer, tick this and count again.');
    short.throwIfAny();
    const now = nowOf(ctx);
    let changed = 0;
    for (const c of counts) {
      const onShelf = balances.get(stockKey(c.equipmentId, warehouse.id))?.onShelf ?? 0;
      const difference = c.counted - onShelf;
      if (difference !== 0) changed++;
      await book(tx, ctx, [{ equipmentId: c.equipmentId, warehouseId: warehouse.id, reason: 'COUNT', quantity: difference, counted: c.counted, note }], now);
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
  // Goods somebody counts are goods the lists of jobs may be waiting for under other words.
  await matchWaitingLines(ctx);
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
  /** "SENT": they went to the customer's (delivered, or picked up by the electrician). "LOST": damaged or lost. */
  reason: string;
  note?: string;
}

/**
 * Some of the goods held for a job leave the warehouse: they went to the customer's, or they were
 * found damaged or lost. For all that the job needs, see markDelivered. What went to the
 * customer's is the job's from now on. What is damaged or lost has to be
 * replaced: the job needs that many again. What is free in stock is kept for it at once; without
 * any, it goes back to To order.
 */
export async function recordHeldGoodsOut(ctx: Ctx, input: HeldGoodsOutInput): Promise<void> {
  requireOps(ctx);
  const errors = new FieldErrors();
  if (input.reason !== 'SENT' && input.reason !== 'LOST') errors.add('reason', 'Say whether they went to the customer, or are damaged or lost.');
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
    await book(tx, ctx, [{ equipmentId: input.equipmentId, warehouseId: warehouse.id, orderId: order.id, reason, quantity: -input.quantity, note }]);
    const name = line.equipment?.name ?? line.text;
    const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
    const words = reason === 'SENT' ? `Brought to the customer from ${warehouse.name}: ${times(input.quantity, name)}` : `Damaged or lost at ${warehouse.name}: ${times(input.quantity, name)}${note ? ` (${note})` : ''}\nThey have to be replaced. Goods: ${supplyDetail(supply)}`;
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: reason === 'SENT' ? 'Goods brought to the customer' : 'Goods damaged or lost', body: words }], before);
    await audit(tx, ctx, {
      action: reason === 'SENT' ? 'stock.sent' : 'stock.lost',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: ${reason === 'SENT' ? 'brought to the customer' : 'damaged or lost'} from ${warehouse.name}: ${times(input.quantity, name)}`,
      after: { equipment: name, warehouse: warehouse.name, quantity: input.quantity, note },
    });
  });
  if (reason === 'LOST') await keepStockForJobs(ctx, [input.equipmentId]);
}

// ---------------------------------------------------------------------------
// The delivery to the customer
// ---------------------------------------------------------------------------

/**
 * The equipment of a job is with the customer: what the job needs and was still held for it at
 * our warehouses was brought there on `deliveredOn`, and is off the shelves from now on. Only once
 * everything the job needs is here: goods that are still to come cannot have been delivered. What
 * a supplier brings straight to the customer is marked as arrived on its purchase order, and needs
 * no step of its own. What is held beyond what the job needs stays at the warehouse, and is free
 * once the job is done. A job from before the list was kept here only gets the day. `pickedUp`: the
 * electrician fetched them, which takes them off the shelves the same way.
 */
export async function markDelivered(ctx: Ctx, input: { orderId: string; deliveredOn: Date | null; pickedUp?: boolean }): Promise<void> {
  requireOps(ctx);
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  const { deliveredOn, pickedUp = false } = input;
  if (!deliveredOn) throw new ValidationError('Please correct the highlighted fields.', { deliveredOn: pickedUp ? 'Enter the day it was picked up.' : 'Enter the day it was delivered.' });
  if (deliveredOn.getTime() > today.getTime()) throw new ValidationError('Please correct the highlighted fields.', { deliveredOn: 'This day is still to come.' });
  await inTx(ctx.db, async (tx) => goodsLeft(tx, ctx, await lockForOperations(tx, input.orderId, ['IN_PROGRESS']), { on: deliveredOn, pickedUp }));
}

/**
 * The goods of a job leave our warehouses: for the customer's house, or with the electrician who
 * fetches them. Part of the step that says so, which has locked the order.
 */
export async function goodsLeft(tx: Tx, ctx: Ctx, order: OrderState, how: { on: Date; pickedUp: boolean }): Promise<void> {
  const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
  const supply = await supplyOfJob(tx, job);
  if (supply && supplyState(supply) !== 'ARRIVED') {
    throw new ConflictError(supply.checkDue ? 'Check this job’s list against the quote first.' : how.pickedUp ? 'The goods for this job are not all here yet, so they cannot all have been picked up.' : 'The goods for this job are not all here yet, so they cannot all be with the customer.');
  }
  const state = deliveryState({ supply, deliveryMode: job.deliveryMode, deliveryEta: job.deliveryEta, deliveredOn: job.deliveredOn });
  if (state === 'NOTHING') throw new ConflictError('Nothing has to be delivered for this job.');
  if (state === 'DELIVERED') throw new ConflictError(job.deliveryMode === 'PICKUP' ? 'The electrician has the equipment already.' : 'The equipment is with the customer already.');
  const now = nowOf(ctx);
  const before = await supplyStates(tx, [order.id]);
  const lines = ((await jobLines(tx, [order.id])).get(order.id) ?? []).filter((l) => l.kind === 'GOODS' && l.equipmentId);
  const items = lines.map((l) => l.equipmentId!);
  await lockItems(tx, items);
  const balances = items.length === 0 ? [] : [...(await loadStockBalances(tx, { equipmentIds: items })).values()].filter((b) => (b.heldBy.get(order.id) ?? 0) > 0);
  const names = new Map((await tx.warehouse.findMany({ select: { id: true, name: true } })).map((w) => [w.id, w.name]));
  const said: string[] = [];
  for (const line of lines) {
    const held = balances
      .filter((b) => b.equipmentId === line.equipmentId)
      .map((b) => ({ warehouseId: b.warehouseId, quantity: b.heldBy.get(order.id) ?? 0 }))
      .sort((a, b) => (names.get(a.warehouseId) ?? '').localeCompare(names.get(b.warehouseId) ?? ''));
    for (const out of usedAtJobDone({ quantity: line.quantity, otherSupply: line.otherSupply, onSite: line.onSite, sent: 0 }, held)) {
      await book(tx, ctx, [{ equipmentId: line.equipmentId!, warehouseId: out.warehouseId, orderId: order.id, reason: 'SENT', quantity: -out.quantity, happenedOn: how.on }], now);
      said.push(`From ${names.get(out.warehouseId) ?? 'the warehouse'}: ${times(out.quantity, line.name)}`);
    }
  }
  const mode = how.pickedUp ? 'PICKUP' : 'DELIVERY';
  // The goods that left carry the moment kept on the job, which is how the step is taken back.
  await tx.opsJob.update({ where: { orderId: order.id }, data: { deliveryMode: mode, deliveredOn: how.on, deliveredAt: now, deliveredById: actorId(ctx), ...(actorId(ctx) ? { updatedById: actorId(ctx) } : {}) } });
  const on = formatDateOnly(how.on);
  await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: how.pickedUp ? 'Equipment picked up by the electrician' : 'Equipment delivered to the customer', body: [how.pickedUp ? `Picked up on ${on}` : `Delivered on ${on}`, ...said].join('\n') }], before);
  await audit(tx, ctx, { action: 'ops.delivered', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: equipment ${how.pickedUp ? 'picked up by the electrician' : 'delivered to the customer'}`, before: { deliveryMode: job.deliveryMode, deliveredOn: null }, after: { deliveryMode: mode, deliveredOn: how.on, goods: said } });
}

/**
 * The equipment was said to be with the customer by mistake. What the step took off the shelves is
 * back on them, held for the job. Where a shelf was counted since, the result says to count it
 * again. While the job is being arranged: one that is done is taken back first.
 */
export async function markNotDelivered(ctx: Ctx, input: { orderId: string }): Promise<{ countAgain: boolean }> {
  requireOps(ctx);
  return inTx(ctx.db, async (tx) => goodsBack(tx, ctx, await lockForOperations(tx, input.orderId, ['IN_PROGRESS'])));
}

/** The goods of a job never left: what the step took off the shelves is back on them. Part of the step that says so, which has locked the order. */
export async function goodsBack(tx: Tx, ctx: Ctx, order: OrderState): Promise<{ countAgain: boolean }> {
  const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
  const pickedUp = job.deliveryMode === 'PICKUP';
  if (!job.deliveredOn) throw new ConflictError(pickedUp ? 'The equipment is not marked as picked up.' : 'The equipment is not marked as delivered.');
  const before = await supplyStates(tx, [order.id]);
  const out = job.deliveredAt ? await tx.stockMovement.findMany({ where: { orderId: order.id, reason: 'SENT', createdAt: job.deliveredAt, ...STANDING }, include: { equipment: { select: { name: true } }, warehouse: { select: { name: true, isActive: true } } }, orderBy: { id: 'asc' } }) : [];
  const closed = out.find((m) => !m.warehouse.isActive);
  if (closed) throw new ConflictError(`${closed.warehouse.name} is no longer in use. Switch it on again first.`);
  await lockItems(tx, out.map((m) => m.equipmentId));
  await takeBack(tx, ctx, out);
  await tx.opsJob.update({ where: { orderId: order.id }, data: { deliveredOn: null, deliveredAt: null, deliveredById: null, ...(actorId(ctx) ? { updatedById: actorId(ctx) } : {}) } });
  const said = out.map((m) => `Back on the shelf at ${m.warehouse.name}, held for the job: ${times(-m.quantity, m.equipment.name)}`);
  const recount: string[] = [];
  for (const m of out) if (await countedSince(tx, m, m.createdAt)) recount.push(m.warehouse.name);
  for (const name of [...new Set(recount)]) said.push(`${name} was counted since they were said to have left: count them there again.`);
  await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: pickedUp ? 'Equipment not picked up after all' : 'Equipment not delivered after all', body: said.join('\n') }], before);
  await audit(tx, ctx, { action: 'ops.delivered_undone', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: equipment ${pickedUp ? 'not picked up after all' : 'not delivered after all'}`, before: { deliveredOn: job.deliveredOn }, after: { deliveredOn: null, goods: said } });
  return { countAgain: recount.length > 0 };
}

export interface GoodsOutTakenBack {
  warehouse: string;
  /** The shelf was counted after the goods were said to have left it: it is to be counted again. */
  countAgain: boolean;
}

/**
 * Goods were said to have left a warehouse for a job by mistake: brought to the customer, or
 * damaged or lost. They are on the shelf again and held for the job. A write-off taken back: the
 * job no longer needs that many again, so what its line took from stock to replace them is free
 * again, as far as it has not left the shelf, and goes to the jobs that wait for it: what is still
 * on its way for it first. While the job is being arranged: a job that is done has used its goods, and "done" is
 * taken back first. A count is not rewritten: where the shelf was counted since, the result says
 * to count it again.
 */
export async function takeBackGoodsOut(ctx: Ctx, input: { orderId: string; movementId: string }): Promise<GoodsOutTakenBack> {
  const actor = requireOps(ctx);
  const where = { id: input.movementId, orderId: input.orderId, reason: { in: ['SENT', 'LOST'] }, ...STANDING };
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
    await takeBack(tx, ctx, [movement]);
    // Part of a delivery: not everything is with the customer any more.
    await tx.opsJob.updateMany({ where: { orderId: order.id, deliveredAt: movement.createdAt }, data: { deliveredOn: null, deliveredAt: null, deliveredById: null, updatedById: actor.id } });

    // A write-off taken back: the line takes no more from stock than the job needs now. Never units that have left the shelf.
    let freed = 0;
    const line = lost ? await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: movement.equipmentId } }, select: { id: true, quantity: true, otherSupply: true, kept: { select: KEPT_SELECT } } }) : null;
    if (line && line.kept.length > 0) {
      const has = keptOfRows(line.kept);
      const units = onShelves(has) + onTheWay(has);
      const stillLost = await tx.stockMovement.aggregate({ where: { orderId: order.id, equipmentId: movement.equipmentId, reason: 'LOST' }, _sum: { quantity: true } });
      const wanted = keptWithin({ quantity: line.quantity, kept: units, otherSupply: line.otherSupply }, 0 - (stillLost._sum.quantity ?? 0));
      const balances = await loadStockBalances(tx, { equipmentIds: [movement.equipmentId] });
      const left = trimKept(has, wanted, (k) => (k.kind === 'SHELF' ? k.quantity - Math.max(0, balances.get(stockKey(movement.equipmentId, k.id))?.heldBy.get(order.id) ?? 0) : 0));
      freed = units - onShelves(left) - onTheWay(left);
      if (freed > 0) await setKept(tx, ctx, line.id, left);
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
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: lost ? 'Goods not damaged or lost after all' : 'Goods not brought to the customer after all', body: body.join('\n') }], before);
    await audit(tx, ctx, {
      action: lost ? 'stock.lost_undone' : 'stock.sent_undone',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: ${lost ? 'not damaged or lost after all' : 'not brought to the customer after all'}, back at ${movement.warehouse.name}: ${goods}`,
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
