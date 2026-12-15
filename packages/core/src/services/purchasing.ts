// Ordering and deliveries. Operations keeps a list of suppliers and a catalogue of equipment,
// lists on each job what it needs, enters the purchase orders placed with suppliers and marks
// what has arrived. Nothing here stores how a job stands: that is worked out from these rows
// (see supply.ts). All of it is operations' side of an order, which sales does not follow.
import type { Db, DbOrTx, Tx } from '@bluven/db';
import { actorId, inTx, nowOf, systemCtx, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import { EQUIPMENT_CATEGORIES, can, formatDateOnly, fullName, payByFor, supplyDetail, todayDateOnly, type EquipmentCategory, type SupplyState } from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { withJobLock } from './jobs';
import { notifyRoles } from './notify';
import { lockForOperations } from './operations';
import { loadOrderState, lockOrder } from './orders';
import { jobNeeds, supplyStates } from './supply';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations does the ordering.');
  return ctx.actor;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const tidy = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
const times = (quantity: number, name: string): string => `${quantity} × ${name}`;

function wholeNumber(errors: FieldErrors, field: string, value: number, min: number, max: number, message: string): number {
  if (!Number.isInteger(value) || value < min || value > max) errors.add(field, message);
  return value;
}

// ---------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------

export interface SupplierRow {
  id: string;
  name: string;
  /** The days the supplier gives to pay, counted from the day of the order. */
  termsDays: number;
  contact: string;
  isActive: boolean;
  /** How many purchase orders have been entered for this supplier. */
  purchaseOrders: number;
}

/** The suppliers, by name. Without `all`, only those an order can be placed with today. */
export async function listSuppliers(db: DbOrTx, opts: { all?: boolean } = {}): Promise<SupplierRow[]> {
  const rows = await db.supplier.findMany({
    where: opts.all ? {} : { isActive: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, termsDays: true, contact: true, isActive: true, _count: { select: { purchaseOrders: true } } },
  });
  return rows.map(({ _count, ...r }) => ({ ...r, purchaseOrders: _count.purchaseOrders }));
}

export interface SupplierInput {
  name: string;
  termsDays: number;
  contact?: string;
}

async function cleanSupplier(db: DbOrTx, input: SupplierInput, exceptId: string | null): Promise<{ name: string; termsDays: number; contact: string }> {
  const errors = new FieldErrors();
  const name = tidy(input.name);
  const contact = tidy(input.contact);
  if (!name) errors.add('name', 'Enter the supplier’s name.');
  else if (name.length > 100) errors.add('name', 'Use at most 100 characters.');
  if (contact.length > 200) errors.add('contact', 'Use at most 200 characters.');
  const termsDays = wholeNumber(errors, 'termsDays', input.termsDays, 0, 365, 'Enter the days as a whole number from 0 to 365.');
  if (name && name.length <= 100) {
    const same = await db.supplier.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { isActive: true } });
    if (same) errors.add('name', same.isActive ? 'Already on the list.' : 'Already on the list, switched off. Switch that entry on again instead.');
  }
  errors.throwIfAny();
  return { name, termsDays, contact };
}

