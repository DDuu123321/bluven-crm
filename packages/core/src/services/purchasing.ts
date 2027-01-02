// Ordering and deliveries. Operations keeps a list of suppliers and a catalogue of equipment,
// keeps on each job the list of what the customer bought, enters the purchase orders placed with
// suppliers and marks what has arrived, and where. Nothing here stores how a job stands: that is
// worked out from these rows (see supply.ts). All of it is operations' side of an order, which
// sales does not follow.
import { Prisma, type Db, type DbOrTx, type Tx } from '@bluven/db';
import { actorId, inTx, nowOf, systemCtx, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import {
  EQUIPMENT_CATEGORIES,
  LINE_KINDS,
  LINE_KIND_LABEL,
  MAX_BATTERY_WH,
  MAX_INVERTER_WATTS,
  MAX_PANEL_WATTS,
  MIN_BATTERY_WH,
  can,
  formatCents,
  formatDateOnly,
  fullName,
  keptWithin,
  onShelves,
  onTheWay,
  payByFor,
  servesState,
  sourceKey,
  sourceOf,
  stockKey,
  supplyDetail,
  todayDateOnly,
  trimKept,
  type EquipmentCategory,
  type KeptUnits,
  type LineKind,
  type LineSource,
  type SourceRef,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { IN_USE, findEquipment, type EquipmentFound, type EquipmentQuery } from './catalogue';
import { withJobLock } from './jobs';
import { lockItems, lockJobs, movePurchaseLinesToStock, moveTransfersToStock, noteOnJobs, times, type JobNote } from './joblist';
import { KEPT_SELECT, keptOf, keptOfRows, noLongerWaits, placeOfKept, setKept, type KeptAt, type KeptRow } from './kept';
import { STANDING, book, takeBackOf } from './ledger';
import { joinTheList } from './library';
import { matchWaitingLines } from './matching';
import { notifyRoles } from './notify';
import { lockForOperations } from './operations';
import { loadOrderState, type OrderState } from './orders';
import { acceptedQuoteReading, quoteDifferences } from './quotelist';
import { jobsKeptFor, jobsKeptOn, keepStockForJobs, keptCameIn, keptNotIn, letGoOfComing, type KeptTurned } from './stockkeep';
import { OPEN_JOB, isOpenJob, jobSupplies, loadStockBalances, supplyStates } from './supply';
import { freeStockOf, type FreeAt } from './transfers';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations does the ordering.');
  return ctx.actor;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const tidy = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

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
  /** The maker and the model number. Empty: not known. */
  brand: string;
  model: string;
  /** The product line, and the company whose product it is on the official list. Empty: not known. */
  series: string;
  maker: string;
  /** It is known in Pylon. */
  fromPylon: boolean;
  /** It is on the official list of approved products, and the last day its approval holds. Null: not known. */
  listed: boolean;
  approvedUntil: Date | null;
  /** The company counts it among the models it works with, and a job, an order, a shelf or a customer's house has it. */
  inUse: boolean;
  used: boolean;
  /** What one costs us, without GST. Null: not entered yet. */
  priceCents: number | null;
  /** What one weighs, in grams. Null: not entered yet. */
  weightGrams: number | null;
  /** The rated power: of a panel in W DC, of an inverter, or the one built into a battery, in W AC. Null: not entered yet, or there is none. */
  watts: number | null;
  /** What a battery can give, and what stands on its label, in Wh. Null: not entered yet, or not a battery. */
  usableWh: number | null;
  nominalWh: number | null;
  /** How many years the maker answers for it, and for what it yields. Null: not entered yet. */
  warrantyYears: number | null;
  outputWarrantyYears: number | null;
  /** How many jobs have it on their list. */
  jobs: number;
}

const categoryOf = (value: string): EquipmentCategory => ((EQUIPMENT_CATEGORIES as readonly string[]).includes(value) ? (value as EquipmentCategory) : 'OTHER');

const EQUIPMENT_ROW = {
  id: true,
  category: true,
  name: true,
  isActive: true,
  brand: true,
  model: true,
  series: true,
  maker: true,
  pylonSku: true,
  listKey: true,
  approvedUntil: true,
  inUse: true,
  priceCents: true,
  weightGrams: true,
  watts: true,
  usableWh: true,
  nominalWh: true,
  warrantyYears: true,
  outputWarrantyYears: true,
  _count: { select: { needs: true, lines: true, movements: true, transfers: true, devices: true } },
} as const satisfies Prisma.EquipmentSelect;

const equipmentRowOf = ({ _count, category, pylonSku, listKey, ...r }: Prisma.EquipmentGetPayload<{ select: typeof EQUIPMENT_ROW }>): EquipmentRow => ({
  ...r,
  category: categoryOf(category),
  fromPylon: pylonSku !== null,
  listed: listKey !== null,
  used: _count.needs + _count.lines + _count.movements + _count.transfers + _count.devices > 0,
  jobs: _count.needs,
});

/**
 * The models the company works with: panels, inverters, batteries, then the rest, each by name.
 * Without `all`, only those that can be chosen today. All the others there are, are searched (see
 * searchEquipment) and never listed in one go.
 */
export async function listEquipment(db: DbOrTx, opts: { all?: boolean } = {}): Promise<EquipmentRow[]> {
  const rows = await db.equipment.findMany({ where: opts.all ? IN_USE : { AND: [IN_USE, { isActive: true }] }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: EQUIPMENT_ROW });
  const place = (c: EquipmentCategory) => EQUIPMENT_CATEGORIES.indexOf(c);
  return rows.map(equipmentRowOf).sort((a, b) => place(a.category) - place(b.category));
}

/** Looks for models among all there are, a page at a time: what the company works with comes first. */
export async function searchEquipment(ctx: Ctx, query: EquipmentQuery): Promise<Omit<EquipmentFound, 'ids' | 'ours'> & { rows: EquipmentRow[] }> {
  const { ids, ours: _, ...found } = await findEquipment(ctx, query);
  const rows = new Map((await ctx.db.equipment.findMany({ where: { id: { in: ids } }, select: EQUIPMENT_ROW })).map((r) => [r.id, equipmentRowOf(r)]));
  return { ...found, rows: ids.flatMap((id) => rows.get(id) ?? []) };
}

export interface EquipmentInput {
  category: string;
  name: string;
  /** The maker and the model number. Left out: as they are. */
  brand?: string;
  model?: string;
  /** What one costs us, without GST. Left out: as it is. Null: not known. */
  priceCents?: number | null;
  /** What one weighs, in grams. Left out: as it is. Null: not known. */
  weightGrams?: number | null;
  /** A panel's rated power in W DC, or an inverter's in W AC. Left out: as it is. Null: not known. */
  watts?: number | null;
  /** What a battery can give, and what stands on its label, in Wh. Left out: as it is. Null: not known. Kept for batteries only. */
  usableWh?: number | null;
  nominalWh?: number | null;
  /** How many years the maker answers for it, and for what it yields. Left out: as it is. Null: not known. */
  warrantyYears?: number | null;
  outputWarrantyYears?: number | null;
}

type EquipmentFigures = { category: string; brand: string; model: string; priceCents: number | null; weightGrams: number | null; watts: number | null; usableWh: number | null; nominalWh: number | null; warrantyYears: number | null; outputWarrantyYears: number | null };

async function cleanEquipment(db: DbOrTx, input: EquipmentInput, current: ({ id: string } & EquipmentFigures) | null) {
  const errors = new FieldErrors();
  const name = tidy(input.name);
  if (!(EQUIPMENT_CATEGORIES as readonly string[]).includes(input.category)) errors.add('category', 'Choose what kind of equipment this is.');
  if (!name) errors.add('name', 'Enter the make and model.');
  else if (name.length > 120) errors.add('name', 'Use at most 120 characters.');
  const priceCents = input.priceCents === undefined ? (current?.priceCents ?? null) : input.priceCents;
  const weightGrams = input.weightGrams === undefined ? (current?.weightGrams ?? null) : input.weightGrams;
  // A size belongs to its kind: an entry that becomes something else does not keep it.
  const kept = current && current.category === input.category ? current : null;
  const watts = input.category === 'PANEL' || input.category === 'INVERTER' ? (input.watts === undefined ? (kept?.watts ?? null) : input.watts) : input.category === 'BATTERY' ? (kept?.watts ?? null) : null;
  const usableWh = input.category !== 'BATTERY' ? null : input.usableWh === undefined ? (current?.usableWh ?? null) : input.usableWh;
  const nominalWh = input.category !== 'BATTERY' ? null : input.nominalWh === undefined ? (current?.nominalWh ?? null) : input.nominalWh;
  const [brand, model] = [tidy(input.brand ?? current?.brand), tidy(input.model ?? current?.model)];
  for (const [field, text] of [['brand', brand], ['model', model]] as const) if (text.length > 120) errors.add(field, 'Use at most 120 characters.');
  const warrantyYears = input.warrantyYears === undefined ? (current?.warrantyYears ?? null) : input.warrantyYears;
  const outputWarrantyYears = input.outputWarrantyYears === undefined ? (current?.outputWarrantyYears ?? null) : input.outputWarrantyYears;
  for (const [field, years] of [['warrantyYears', warrantyYears], ['outputWarrantyYears', outputWarrantyYears]] as const) {
    if (years !== null && (!Number.isInteger(years) || years < 1 || years > 40)) errors.add(field, 'Enter a whole number of years between 1 and 40, or leave it empty.');
  }
  const stored = (wattHours: number): boolean => Number.isInteger(wattHours) && wattHours >= MIN_BATTERY_WH && wattHours <= MAX_BATTERY_WH;
  if (priceCents !== null && (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > 100_000_000)) errors.add('price', 'Enter the price as an amount, or leave it empty.');
  if (weightGrams !== null && (!Number.isInteger(weightGrams) || weightGrams <= 0 || weightGrams > 10_000_000)) errors.add('weight', 'Enter the weight in kilograms, above 0, or leave it empty.');
  if (input.category === 'PANEL' && watts !== null && (!Number.isInteger(watts) || watts < 1 || watts > MAX_PANEL_WATTS)) errors.add('watts', 'Enter the rated power as a whole number of watts from 1 to 2,000, or leave it empty.');
  if (input.category === 'INVERTER' && watts !== null && (!Number.isInteger(watts) || watts < 1 || watts > MAX_INVERTER_WATTS)) errors.add('power', 'Enter the rated power in kW, from 0.001 to 2,000, or leave it empty.');
  if (usableWh !== null && !stored(usableWh)) errors.add('usable', 'Enter the usable size in kWh, from 0.1 to 1,000, or leave it empty.');
  if (nominalWh !== null && !stored(nominalWh)) errors.add('nominal', 'Enter the size on the label in kWh, from 0.1 to 1,000, or leave it empty.');
  else if (nominalWh !== null && usableWh !== null && nominalWh < usableWh) errors.add('nominal', 'The size on the label cannot be smaller than the usable size.');
  if (name && name.length <= 120) {
    // A model nobody has used yet is no obstacle: the entry becomes that one.
    const same = await db.equipment.findFirst({ where: { AND: [IN_USE, { name: { equals: name, mode: 'insensitive' } }, ...(current ? [{ id: { not: current.id } }] : [])] }, select: { isActive: true } });
    if (same) errors.add('name', same.isActive ? 'Already in the catalogue.' : 'Already in the catalogue, switched off. Switch that entry on again instead.');
  }
  errors.throwIfAny();
  return { category: input.category as EquipmentCategory, name, brand, model, priceCents, weightGrams, watts, usableWh, nominalWh, warrantyYears, outputWarrantyYears };
}

async function addEquipment(db: DbOrTx, ctx: Ctx, input: EquipmentInput): Promise<{ id: string; name: string }> {
  const data = await cleanEquipment(db, input, null);
  const id = newId('eqp');
  await db.equipment.create({ data: { id, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
  await joinTheList(db, id);
  await audit(db, ctx, { action: 'equipment.create', entityType: 'Equipment', entityId: id, summary: `Added ${data.name} to the catalogue`, after: data });
  return { id, name: data.name };
}

/** Adds an entry. The lines of jobs that wait for one are looked at again: a line whose words are the new entry is matched to it. */
export async function createEquipment(ctx: Ctx, input: EquipmentInput): Promise<{ id: string; name: string }> {
  requireOps(ctx);
  const added = await inTx(ctx.db, (tx) => addEquipment(tx, ctx, input));
  await matchWaitingLines(ctx);
  return added;
}

/**
 * Changes an entry, or switches it off or on. What is switched off can no longer be chosen; the
 * jobs and orders that have it keep it. A new name, or an entry that can be chosen again, may be
 * what a line of a job waits for.
 */
export async function updateEquipment(ctx: Ctx, input: EquipmentInput & { equipmentId: string; isActive: boolean }): Promise<void> {
  requireOps(ctx);
  const current = await ctx.db.equipment.findUnique({ where: { id: input.equipmentId } });
  if (!current) throw new NotFoundError('Equipment not found.');
  const data = { ...(await cleanEquipment(ctx.db, input, current)), isActive: input.isActive };
  const before = { category: current.category, name: current.name, brand: current.brand, model: current.model, priceCents: current.priceCents, weightGrams: current.weightGrams, watts: current.watts, usableWh: current.usableWh, nominalWh: current.nominalWh, warrantyYears: current.warrantyYears, outputWarrantyYears: current.outputWarrantyYears, isActive: current.isActive };
  if (JSON.stringify(before) === JSON.stringify(data)) return;
  // Whoever changes a model works with it.
  await inTx(ctx.db, async (tx) => {
    await tx.equipment.update({ where: { id: current.id }, data: { ...data, inUse: true } });
    await joinTheList(tx, current.id);
  });
  await audit(ctx.db, ctx, { action: 'equipment.update', entityType: 'Equipment', entityId: current.id, summary: `Updated ${data.name} in the catalogue${data.isActive === current.isActive ? '' : data.isActive ? ': switched on again' : ': switched off'}`, before, after: data });
  if (data.isActive && (data.name !== current.name || data.model !== current.model || !current.isActive)) await matchWaitingLines(ctx);
}

// ---------------------------------------------------------------------------
// The job's list: what the customer bought
// ---------------------------------------------------------------------------

type LineRow = { id: string; orderId: string; kind: string; equipmentId: string | null; text: string; source: string; quantity: number; otherSupply: number; stockByHand: boolean; kept: KeptRow[] };
const WITH_KEPT = { kept: { select: KEPT_SELECT } } as const;

/** What a line is to become. */
interface LineState {
  kind: LineKind;
  equipmentId: string | null;
  text: string;
  quantity: number;
  /** What it takes of the goods that are for stock, place by place: on shelves, and on their way to one. */
  kept: readonly KeptUnits[];
  otherSupply: number;
  /** A person decides what the line takes from stock. False: the CRM keeps free stock for it by itself (see stockkeep.ts). */
  stockByHand: boolean;
}

const stateOf = (row: LineRow): LineState => ({
  kind: (LINE_KINDS as readonly string[]).includes(row.kind) ? (row.kind as LineKind) : 'GOODS',
  equipmentId: row.equipmentId,
  text: row.text,
  quantity: row.quantity,
  kept: keptOfRows(row.kept),
  otherSupply: row.otherSupply,
  stockByHand: row.stockByHand,
});

/** How many of a place are kept, of what is kept for a line. */
const keptAtPlace = (kept: readonly KeptUnits[], s: SourceRef): number => kept.find((k) => sourceKey(k) === sourceKey(s))?.quantity ?? 0;
const sameKept = (a: readonly KeptUnits[], b: readonly KeptUnits[]): boolean => a.length === b.length && a.every((k) => keptAtPlace(b, k) === k.quantity);
const total = (kept: readonly KeptUnits[]): number => onShelves(kept) + onTheWay(kept);

/** A line for the log: the places only by what they come to. */
const logged = ({ kept, ...line }: LineState) => ({ ...line, fromStock: onShelves(kept), onTheWay: onTheWay(kept) });

const sameLine = (a: LineState, b: LineState): boolean =>
  a.kind === b.kind && a.equipmentId === b.equipmentId && a.text === b.text && a.quantity === b.quantity && sameKept(a.kept, b.kept) && a.otherSupply === b.otherSupply && a.stockByHand === b.stockByHand;

/** What a person says a line takes from stock: so many of each of several places, or so many at one warehouse. */
interface SaidOfStock {
  kept?: readonly { source: string; quantity: number }[];
  fromStock?: number;
  stockWarehouseId?: string | null;
}

/** What a person says, as places. A warehouse that was not chosen has an empty id: cleanLine says so. */
function placesSaid(said: SaidOfStock, was: readonly KeptUnits[]): readonly KeptUnits[] {
  if (said.kept) {
    return said.kept.flatMap(({ source, quantity }) => {
      const place = sourceOf(source);
      if (!place) throw new ValidationError('Please correct the highlighted fields.', { fromStock: 'Something changed on this page. Look at it again.' });
      return quantity === 0 ? [] : [{ ...place, quantity }];
    });
  }
  if (said.fromStock === undefined && said.stockWarehouseId === undefined) return was;
  const quantity = said.fromStock ?? onShelves(was);
  const warehouseId = said.stockWarehouseId === undefined ? (was.find((k) => k.kind === 'SHELF')?.id ?? '') : (said.stockWarehouseId ?? '');
  return quantity === 0 ? [] : [{ kind: 'SHELF', id: warehouseId, quantity }];
}

/** How many of what a line has at a warehouse left the shelf for the job already: those it cannot let go of any more. */
async function goneFrom(tx: Tx, orderId: string, line: LineState | null): Promise<(k: KeptUnits) => number> {
  if (!line?.equipmentId || onShelves(line.kept) === 0) return () => 0;
  const { equipmentId } = line;
  await lockItems(tx, [equipmentId]);
  const balances = await loadStockBalances(tx, { equipmentIds: [equipmentId] });
  return (k) => (k.kind === 'SHELF' ? Math.max(0, k.quantity - Math.max(0, balances.get(stockKey(equipmentId, k.id))?.heldBy.get(orderId) ?? 0)) : 0);
}

/**
 * What a line has of what it had once its other numbers are `next`: no more than it still wants.
 * What is on its way goes first. Units that have left the shelf stay where there is another way;
 * where there is none the change is refused later, in so many words.
 */
async function cutDown(tx: Tx, orderId: string, was: LineState | null, next: { quantity: number; otherSupply: number }, writtenOff: number): Promise<readonly KeptUnits[]> {
  const had = (was?.kept ?? []) as readonly KeptAt[];
  const upTo = keptWithin({ quantity: next.quantity, kept: total(had), otherSupply: next.otherSupply }, writtenOff);
  if (total(had) <= upTo) return had;
  const left = trimKept(had, upTo, await goneFrom(tx, orderId, was));
  return total(left) > upTo ? trimKept(had, upTo) : left;
}

/** Whether a person says anything of where the units come from. */
const saysOfStock = (said: SaidOfStock): boolean => said.kept !== undefined || said.fromStock !== undefined || said.stockWarehouseId !== undefined;

/**
 * What a line takes from stock once its other numbers are `next`. A line a person decides takes
 * what the person says. Where nobody says anything of it, and on a line the CRM keeps stock for, it
 * takes what it took, cut down to what it still needs: more comes to a line of the CRM's by itself
 * afterwards (see keepStockForJobs), and what a line no longer needs is free again at once.
 */
async function stockOf(tx: Tx, orderId: string, byHand: boolean, was: LineState | null, next: { quantity: number; otherSupply: number }, said: SaidOfStock, writtenOff: number): Promise<readonly KeptUnits[]> {
  return byHand && saysOfStock(said) ? placesSaid(said, was?.kept ?? []) : cutDown(tx, orderId, was, next, writtenOff);
}

/**
 * Where a person only says how many the job needs, there is no field for what comes from stock: what
 * is wrong with that number is said at how many the job needs. `asked`: they said where the units
 * come from, so it is said there.
 */
async function atQuantity<T>(asked: boolean, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (asked || !(e instanceof ValidationError)) throw e;
    const { fromStock, stockWarehouseId, ...rest } = e.fieldErrors;
    const moved = fromStock ?? stockWarehouseId;
    if (!moved || rest.quantity) throw e;
    throw new ValidationError(e.message, { ...rest, quantity: moved });
  }
}

/**
 * How many of an item were written off for the job: damaged or lost at a warehouse. The job needs
 * that many again, so it may take as many more from stock than its line asks for.
 */
async function writtenOffFor(tx: Tx, orderId: string, equipmentId: string | null): Promise<number> {
  if (!equipmentId) return 0;
  const lost = await tx.stockMovement.aggregate({ where: { orderId, equipmentId, reason: 'LOST' }, _sum: { quantity: true } });
  return 0 - (lost._sum.quantity ?? 0);
}

/**
 * Checks the numbers of a line, as the form has them. `writtenOff`: how many of the item were
 * written off for the job; a goods line may take that many more from stock, to replace them.
 */
function cleanLine(next: LineState, writtenOff: number): LineState {
  const errors = new FieldErrors();
  const text = tidy(next.text);
  if (!(LINE_KINDS as readonly string[]).includes(next.kind)) errors.add('kind', 'Choose what kind of line this is.');
  if (!next.equipmentId && !text) errors.add('text', next.kind === 'GOODS' ? 'Say what it is, or choose it from the catalogue.' : 'Say what it is.');
  else if (text.length > 200) errors.add('text', 'Use at most 200 characters.');
  wholeNumber(errors, 'quantity', next.quantity, 1, 9999, 'Enter how many, as a whole number from 1.');
  for (const k of next.kept) wholeNumber(errors, 'fromStock', k.quantity, 0, 9999, 'Enter how many come from stock, as a whole number.');
  wholeNumber(errors, 'otherSupply', next.otherSupply, 0, 9999, 'Enter how many come another way, as a whole number.');
  const fromStock = total(next.kept);
  if (next.kind !== 'GOODS' && (fromStock > 0 || next.otherSupply > 0)) errors.add('kind', 'Only goods come from stock or another way.');
  if (next.kind === 'GOODS' && !next.equipmentId && fromStock > 0) errors.add('fromStock', 'Match it to the catalogue before taking it from stock.');
  if (next.kept.some((k) => !k.id)) errors.add('stockWarehouseId', 'Choose the warehouse they come from.');
  if (!errors.has('quantity') && !errors.has('fromStock') && !errors.has('otherSupply')) {
    if (next.otherSupply > next.quantity) errors.add('otherSupply', 'No more can come another way than the job needs.');
    else if (fromStock + next.otherSupply > next.quantity + writtenOff) {
      errors.add('fromStock', writtenOff > 0 ? `No more can come from stock and another way than the job needs and the ${writtenOff} written off.` : 'No more can come from stock and another way than the job needs.');
    }
  }
  errors.throwIfAny();
  // Only goods of the catalogue are in stock, so only there is there anything for a person to decide.
  return { ...next, text, kept: next.kept.filter((k) => k.quantity > 0), stockByHand: next.stockByHand && next.kind === 'GOODS' && !!next.equipmentId };
}

/**
 * Whether the stock allows the change: units taken at a warehouse have to be free there, units of
 * goods on their way must not be another job's, and a job cannot take fewer from a warehouse than
 * has already left it for the job. Locks the item.
 */
async function checkStockChange(tx: Tx, orderId: string, before: LineState | null, after: LineState): Promise<void> {
  const items = [before?.equipmentId ?? null, after.equipmentId];
  if (!items.some(Boolean)) return;
  await lockItems(tx, items);
  const balances = await loadStockBalances(tx, { equipmentIds: items.filter((id): id is string => !!id) });
  const errors = new FieldErrors();
  const sameItem = before?.equipmentId === after.equipmentId;
  for (const k of after.equipmentId ? after.kept : []) {
    const already = sameItem ? keptAtPlace(before!.kept, k) : 0;
    // Only taking more at a place needs something free there: a line that keeps or lowers what it
    // takes is let through, even where the record shows less free than nothing.
    const more = k.quantity - already;
    if (k.kind !== 'SHELF') {
      if (more <= 0) continue;
      const coming = await comingForStock(tx, k, after.equipmentId!);
      if (more > coming.free) {
        const most = already + Math.max(0, coming.free);
        errors.add('fromStock', most <= 0 ? `None of those ${coming.place} are free.` : `Only ${most} of those ${coming.place} can be taken.`);
      }
      continue;
    }
    const warehouse = await tx.warehouse.findUnique({ where: { id: k.id }, select: { name: true, isActive: true } });
    if (!warehouse || (!warehouse.isActive && already === 0)) {
      errors.add('stockWarehouseId', 'Choose a warehouse from the list.');
      continue;
    }
    const free = balances.get(stockKey(after.equipmentId!, k.id))?.free ?? 0;
    if (more > 0 && more > free) {
      const most = already + Math.max(0, free);
      errors.add('fromStock', most <= 0 ? `None are free at ${warehouse.name}.` : `Only ${most} of them can be taken at ${warehouse.name}.`);
    }
  }
  for (const k of before?.equipmentId ? before.kept.filter((b) => b.kind === 'SHELF') : []) {
    const held = balances.get(stockKey(before!.equipmentId!, k.id))?.heldBy.get(orderId) ?? 0;
    const keeps = sameItem ? keptAtPlace(after.kept, k) : 0;
    if (held - k.quantity + keeps < 0) {
      const gone = k.quantity - held;
      errors.add('fromStock', `${gone} of the units taken from stock for this job have already left the warehouse, so it cannot take fewer than ${gone} from there.`);
    }
  }
  errors.throwIfAny();
}

/** Goods on their way for stock that a line is to have some of: how many of them no job has yet. Refused where they are not what they were on the page. */
async function comingForStock(tx: Tx, source: SourceRef, equipmentId: string): Promise<{ free: number; place: string }> {
  const gone = () => new ConflictError('Those goods are no longer on their way for stock. Look at the page again.');
  const notKept = (row: { quantity: number; kept: { quantity: number }[] }) => row.quantity - row.kept.reduce((sum, k) => sum + k.quantity, 0);
  if (source.kind === 'ORDER') {
    const line = await tx.purchaseOrderLine.findFirst({ where: { id: source.id, equipmentId, orderId: null, arrivedOn: null }, select: { quantity: true, kept: { select: { quantity: true } }, purchaseOrder: { select: { id: true, poNumber: true, orderedOn: true, supplier: { select: { name: true } } } } } });
    if (!line) throw gone();
    return { free: notKept(line), place: placeOfKept({ kind: 'ORDER', warehouse: null, order: { ...line.purchaseOrder, supplier: line.purchaseOrder.supplier.name }, from: null }) };
  }
  const moving = await tx.stockTransfer.findFirst({ where: { id: source.id, equipmentId, orderId: null, arrivedOn: null }, select: { quantity: true, kept: { select: { quantity: true } }, fromWarehouse: { select: { name: true } } } });
  if (!moving) throw gone();
  return { free: notKept(moving), place: placeOfKept({ kind: 'TRANSFER', warehouse: null, order: null, from: moving.fromWarehouse.name }) };
}

/** What the timeline says about a line. */
function lineWords(state: LineState, name: string): string {
  if (state.kind !== 'GOODS') return `${times(state.quantity, name)} (${LINE_KIND_LABEL[state.kind].toLowerCase()})`;
  const parts: string[] = [];
  const fromStock = onShelves(state.kept);
  const coming = onTheWay(state.kept);
  if (fromStock > 0) parts.push(fromStock === state.quantity ? 'from stock' : `${fromStock} from stock`);
  if (coming > 0) parts.push(coming === state.quantity ? 'on their way already' : `${coming} on their way already`);
  if (state.otherSupply > 0) parts.push(state.otherSupply === state.quantity ? 'supplied another way' : `${state.otherSupply} supplied another way`);
  return `${times(state.quantity, name)}${parts.length > 0 ? `, ${parts.join(', ')}` : ''}${state.equipmentId ? '' : ' (not in the catalogue yet)'}`;
}

/** The order of a job whose list can change: one that is being arranged. */
async function lockListOf(tx: Tx, orderId: string) {
  const order = await lockForOperations(tx, orderId, ['IN_PROGRESS']);
  const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { supplyTracked: true, listCheckDue: true } });
  return { order, job };
}

/**
 * Writes a line, new or changed, with its note on the timeline and its audit entry. The caller has
 * locked the job and checked the numbers.
 */
async function saveLine(tx: Tx, ctx: Ctx, actor: { id: string | null }, order: OrderState, job: { supplyTracked: boolean }, current: LineRow | null, next: LineState, source: LineSource): Promise<string> {
  const before = await supplyStates(tx, [order.id]);
  await checkStockChange(tx, order.id, current ? stateOf(current) : null, next);
  const data = { kind: next.kind, equipmentId: next.equipmentId, text: next.text, quantity: next.quantity, otherSupply: next.otherSupply, stockByHand: next.stockByHand, updatedById: actor.id };
  const id = current?.id ?? newId('jeq');
  // What a line has is of the entry it is matched to, so it lets go of that before it becomes another.
  if (current && current.equipmentId !== next.equipmentId) await setKept(tx, ctx, id, []);
  if (current) await tx.jobEquipment.update({ where: { id }, data });
  else await tx.jobEquipment.create({ data: { id, orderId: order.id, ...data, source, createdAt: nowOf(ctx) } });
  await setKept(tx, ctx, id, next.kept);
  if (!job.supplyTracked) await tx.opsJob.update({ where: { orderId: order.id }, data: { supplyTracked: true, updatedById: actor.id } });
  const name = next.equipmentId ? ((await tx.equipment.findUnique({ where: { id: next.equipmentId }, select: { name: true } }))?.name ?? next.text) : next.text;
  const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
  await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Operations updated the job', body: `Goods: ${supplyDetail(supply)}\n${current ? 'Now' : 'Listed'}: ${lineWords(next, name)}` }], job.supplyTracked ? before : new Map());
  await audit(tx, ctx, {
    action: current ? 'ops.line_change' : 'ops.line_add',
    entityType: 'OpsJob',
    entityId: order.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: ${current ? 'changed on the list' : 'listed'}: ${lineWords(next, name)}`,
    before: current ? logged(stateOf(current)) : undefined,
    after: { ...logged(next), name },
  });
  return id;
}

export interface JobEquipmentInput {
  orderId: string;
  equipmentId: string;
  quantity: number;
  /** How many come another way: the electrician brings them, the customer has them, or they come with another item. */
  otherSupply?: number;
  /**
   * True: a person decides what the line takes from stock, with the two numbers below. False: the
   * CRM keeps free stock for it by itself. Left out: as the line is; a new line is the CRM's.
   */
  stockByHand?: boolean;
  /**
   * For a line a person decides: how many it takes of which place, by sourceKey: of the shelves of
   * warehouses, and of goods that are on their way for stock. Left out: as it is, or as the two below say.
   */
  kept?: readonly { source: string; quantity: number }[];
  /** The same where all of them are at one warehouse: how many of them are taken from stock, at `stockWarehouseId`. Left out: as it is. */
  fromStock?: number;
  /** Where the units from stock are taken. Needed when some are. */
  stockWarehouseId?: string | null;
}

/**
 * Puts goods from the catalogue on the job's list, or changes how many the job needs and where
 * they come from. Possible while the job is being arranged. A job from before the list was kept
 * here follows its list from the first line. What is free in stock is kept for the line by
 * itself, unless a person decides what it takes.
 */
export async function setJobEquipment(ctx: Ctx, input: JobEquipmentInput): Promise<void> {
  const actor = requireOps(ctx);
  if (!input.equipmentId) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: 'Choose the equipment.' });
  await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockListOf(tx, input.orderId);
    const current = await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: input.equipmentId } }, include: WITH_KEPT });
    const equipment = await tx.equipment.findUnique({ where: { id: input.equipmentId }, select: { name: true, isActive: true } });
    // What was switched off stays on the jobs that have it, and cannot be put on another.
    if (!equipment || (!equipment.isActive && !current)) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: 'Choose the equipment from the catalogue.' });
    const was = current ? stateOf(current) : null;
    const byHand = input.stockByHand ?? was?.stockByHand ?? false;
    const writtenOff = await writtenOffFor(tx, order.id, input.equipmentId);
    const numbers = { quantity: input.quantity, otherSupply: input.otherSupply ?? 0 };
    const kept = await stockOf(tx, order.id, byHand, was, numbers, input, writtenOff);
    await atQuantity(byHand && saysOfStock(input), async () => {
      const next = cleanLine({ kind: 'GOODS', equipmentId: input.equipmentId, text: current?.text ?? '', ...numbers, kept, stockByHand: byHand }, writtenOff);
      if (was && sameLine(was, next)) return;
      await saveLine(tx, ctx, actor, order, job, current, next, 'MANUAL');
    });
  });
  await keepStockForJobs(ctx, [input.equipmentId]);
}

export interface JobLineInput {
  orderId: string;
  /** "GOODS" (not in the catalogue yet), "WORK" or "FEE". */
  kind: string;
  text: string;
  quantity: number;
}

/** Puts work, a fee, or goods that are not in the catalogue yet on the job's list. Goods whose words are an entry after all are matched to it. */
export async function addJobLine(ctx: Ctx, input: JobLineInput): Promise<{ id: string }> {
  const actor = requireOps(ctx);
  // Nothing of it is in the catalogue, so nothing of it was written off at a warehouse.
  const next = cleanLine({ kind: input.kind as LineKind, equipmentId: null, text: input.text, quantity: input.quantity, kept: [], otherSupply: 0, stockByHand: false }, 0);
  const added = await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockListOf(tx, input.orderId);
    return { id: await saveLine(tx, ctx, actor, order, job, null, next, 'MANUAL') };
  });
  if (next.kind === 'GOODS') await matchWaitingLines(ctx);
  return added;
}

export interface JobLineChange {
  orderId: string;
  lineId: string;
  /** How many the job needs. Left out: as many as it says. */
  quantity?: number;
  /** The wording. Left out: as it is. A line from the quote keeps the quote's words. */
  text?: string;
  /** What kind of line it is. Only a line that is not in the catalogue can change. Left out: as it is. */
  kind?: string;
  otherSupply?: number;
  /** True: a person decides what the line takes from stock. False: the CRM keeps free stock for it by itself. Left out: as it is. */
  stockByHand?: boolean;
  /** For a line a person decides: how many it takes of which place, by sourceKey. Left out: as it is, or as the two below say. */
  kept?: readonly { source: string; quantity: number }[];
  /** The same where all of them are at one warehouse: how many come from stock, and where. Left out: as they are. */
  fromStock?: number;
  stockWarehouseId?: string | null;
}

/**
 * Changes a line of the job's list: how many, where goods come from, what it says, what kind of
 * line it is. A line from the quote keeps the quote's words: they are what pairs it with the quote,
 * whatever kind of line operations make it, and the page says they are on it.
 */
export async function changeJobLine(ctx: Ctx, input: JobLineChange): Promise<void> {
  const actor = requireOps(ctx);
  const item = await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockListOf(tx, input.orderId);
    const current = await tx.jobEquipment.findFirst({ where: { id: input.lineId, orderId: order.id }, include: WITH_KEPT });
    if (!current) throw new NotFoundError('This line is no longer on the list.');
    const was = stateOf(current);
    if (input.kind !== undefined && input.kind !== was.kind && was.equipmentId) throw new ConflictError('This line is in the catalogue as goods. Take it off the catalogue entry first to change what kind of line it is.');
    if (current.source === 'QUOTE' && input.text !== undefined && tidy(input.text) !== was.text) throw new ConflictError('A line from the quote keeps the quote’s words.');
    const byHand = input.stockByHand ?? was.stockByHand;
    const writtenOff = await writtenOffFor(tx, order.id, was.equipmentId);
    const numbers = { quantity: input.quantity ?? was.quantity, otherSupply: input.otherSupply ?? was.otherSupply };
    const kept = await stockOf(tx, order.id, byHand, was, numbers, input, writtenOff);
    await atQuantity(byHand && saysOfStock(input), async () => {
      const next = cleanLine({ ...was, kind: (input.kind ?? was.kind) as LineKind, text: input.text ?? was.text, ...numbers, kept, stockByHand: byHand }, writtenOff);
      if (sameLine(was, next)) return;
      await saveLine(tx, ctx, actor, order, job, current, next, current.source === 'QUOTE' ? 'QUOTE' : 'MANUAL');
    });
    return was.equipmentId;
  });
  await keepStockForJobs(ctx, [item]);
}

/**
 * Hands what a goods line takes from stock back to the CRM, after a person had decided it. What the
 * line takes stays, and what is free at a warehouse that serves the job is kept for the rest.
 */
export async function letStockBeKept(ctx: Ctx, input: { orderId: string; lineId: string }): Promise<void> {
  await changeJobLine(ctx, { ...input, stockByHand: false });
}

/**
 * Takes units of a goods line from a place it names, on top of what the line has already: from the
 * shelf of a warehouse, or of goods that are on their way for stock. Everything else about the line
 * stays. The units have to be free there. Where the line then has more than it wants, it lets go of
 * as many that are on their way, those expected last first: another job can have them.
 */
export async function takeJobLineFromStock(ctx: Ctx, input: { orderId: string; lineId: string; source: string; count: number }): Promise<void> {
  const actor = requireOps(ctx);
  const item = await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockListOf(tx, input.orderId);
    const current = await tx.jobEquipment.findFirst({ where: { id: input.lineId, orderId: order.id }, include: WITH_KEPT });
    if (!current) throw new NotFoundError('This line is no longer on the list.');
    const was = stateOf(current);
    const source = sourceOf(input.source);
    if (!source) throw new ValidationError('Choose where they come from.');
    if (!Number.isInteger(input.count) || input.count < 1) throw new ValidationError('Enter how many come from stock, as a whole number.');
    const writtenOff = await writtenOffFor(tx, order.id, was.equipmentId);
    const had = was.kept as readonly KeptAt[];
    const others = had.filter((k) => sourceKey(k) !== sourceKey(source));
    const here = { ...source, quantity: keptAtPlace(had, source) + input.count };
    const room = was.quantity + writtenOff - was.otherSupply - here.quantity - onShelves(others);
    const kept = [...others.filter((k) => k.kind === 'SHELF'), here, ...trimKept(others.filter((k) => k.kind !== 'SHELF'), room)];
    const next = cleanLine({ ...was, kept }, writtenOff);
    await saveLine(tx, ctx, actor, order, job, current, next, current.source === 'QUOTE' ? 'QUOTE' : 'MANUAL');
    return was.equipmentId;
  });
  await keepStockForJobs(ctx, [item]);
}

/**
 * Says which catalogue entry a goods line is, or that it is none after all. The list holds each
 * entry once: when the job already has the entry, change that line and take this one off instead.
 * A line of which something was ordered for the job or taken from stock is made none first (see
 * notThisEntry), and matched to the right entry after that.
 */
export async function linkJobLine(ctx: Ctx, input: { orderId: string; lineId: string; equipmentId: string | null }): Promise<void> {
  const actor = requireOps(ctx);
  const items = await inTx(ctx.db, (tx) => linkLine(tx, ctx, actor, input));
  await keepStockForJobs(ctx, items);
}

/** Adds what a goods line is to the catalogue and matches the line to it: both, or neither. */
export async function linkJobLineToNew(ctx: Ctx, input: EquipmentInput & { orderId: string; lineId: string }): Promise<{ id: string; name: string }> {
  const actor = requireOps(ctx);
  const equipment = await inTx(ctx.db, async (tx) => {
    const added = await addEquipment(tx, ctx, input);
    await linkLine(tx, ctx, actor, { orderId: input.orderId, lineId: input.lineId, equipmentId: added.id });
    return added;
  });
  await matchWaitingLines(ctx);
  await keepStockForJobs(ctx, [equipment.id]);
  return equipment;
}

/** Returns the catalogue entries whose stock the change may have freed, or that a job now waits for. */
async function linkLine(tx: Tx, ctx: Ctx, actor: UserActor, input: { orderId: string; lineId: string; equipmentId: string | null }): Promise<(string | null)[]> {
  const { order, job } = await lockListOf(tx, input.orderId);
  const current = await tx.jobEquipment.findFirst({ where: { id: input.lineId, orderId: order.id }, include: WITH_KEPT });
  if (!current) throw new NotFoundError('This line is no longer on the list.');
  if (current.equipmentId === input.equipmentId) return [];
  if (current.kind !== 'GOODS') throw new ConflictError('Only goods are in the catalogue.');
  if (current.equipmentId) {
    const ordered = await tx.purchaseOrderLine.count({ where: { orderId: order.id, equipmentId: current.equipmentId } });
    const moved = await tx.stockMovement.count({ where: { orderId: order.id, equipmentId: current.equipmentId, ...STANDING } });
    const broughtOver = await tx.stockTransfer.count({ where: { orderId: order.id, equipmentId: current.equipmentId } });
    if (ordered > 0 || moved > 0 || broughtOver > 0 || current.kept.length > 0) {
      if (input.equipmentId) throw new ConflictError('Some of this has been ordered or taken from stock as it is. Use Not this entry first, then match it to the right one.');
      await notThisEntry(tx, ctx, actor, order, current, current.equipmentId);
      return [current.equipmentId];
    }
  }
  const currentName = current.equipmentId ? ((await tx.equipment.findUnique({ where: { id: current.equipmentId }, select: { name: true } }))?.name ?? '') : '';
  if (input.equipmentId) {
    const equipment = await tx.equipment.findUnique({ where: { id: input.equipmentId }, select: { name: true, isActive: true } });
    if (!equipment || !equipment.isActive) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: 'Choose the equipment from the catalogue.' });
    const taken = await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: input.equipmentId } }, select: { id: true } });
    if (taken) throw new ValidationError('Please correct the highlighted fields.', { equipmentId: `${equipment.name} is on the list already. Change that line to the right number, and take this one off.` });
  }
  const was = stateOf(current);
  // The quote's own words stay beside the entry, so that the check can see what was matched to what.
  // A line that is no longer an entry keeps the entry's name as its words.
  const next: LineState = { ...was, equipmentId: input.equipmentId, text: input.equipmentId ? current.text : current.text || currentName, stockByHand: input.equipmentId ? was.stockByHand : false };
  await saveLine(tx, ctx, actor, order, job, current, next, current.source === 'QUOTE' ? 'QUOTE' : 'MANUAL');
  // A person has said that it is none of them: the CRM does not match the line by itself again.
  if (!input.equipmentId) await tx.jobEquipment.update({ where: { id: current.id }, data: { matchByHand: true } });
  return [current.equipmentId, input.equipmentId];
}

/**
 * A line is not the entry it was matched to after all, though something was ordered for the job or
 * taken from stock as that entry. What was ordered for the job as the entry stays on its purchase
 * orders and is for stock from now on, and so is what is brought over from another warehouse; what
 * the line took from stock is free again. The line stays, with the quote's words, to be matched
 * again by a person: replacing it instead would lose them, and the quote would read differently
 * from the list for good. Not once some of it arrived on site or left a warehouse for the job:
 * those are the entry, and the job's. The caller has locked the job.
 */
async function notThisEntry(tx: Tx, ctx: Ctx, actor: UserActor, order: OrderState, current: LineRow, equipmentId: string): Promise<void> {
  await lockItems(tx, [equipmentId]);
  if (await arrivedOnSite(tx, order.id, equipmentId)) throw new ConflictError('Some of these arrived on site for this job, so the line stays that entry.');
  const gone = await tx.stockMovement.count({ where: { orderId: order.id, equipmentId, ...STANDING } });
  if (gone > 0) throw new ConflictError('Some of these left a warehouse for this job, so the line stays that entry.');
  const before = await supplyStates(tx, [order.id]);
  const name = (await tx.equipment.findUnique({ where: { id: equipmentId }, select: { name: true } }))?.name ?? current.text;
  const ordered = await tx.purchaseOrderLine.findMany({
    where: { orderId: order.id, equipmentId },
    select: { quantity: true, purchaseOrder: { select: { poNumber: true } } },
    orderBy: [{ purchaseOrder: { poNumber: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const toStock = await movePurchaseLinesToStock(tx, ctx, order.id, { equipmentId });
  const turned = await moveTransfersToStock(tx, order.id, equipmentId);
  const was = stateOf(current);
  // A line that has no words of its own keeps the entry's name as its words.
  const next: LineState = { ...was, equipmentId: null, text: current.text || name, kept: [], stockByHand: false };
  await setKept(tx, ctx, current.id, []);
  await tx.jobEquipment.update({ where: { id: current.id }, data: { equipmentId: null, text: next.text, stockByHand: false, matchByHand: true, unitPriceCents: null, updatedById: actor.id } });
  const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
  const said = [
    `Not ${name} after all: ${lineWords(next, next.text)}`,
    ordered.length > 0 ? `What was ordered for this job is for stock now: ${ordered.map((l) => `PO ${l.purchaseOrder.poNumber}: ${times(l.quantity, name)}`).join(', ')}` : '',
    turned.length > 0 ? `What was brought over for this job is for stock now: ${turned.map((t) => t.words).join(', ')}` : '',
    ...keptOfRows(current.kept).map((k) => (k.kind === 'SHELF' ? `Back in free stock: ${times(k.quantity, name)} ${placeOfKept(k)}` : noLongerWaits(placeOfKept(k), times(k.quantity, name)))),
  ].filter(Boolean);
  await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Operations updated the job', body: [`Goods: ${supplyDetail(supply)}`, ...said].join('\n') }], before);
  await audit(tx, ctx, {
    action: 'ops.line_unlink',
    entityType: 'OpsJob',
    entityId: order.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: not ${name} after all: ${lineWords(next, next.text)}`,
    before: { ...logged(was), name },
    after: { ...logged(next), purchaseLinesMovedToStock: toStock },
  });
}

/**
 * Takes a line off the job's list. What was ordered for the job stays on its purchase order and
 * comes in for stock: the supplier is still sending it. What is brought over from another
 * warehouse is for stock as well. Not possible once some of it arrived on site, or left a warehouse
 * for the job: those are the job's.
 */
export async function removeJobLine(ctx: Ctx, input: { orderId: string; lineId: string }): Promise<void> {
  requireOps(ctx);
  const item = await inTx(ctx.db, async (tx) => {
    const { order } = await lockListOf(tx, input.orderId);
    return takeLineOff(tx, ctx, order, input.lineId);
  });
  await keepStockForJobs(ctx, [item]);
}

/** A change of a job's list that is part of something bigger: how many of a line there were, and how many there are to be. */
export interface ListChange {
  lineId: string | null;
  equipmentId: string | null;
  kind: LineKind;
  name: string;
  from: number;
  to: number;
}

/**
 * Brings a job's list in line with what the customer agreed to, as part of that step. A line that
 * reads differently from what it was agreed on, or whose goods have left the warehouse already, is
 * left as it is: the result says so and why, for somebody to see to by hand, and the step goes
 * through. What is in line already counts as done. The caller has locked the job, and has the
 * stock kept for the items afterwards (see keepStockForJobs).
 */
export async function applyListChanges(tx: Tx, ctx: Ctx, order: OrderState, changes: readonly ListChange[]): Promise<{ lineId: string | null; applied: boolean; why: string }[]> {
  const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { supplyTracked: true } });
  const actor = { id: actorId(ctx) };
  const out: { lineId: string | null; applied: boolean; why: string }[] = [];
  for (const c of changes) {
    const byId = c.lineId ? await tx.jobEquipment.findFirst({ where: { id: c.lineId, orderId: order.id }, include: WITH_KEPT }) : null;
    const current = byId ?? (c.equipmentId ? await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: c.equipmentId } }, include: WITH_KEPT }) : null);
    const now = current?.quantity ?? 0;
    if (now === c.to) {
      out.push({ lineId: current?.id ?? null, applied: true, why: '' });
      continue;
    }
    if (now !== c.from) {
      out.push({ lineId: current?.id ?? null, applied: false, why: `The list says ${now} now, not ${c.from}.` });
      continue;
    }
    try {
      if (c.to === 0) {
        await takeLineOff(tx, ctx, order, current!.id);
        out.push({ lineId: null, applied: true, why: '' });
        continue;
      }
      const was = current ? stateOf(current) : null;
      const writtenOff = await writtenOffFor(tx, order.id, c.equipmentId);
      const numbers = { quantity: c.to, otherSupply: Math.min(was?.otherSupply ?? 0, c.to) };
      // A person who decides what comes from stock has decided it for the old number: fewer of them take no more than that.
      const kept = await cutDown(tx, order.id, was, numbers, writtenOff);
      const next = cleanLine({ ...(was ?? { kind: c.kind, equipmentId: c.equipmentId, text: c.equipmentId ? '' : c.name, stockByHand: false }), ...numbers, kept }, writtenOff);
      const lineId = await saveLine(tx, ctx, actor, order, job, current, next, current?.source === 'QUOTE' ? 'QUOTE' : 'MANUAL');
      job.supplyTracked = true;
      out.push({ lineId, applied: true, why: '' });
    } catch (e) {
      // Everything is checked before anything of a line is written, so a refusal leaves nothing half done.
      if (!(e instanceof ValidationError || e instanceof ConflictError)) throw e;
      const field = e instanceof ValidationError ? Object.values(e.fieldErrors)[0] : undefined;
      out.push({ lineId: current?.id ?? null, applied: false, why: field ?? e.message });
    }
  }
  return out;
}