export async function createSupplier(ctx: Ctx, input: SupplierInput): Promise<{ id: string; name: string }> {
  requireOps(ctx);
  const data = await cleanSupplier(ctx.db, input, null);
  const id = newId('sup');
  await ctx.db.supplier.create({ data: { id, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
  await audit(ctx.db, ctx, { action: 'supplier.create', entityType: 'Supplier', entityId: id, summary: `Added the supplier ${data.name}`, after: data });
  return { id, name: data.name };
}

/**
 * Changes a supplier, or switches it off or on. One that is switched off can no longer be chosen
 * for a new order; the orders already entered keep it. Changing the days changes what the next
 * order is given, not the ones already entered.
 */
export async function updateSupplier(ctx: Ctx, input: SupplierInput & { supplierId: string; isActive: boolean }): Promise<void> {
  requireOps(ctx);
  const current = await ctx.db.supplier.findUnique({ where: { id: input.supplierId } });
  if (!current) throw new NotFoundError('Supplier not found.');
  const data = { ...(await cleanSupplier(ctx.db, input, current.id)), isActive: input.isActive };
  const before = { name: current.name, termsDays: current.termsDays, contact: current.contact, isActive: current.isActive };
  if (JSON.stringify(before) === JSON.stringify(data)) return;
  await ctx.db.supplier.update({ where: { id: current.id }, data });
  await audit(ctx.db, ctx, { action: 'supplier.update', entityType: 'Supplier', entityId: current.id, summary: `Updated the supplier ${data.name}${data.isActive === current.isActive ? '' : data.isActive ? ': switched on again' : ': switched off'}`, before, after: data });
}

// ---------------------------------------------------------------------------
// The catalogue of equipment
// ---------------------------------------------------------------------------

export interface EquipmentRow {
  id: string;
  category: EquipmentCategory;
  name: string;
  isActive: boolean;
  /** How many jobs have it on their list. */
  jobs: number;
}

const categoryOf = (value: string): EquipmentCategory => ((EQUIPMENT_CATEGORIES as readonly string[]).includes(value) ? (value as EquipmentCategory) : 'OTHER');

/** The catalogue: panels, inverters, batteries, then the rest, each by name. Without `all`, only what can be chosen today. */
export async function listEquipment(db: DbOrTx, opts: { all?: boolean } = {}): Promise<EquipmentRow[]> {
  const rows = await db.equipment.findMany({ where: opts.all ? {} : { isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, category: true, name: true, isActive: true, _count: { select: { needs: true } } } });
  const place = (c: EquipmentCategory) => EQUIPMENT_CATEGORIES.indexOf(c);
  return rows.map(({ _count, category, ...r }) => ({ ...r, category: categoryOf(category), jobs: _count.needs })).sort((a, b) => place(a.category) - place(b.category));
}

export interface EquipmentInput {
  category: string;
  name: string;
}

async function cleanEquipment(db: DbOrTx, input: EquipmentInput, exceptId: string | null): Promise<{ category: EquipmentCategory; name: string }> {
  const errors = new FieldErrors();
  const name = tidy(input.name);
  if (!(EQUIPMENT_CATEGORIES as readonly string[]).includes(input.category)) errors.add('category', 'Choose what kind of equipment this is.');
  if (!name) errors.add('name', 'Enter the make and model.');
  else if (name.length > 120) errors.add('name', 'Use at most 120 characters.');
  if (name && name.length <= 120) {
    const same = await db.equipment.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { isActive: true } });
    if (same) errors.add('name', same.isActive ? 'Already in the catalogue.' : 'Already in the catalogue, switched off. Switch that entry on again instead.');
  }
  errors.throwIfAny();
  return { category: input.category as EquipmentCategory, name };
}

export async function createEquipment(ctx: Ctx, input: EquipmentInput): Promise<{ id: string; name: string }> {
  requireOps(ctx);
  const data = await cleanEquipment(ctx.db, input, null);
  const id = newId('eqp');
  await ctx.db.equipment.create({ data: { id, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
  await audit(ctx.db, ctx, { action: 'equipment.create', entityType: 'Equipment', entityId: id, summary: `Added ${data.name} to the catalogue`, after: data });
  return { id, name: data.name };
}

/** Changes an entry, or switches it off or on. What is switched off can no longer be chosen; the jobs and orders that have it keep it. */
export async function updateEquipment(ctx: Ctx, input: EquipmentInput & { equipmentId: string; isActive: boolean }): Promise<void> {
  requireOps(ctx);
  const current = await ctx.db.equipment.findUnique({ where: { id: input.equipmentId } });
  if (!current) throw new NotFoundError('Equipment not found.');
  const data = { ...(await cleanEquipment(ctx.db, input, current.id)), isActive: input.isActive };
  const before = { category: current.category, name: current.name, isActive: current.isActive };
  if (JSON.stringify(before) === JSON.stringify(data)) return;
  await ctx.db.equipment.update({ where: { id: current.id }, data });
  await audit(ctx.db, ctx, { action: 'equipment.update', entityType: 'Equipment', entityId: current.id, summary: `Updated ${data.name} in the catalogue${data.isActive === current.isActive ? '' : data.isActive ? ': switched on again' : ': switched off'}`, before, after: data });
}

// ---------------------------------------------------------------------------
// What happens on a job when its equipment moves
// ---------------------------------------------------------------------------

interface JobNote {
  orderId: string;
  /** The heading on the timeline. */
  summary: string;
  body: string;
}

/** The jobs a change touches, locked in one order so that two changes at once cannot wait for each other. */
async function lockJobs(tx: Tx, orderIds: Iterable<string | null>): Promise<string[]> {
  const ids = [...new Set([...orderIds].filter((id): id is string => !!id))].sort();
  for (const id of ids) await lockOrder(tx, id);
  return ids;
}

/**
 * Writes on each job's timeline what happened to its equipment, on operations' side. A job whose
 * goods are all here from this moment says so, and operations is told: the electrician and the
 * customer have been waiting for exactly that.
 */
async function noteOnJobs(tx: Tx, ctx: Ctx, notes: JobNote[], before: Map<string, SupplyState>): Promise<void> {
  if (notes.length === 0) return;
  const after = await supplyStates(tx, notes.map((n) => n.orderId));
  for (const note of notes) {
    const order = await tx.order.findUnique({ where: { id: note.orderId }, select: { id: true, orderNo: true, customerId: true, stage: true, sideState: true, opsJob: { select: { supplyTracked: true } } } });
    if (!order) continue;
    const complete = !!order.opsJob?.supplyTracked && order.stage === 'IN_PROGRESS' && order.sideState === 'NONE' && after.get(order.id) === 'ARRIVED' && before.get(order.id) !== 'ARRIVED';
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'HANDOFF',
      summary: note.summary,
      body: complete ? `${note.body}\nEverything this job needs is here: the electrician and the customer can be booked.` : note.body,
      payload: { items: ['purchase'] },
      opsSide: true,
    });
    if (complete) {
      await notifyRoles(tx, ctx, ['OPS'], {
        type: 'ops.goods_arrived',
        title: `${order.orderNo}: the goods are here`,
        body: 'Everything this job needs has arrived. The electrician and the customer can be booked.',
        href: `/ops/orders/${order.id}#job`,
        orderId: order.id,
        inAppOnly: true,
        // What comes next is as much for the person who marked the arrival as for their colleagues.
        includeActor: true,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// What a job needs
// ---------------------------------------------------------------------------

export interface JobEquipmentInput {
  orderId: string;
  equipmentId: string;
  quantity: number;
  /** How many of them are taken from stock. The rest has to be on a purchase order. */
  fromStock: number;
}

/**
 * Puts a piece of equipment on the job's list, or changes how many of it the job needs and how
 * many of those come from stock. Possible while the job is being arranged. A job from before
 * equipment was listed here follows its list from the first entry.
 */
export async function setJobEquipment(ctx: Ctx, input: JobEquipmentInput): Promise<void> {
  const actor = requireOps(ctx);
  const errors = new FieldErrors();
  if (!input.equipmentId) errors.add('equipmentId', 'Choose the equipment.');
  wholeNumber(errors, 'quantity', input.quantity, 1, 9999, 'Enter how many, as a whole number from 1.');
  wholeNumber(errors, 'fromStock', input.fromStock, 0, 9999, 'Enter how many come from stock, as a whole number.');
  if (!errors.has('quantity') && !errors.has('fromStock') && input.fromStock > input.quantity) errors.add('fromStock', 'No more can come from stock than the job needs.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { supplyTracked: true } });
    const current = await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: input.equipmentId } } });
    const equipment = await tx.equipment.findUnique({ where: { id: input.equipmentId }, select: { name: true, isActive: true } });
    // What was switched off stays on the jobs that have it, and cannot be put on another.
    if (!equipment || (!equipment.isActive && !current)) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: 'Choose the equipment from the catalogue.' });
    if (current && current.quantity === input.quantity && current.fromStock === input.fromStock) return;
    const before = await supplyStates(tx, [order.id]);
    if (current) await tx.jobEquipment.update({ where: { id: current.id }, data: { quantity: input.quantity, fromStock: input.fromStock, updatedById: actor.id } });
    else await tx.jobEquipment.create({ data: { id: newId('jeq'), orderId: order.id, equipmentId: input.equipmentId, quantity: input.quantity, fromStock: input.fromStock, createdAt: nowOf(ctx), updatedById: actor.id } });
    if (!job.supplyTracked) await tx.opsJob.update({ where: { orderId: order.id }, data: { supplyTracked: true, updatedById: actor.id } });
    const source = input.fromStock === 0 ? '' : input.fromStock === input.quantity ? ', from stock' : `, ${input.fromStock} of them from stock`;
    const needs = (await jobNeeds(tx, [order.id])).get(order.id) ?? [];
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Operations updated the job', body: `Equipment: ${supplyDetail(needs)}\n${current ? 'Now' : 'Listed'}: ${times(input.quantity, equipment.name)}${source}` }], job.supplyTracked ? before : new Map());
    await audit(tx, ctx, {
      action: current ? 'ops.equipment_change' : 'ops.equipment_add',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: equipment ${current ? 'changed' : 'listed'}: ${times(input.quantity, equipment.name)}`,
      before: current ? { quantity: current.quantity, fromStock: current.fromStock } : undefined,
      after: { equipment: equipment.name, quantity: input.quantity, fromStock: input.fromStock },
    });
  });
}

/**
 * Takes a piece of equipment off the job's list. What was ordered for the job stays on its
 * purchase order and comes in for stock: the supplier is still sending it.
 */
export async function removeJobEquipment(ctx: Ctx, input: { orderId: string; needId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    const current = await tx.jobEquipment.findFirst({ where: { id: input.needId, orderId: order.id }, include: { equipment: { select: { name: true } } } });
    if (!current) return;
    const before = await supplyStates(tx, [order.id]);
    await tx.jobEquipment.delete({ where: { id: current.id } });
    const toStock = await tx.purchaseOrderLine.updateMany({ where: { orderId: order.id, equipmentId: current.equipmentId }, data: { orderId: null } });
    const needs = (await jobNeeds(tx, [order.id])).get(order.id) ?? [];
    const kept = toStock.count > 0 ? '\nWhat was ordered for this job now comes in for stock.' : '';
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Operations updated the job', body: `Equipment: ${supplyDetail(needs)}\nTaken off the list: ${times(current.quantity, current.equipment.name)}${kept}` }], before);
    await audit(tx, ctx, {
      action: 'ops.equipment_remove',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: equipment taken off the list: ${times(current.quantity, current.equipment.name)}`,
      before: { equipment: current.equipment.name, quantity: current.quantity, fromStock: current.fromStock },
      after: { purchaseLinesMovedToStock: toStock.count },
    });
  });
}

// ---------------------------------------------------------------------------
// What is still to order
// ---------------------------------------------------------------------------

const BEING_ARRANGED = { stage: 'IN_PROGRESS', sideState: 'NONE', opsJob: { isNot: null } } as const;

export interface OpenNeed {
  /** The line on the job's list. */
  needId: string;
  orderId: string;
  orderNo: string;
  customerName: string;
  equipmentId: string;
  equipment: string;
  category: EquipmentCategory;
  /** How many are neither taken from stock nor on a purchase order. */
  missing: number;
}

/** What the jobs being arranged still need ordered, the job that was accepted first at the top. */
export async function listOpenNeeds(ctx: Ctx): Promise<OpenNeed[]> {
  requireOps(ctx);
  const orders = await ctx.db.order.findMany({
    where: { ...BEING_ARRANGED, equipment: { some: {} } },
    select: { id: true, orderNo: true, customer: { select: { firstName: true, lastName: true } } },
    orderBy: [{ handedOverAt: 'asc' }, { id: 'asc' }],
    take: 500,
  });
  const needs = await jobNeeds(ctx.db, orders.map((o) => o.id));
  return orders.flatMap((o) =>
    (needs.get(o.id) ?? [])
      .filter((n) => n.missing > 0)
      .map((n) => ({ needId: n.id, orderId: o.id, orderNo: o.orderNo, customerName: fullName(o.customer), equipmentId: n.equipmentId, equipment: n.name, category: categoryOf(n.category), missing: n.missing })),
  );
}

/** The jobs something can be ordered for: the ones being arranged, the one accepted first at the top. */
export async function listJobsBeingArranged(ctx: Ctx): Promise<{ orderId: string; orderNo: string; customerName: string }[]> {
  requireOps(ctx);
  const orders = await ctx.db.order.findMany({ where: BEING_ARRANGED, select: { id: true, orderNo: true, customer: { select: { firstName: true, lastName: true } } }, orderBy: [{ handedOverAt: 'asc' }, { id: 'asc' }], take: 500 });
  return orders.map((o) => ({ orderId: o.id, orderNo: o.orderNo, customerName: fullName(o.customer) }));
}

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------