/** Whether some of an item came in at the customer's for a job, from a supplier or from another warehouse. */
async function arrivedOnSite(tx: Tx, orderId: string, equipmentId: string): Promise<boolean> {
  if ((await tx.purchaseOrderLine.count({ where: { orderId, equipmentId, arrivedPlace: 'SITE' } })) > 0) return true;
  return (await tx.stockTransfer.count({ where: { orderId, equipmentId, toWarehouseId: null, arrivedOn: { not: null } } })) > 0;
}

/** Returns the catalogue entry of the line taken off: what it took from stock, and what was ordered for it, is for others now. */
async function takeLineOff(tx: Tx, ctx: Ctx, order: OrderState, lineId: string): Promise<string | null> {
  const current = await tx.jobEquipment.findFirst({ where: { id: lineId, orderId: order.id }, include: { ...WITH_KEPT, equipment: { select: { name: true } } } });
  if (!current) return null;
  if (current.equipmentId) {
    await lockItems(tx, [current.equipmentId]);
    if (await arrivedOnSite(tx, order.id, current.equipmentId)) throw new ConflictError('Some of these arrived on site for this job, so the line stays. Change the number instead.');
    const gone = await tx.stockMovement.count({ where: { orderId: order.id, equipmentId: current.equipmentId, ...STANDING } });
    if (gone > 0) throw new ConflictError('Some of these left a warehouse for this job, so the line stays. Change the number instead.');
  }
  const before = await supplyStates(tx, [order.id]);
  await tx.jobEquipment.delete({ where: { id: current.id } });
  const toStock = current.equipmentId ? await movePurchaseLinesToStock(tx, ctx, order.id, { equipmentId: current.equipmentId }) : 0;
  const turned = current.equipmentId ? await moveTransfersToStock(tx, order.id, current.equipmentId) : [];
  const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
  const name = current.equipment?.name ?? current.text;
  const kept = `${toStock > 0 ? '\nWhat was ordered for this job now comes in for stock.' : ''}${turned.length > 0 ? `\nWhat was brought over for this job is for stock now: ${turned.map((t) => t.words).join(', ')}` : ''}`;
  await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Operations updated the job', body: `Goods: ${supplyDetail(supply)}\nTaken off the list: ${lineWords(stateOf(current), name)}${kept}` }], before);
  await audit(tx, ctx, {
    action: 'ops.line_remove',
    entityType: 'OpsJob',
    entityId: order.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: taken off the list: ${lineWords(stateOf(current), name)}`,
    before: { ...logged(stateOf(current)), name },
    after: { purchaseLinesMovedToStock: toStock },
  });
  return current.equipmentId;
}

/**
 * Does what one difference between the accepted quote and the job's list asks: puts the quote's
 * item on the list, sets a line to the quote's number (a line in doubt to all of the thing's lines
 * added up), or takes off a line the quote does not have. `key` is the difference's key; a
 * difference that is no longer there is left alone.
 */
export async function applyQuoteDifference(ctx: Ctx, input: { orderId: string; key: string }): Promise<void> {
  const actor = requireOps(ctx);
  const item = await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockListOf(tx, input.orderId);
    const { differences } = await quoteDifferences(tx, order.id, { unsure: true });
    const d = differences.find((x) => x.key === input.key);
    if (!d) return null;
    if (d.type === 'TAKE_OFF') return takeLineOff(tx, ctx, order, d.lineId);
    if (d.type === 'SET' || d.type === 'UNSURE') {
      const current = await tx.jobEquipment.findFirst({ where: { id: d.lineId, orderId: order.id }, include: WITH_KEPT });
      if (!current) return null;
      const was = stateOf(current);
      const writtenOff = await writtenOffFor(tx, order.id, current.equipmentId);
      // A line the CRM keeps stock for gives back by itself what the quote's number no longer needs.
      const kept = await stockOf(tx, order.id, was.stockByHand, was, { quantity: d.to, otherSupply: was.otherSupply }, {}, writtenOff);
      const next = cleanLine({ ...was, quantity: d.to, kept }, writtenOff);
      await saveLine(tx, ctx, actor, order, job, current, next, current.source === 'QUOTE' ? 'QUOTE' : 'MANUAL');
      return current.equipmentId;
    }
    // What is left is a thing to add.
    const item = d.item;
    // The list holds each entry once: one that is on it already is not added a second time.
    if (item.equipmentId && (await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId: order.id, equipmentId: item.equipmentId } }, select: { id: true } }))) {
      throw new ConflictError(`${item.name} is on the list already. Change its number on that line.`);
    }
    const next = cleanLine({ kind: item.kind, equipmentId: item.equipmentId, text: item.text, quantity: item.quantity, kept: [], otherSupply: 0, stockByHand: false }, await writtenOffFor(tx, order.id, item.equipmentId));
    await saveLine(tx, ctx, actor, order, job, null, next, 'QUOTE');
    return item.equipmentId;
  });
  await keepStockForJobs(ctx, [item]);
}

/**
 * Operations has been through the list against the quote. What is free in stock is kept for the job
 * already; from now on the rest of its goods can be ordered or brought over, and once they are
 * here, the job can be booked. The job keeps what the reading of the accepted quote lists at this moment, as the reader stored it: a later reading that lists the same has
 * nothing new to check. The two are compared by sameReadings: an item the reader gave no entry
 * takes the entry the two readings together gave the items of its kind and words, where that is
 * one entry, and both are matched to the catalogue as it stands then. Nothing is kept without a
 * reading that listed something.
 */
export async function markListChecked(ctx: Ctx, input: { orderId: string }): Promise<void> {
  const actor = requireOps(ctx);
  const items = await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockListOf(tx, input.orderId);
    if (!job.listCheckDue) return [];
    const before = await supplyStates(tx, [order.id]);
    const reading = await acceptedQuoteReading(tx, order.id);
    const listCheckedItems = reading?.status === 'READ' && reading.items.length > 0 ? (reading.stored as Prisma.InputJsonValue) : Prisma.DbNull;
    // What this overwrites is kept, for the step that takes the check back.
    const was = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { listCheckReason: true, listCheckedAt: true, listCheckedById: true, listCheckedItems: true } });
    const listCheckBefore = { reason: was.listCheckReason, checkedAt: was.listCheckedAt?.toISOString() ?? null, checkedById: was.listCheckedById, items: was.listCheckedItems ?? null } as Prisma.InputJsonValue;
    await tx.opsJob.update({ where: { orderId: order.id }, data: { listCheckDue: false, listCheckReason: null, listCheckedAt: nowOf(ctx), listCheckedById: actor.id, listCheckedItems, listCheckBefore, updatedById: actor.id } });
    const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Operations checked the list', body: `The list was checked against the quote.\nGoods: ${supplyDetail(supply)}` }], before);
    await audit(tx, ctx, { action: 'ops.list_checked', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: the list was checked against the quote` });
    return (await tx.jobEquipment.findMany({ where: { orderId: order.id, kind: 'GOODS' }, select: { equipmentId: true } })).map((l) => l.equipmentId);
  });
  await keepStockForJobs(ctx, items);
}