export interface PurchaseOrderInput {
  supplierId: string;
  /** Our number for the order. */
  poNumber: string;
  /** The number of the supplier's quote. */
  quoteNumber: string;
  orderedOn: Date | null;
  /** The day by which the supplier is to be paid. Null: the supplier's days, counted from the day of the order. */
  payBy: Date | null;
  note?: string;
}

interface CleanPurchaseOrder {
  supplierId: string;
  supplierName: string;
  poNumber: string;
  quoteNumber: string;
  orderedOn: Date;
  payBy: Date;
  note: string;
}

/**
 * An order is entered once it has been placed, so its three particulars are known: our number,
 * the number of the supplier's quote, and the day of the order, which with the supplier's days
 * gives the day the payment falls due.
 */
async function cleanPurchaseOrder(tx: DbOrTx, ctx: Ctx, input: PurchaseOrderInput, current: { id: string; supplierId: string } | null): Promise<CleanPurchaseOrder> {
  const errors = new FieldErrors();
  const poNumber = tidy(input.poNumber);
  const quoteNumber = tidy(input.quoteNumber);
  const note = (input.note ?? '').trim();
  if (!poNumber) errors.add('poNumber', 'Enter the number of the purchase order.');
  else if (poNumber.length > 50) errors.add('poNumber', 'Use at most 50 characters.');
  if (!quoteNumber) errors.add('quoteNumber', 'Enter the number of the supplier’s quote.');
  else if (quoteNumber.length > 50) errors.add('quoteNumber', 'Use at most 50 characters.');
  if (note.length > 2000) errors.add('note', 'Use at most 2,000 characters.');
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  if (!input.orderedOn) errors.add('orderedOn', 'Enter the day the order was placed.');
  else if (input.orderedOn.getTime() > today.getTime()) errors.add('orderedOn', 'An order is entered once it has been placed: this day is still to come.');
  if (input.orderedOn && input.payBy && input.payBy.getTime() < input.orderedOn.getTime()) errors.add('payBy', 'The payment cannot fall due before the order was placed.');
  const supplier = input.supplierId ? await tx.supplier.findUnique({ where: { id: input.supplierId }, select: { id: true, name: true, termsDays: true, isActive: true } }) : null;
  // A supplier that was switched off stays on the orders that have it.
  if (!supplier || (!supplier.isActive && supplier.id !== current?.supplierId)) errors.add('supplierId', 'Choose the supplier from the list.');
  if (poNumber && poNumber.length <= 50) {
    const same = await tx.purchaseOrder.findFirst({ where: { poNumber: { equals: poNumber, mode: 'insensitive' }, ...(current ? { id: { not: current.id } } : {}) }, select: { id: true } });
    if (same) errors.add('poNumber', 'A purchase order with this number has already been entered.');
  }
  errors.throwIfAny();
  const orderedOn = input.orderedOn!;
  return { supplierId: supplier!.id, supplierName: supplier!.name, poNumber, quoteNumber, orderedOn, payBy: input.payBy ?? payByFor(orderedOn, supplier!.termsDays), note };
}

const orderedBody = (po: { poNumber: string; supplierName: string }, items: string[]): string => `PO ${po.poNumber} from ${po.supplierName}: ${items.join(', ')}`;

/**
 * Enters an order that has been placed with a supplier. `needIds` are lines of jobs' lists this
 * order covers: for each, what is still missing goes on the order, marked for that job. Ticking
 * the lines of one job makes an order for one customer; ticking those of several makes one for
 * a batch. Lines for stock, or for anything else, are added afterwards.
 */
export async function createPurchaseOrder(ctx: Ctx, input: PurchaseOrderInput & { needIds?: string[] }): Promise<{ id: string }> {
  const actor = requireOps(ctx);
  return inTx(ctx.db, async (tx) => {
    const data = await cleanPurchaseOrder(tx, ctx, input, null);
    const picked = await tx.jobEquipment.findMany({ where: { id: { in: [...new Set(input.needIds ?? [])] } }, select: { id: true, orderId: true } });
    const orderIds = await lockJobs(tx, picked.map((p) => p.orderId));
    const before = await supplyStates(tx, orderIds);
    const needs = await jobNeeds(tx, orderIds);
    const now = nowOf(ctx);
    const id = newId('pur');
    const { supplierName, ...row } = data;
    await tx.purchaseOrder.create({ data: { id, ...row, createdAt: now, createdById: actor.id } });
    const notes: JobNote[] = [];
    const lines: { equipment: string; quantity: number; orderNo: string }[] = [];
    for (const orderId of orderIds) {
      const order = await loadOrderState(tx, orderId);
      // Only a job that is being arranged is ordered for. One that moved on in the meantime is left out.
      if (!order || order.stage !== 'IN_PROGRESS' || order.sideState !== 'NONE') continue;
      const wanted = (needs.get(orderId) ?? []).filter((n) => n.missing > 0 && picked.some((p) => p.id === n.id));
      if (wanted.length === 0) continue;
      await tx.purchaseOrderLine.createMany({ data: wanted.map((n) => ({ id: newId('pol'), purchaseOrderId: id, equipmentId: n.equipmentId, quantity: n.missing, orderId, createdAt: now })) });
      notes.push({ orderId, summary: 'Equipment ordered', body: orderedBody({ poNumber: data.poNumber, supplierName }, wanted.map((n) => times(n.missing, n.name))) });
      lines.push(...wanted.map((n) => ({ equipment: n.name, quantity: n.missing, orderNo: order.orderNo })));
    }
    await noteOnJobs(tx, ctx, notes, before);
    await audit(tx, ctx, { action: 'purchase.create', entityType: 'PurchaseOrder', entityId: id, summary: `Entered purchase order ${data.poNumber} with ${supplierName}`, after: { ...row, supplier: supplierName, lines } });
    return { id };
  });
}

/** Corrects the particulars of a purchase order, or the freight noted on it. Moving the day the payment falls due brings its reminder back. */
export async function updatePurchaseOrder(ctx: Ctx, input: PurchaseOrderInput & { purchaseOrderId: string; freightCents: number | null }): Promise<void> {
  requireOps(ctx);
  if (input.freightCents !== null && (!Number.isInteger(input.freightCents) || input.freightCents < 0 || input.freightCents > 100_000_000)) throw new ValidationError('Please correct the highlighted fields.', { freight: 'Enter the freight as an amount, or leave it empty.' });
  await inTx(ctx.db, async (tx) => {
    const current = await lockPurchaseOrder(tx, input.purchaseOrderId);
    const { supplierName, ...row } = await cleanPurchaseOrder(tx, ctx, input, current);
    const next = { ...row, freightCents: input.freightCents };
    const before = { supplierId: current.supplierId, poNumber: current.poNumber, quoteNumber: current.quoteNumber, orderedOn: current.orderedOn, payBy: current.payBy, note: current.note, freightCents: current.freightCents };
    if (JSON.stringify(before) === JSON.stringify(next)) return;
    const moved = current.payBy.getTime() !== next.payBy.getTime();
    await tx.purchaseOrder.update({ where: { id: current.id }, data: { ...next, ...(moved ? { payRemindedAt: null } : {}) } });
    await audit(tx, ctx, { action: 'purchase.update', entityType: 'PurchaseOrder', entityId: current.id, summary: `Updated purchase order ${next.poNumber} with ${supplierName}`, before, after: next });
  });
}

/** Locks a purchase order, so that two people working on it take turns. */
async function lockPurchaseOrder(tx: Tx, purchaseOrderId: string) {
  await tx.$queryRaw`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${purchaseOrderId} FOR UPDATE`;
  const po = await tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, include: { supplier: { select: { name: true } } } });
  if (!po) throw new NotFoundError('Purchase order not found.');
  return po;
}

/**
 * Adds a line to a purchase order: so many of one piece of equipment, for a job that is being
 * arranged or for stock.
 */
export async function addPurchaseLine(ctx: Ctx, input: { purchaseOrderId: string; equipmentId: string; quantity: number; orderId: string | null }): Promise<void> {
  requireOps(ctx);
  const errors = new FieldErrors();
  if (!input.equipmentId) errors.add('equipmentId', 'Choose the equipment.');
  wholeNumber(errors, 'quantity', input.quantity, 1, 9999, 'Enter how many, as a whole number from 1.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const po = await lockPurchaseOrder(tx, input.purchaseOrderId);
    const equipment = await tx.equipment.findUnique({ where: { id: input.equipmentId }, select: { name: true, isActive: true } });
    if (!equipment || !equipment.isActive) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: 'Choose the equipment from the catalogue.' });
    const orderIds = await lockJobs(tx, [input.orderId]);
    const order = input.orderId ? await loadOrderState(tx, input.orderId) : null;
    if (input.orderId && (!order || order.stage !== 'IN_PROGRESS' || order.sideState !== 'NONE')) throw new ValidationError('Please correct the highlighted fields.', { orderId: 'Choose a job that is being arranged, or order for stock.' });
    // What a job gets is what is on its list: anything else would arrive for it and count for nothing.
    if (order && !(await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: input.equipmentId } }, select: { id: true } }))) {
      throw new ValidationError('Please correct the highlighted fields.', { orderId: `${order.orderNo} does not have this on its equipment list. Put it on the list first, or order it for stock.` });
    }
    const before = await supplyStates(tx, orderIds);
    const lineId = newId('pol');
    await tx.purchaseOrderLine.create({ data: { id: lineId, purchaseOrderId: po.id, equipmentId: input.equipmentId, quantity: input.quantity, orderId: order?.id ?? null, createdAt: nowOf(ctx) } });
    if (order) await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Equipment ordered', body: orderedBody({ poNumber: po.poNumber, supplierName: po.supplier.name }, [times(input.quantity, equipment.name)]) }], before);
    await audit(tx, ctx, { action: 'purchase.line_add', entityType: 'PurchaseOrder', entityId: po.id, orderId: order?.id, customerId: order?.customerId, summary: `Purchase order ${po.poNumber}: added ${times(input.quantity, equipment.name)} ${order ? `for ${order.orderNo}` : 'for stock'}`, after: { lineId, equipment: equipment.name, quantity: input.quantity, orderNo: order?.orderNo ?? null } });
  });
}