/** How a list stood before it was marked as checked, as markListChecked kept it. Nothing kept: it was to be checked, no reason given. */
function listCheckBefore(value: unknown): { reason: string | null; checkedAt: Date | null; checkedById: string | null; items: Prisma.InputJsonValue | null } {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const at = typeof v.checkedAt === 'string' ? new Date(v.checkedAt) : null;
  return {
    reason: typeof v.reason === 'string' ? v.reason : null,
    checkedAt: at && !Number.isNaN(at.getTime()) ? at : null,
    checkedById: typeof v.checkedById === 'string' ? v.checkedById : null,
    items: v.items === null || v.items === undefined ? null : (v.items as Prisma.InputJsonValue),
  };
}

/**
 * The list was marked as checked by mistake: it is to be checked again, for the reason it was to
 * be checked before, and it says again when and against which reading it was checked before
 * that. What was kept from stock, ordered or booked for the job since stays, as it does whenever
 * a list is to be checked again: nothing more is ordered until it is checked.
 */
export async function markListNotChecked(ctx: Ctx, input: { orderId: string }): Promise<void> {
  const actor = requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order } = await lockListOf(tx, input.orderId);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { supplyTracked: true, listCheckDue: true, listCheckedAt: true, listCheckBefore: true } });
    if (!job.supplyTracked || job.listCheckDue || !job.listCheckedAt) throw new ConflictError('This list is not marked as checked.');
    const before = await supplyStates(tx, [order.id]);
    const was = listCheckBefore(job.listCheckBefore);
    await tx.opsJob.update({
      where: { orderId: order.id },
      data: { listCheckDue: true, listCheckReason: was.reason, listCheckedAt: was.checkedAt, listCheckedById: was.checkedById, listCheckedItems: was.items ?? Prisma.DbNull, listCheckBefore: Prisma.DbNull, updatedById: actor.id },
    });
    const supply = (await jobSupplies(tx, [order.id])).get(order.id)!.supply;
    await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'List not checked after all', body: `The list is to be checked against the quote again.\nGoods: ${supplyDetail(supply)}` }], before);
    await audit(tx, ctx, {
      action: 'ops.list_unchecked',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: the list is to be checked against the quote after all`,
      before: { checkedAt: job.listCheckedAt },
      after: { reason: was.reason },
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
  /** The state the job is in, such as "WA". It says which warehouse its goods are brought to. */
  state: string;
  /** Null: not in the catalogue yet. */
  equipmentId: string | null;
  equipment: string;
  category: EquipmentCategory | null;
  /** How many are neither from stock, nor supplied another way, nor on a purchase order. */
  missing: number;
  /** What one costs by the catalogue, without GST. Null: not entered there. */
  priceCents: number | null;
  /** Why it cannot be ordered from here yet: the job's list is to be checked, or it is not in the catalogue. */
  blocked: 'CHECK' | 'UNLINKED' | null;
  /** The catalogue entries the job's list has already. It holds each once, so this line cannot become one of them. */
  onList: string[];
  /** Where some of it stands free at a warehouse of ours that does not serve this job by itself: it can be brought over instead of ordered. */
  free: FreeAt[];
}

/** What the jobs being arranged still need ordered, the job that was accepted first at the top. */
export async function listOpenNeeds(ctx: Ctx): Promise<OpenNeed[]> {
  requireOps(ctx);
  const orders = await ctx.db.order.findMany({
    where: { ...BEING_ARRANGED, equipment: { some: { kind: 'GOODS' } } },
    select: { id: true, orderNo: true, customer: { select: { firstName: true, lastName: true } }, property: { select: { state: true } } },
    orderBy: [{ handedOverAt: 'asc' }, { id: 'asc' }],
    take: 500,
  });
  const supplies = await jobSupplies(ctx.db, orders.map((o) => o.id));
  const wanted = [...new Set([...supplies.values()].flatMap((s) => s.lines.flatMap((n) => (n.equipmentId && n.missing > 0 ? [n.equipmentId] : []))))];
  const free = await freeStockOf(ctx.db, wanted);
  const prices = new Map(wanted.length === 0 ? [] : (await ctx.db.equipment.findMany({ where: { id: { in: wanted } }, select: { id: true, priceCents: true } })).map((e) => [e.id, e.priceCents]));
  return orders.flatMap((o) => {
    const job = supplies.get(o.id);
    if (!job) return [];
    const onList = job.lines.flatMap((n) => (n.equipmentId ? [n.equipmentId] : []));
    return job.lines
      .filter((n) => n.kind === 'GOODS' && n.missing > 0)
      .map((n) => ({
        needId: n.id,
        orderId: o.id,
        orderNo: o.orderNo,
        customerName: fullName(o.customer),
        state: o.property.state,
        equipmentId: n.equipmentId,
        equipment: n.name,
        category: n.category,
        missing: n.missing,
        priceCents: n.equipmentId ? (prices.get(n.equipmentId) ?? null) : null,
        blocked: job.supply.checkDue ? ('CHECK' as const) : n.equipmentId ? null : ('UNLINKED' as const),
        onList,
        free: (n.equipmentId && free.get(n.equipmentId)) || [],
      }));
  });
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
  /** The day the supplier says the goods come. Null: not known. Left out: as it was. */
  expectedOn?: Date | null;
  /** Where the supplier brings them: the id of a warehouse, or "SITE" for the customer. Empty: not said. Left out: as it was. */
  shipTo?: string;
  note?: string;
}

interface CleanPurchaseOrder {
  supplierId: string;
  supplierName: string;
  poNumber: string;
  quoteNumber: string;
  orderedOn: Date;
  payBy: Date;
  expectedOn: Date | null;
  shipTo: 'SITE' | 'WAREHOUSE' | null;
  shipToWarehouseId: string | null;
  note: string;
}

/**
 * An order is entered once it has been placed, so its three particulars are known: our number,
 * the number of the supplier's quote, and the day of the order, which with the supplier's days
 * gives the day the payment falls due.
 */
async function cleanPurchaseOrder(tx: DbOrTx, ctx: Ctx, input: PurchaseOrderInput, current: { id: string; supplierId: string; expectedOn: Date | null; paidOn: Date | null; shipTo: string | null; shipToWarehouseId: string | null } | null): Promise<CleanPurchaseOrder> {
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
  // An order that is corrected keeps to what is on record of it: goods do not arrive, and money does not go out,
  // before the order is placed. Those days are checked against this one when they are entered, so this one against them.
  if (current && input.orderedOn && !errors.has('orderedOn')) {
    const first = await tx.purchaseOrderLine.findFirst({ where: { purchaseOrderId: current.id, arrivedOn: { not: null } }, orderBy: { arrivedOn: 'asc' }, select: { arrivedOn: true } });
    if (first?.arrivedOn && first.arrivedOn.getTime() < input.orderedOn.getTime()) errors.add('orderedOn', `Goods of this order arrived on ${formatDateOnly(first.arrivedOn)}. It cannot have been placed after that.`);
    else if (current.paidOn && current.paidOn.getTime() < input.orderedOn.getTime()) errors.add('orderedOn', `This order was paid on ${formatDateOnly(current.paidOn)}. It cannot have been placed after that.`);
  }
  if (input.orderedOn && input.payBy && input.payBy.getTime() < input.orderedOn.getTime()) errors.add('payBy', 'The payment cannot fall due before the order was placed.');
  // The jobs that wait for these goods, and whoever sold them, read this day.
  const expectedOn = input.expectedOn === undefined ? (current?.expectedOn ?? null) : input.expectedOn;
  if (input.orderedOn && expectedOn && expectedOn.getTime() < input.orderedOn.getTime()) errors.add('expectedOn', 'The goods cannot be expected before they were ordered.');
  const destination = input.shipTo === undefined ? (current?.shipTo === 'SITE' ? 'SITE' : (current?.shipToWarehouseId ?? '')) : input.shipTo;
  const shipToWarehouse = destination && destination !== 'SITE' ? await tx.warehouse.findUnique({ where: { id: destination }, select: { id: true, isActive: true } }) : null;
  // A warehouse that was switched off stays on the orders that have it.
  if (destination && destination !== 'SITE' && (!shipToWarehouse || (!shipToWarehouse.isActive && shipToWarehouse.id !== current?.shipToWarehouseId))) errors.add('shipTo', 'Choose a warehouse, or the customer.');
  const supplier = input.supplierId ? await tx.supplier.findUnique({ where: { id: input.supplierId }, select: { id: true, name: true, termsDays: true, isActive: true } }) : null;
  // A supplier that was switched off stays on the orders that have it.
  if (!supplier || (!supplier.isActive && supplier.id !== current?.supplierId)) errors.add('supplierId', 'Choose the supplier from the list.');
  if (poNumber && poNumber.length <= 50) {
    const same = await tx.purchaseOrder.findFirst({ where: { poNumber: { equals: poNumber, mode: 'insensitive' }, ...(current ? { id: { not: current.id } } : {}) }, select: { id: true } });
    if (same) errors.add('poNumber', 'A purchase order with this number has already been entered.');
  }
  errors.throwIfAny();
  const orderedOn = input.orderedOn!;
  return { supplierId: supplier!.id, supplierName: supplier!.name, poNumber, quoteNumber, orderedOn, payBy: input.payBy ?? payByFor(orderedOn, supplier!.termsDays), expectedOn, shipTo: destination === 'SITE' ? 'SITE' : shipToWarehouse ? 'WAREHOUSE' : null, shipToWarehouseId: shipToWarehouse?.id ?? null, note };
}

const orderedBody = (po: { poNumber: string; supplierName: string }, items: string[]): string => `PO ${po.poNumber} from ${po.supplierName}: ${items.join(', ')}`;

/** Notes a price on `field` that is no amount. Null is fine: what one costs is then what the catalogue says. */
function checkPrice(errors: FieldErrors, field: string, priceCents: number | null): void {
  if (priceCents !== null && (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > 100_000_000)) errors.add(field, 'Enter what one costs, without GST, or leave it empty.');
}

/**
 * Enters an order that has been placed with a supplier. `needIds` are goods lines of jobs' lists
 * this order covers: for each, what is still missing goes on the order, marked for that job.
 * Ticking the lines of one job makes an order for one customer; ticking those of several makes one
 * for a batch. Lines for stock, or for anything else, are added afterwards. A job whose list is
 * still to be checked against the quote is not ordered for.
 *
 * The order was placed with the supplier for what the page showed, so what is entered has to be
 * that. A ticked line that has changed since (stock was kept for it, somebody else ordered it, its
 * job moved on) stops the entry and says so, instead of an order that silently has less on it.
 * `expected`: how many each ticked line had to order on the page, by the line's id.
 * `prices`: what one of each ticked line costs on this order, without GST, by the line's id. Null or
 * left out: what the catalogue says.
 */
export async function createPurchaseOrder(
  ctx: Ctx,
  input: PurchaseOrderInput & { needIds?: string[]; expected?: Record<string, number>; prices?: Record<string, number | null> },
): Promise<{ id: string }> {
  const actor = requireOps(ctx);
  const priceOf = (needId: string): number | null => input.prices?.[needId] ?? null;
  const errors = new FieldErrors();
  for (const needId of new Set(input.needIds ?? [])) checkPrice(errors, `price-${needId}`, priceOf(needId));
  errors.throwIfAny();
  return inTx(ctx.db, async (tx) => {
    const data = await cleanPurchaseOrder(tx, ctx, input, null);
    const needIds = [...new Set(input.needIds ?? [])];
    const picked = await tx.jobEquipment.findMany({ where: { id: { in: needIds } }, select: { id: true, orderId: true } });
    if (picked.length < needIds.length) throw new ConflictError('A line you ticked is no longer on its job’s list. Look at what is to order again.');
    const orderIds = await lockJobs(tx, picked.map((p) => p.orderId));
    const before = await supplyStates(tx, orderIds);
    const supplies = await jobSupplies(tx, orderIds);
    await lockItems(tx, [...supplies.values()].flatMap((s) => s.lines.map((l) => l.equipmentId)));
    const now = nowOf(ctx);
    const id = newId('pur');
    const { supplierName, ...row } = data;
    await tx.purchaseOrder.create({ data: { id, ...row, createdAt: now, createdById: actor.id } });
    const notes: JobNote[] = [];
    const lines: { equipment: string; quantity: number; unitPriceCents: number | null; orderNo: string }[] = [];
    for (const orderId of orderIds) {
      const order = await loadOrderState(tx, orderId);
      if (!order) continue;
      // Only a job that is being arranged is ordered for.
      if (order.stage !== 'IN_PROGRESS' || order.sideState !== 'NONE') throw new ConflictError(`${order.orderNo} is no longer being arranged, so nothing is ordered for it. Look at what is to order again.`);
      const job = supplies.get(orderId);
      // A list read from the quote is looked at before anything on it is bought.
      if (job?.supply.checkDue) throw new ConflictError(`${order.orderNo}: check its list against the quote before ordering for it.`);
      const ticked = (job?.lines ?? []).filter((n) => picked.some((p) => p.id === n.id));
      const wanted = ticked.filter((n): n is typeof n & { equipmentId: string } => n.kind === 'GOODS' && !!n.equipmentId && n.missing > 0);
      // What was ticked is what was ordered from the supplier: a line that cannot go on the order is said, not left out.
      const unmatched = ticked.find((n) => n.kind === 'GOODS' && !n.equipmentId);
      if (unmatched) throw new ConflictError(`${order.orderNo}: ${unmatched.name} is not matched to the catalogue yet, so it cannot go on a purchase order. Match it first.`);
      const settled = ticked.find((n) => !wanted.some((w) => w.id === n.id));
      if (settled) throw new ConflictError(`${order.orderNo}: nothing of ${settled.name} is left to order. Look at what is to order again.`);
      const changed = wanted.find((n) => input.expected?.[n.id] !== undefined && input.expected[n.id] !== n.missing);
      if (changed) throw new ConflictError(`${order.orderNo}: ${changed.missing} of ${changed.name} are left to order now, not ${input.expected![changed.id]}. Look at what is to order again.`);
      await tx.purchaseOrderLine.createMany({ data: wanted.map((n) => ({ id: newId('pol'), purchaseOrderId: id, equipmentId: n.equipmentId, quantity: n.missing, unitPriceCents: priceOf(n.id), orderId, createdAt: now })) });
      notes.push({ orderId, summary: 'Equipment ordered', body: orderedBody({ poNumber: data.poNumber, supplierName }, wanted.map((n) => times(n.missing, n.name))) });
      lines.push(...wanted.map((n) => ({ equipment: n.name, quantity: n.missing, unitPriceCents: priceOf(n.id), orderNo: order.orderNo })));
    }
    await noteOnJobs(tx, ctx, notes, before);
    await audit(tx, ctx, { action: 'purchase.create', entityType: 'PurchaseOrder', entityId: id, summary: `Entered purchase order ${data.poNumber} with ${supplierName}`, after: { ...row, supplier: supplierName, lines } });
    return { id };
  });
}

/** A line of a purchase order as a place goods for stock are kept at. */
const onOrder = (lineId: string): SourceRef => ({ kind: 'ORDER', id: lineId });

/**
 * Corrects the particulars of a purchase order, or the freight noted on it. Moving the day the
 * payment falls due brings its reminder back. Where the goods go decides which jobs can have what
 * is for stock on it: those the new warehouse does not serve let go of it, and others get it.
 */
export async function updatePurchaseOrder(ctx: Ctx, input: PurchaseOrderInput & { purchaseOrderId: string; freightCents: number | null }): Promise<void> {
  requireOps(ctx);
  if (input.freightCents !== null && (!Number.isInteger(input.freightCents) || input.freightCents < 0 || input.freightCents > 100_000_000)) throw new ValidationError('Please correct the highlighted fields.', { freight: 'Enter the freight as an amount, or leave it empty.' });
  const items = await inTx(ctx.db, async (tx) => {
    const current = await lockPurchaseOrder(tx, input.purchaseOrderId);
    const { supplierName, ...row } = await cleanPurchaseOrder(tx, ctx, input, current);
    const next = { ...row, freightCents: input.freightCents };
    const before = { supplierId: current.supplierId, poNumber: current.poNumber, quoteNumber: current.quoteNumber, orderedOn: current.orderedOn, payBy: current.payBy, expectedOn: current.expectedOn, shipTo: current.shipTo, shipToWarehouseId: current.shipToWarehouseId, note: current.note, freightCents: current.freightCents };
    if (JSON.stringify(before) === JSON.stringify(next)) return [];
    const moved = current.payBy.getTime() !== next.payBy.getTime();
    const elsewhere = current.shipTo !== next.shipTo || current.shipToWarehouseId !== next.shipToWarehouseId;
    const forStock = elsewhere ? await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: current.id, orderId: null, arrivedOn: null }, select: { id: true, equipmentId: true } }) : [];
    const locked = new Set(await lockJobs(tx, await jobsKeptOn(tx, forStock.map((l) => onOrder(l.id)))));
    await lockItems(tx, forStock.map((l) => l.equipmentId));
    await tx.purchaseOrder.update({ where: { id: current.id }, data: { ...next, ...(moved ? { payRemindedAt: null } : {}) } });
    const to = forStock.length > 0 && next.shipToWarehouseId ? await tx.warehouse.findUnique({ where: { id: next.shipToWarehouseId }, select: { name: true, states: true } }) : null;
    const why = to ? `PO ${next.poNumber} goes to ${to.name} now.` : `PO ${next.poNumber} does not go to a warehouse now.`;
    for (const l of forStock) await letGoOfComing(tx, ctx, { source: onOrder(l.id), place: `on PO ${next.poNumber}`, upTo: 0, why, only: (k) => !k.byHand && !(to && servesState(to.states, k.state)) }, locked);
    await audit(tx, ctx, { action: 'purchase.update', entityType: 'PurchaseOrder', entityId: current.id, summary: `Updated purchase order ${next.poNumber} with ${supplierName}`, before, after: next });
    return forStock.map((l) => l.equipmentId);
  });
  await keepStockForJobs(ctx, items);
}

/** Locks a purchase order, so that two people working on it take turns, and reads it. Always before any job. */
export async function lockPurchaseOrder(tx: Tx, purchaseOrderId: string) {
  await tx.$queryRaw`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${purchaseOrderId} FOR UPDATE`;
  const po = await tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, include: { supplier: { select: { name: true } } } });
  if (!po) throw new NotFoundError('Purchase order not found.');
  return po;
}

/**
 * Adds a line to a purchase order: so many of one piece of equipment, for a job that is being
 * arranged or for stock, and what one costs there. Without a price, it costs what the catalogue says.
 * What is for stock and goes to a warehouse is kept for the jobs that wait for it, while it is on its way.
 */
export async function addPurchaseLine(ctx: Ctx, input: { purchaseOrderId: string; equipmentId: string; quantity: number; orderId: string | null; unitPriceCents?: number | null }): Promise<void> {
  requireOps(ctx);
  const unitPriceCents = input.unitPriceCents ?? null;
  const errors = new FieldErrors();
  if (!input.equipmentId) errors.add('equipmentId', 'Choose the equipment.');
  wholeNumber(errors, 'quantity', input.quantity, 1, 9999, 'Enter how many, as a whole number from 1.');
  checkPrice(errors, 'price', unitPriceCents);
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
      throw new ValidationError('Please correct the highlighted fields.', { orderId: `${order.orderNo} does not have this on its list. Put it on the list first, or order it for stock.` });
    }
    if (order && (await tx.opsJob.findUnique({ where: { orderId: order.id }, select: { listCheckDue: true } }))?.listCheckDue) {
      throw new ValidationError('Please correct the highlighted fields.', { orderId: `${order.orderNo}: check its list against the quote before ordering for it.` });
    }
    const before = await supplyStates(tx, orderIds);
    const lineId = newId('pol');
    await tx.purchaseOrderLine.create({ data: { id: lineId, purchaseOrderId: po.id, equipmentId: input.equipmentId, quantity: input.quantity, unitPriceCents, orderId: order?.id ?? null, createdAt: nowOf(ctx) } });
    if (order) await noteOnJobs(tx, ctx, [{ orderId: order.id, summary: 'Equipment ordered', body: orderedBody({ poNumber: po.poNumber, supplierName: po.supplier.name }, [times(input.quantity, equipment.name)]) }], before);
    await audit(tx, ctx, { action: 'purchase.line_add', entityType: 'PurchaseOrder', entityId: po.id, orderId: order?.id, customerId: order?.customerId, summary: `Purchase order ${po.poNumber}: added ${times(input.quantity, equipment.name)} ${order ? `for ${order.orderNo}` : 'for stock'}`, after: { lineId, equipment: equipment.name, quantity: input.quantity, unitPriceCents, orderNo: order?.orderNo ?? null } });
  });
  if (!input.orderId) await keepStockForJobs(ctx, [input.equipmentId]);
}

/** "$185.00", or what stands in for it while an order does not say what one costs. */
const priceWords = (priceCents: number | null): string => (priceCents === null ? 'as in the catalogue' : formatCents(priceCents));

/**
 * Corrects a line of a purchase order: how many it is for, as long as they have not arrived (a number
 * typed wrongly, or one the supplier changed), and what one costs, at any time, as the bill may come
 * after the goods. The job it is for reads both at once, and where it gets fewer, what is free in
 * stock is kept for it. Of a line for stock, the jobs some of it is kept for let go of what it no
 * longer has. `unitPriceCents` left out: as it was. `othersToo`: the other lines of the same
 * equipment on this order cost the same.
 */
export async function updatePurchaseLine(ctx: Ctx, input: { lineId: string; quantity: number; unitPriceCents?: number | null; othersToo?: boolean }): Promise<void> {
  requireOps(ctx);
  const errors = new FieldErrors();
  wholeNumber(errors, 'quantity', input.quantity, 1, 9999, 'Enter how many, as a whole number from 1.');
  checkPrice(errors, 'price', input.unitPriceCents ?? null);
  errors.throwIfAny();
  const item = await inTx(ctx.db, async (tx) => {
    const found = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, select: { purchaseOrderId: true } });
    if (!found) throw new NotFoundError('This line is no longer on the order.');
    const po = await lockPurchaseOrder(tx, found.purchaseOrderId);
    const line = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, include: { equipment: { select: { name: true } } } });
    if (!line) throw new NotFoundError('This line is no longer on the order.');
    if (line.arrivedOn && line.quantity !== input.quantity) throw new ConflictError('These have arrived. Mark them as not arrived first.');
    if (input.unitPriceCents !== undefined) {
      const priceCents = input.unitPriceCents;
      const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id, equipmentId: line.equipmentId, ...(input.othersToo ? {} : { id: line.id }) }, select: { id: true, unitPriceCents: true } });
      const changed = lines.filter((l) => l.unitPriceCents !== priceCents);
      if (changed.length > 0) {
        await tx.purchaseOrderLine.updateMany({ where: { id: { in: changed.map((l) => l.id) } }, data: { unitPriceCents: priceCents } });
        // Not on the timeline of the job: what things cost is read on the order and on the job's cost.
        await audit(tx, ctx, { action: 'purchase.line_update', entityType: 'PurchaseOrder', entityId: po.id, orderId: line.orderId, summary: `Purchase order ${po.poNumber}: one ${line.equipment.name} costs ${priceWords(priceCents)}, before ${priceWords(line.unitPriceCents)}`, before: { lines: changed }, after: { unitPriceCents: priceCents } });
      }
    }
    if (line.quantity === input.quantity) return null;
    const locked = new Set(await lockJobs(tx, [line.orderId, ...(line.orderId ? [] : await jobsKeptOn(tx, [onOrder(line.id)]))]));
    await lockItems(tx, [line.equipmentId]);
    const orderIds = line.orderId ? [line.orderId] : [];
    const before = await supplyStates(tx, orderIds);
    await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { quantity: input.quantity } });
    const was = times(line.quantity, line.equipment.name);
    if (!line.orderId) await letGoOfComing(tx, ctx, { source: onOrder(line.id), place: `on PO ${po.poNumber}`, upTo: input.quantity, why: `PO ${po.poNumber} is for fewer now.` }, locked);
    if (line.orderId) {
      const supply = (await jobSupplies(tx, orderIds)).get(line.orderId)!.supply;
      await noteOnJobs(tx, ctx, [{ orderId: line.orderId, summary: 'Operations updated the job', body: `Goods: ${supplyDetail(supply)}\nChanged on PO ${po.poNumber}: ${was} to ${input.quantity}` }], before);
    }
    await audit(tx, ctx, { action: 'purchase.line_update', entityType: 'PurchaseOrder', entityId: po.id, orderId: line.orderId, summary: `Purchase order ${po.poNumber}: changed ${was} to ${input.quantity}`, before: { lineId: line.id, equipment: line.equipment.name, quantity: line.quantity }, after: { lineId: line.id, equipment: line.equipment.name, quantity: input.quantity } });
    // A job that gets fewer waits for the rest again: what is free in stock is its. And more for stock are more that a job can have.
    return line.equipmentId;
  });
  await keepStockForJobs(ctx, [item]);
}

/** Operations takes what a purchase order says one costs as the price in the catalogue, where the two differ. */
export async function takePriceIntoCatalogue(ctx: Ctx, input: { lineId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const line = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, select: { unitPriceCents: true, equipmentId: true, purchaseOrder: { select: { poNumber: true } } } });
    if (!line) throw new NotFoundError('This line is no longer on the order.');
    if (line.unitPriceCents === null) throw new ConflictError('This line has no price of its own.');
    await lockItems(tx, [line.equipmentId]);
    const entry = await tx.equipment.findUniqueOrThrow({ where: { id: line.equipmentId }, select: { name: true, priceCents: true } });
    if (entry.priceCents === line.unitPriceCents) return;
    await tx.equipment.update({ where: { id: line.equipmentId }, data: { priceCents: line.unitPriceCents } });
    await audit(tx, ctx, { action: 'equipment.update', entityType: 'Equipment', entityId: line.equipmentId, summary: `Updated ${entry.name} in the equipment list: the price of purchase order ${line.purchaseOrder.poNumber}`, before: { priceCents: entry.priceCents }, after: { priceCents: line.unitPriceCents } });
  });
}

/** Takes a line off a purchase order. One that has arrived has to be marked as not arrived first. */
export async function removePurchaseLine(ctx: Ctx, input: { lineId: string }): Promise<void> {
  requireOps(ctx);
  const item = await inTx(ctx.db, async (tx) => {
    const found = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, select: { purchaseOrderId: true } });
    if (!found) return null;
    const po = await lockPurchaseOrder(tx, found.purchaseOrderId);
    const line = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, include: { equipment: { select: { name: true } } } });
    if (!line) return null;
    if (line.arrivedOn) throw new ConflictError('These have arrived. Mark them as not arrived first.');
    const locked = new Set(await lockJobs(tx, [line.orderId, ...(line.orderId ? [] : await jobsKeptOn(tx, [onOrder(line.id)]))]));
    await lockItems(tx, [line.equipmentId]);
    const orderIds = line.orderId ? [line.orderId] : [];
    const before = await supplyStates(tx, orderIds);
    if (!line.orderId) await letGoOfComing(tx, ctx, { source: onOrder(line.id), place: `on PO ${po.poNumber}`, upTo: 0, why: `They were taken off PO ${po.poNumber}.` }, locked);
    await tx.purchaseOrderLine.delete({ where: { id: line.id } });
    if (line.orderId) {
      const supply = (await jobSupplies(tx, orderIds)).get(line.orderId)!.supply;
      await noteOnJobs(tx, ctx, [{ orderId: line.orderId, summary: 'Operations updated the job', body: `Goods: ${supplyDetail(supply)}\nTaken off PO ${po.poNumber}: ${times(line.quantity, line.equipment.name)}` }], before);
    }
    await audit(tx, ctx, { action: 'purchase.line_remove', entityType: 'PurchaseOrder', entityId: po.id, orderId: line.orderId, summary: `Purchase order ${po.poNumber}: removed ${times(line.quantity, line.equipment.name)}`, before: { lineId: line.id, equipment: line.equipment.name, quantity: line.quantity, orderId: line.orderId } });
    // The jobs these were for wait for them again: what is free in stock is theirs.
    return line.equipmentId;
  });
  await keepStockForJobs(ctx, [item]);
}

export interface ArrivalInput {
  purchaseOrderId: string;
  /** The lines that have come in. */
  lineIds: string[];
  arrivedOn: Date | null;
  /** What it cost to bring the goods in, without GST. Null: leave what is noted as it is. */
  freightCents: number | null;
  /**
   * Where they came in, for each job by its id, and for the lines for stock under "stock": "SITE",
   * or the id of a warehouse.
   */
  places: Record<string, string>;
}

/** The key the places of an arrival go by: the job, or "stock". */
export const arrivalGroup = (orderId: string | null): string => orderId ?? 'stock';

/**
 * Operations says that goods of a purchase order have arrived, and where: all of it, or the lines
 * that came. Goods for a job arrive at a warehouse or on its site; goods for stock at a warehouse.
 * The freight is noted here, when the bill for it is at hand. Nothing tracks a delivery for them:
 * it is marked by hand. What was kept for jobs while it was on its way for stock is kept for them on
 * the shelf. A job whose goods are all here from this moment can have its electrician and its
 * customer booked, and operations is told so.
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
  const items = await inTx(ctx.db, async (tx) => {
    const po = await lockPurchaseOrder(tx, input.purchaseOrderId);
    if (arrivedOn.getTime() < po.orderedOn.getTime()) throw new ValidationError('Please correct the highlighted fields.', { arrivedOn: 'The goods cannot have arrived before they were ordered.' });
    const ticked = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id, id: { in: input.lineIds }, arrivedOn: null }, select: { id: true, orderId: true } });
    if (ticked.length === 0) throw new ConflictError('These are already marked as arrived.');
    const orderIds = await lockJobs(tx, [...ticked.map((l) => l.orderId), ...(await jobsKeptOn(tx, ticked.map((l) => onOrder(l.id))))]);
    const locked = new Set(orderIds);
    // Read again now that the jobs are locked: a line taken off a job's list meanwhile is for stock now.
    const lines = await tx.purchaseOrderLine.findMany({ where: { id: { in: ticked.map((l) => l.id) }, arrivedOn: null }, include: { equipment: { select: { name: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (lines.length === 0) throw new ConflictError('These are already marked as arrived.');
    const warehouses = new Map((await tx.warehouse.findMany({ select: { id: true, name: true, states: true, isActive: true } })).map((w) => [w.id, w]));
    const placeOf = new Map<string, { place: 'SITE' | 'WAREHOUSE'; warehouseId: string | null }>();
    for (const line of lines) {
      const group = arrivalGroup(line.orderId);
      const chosen = input.places[group];
      if (!chosen) {
        // With no warehouse on the list, the page has no place to offer goods for stock.
        if (!line.orderId && ![...warehouses.values()].some((w) => w.isActive)) {
          throw new ValidationError('Please correct the highlighted fields.', { 'place-stock': 'Goods for stock come in at a warehouse: add one, or untick them.' });
        }
        throw new ConflictError('Something changed on this order while you were marking it. Look at it again.');
      }
      if (chosen === 'SITE') {
        if (!line.orderId) throw new ConflictError('Goods for stock come in at a warehouse. Look at the order again: something on it is for stock now.');
        placeOf.set(line.id, { place: 'SITE', warehouseId: null });
      } else {
        const warehouse = warehouses.get(chosen);
        if (!warehouse || !warehouse.isActive) throw new ValidationError('Please correct the highlighted fields.', { [`place-${group}`]: 'Choose a warehouse, or the site.' });
        placeOf.set(line.id, { place: 'WAREHOUSE', warehouseId: warehouse.id });
      }
    }
    await lockItems(tx, lines.map((l) => l.equipmentId));
    const before = await supplyStates(tx, orderIds);
    const whereWords = (lineId: string): string => {
      const at = placeOf.get(lineId)!;
      return at.place === 'SITE' ? 'on site' : `at ${warehouses.get(at.warehouseId!)?.name ?? 'the warehouse'}`;
    };
    // What was kept for jobs of the lines for stock, and is on a shelf now.
    const turned: (KeptTurned & { place: string })[] = [];
    for (const line of lines) {
      const at = placeOf.get(line.id)!;
      await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { arrivedOn, arrivedMarkedById: actor.id, arrivedPlace: at.place, arrivedWarehouseId: at.warehouseId } });
      if (!at.warehouseId) continue;
      await book(tx, ctx, [{ equipmentId: line.equipmentId, warehouseId: at.warehouseId, reason: 'RECEIVED', quantity: line.quantity, document: po.poNumber, purchaseOrderLineId: line.id, happenedOn: arrivedOn }]);
      if (!line.orderId) turned.push(...(await keptCameIn(tx, ctx, { source: onOrder(line.id), meantFor: po.shipToWarehouseId, warehouse: warehouses.get(at.warehouseId)! }, locked)).map((t) => ({ ...t, place: whereWords(line.id) })));
    }
    if (input.freightCents !== null) await tx.purchaseOrder.update({ where: { id: po.id }, data: { freightCents: input.freightCents } });
    const jobIds = [...new Set([...lines.flatMap((l) => (l.orderId ? [l.orderId] : [])), ...turned.map((t) => t.orderId)])];
    const on = formatDateOnly(arrivedOn);
    const notes: JobNote[] = jobIds.map((orderId) => {
      const mine = lines.filter((l) => l.orderId === orderId);
      const places = [...new Set(mine.map((l) => whereWords(l.id)))];
      const kept = turned.filter((t) => t.orderId === orderId);
      return {
        orderId,
        summary: 'Goods arrived',
        body: [
          ...(mine.length > 0 ? [`PO ${po.poNumber} from ${po.supplier.name}, arrived ${places.join(' and ')} on ${on}: ${mine.map((l) => times(l.quantity, l.equipment.name)).join(', ')}`] : []),
          ...kept.map((t) => (t.stillKept ? `Kept for the job of PO ${po.poNumber}, arrived ${t.place} on ${on}: ${t.goods}` : `Arrived ${t.place}, which does not serve this job, so no longer kept for it: ${t.goods}`)),
        ].join('\n'),
        cameIn: kept.some((t) => t.stillKept),
      };
    });
    await noteOnJobs(tx, ctx, notes, before);
    const units = lines.reduce((sum, l) => sum + l.quantity, 0);
    await audit(tx, ctx, {
      action: 'purchase.arrived',
      entityType: 'PurchaseOrder',
      entityId: po.id,
      summary: `Purchase order ${po.poNumber}: ${units} unit${units === 1 ? '' : 's'} marked as arrived`,
      before: { freightCents: po.freightCents },
      after: { arrivedOn, lines: lines.map((l) => ({ equipment: l.equipment.name, quantity: l.quantity, orderId: l.orderId, place: whereWords(l.id) })), freightCents: input.freightCents ?? po.freightCents },
    });
    // What came in for stock is free at its warehouse: the jobs that wait for it get it.
    return lines.filter((l) => !l.orderId).map((l) => l.equipmentId);
  });
  await keepStockForJobs(ctx, items);
}

/**
 * It turns out a line has not arrived after all. The job it is for waits for its goods again.
 * Goods that came in at a warehouse go off its shelf again, so they have to be there still, and not
 * have gone out for a job. What came in for stock and is kept for jobs by now is kept for them on
 * its way instead, and those jobs are told. A job that is done or cancelled waits for nothing any more: what came in for it has been used, is counted in what it
 * cost, or is free stock by now, so its lines stay as they are. A line that was ordered for a job
 * and is stock by now keeps the moment it became stock, so that marking it as arrived again, which
 * is also how the warehouse of an arrival is corrected, does not change what a job closed before
 * that moment cost.
 */
export async function undoPurchaseArrival(ctx: Ctx, input: { lineId: string }): Promise<void> {
  requireOps(ctx);
  const item = await inTx(ctx.db, async (tx) => {
    const found = await tx.purchaseOrderLine.findUnique({ where: { id: input.lineId }, select: { purchaseOrderId: true, orderId: true, equipmentId: true, arrivedPlace: true, arrivedWarehouseId: true } });
    if (!found) throw new NotFoundError('Purchase order not found.');
    const po = await lockPurchaseOrder(tx, found.purchaseOrderId);
    // Units that came in for stock may be kept for jobs by now: those jobs are locked too, as they wait for them again.
    const keptFor = !found.orderId && found.arrivedPlace === 'WAREHOUSE' && found.arrivedWarehouseId ? await jobsKeptFor(tx, [found.equipmentId], found.arrivedWarehouseId, true) : [];
    const orderIds = await lockJobs(tx, [found.orderId, ...keptFor]);
    const locked = new Set(orderIds);
    // Read again now that the job is locked: the line may be for stock by now.
    const line = await tx.purchaseOrderLine.findUnique({
      where: { id: input.lineId },
      include: {
        equipment: { select: { name: true } },
        arrivedWarehouse: { select: { name: true } },
        order: { select: { orderNo: true, sideState: true, jobDoneAt: true, opsJob: { select: { orderId: true } } } },
      },
    });
    if (!line || !line.arrivedOn) return null;
    if (line.order && !isOpenJob(line.order)) {
      const closed = line.order.sideState === 'CANCELLED' ? `${line.order.orderNo} was cancelled` : `${line.order.orderNo} is done`;
      throw new ConflictError(
        line.arrivedPlace === 'SITE'
          ? `${closed}: what went to its site is counted in what it cost. If the goods never came, take it up with the supplier.`
          : `${closed}: what came in for it has been used or is back in free stock by now. If the goods never came, count the warehouse instead.`,
      );
    }
    await lockItems(tx, [line.equipmentId]);
    const before = await supplyStates(tx, orderIds);
    let turned: KeptTurned[] = [];
    if (line.arrivedPlace === 'WAREHOUSE' && line.arrivedWarehouseId) {
      const warehouseId = line.arrivedWarehouseId;
      const warehouse = line.arrivedWarehouse?.name ?? 'the warehouse';
      if (line.orderId) {
        // The open job holds what came in for it, less what has left for it since.
        const held = (await loadStockBalances(tx, { equipmentIds: [line.equipmentId], warehouseId })).get(stockKey(line.equipmentId, warehouseId))?.heldBy.get(line.orderId) ?? 0;
        if (held < line.quantity) throw new ConflictError(`Some of these have already left ${warehouse} for the job, so they cannot be taken off its shelf.`);
      } else {
        const back = await keptNotIn(tx, ctx, { source: onOrder(line.id), equipmentId: line.equipmentId, warehouseId, quantity: line.quantity }, locked);
        if (back.short > 0) throw new ConflictError(`Only ${line.quantity - back.short} of these are still at ${warehouse}: the rest has left it for jobs since.`);
        turned = back.turned;
      }
      await takeBackOf(tx, ctx, { purchaseOrderLineId: line.id });
    }
    // `stockSince` stays: marked as arrived again, the line counts in the stock's freight for every
    // open job, and for a job closed after it became stock, or the order whose cancellation made
    // it stock, only when the day it is marked as arrived on is on or before the day that job was
    // closed.
    await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { arrivedOn: null, arrivedMarkedById: null, arrivedPlace: null, arrivedWarehouseId: null } });
    const waits = [...(line.orderId ? [{ orderId: line.orderId, goods: times(line.quantity, line.equipment.name) }] : []), ...turned];
    const supplies = await jobSupplies(tx, waits.map((w) => w.orderId));
    await noteOnJobs(tx, ctx, waits.map((w) => ({ orderId: w.orderId, summary: 'Operations updated the job', body: `Goods: ${supplyDetail(supplies.get(w.orderId)!.supply)}\nNot arrived after all, PO ${po.poNumber}: ${w.goods}` })), before);
    await audit(tx, ctx, {
      action: 'purchase.arrival_undone',
      entityType: 'PurchaseOrder',
      entityId: po.id,
      orderId: line.orderId,
      summary: `Purchase order ${po.poNumber}: ${times(line.quantity, line.equipment.name)} marked as not arrived after all`,
      before: { arrivedOn: line.arrivedOn, place: line.arrivedPlace, warehouse: line.arrivedWarehouse?.name ?? null },
      after: { arrivedOn: null },
    });
    return line.orderId ? null : line.equipmentId;
  });
  // What is on its way again and nobody's yet is for the jobs that wait.
  await keepStockForJobs(ctx, [item]);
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
  const items = await inTx(ctx.db, async (tx) => {
    const po = await lockPurchaseOrder(tx, input.purchaseOrderId);
    const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id }, include: { equipment: { select: { name: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (lines.some((l) => l.arrivedOn)) throw new ConflictError('Goods of this order have arrived, so it stays on record.');
    if (po.paidOn) throw new ConflictError('This order is marked as paid, so it stays on record.');
    const orderIds = [...new Set(lines.flatMap((l) => (l.orderId ? [l.orderId] : [])))].sort();
    const locked = new Set(await lockJobs(tx, [...orderIds, ...(await jobsKeptOn(tx, lines.map((l) => onOrder(l.id))))]));
    await lockItems(tx, lines.map((l) => l.equipmentId));
    const before = await supplyStates(tx, orderIds);
    for (const l of lines.filter((l) => !l.orderId)) await letGoOfComing(tx, ctx, { source: onOrder(l.id), place: `on PO ${po.poNumber}`, upTo: 0, why: `PO ${po.poNumber} was removed.` }, locked);
    await tx.purchaseOrder.delete({ where: { id: po.id } });
    const supplies = await jobSupplies(tx, orderIds);
    const notes = orderIds.map((orderId) => ({ orderId, summary: 'Operations updated the job', body: `Goods: ${supplyDetail(supplies.get(orderId)!.supply)}\nPO ${po.poNumber} was removed: ${lines.filter((l) => l.orderId === orderId).map((l) => times(l.quantity, l.equipment.name)).join(', ')}` }));
    await noteOnJobs(tx, ctx, notes, before);
    await audit(tx, ctx, { action: 'purchase.delete', entityType: 'PurchaseOrder', entityId: po.id, summary: `Removed purchase order ${po.poNumber} with ${po.supplier.name}`, before: { poNumber: po.poNumber, quoteNumber: po.quoteNumber, orderedOn: po.orderedOn, payBy: po.payBy, lines: lines.map((l) => ({ equipment: l.equipment.name, quantity: l.quantity, orderId: l.orderId })) } });
    // The jobs these were for wait for them again: what is free in stock is theirs.
    return lines.map((l) => l.equipmentId);
  });
  await keepStockForJobs(ctx, items);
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
  /** The day the supplier says the goods come. Null: not known. */
  expectedOn: Date | null;
  /** Where the supplier brings them: a warehouse's name, or "SITE" for the customer. Null: not said. */
  shipTo: string | null;
  paidOn: Date | null;
  payment: PaymentState;
  /** How many units are on the order, and how many of them have arrived. */
  units: number;
  unitsArrived: number;
  /** The jobs it has something for, by their order number: what was ordered for them, and what is kept for them of what is for stock. */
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
      expectedOn: true,
      shipTo: true,
      shipToWarehouse: { select: { name: true } },
      paidOn: true,
      freightCents: true,
      supplier: { select: { name: true } },
      lines: { select: { quantity: true, arrivedOn: true, order: { select: { orderNo: true } }, kept: { where: { line: { order: OPEN_JOB } }, select: { line: { select: { order: { select: { orderNo: true } } } } } } } },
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
    expectedOn: po.expectedOn,
    shipTo: po.shipTo === 'SITE' ? 'SITE' : (po.shipToWarehouse?.name ?? null),
    paidOn: po.paidOn,
    payment: paymentState(po, today),
    units: po.lines.reduce((sum, l) => sum + l.quantity, 0),
    unitsArrived: po.lines.reduce((sum, l) => sum + (l.arrivedOn ? l.quantity : 0), 0),
    jobs: [...new Set(po.lines.flatMap((l) => (l.order ? [l.order.orderNo] : l.kept.map((k) => k.line.order.orderNo))))].sort(),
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
  /** The day the supplier says the goods come. Null: not known. */
  expectedOn: Date | null;
  /** Where the supplier brings them: a warehouse, or the customer. Null: not said. */
  shipTo: { site: true } | { site: false; id: string; name: string } | null;
  paidOn: Date | null;
  payment: PaymentState;
  freightCents: number | null;
  note: string;
  enteredBy: string | null;
  lines: {
    id: string;
    equipmentId: string;
    equipment: string;
    category: EquipmentCategory;
    quantity: number;
    /** What one costs on this order, without GST. Null: the order does not say, and it costs what the catalogue says. */
    unitPriceCents: number | null;
    /** What one costs by the catalogue. Null: not entered there. */
    cataloguePriceCents: number | null;
    /** How many other lines of this order are for the same equipment. */
    alike: number;
    arrivedOn: Date | null;
    /** Where they came in: at a warehouse, or on site. */
    arrivedPlace: 'WAREHOUSE' | 'SITE' | null;
    warehouse: string | null;
    /** The job these are for. Null: for stock. */
    /** `state`: where the job is, which says to which warehouse its goods are brought. */
    job: { orderId: string; orderNo: string; customerName: string; active: boolean; state: string } | null;
    /** For stock and on its way: the jobs some of it is kept for. */
    kept: { orderId: string; orderNo: string; customerName: string; quantity: number }[];
    /** It has arrived and can be marked as not arrived after all: it is for stock, or for a job that is neither done nor cancelled. */
    canUndo: boolean;
  }[];
  /** What the goods come to, without GST and freight, and how many of the lines are not in it because nobody has said what one costs. */
  goodsCents: number;
  unpriced: number;
  /** Nothing of it has arrived and it is not paid: it can still be removed. */
  canDelete: boolean;
}

export async function getPurchaseOrder(ctx: Ctx, purchaseOrderId: string): Promise<PurchaseOrderView> {
  requireOps(ctx);
  const po = await ctx.db.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    include: {
      supplier: { select: { name: true } },
      shipToWarehouse: { select: { id: true, name: true } },
      lines: {
        select: {
          id: true,
          equipmentId: true,
          quantity: true,
          unitPriceCents: true,
          arrivedOn: true,
          arrivedPlace: true,
          arrivedWarehouse: { select: { name: true } },
          equipment: { select: { name: true, category: true, priceCents: true } },
          order: { select: { id: true, orderNo: true, stage: true, sideState: true, jobDoneAt: true, customer: { select: { firstName: true, lastName: true } }, property: { select: { state: true } }, opsJob: { select: { orderId: true } } } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!po) throw new NotFoundError('Purchase order not found.');
  const enteredBy = po.createdById ? await ctx.db.user.findUnique({ where: { id: po.createdById }, select: { name: true } }) : null;
  const priced = po.lines.map((l) => ({ quantity: l.quantity, priceCents: l.unitPriceCents ?? l.equipment.priceCents }));
  const kept = await keptOf(ctx.db, po.lines.filter((l) => !l.order && !l.arrivedOn).map((l) => onOrder(l.id)), OPEN_JOB);
  return {
    id: po.id,
    poNumber: po.poNumber,
    quoteNumber: po.quoteNumber,
    supplierId: po.supplierId,
    supplier: po.supplier.name,
    orderedOn: po.orderedOn,
    payBy: po.payBy,
    expectedOn: po.expectedOn,
    shipTo: po.shipTo === 'SITE' ? { site: true } : po.shipToWarehouse ? { site: false, ...po.shipToWarehouse } : null,
    paidOn: po.paidOn,
    payment: paymentState(po, todayDateOnly(nowOf(ctx), getConfig().timeZone)),
    freightCents: po.freightCents,
    note: po.note,
    enteredBy: enteredBy?.name ?? null,
    lines: po.lines.map((l) => ({
      id: l.id,
      equipmentId: l.equipmentId,
      equipment: l.equipment.name,
      category: categoryOf(l.equipment.category),
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      cataloguePriceCents: l.equipment.priceCents,
      alike: po.lines.filter((o) => o.equipmentId === l.equipmentId).length - 1,
      arrivedOn: l.arrivedOn,
      arrivedPlace: l.arrivedPlace === 'SITE' ? 'SITE' : l.arrivedPlace === 'WAREHOUSE' ? 'WAREHOUSE' : null,
      warehouse: l.arrivedWarehouse?.name ?? null,
      job: l.order
        ? { orderId: l.order.id, orderNo: l.order.orderNo, customerName: fullName(l.order.customer), active: l.order.sideState === 'NONE' && l.order.stage === 'IN_PROGRESS', state: l.order.property.state }
        : null,
      kept: kept.filter((k) => k.id === l.id).map((k) => ({ orderId: k.orderId, orderNo: k.orderNo, customerName: fullName(k.customer), quantity: k.quantity })),
      canUndo: !!l.arrivedOn && (!l.order || isOpenJob(l.order)),
    })),
    goodsCents: priced.reduce((sum, l) => sum + l.quantity * (l.priceCents ?? 0), 0),
    unpriced: priced.filter((l) => l.priceCents === null).length,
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
  // A job whose list is still to be checked has nothing that can be ordered yet. It is counted where its list is checked, not here.
  return { jobsToOrder: new Set(needs.filter((n) => n.blocked !== 'CHECK').map((n) => n.orderId)).size, awaitingGoods, unpaid };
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