/** Takes a line off a purchase order. One that has arrived has to be marked as not arrived first. */
export async function removePurchaseLine(ctx: Ctx, input: { lineId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const found = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, select: { purchaseOrderId: true } });
    if (!found) return;
    const po = await lockPurchaseOrder(tx, found.purchaseOrderId);
    const line = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, include: { equipment: { select: { name: true } } } });
    if (!line) return;
    if (line.arrivedOn) throw new ConflictError('These have arrived. Mark them as not arrived first.');
    const orderIds = await lockJobs(tx, [line.orderId]);
    const before = await supplyStates(tx, orderIds);
    await tx.purchaseOrderLine.delete({ where: { id: line.id } });
    if (line.orderId) {
      const needs = (await jobNeeds(tx, orderIds)).get(line.orderId) ?? [];
      await noteOnJobs(tx, ctx, [{ orderId: line.orderId, summary: 'Operations updated the job', body: `Equipment: ${supplyDetail(needs)}\nTaken off PO ${po.poNumber}: ${times(line.quantity, line.equipment.name)}` }], before);
    }
    await audit(tx, ctx, { action: 'purchase.line_remove', entityType: 'PurchaseOrder', entityId: po.id, orderId: line.orderId, summary: `Purchase order ${po.poNumber}: removed ${times(line.quantity, line.equipment.name)}`, before: { lineId: line.id, equipment: line.equipment.name, quantity: line.quantity, orderId: line.orderId } });
  });
}

export interface ArrivalInput {
  purchaseOrderId: string;
  /** The lines that have come in. */
  lineIds: string[];
  arrivedOn: Date | null;
  /** What it cost to bring the goods in. Null: leave what is noted as it is. */
  freightCents: number | null;
}

/**
 * Operations says that goods of a purchase order have arrived: all of it, or the lines that
 * came. The freight is noted here, when the bill for it is at hand. Nothing tracks a delivery
 * for them: it is marked by hand. A job whose goods are all here from this moment can have its
 * electrician and its customer booked, and operations is told so.
 */
export async function markPurchaseArrived(ctx: Ctx, input: ArrivalInput): Promise<void> {
  const actor = requireOps(ctx);
  const errors = new FieldErrors();
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  if (!input.arrivedOn) errors.add('arrivedOn', 'Enter the day the goods arrived.');
  else if (input.arrivedOn.getTime() > today.getTime()) errors.add('arrivedOn', 'This day is still to come.');
  if (input.freightCents !== null && (!Number.isInteger(input.freightCents) || input.freightCents < 0 || input.freightCents > 100_000_000)) errors.add('freight', 'Enter the freight as an amount, or leave it empty.');
  if (input.lineIds.length === 0) errors.add('lineIds', 'Tick what has arrived.');
  errors.throwIfAny();
  const arrivedOn = input.arrivedOn!;
  await inTx(ctx.db, async (tx) => {
    const po = await lockPurchaseOrder(tx, input.purchaseOrderId);
    if (arrivedOn.getTime() < po.orderedOn.getTime()) throw new ValidationError('Please correct the highlighted fields.', { arrivedOn: 'The goods cannot have arrived before they were ordered.' });
    const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id, id: { in: input.lineIds }, arrivedOn: null }, include: { equipment: { select: { name: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (lines.length === 0) throw new ConflictError('These are already marked as arrived.');
    const orderIds = await lockJobs(tx, lines.map((l) => l.orderId));
    const before = await supplyStates(tx, orderIds);
    await tx.purchaseOrderLine.updateMany({ where: { id: { in: lines.map((l) => l.id) } }, data: { arrivedOn, arrivedMarkedById: actor.id } });
    if (input.freightCents !== null) await tx.purchaseOrder.update({ where: { id: po.id }, data: { freightCents: input.freightCents } });
    const notes = orderIds.map((orderId) => ({ orderId, summary: 'Goods arrived', body: `PO ${po.poNumber} from ${po.supplier.name}, arrived on ${formatDateOnly(arrivedOn)}: ${lines.filter((l) => l.orderId === orderId).map((l) => times(l.quantity, l.equipment.name)).join(', ')}` }));
    await noteOnJobs(tx, ctx, notes, before);
    await audit(tx, ctx, {
      action: 'purchase.arrived',
      entityType: 'PurchaseOrder',
      entityId: po.id,
      summary: `Purchase order ${po.poNumber}: ${times(lines.reduce((sum, l) => sum + l.quantity, 0), 'unit')}${lines.length === 1 && lines[0]!.quantity === 1 ? '' : 's'} marked as arrived`,
      before: { freightCents: po.freightCents },
      after: { arrivedOn, lines: lines.map((l) => ({ equipment: l.equipment.name, quantity: l.quantity, orderId: l.orderId })), freightCents: input.freightCents ?? po.freightCents },
    });
  });
}

/** It turns out a line has not arrived after all. The job it is for waits for its goods again. */
export async function undoPurchaseArrival(ctx: Ctx, input: { lineId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const found = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, select: { purchaseOrderId: true } });
    if (!found) throw new NotFoundError('Purchase order not found.');
    const po = await lockPurchaseOrder(tx, found.purchaseOrderId);
    const line = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, include: { equipment: { select: { name: true } } } });
    if (!line || !line.arrivedOn) return;
    const orderIds = await lockJobs(tx, [line.orderId]);
    const before = await supplyStates(tx, orderIds);
    await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { arrivedOn: null, arrivedMarkedById: null } });
    if (line.orderId) {
      const needs = (await jobNeeds(tx, orderIds)).get(line.orderId) ?? [];
      await noteOnJobs(tx, ctx, [{ orderId: line.orderId, summary: 'Operations updated the job', body: `Equipment: ${supplyDetail(needs)}\nNot arrived after all, PO ${po.poNumber}: ${times(line.quantity, line.equipment.name)}` }], before);
    }
    await audit(tx, ctx, { action: 'purchase.arrival_undone', entityType: 'PurchaseOrder', entityId: po.id, orderId: line.orderId, summary: `Purchase order ${po.poNumber}: ${times(line.quantity, line.equipment.name)} marked as not arrived after all`, before: { arrivedOn: line.arrivedOn }, after: { arrivedOn: null } });
  });
}

/** Operations says the supplier has been paid, or that this was said by mistake. A paid order is no longer reminded about. */
export async function markPurchasePaid(ctx: Ctx, input: { purchaseOrderId: string; paidOn: Date | null }): Promise<void> {
  const actor = requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const po = await lockPurchaseOrder(tx, input.purchaseOrderId);
    if ((po.paidOn?.getTime() ?? null) === (input.paidOn?.getTime() ?? null)) return;
    if (input.paidOn) {
      const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
      if (input.paidOn.getTime() > today.getTime()) throw new ValidationError('Please correct the highlighted fields.', { paidOn: 'This day is still to come.' });
      if (input.paidOn.getTime() < po.orderedOn.getTime()) throw new ValidationError('Please correct the highlighted fields.', { paidOn: 'The payment cannot have gone out before the order was placed.' });
    }
    // Taking the mark back makes the order due again, with its reminder.
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { paidOn: input.paidOn, paidMarkedById: input.paidOn ? actor.id : null, ...(input.paidOn ? {} : { payRemindedAt: null }) } });
    await audit(tx, ctx, { action: 'purchase.paid', entityType: 'PurchaseOrder', entityId: po.id, summary: `Purchase order ${po.poNumber}: ${input.paidOn ? `paid on ${formatDateOnly(input.paidOn)}` : 'marked as not paid yet'}`, before: { paidOn: po.paidOn }, after: { paidOn: input.paidOn } });
  });
}

/** Removes a purchase order that was entered by mistake. Not possible once any of it has arrived or it has been paid. */
export async function deletePurchaseOrder(ctx: Ctx, input: { purchaseOrderId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const po = await lockPurchaseOrder(tx, input.purchaseOrderId);
    const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id }, include: { equipment: { select: { name: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (lines.some((l) => l.arrivedOn)) throw new ConflictError('Goods of this order have arrived, so it stays on record.');
    if (po.paidOn) throw new ConflictError('This order is marked as paid, so it stays on record.');
    const orderIds = await lockJobs(tx, lines.map((l) => l.orderId));
    const before = await supplyStates(tx, orderIds);
    await tx.purchaseOrder.delete({ where: { id: po.id } });
    const needs = await jobNeeds(tx, orderIds);
    const notes = orderIds.map((orderId) => ({ orderId, summary: 'Operations updated the job', body: `Equipment: ${supplyDetail(needs.get(orderId) ?? [])}\nPO ${po.poNumber} was removed: ${lines.filter((l) => l.orderId === orderId).map((l) => times(l.quantity, l.equipment.name)).join(', ')}` }));
    await noteOnJobs(tx, ctx, notes, before);
    await audit(tx, ctx, { action: 'purchase.delete', entityType: 'PurchaseOrder', entityId: po.id, summary: `Removed purchase order ${po.poNumber} with ${po.supplier.name}`, before: { poNumber: po.poNumber, quoteNumber: po.quoteNumber, orderedOn: po.orderedOn, payBy: po.payBy, lines: lines.map((l) => ({ equipment: l.equipment.name, quantity: l.quantity, orderId: l.orderId })) } });
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** How the payment stands: paid, overdue, due today or tomorrow, or not due yet. */
export type PaymentState = 'PAID' | 'OVERDUE' | 'DUE_SOON' | 'OPEN';

function paymentState(po: { payBy: Date; paidOn: Date | null }, today: Date): PaymentState {
  if (po.paidOn) return 'PAID';
  if (po.payBy.getTime() < today.getTime()) return 'OVERDUE';
  return po.payBy.getTime() - today.getTime() <= DAY_MS ? 'DUE_SOON' : 'OPEN';
}

export interface PurchaseOrderRow {
  id: string;
  poNumber: string;
  quoteNumber: string;
  supplier: string;
  orderedOn: Date;
  payBy: Date;
  paidOn: Date | null;
  payment: PaymentState;
  /** How many units are on the order, and how many of them have arrived. */
  units: number;
  unitsArrived: number;
  /** The jobs it has something for, by their order number. */
  jobs: string[];
  /** Some of it is for stock. */
  forStock: boolean;
  freightCents: number | null;
}

/**
 * The purchase orders that still need something done (goods to come, or the payment to go out),
 * the payment that falls due first at the top; or the ones that are finished, latest first.
 */
export async function listPurchaseOrders(ctx: Ctx, which: 'OPEN' | 'DONE'): Promise<PurchaseOrderRow[]> {
  requireOps(ctx);
  const rows = await ctx.db.purchaseOrder.findMany({
    where: which === 'OPEN' ? { OR: [{ paidOn: null }, { lines: { some: { arrivedOn: null } } }, { lines: { none: {} } }] } : { paidOn: { not: null }, lines: { some: {} }, NOT: { lines: { some: { arrivedOn: null } } } },
    select: {
      id: true,
      poNumber: true,
      quoteNumber: true,
      orderedOn: true,
      payBy: true,
      paidOn: true,
      freightCents: true,
      supplier: { select: { name: true } },
      lines: { select: { quantity: true, arrivedOn: true, order: { select: { orderNo: true } } } },
    },
    orderBy: which === 'OPEN' ? [{ payBy: 'asc' }, { id: 'asc' }] : [{ orderedOn: 'desc' }, { id: 'desc' }],
    take: which === 'OPEN' ? 500 : 100,
  });
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  return rows.map((po) => ({
    id: po.id,
    poNumber: po.poNumber,
    quoteNumber: po.quoteNumber,
    supplier: po.supplier.name,
    orderedOn: po.orderedOn,
    payBy: po.payBy,
    paidOn: po.paidOn,
    payment: paymentState(po, today),
    units: po.lines.reduce((sum, l) => sum + l.quantity, 0),
    unitsArrived: po.lines.reduce((sum, l) => sum + (l.arrivedOn ? l.quantity : 0), 0),
    jobs: [...new Set(po.lines.flatMap((l) => (l.order ? [l.order.orderNo] : [])))].sort(),
    forStock: po.lines.some((l) => !l.order),
    freightCents: po.freightCents,
  }));
}

export interface PurchaseOrderView {
  id: string;
  poNumber: string;
  quoteNumber: string;
  supplierId: string;
  supplier: string;
  orderedOn: Date;
  payBy: Date;
  paidOn: Date | null;
  payment: PaymentState;
  freightCents: number | null;
  note: string;
  enteredBy: string | null;
  lines: {
    id: string;
    equipment: string;
    category: EquipmentCategory;
    quantity: number;
    arrivedOn: Date | null;
    /** The job these are for. Null: for stock. */
    job: { orderId: string; orderNo: string; customerName: string; active: boolean } | null;
  }[];
  /** Nothing of it has arrived and it is not paid: it can still be removed. */
  canDelete: boolean;
}

export async function getPurchaseOrder(ctx: Ctx, purchaseOrderId: string): Promise<PurchaseOrderView> {
  requireOps(ctx);
  const po = await ctx.db.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    include: {
      supplier: { select: { name: true } },
      lines: {
        select: { id: true, quantity: true, arrivedOn: true, equipment: { select: { name: true, category: true } }, order: { select: { id: true, orderNo: true, stage: true, sideState: true, customer: { select: { firstName: true, lastName: true } } } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!po) throw new NotFoundError('Purchase order not found.');
  const enteredBy = po.createdById ? await ctx.db.user.findUnique({ where: { id: po.createdById }, select: { name: true } }) : null;
  return {
    id: po.id,
    poNumber: po.poNumber,
    quoteNumber: po.quoteNumber,
    supplierId: po.supplierId,
    supplier: po.supplier.name,
    orderedOn: po.orderedOn,
    payBy: po.payBy,
    paidOn: po.paidOn,
    payment: paymentState(po, todayDateOnly(nowOf(ctx), getConfig().timeZone)),
    freightCents: po.freightCents,
    note: po.note,
    enteredBy: enteredBy?.name ?? null,
    lines: po.lines.map((l) => ({
      id: l.id,
      equipment: l.equipment.name,
      category: categoryOf(l.equipment.category),
      quantity: l.quantity,
      arrivedOn: l.arrivedOn,
      job: l.order ? { orderId: l.order.id, orderNo: l.order.orderNo, customerName: fullName(l.order.customer), active: l.order.sideState === 'NONE' && l.order.stage === 'IN_PROGRESS' } : null,
    })),
    canDelete: !po.paidOn && po.lines.every((l) => !l.arrivedOn),
  };
}

/** For the workbench: how many jobs still need something ordered, and how many purchase orders wait for goods or for their payment. */
export async function purchasingCounts(ctx: Ctx): Promise<{ jobsToOrder: number; awaitingGoods: number; unpaid: number }> {
  requireOps(ctx);
  const [needs, awaitingGoods, unpaid] = await Promise.all([
    listOpenNeeds(ctx),
    ctx.db.purchaseOrder.count({ where: { lines: { some: { arrivedOn: null } } } }),
    ctx.db.purchaseOrder.count({ where: { paidOn: null } }),
  ]);
  return { jobsToOrder: new Set(needs.map((n) => n.orderId)).size, awaitingGoods, unpaid };
}

// ---------------------------------------------------------------------------
// The reminder to pay
// ---------------------------------------------------------------------------

/**
 * The day before a supplier is to be paid, operations is reminded, once for each order. An
 * order whose day has already come without a reminder is reminded straight away. Marking it as
 * paid ends it; moving the day brings the reminder back.
 */
export async function runPurchasingReminders(base: Ctx | Db): Promise<{ paymentReminders: number }> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  const result = { paymentReminders: 0 };
  await withJobLock(ctx.db, 760106, async () => {
    const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
    const tomorrow = new Date(today.getTime() + DAY_MS);
    const due = await ctx.db.purchaseOrder.findMany({ where: { paidOn: null, payRemindedAt: null, payBy: { lte: tomorrow } }, select: { id: true }, orderBy: [{ payBy: 'asc' }, { id: 'asc' }], take: 500 });
    for (const { id } of due) {
      await inTx(ctx.db, async (tx) => {
        const po = await lockPurchaseOrder(tx, id);
        if (po.paidOn || po.payRemindedAt || po.payBy.getTime() > tomorrow.getTime()) return;
        await tx.purchaseOrder.update({ where: { id }, data: { payRemindedAt: nowOf(ctx) } });
        const when = po.payBy.getTime() === tomorrow.getTime() ? 'tomorrow' : po.payBy.getTime() === today.getTime() ? 'today' : `since ${formatDateOnly(po.payBy)}`;
        await notifyRoles(tx, ctx, ['OPS'], {
          type: 'ops.supplier_payment',
          title: `PO ${po.poNumber}: ${po.supplier.name} is to be paid ${when === 'tomorrow' || when === 'today' ? when : `(due ${when})`}`,
          body: `Ordered on ${formatDateOnly(po.orderedOn)}, payment due on ${formatDateOnly(po.payBy)}. Mark the order as paid once the money has gone out.`,
          href: `/ops/purchasing/${id}`,
        });
        result.paymentReminders++;
      });
    }
    return true;
  });
  return result;
}
