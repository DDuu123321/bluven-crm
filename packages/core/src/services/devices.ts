// The register of what is installed: written down by itself when a job is done, from the job's own
// list; completed with the serial numbers, which come from the platform for the certificates; and
// kept up to date by operations and after-sales when a piece is replaced or taken out. It belongs
// to the address, so that whoever rings up years later is answered from it, whichever order it was.
import { Prisma, type DbOrTx, type Tx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, inTx, nowOf, requireUser, type Ctx, type UserActor } from '../context';
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_FILE_LABEL,
  papersInOrder,
  can,
  deviceStateOf,
  devicesToKeep,
  equipmentFileKindOf,
  formatAddress,
  formatDateOnly,
  fullName,
  isManager,
  seesOperations,
  serialsFrom,
  todayDateOnly,
  warrantiesOf,
  type DeviceState,
  type EquipmentCategory,
  type EquipmentFileKind,
  type Warranties,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { getStorage, safeExtension } from '../storage';
import { addActivity } from './activity';
import { audit } from './audit';
import type { StagedFile } from './documents';
import { getOperationsSettings } from './notices';
import { lockOrder } from './orders';
import type { Paged } from './queries';

const categoryOf = (value: string): EquipmentCategory => ((EQUIPMENT_CATEGORIES as readonly string[]).includes(value) ? (value as EquipmentCategory) : 'OTHER');
const todayOf = (ctx: Ctx): Date => todayDateOnly(nowOf(ctx), getConfig().timeZone);

/** Who keeps the register: operations, after-sales and the managers. Others read what stands on the orders they may open. */
export const keepsDevices = (ctx: Ctx): boolean => ctx.actor.kind === 'user' && (can(ctx.actor, 'ops.handoffs') || can(ctx.actor, 'support.work'));
function requireKeeper(ctx: Ctx): void {
  requireUser(ctx);
  if (!keepsDevices(ctx)) throw new ForbiddenError('Only operations and after-sales can do this.');
}

/** What of the register somebody may read: all of it, or what stands at the addresses of their own orders. */
function readableBy(actor: UserActor): Prisma.InstalledDeviceWhereInput {
  if (seesOperations(actor)) return {};
  return can(actor, 'orders.work') ? { property: { orders: { some: { ownerId: actor.id } } } } : { id: '__nothing__' };
}

// ---------------------------------------------------------------------------
// Written down by itself
// ---------------------------------------------------------------------------

/**
 * Writes down what a job that is done has put in, from the job's list. What stands there already
 * from an earlier time the job was marked as done is kept, with its serial numbers, and counts from
 * the new day.
 */
export async function keepDevices(tx: Tx, ctx: Ctx, orderId: string, day: Date): Promise<void> {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      propertyId: true,
      equipment: { where: { kind: 'GOODS', equipmentId: { not: null } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { equipmentId: true, quantity: true, equipment: { select: { name: true, category: true } } } },
      devices: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, equipmentId: true, quantity: true, serials: true, state: true, replacesId: true } },
    },
  });
  const wanted = devicesToKeep(order.equipment.map((l) => ({ equipmentId: l.equipmentId, name: l.equipment!.name, category: categoryOf(l.equipment!.category), quantity: l.quantity })));
  const there = new Map<string, number>();
  for (const d of order.devices) if (d.equipmentId) there.set(d.equipmentId, (there.get(d.equipmentId) ?? 0) + 1);
  await tx.installedDevice.updateMany({ where: { orderId, replacesId: null }, data: { installedOn: day, warrantyFrom: day } });
  // A lot of panels is one entry: there are as many of them as the list says now, those that took the place of others counted in.
  for (const lot of wanted.filter((d) => d.category === 'PANEL')) {
    const inUse = order.devices.filter((d) => d.equipmentId === lot.equipmentId && d.state === 'IN_USE');
    const first = inUse.find((d) => !d.replacesId);
    const quantity = (first?.quantity ?? 0) + lot.quantity - inUse.reduce((sum, d) => sum + d.quantity, 0);
    if (first && quantity !== first.quantity && quantity >= Math.max(1, first.serials.length)) await tx.installedDevice.update({ where: { id: first.id }, data: { quantity } });
  }
  const missing = wanted.filter((d) => {
    const left = there.get(d.equipmentId) ?? 0;
    there.set(d.equipmentId, left - 1);
    return left <= 0;
  });
  if (missing.length > 0) await tx.installedDevice.createMany({ data: missing.map((d) => ({ id: newId('dev'), propertyId: order.propertyId, orderId, ...d, installedOn: day, warrantyFrom: day, createdAt: nowOf(ctx), createdById: actorId(ctx) })) });
  await tx.opsJob.update({ where: { orderId }, data: { devicesListedAt: nowOf(ctx) } });
}

/** The job is not done after all: what was written down by itself and has nothing entered on it goes again. */
export async function leaveDevices(tx: Tx, orderId: string): Promise<void> {
  await tx.installedDevice.deleteMany({
    where: { orderId, state: 'IN_USE', note: '', serials: { isEmpty: true }, warrantyYears: null, outputWarrantyYears: null, replacesId: null, replacedBy: { none: {} }, requests: { none: {} }, visits: { none: {} } },
  });
  await tx.opsJob.update({ where: { orderId }, data: { devicesListedAt: null } });
}

/** The day a system was switched on is corrected: what counts from it counts from the new day. */
export async function moveWarranties(tx: Tx, orderId: string, from: Date | null, to: Date): Promise<void> {
  if (!from) return;
  await tx.installedDevice.updateMany({ where: { orderId, warrantyFrom: from }, data: { warrantyFrom: to } });
  await tx.installedDevice.updateMany({ where: { orderId, replacesId: null, installedOn: from }, data: { installedOn: to } });
}

/**
 * Writes down what the jobs have put in that were done before there was a register, a few at a
 * time. Returns how many it dealt with.
 */
export async function registerOlderJobs(ctx: Ctx, limit = 25): Promise<number> {
  const jobs = await ctx.db.opsJob.findMany({
    where: { devicesListedAt: null, commissionedOn: { not: null }, order: { jobDoneAt: { not: null }, sideState: { not: 'CANCELLED' } } },
    select: { orderId: true },
    orderBy: { orderId: 'asc' },
    take: limit,
  });
  for (const { orderId } of jobs) {
    await inTx(ctx.db, async (tx) => {
      await lockOrder(tx, orderId);
      const job = await tx.opsJob.findUnique({ where: { orderId }, select: { devicesListedAt: true, commissionedOn: true, order: { select: { jobDoneAt: true } } } });
      if (job?.commissionedOn && job.order.jobDoneAt && !job.devicesListedAt) await keepDevices(tx, ctx, orderId, job.commissionedOn);
    });
  }
  return jobs.length;
}

// ---------------------------------------------------------------------------
// Reading it
// ---------------------------------------------------------------------------

export interface EquipmentFileView {
  id: string;
  kind: EquipmentFileKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface DeviceView {
  id: string;
  orderId: string | null;
  orderNo: string | null;
  equipmentId: string | null;
  category: EquipmentCategory;
  name: string;
  quantity: number;
  serials: string[];
  installedOn: Date;
  /** The day the maker's warranties count from. */
  warrantyFrom: Date;
  /** The maker's years as entered for this very one. Null: as the catalogue has them. */
  own: { product: number | null; output: number | null };
  catalogue: { product: number | null; output: number | null };
  warranties: Warranties;
  state: DeviceState;
  endedOn: Date | null;
  /** What it took the place of, with the serial numbers that went. */
  replaces: { id: string; name: string; serials: string[] } | null;
  /** What took its place, the first first. Several, where it is a lot of panels. */
  replacedBy: { id: string; name: string; quantity: number; serials: string[]; on: Date }[];
  note: string;
  /** What the catalogue has on file for it. */
  files: EquipmentFileView[];
  /** How often somebody has gone back for it. */
  visits: number;
}

const FILE_SELECT = { id: true, kind: true, fileName: true, mimeType: true, sizeBytes: true } satisfies Prisma.EquipmentFileSelect;
const DEVICE_SELECT = {
  id: true,
  propertyId: true,
  orderId: true,
  equipmentId: true,
  category: true,
  name: true,
  quantity: true,
  serials: true,
  installedOn: true,
  warrantyFrom: true,
  warrantyYears: true,
  outputWarrantyYears: true,
  state: true,
  endedOn: true,
  replacesId: true,
  replacedSerials: true,
  note: true,
  order: { select: { orderNo: true, opsJob: { select: { commissionedOn: true } } } },
  equipment: { select: { warrantyYears: true, outputWarrantyYears: true, files: { select: FILE_SELECT, orderBy: [{ kind: 'asc' as const }, { createdAt: 'asc' as const }] } } },
  replaces: { select: { id: true, name: true } },
  replacedBy: { select: { id: true, name: true, quantity: true, serials: true, installedOn: true }, orderBy: [{ installedOn: 'asc' as const }, { id: 'asc' as const }] },
  _count: { select: { visits: { where: { state: { not: 'CANCELLED' } } } } },
} satisfies Prisma.InstalledDeviceSelect;
type DeviceRow = Prisma.InstalledDeviceGetPayload<{ select: typeof DEVICE_SELECT }>;

const fileView = (f: { id: string; kind: string; fileName: string; mimeType: string; sizeBytes: number }): EquipmentFileView => ({ ...f, kind: equipmentFileKindOf(f.kind) ?? 'MANUAL' });

function deviceView(d: DeviceRow, workmanshipYears: number, today: Date): DeviceView {
  const catalogue = { product: d.equipment?.warrantyYears ?? null, output: d.equipment?.outputWarrantyYears ?? null };
  return {
    id: d.id,
    orderId: d.orderId,
    orderNo: d.order?.orderNo ?? null,
    equipmentId: d.equipmentId,
    category: categoryOf(d.category),
    name: d.name,
    quantity: d.quantity,
    serials: d.serials,
    installedOn: d.installedOn,
    warrantyFrom: d.warrantyFrom,
    own: { product: d.warrantyYears, output: d.outputWarrantyYears },
    catalogue,
    // The company answers for its work from the day the job was switched on, whatever was replaced since.
    warranties: warrantiesOf({ warrantyFrom: d.warrantyFrom, workFrom: d.order?.opsJob?.commissionedOn ?? d.warrantyFrom, productYears: d.warrantyYears ?? catalogue.product, outputYears: d.outputWarrantyYears ?? catalogue.output }, d.orderId ? workmanshipYears : 0, today),
    state: deviceStateOf(d.state),
    endedOn: d.endedOn,
    replaces: d.replaces ? { ...d.replaces, serials: d.replacedSerials } : null,
    replacedBy: d.replacedBy.map(({ installedOn, ...r }) => ({ ...r, on: installedOn })),
    note: d.note,
    files: papersInOrder((d.equipment?.files ?? []).map(fileView)),
    visits: d._count.visits,
  };
}

const PLACE: Record<EquipmentCategory, number> = { INVERTER: 0, BATTERY: 1, PANEL: 2, OTHER: 3 };
const inOrder = (a: DeviceView, b: DeviceView): number =>
  Number(a.state !== 'IN_USE') - Number(b.state !== 'IN_USE') || PLACE[a.category] - PLACE[b.category] || a.installedOn.getTime() - b.installedOn.getTime() || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The devices that fit, those in use first, for a page that has settled who reads it. */
export async function deviceViews(db: DbOrTx, where: Prisma.InstalledDeviceWhereInput, today: Date): Promise<DeviceView[]> {
  const rows = await db.installedDevice.findMany({ where, select: DEVICE_SELECT });
  const { workmanshipYears } = await getOperationsSettings(db);
  return rows.map((d) => deviceView(d, workmanshipYears, today)).sort(inOrder);
}

/** What is installed: with one order, or at all the addresses of a customer. */
export async function listDevices(ctx: Ctx, of: { orderId: string } | { customerId: string }): Promise<DeviceView[]> {
  const actor = requireUser(ctx);
  // An order shows what stands at its address, also what an earlier order put there.
  const where: Prisma.InstalledDeviceWhereInput = 'orderId' in of ? { property: { orders: { some: { id: of.orderId } } } } : { property: { customerId: of.customerId } };
  return deviceViews(ctx.db, { AND: [where, readableBy(actor)] }, todayOf(ctx));
}

export interface DeviceRowView extends DeviceView {
  customer: { id: string; name: string; phone: string | null };
  address: string;
}

export const DEVICE_WARRANTY_FILTERS = ['IN', 'OUT', 'UNKNOWN'] as const;
export interface DeviceFilters {
  /** Words that all have to be found: in the model, a serial number, the customer, the address or the order number. */
  q?: string | null;
  category?: string | null;
  /** By the maker's warranty on the product. */
  warranty?: string | null;
  /** Also what was replaced or taken out. A search for a serial number finds those in any case. */
  all?: boolean;
  page?: number;
  pageSize?: number;
}

/** The whole register, the latest first: for finding whose a serial number is, and whom a recall concerns. */
export async function searchDevices(ctx: Ctx, filters: DeviceFilters): Promise<Paged<DeviceRowView>> {
  requireKeeper(ctx);
  const today = todayOf(ctx);
  const words = (filters.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const like = (word: string) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const until = Prisma.sql`(d."warrantyFrom" + make_interval(years => COALESCE(d."warrantyYears", e."warrantyYears")))`;
  const found = words.map((word) => {
    const w = like(word);
    return Prisma.sql`(d."name" ILIKE ${w} OR array_to_string(d."serials", ' ') ILIKE ${w} OR array_to_string(d."replacedSerials", ' ') ILIKE ${w} OR o."orderNo" ILIKE ${w} OR EXISTS (SELECT 1 FROM "FormerOrderNo" n WHERE n."orderId" = o."id" AND n."orderNo" ILIKE ${w}) OR c."firstName" ILIKE ${w} OR c."lastName" ILIKE ${w} OR p."addressLine1" ILIKE ${w} OR p."suburb" ILIKE ${w} OR p."postcode" ILIKE ${w})`;
  });
  const category = (EQUIPMENT_CATEGORIES as readonly string[]).includes(filters.category ?? '') ? filters.category! : null;
  const where = Prisma.join(
    [
      Prisma.sql`TRUE`,
      ...found,
      ...(category ? [Prisma.sql`d."category" = ${category}`] : []),
      ...(filters.all || words.length > 0 ? [] : [Prisma.sql`d."state" = 'IN_USE'`]),
      ...(filters.warranty === 'IN' ? [Prisma.sql`${until} >= ${today}::date`] : filters.warranty === 'OUT' ? [Prisma.sql`${until} < ${today}::date`] : filters.warranty === 'UNKNOWN' ? [Prisma.sql`COALESCE(d."warrantyYears", e."warrantyYears") IS NULL`] : []),
    ],
    ' AND ',
  );
  const from = Prisma.sql`FROM "InstalledDevice" d JOIN "Property" p ON p."id" = d."propertyId" JOIN "Customer" c ON c."id" = p."customerId" LEFT JOIN "Order" o ON o."id" = d."orderId" LEFT JOIN "Equipment" e ON e."id" = d."equipmentId" WHERE ${where}`;
  const [count] = await ctx.db.$queryRaw<[{ total: number }]>(Prisma.sql`SELECT COUNT(*)::int AS "total" ${from}`);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const pageCount = Math.max(1, Math.ceil(count.total / pageSize));
  const page = Math.min(Math.max(filters.page ?? 1, 1), pageCount);
  const ids = (await ctx.db.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT d."id" ${from} ORDER BY d."installedOn" DESC, d."id" DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`)).map((r) => r.id);
  const rows = await ctx.db.installedDevice.findMany({
    where: { id: { in: ids } },
    select: { ...DEVICE_SELECT, property: { select: { addressLine1: true, addressLine2: true, suburb: true, state: true, postcode: true, customer: { select: { id: true, firstName: true, lastName: true, phones: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1, select: { raw: true } } } } } } },
  });
  const { workmanshipYears } = await getOperationsSettings(ctx.db);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    rows: ids.flatMap((id) => {
      const r = byId.get(id);
      if (!r) return [];
      const { customer, ...address } = r.property;
      return [{ ...deviceView(r, workmanshipYears, today), customer: { id: customer.id, name: fullName(customer), phone: customer.phones[0]?.raw ?? null }, address: formatAddress(address) }];
    }),
    total: count.total,
    page,
    pageSize,
    pageCount,
  };
}

// ---------------------------------------------------------------------------
// Keeping it
// ---------------------------------------------------------------------------

/** What one is called in the timeline: the make and model, with its serial number when it has one. */
export const deviceName = (d: { name: string; quantity: number; serials: readonly string[] }): string => `${d.quantity > 1 ? `${d.quantity} × ` : ''}${d.name}${d.quantity === 1 && d.serials[0] ? ` (${d.serials[0]})` : ''}`;

/** Locks a device with the order it was installed with, so that two people do not change it at once. */
async function lockDevice(tx: Tx, deviceId: string): Promise<DeviceRow & { customerId: string }> {
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "InstalledDevice" WHERE "id" = ${deviceId} FOR UPDATE`);
  const row = await tx.installedDevice.findUnique({ where: { id: deviceId }, select: { ...DEVICE_SELECT, property: { select: { customerId: true } } } });
  if (!row) throw new NotFoundError('This is no longer in the register.');
  return { ...row, customerId: row.property.customerId };
}

async function note(tx: Tx, ctx: Ctx, d: { id: string; orderId: string | null; customerId: string; order: { orderNo: string } | null }, action: string, summary: string, body: string, change: { before?: unknown; after?: unknown }): Promise<void> {
  await addActivity(tx, ctx, { customerId: d.customerId, orderId: d.orderId, type: 'HANDOFF', summary, body, opsSide: true });
  await audit(tx, ctx, { action: `device.${action}`, entityType: 'InstalledDevice', entityId: d.id, orderId: d.orderId, customerId: d.customerId, summary: `${d.order ? `${d.order.orderNo}: ` : ''}${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, ...change });
}

const years = (errors: FieldErrors, field: string, value: number | null | undefined): number | null => {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < 1 || value > 40) errors.add(field, 'Enter a whole number of years between 1 and 40, or leave it empty.');
  return value;
};

/** Reads the serial numbers of a field. More of them than there are pieces means that something else was pasted with them. */
function serialsIn(errors: FieldErrors, field: string, text: string, most: number): string[] {
  const { serials, problem } = serialsFrom(text);
  if (problem) errors.add(field, problem);
  else if (serials.length > most) errors.add(field, most === 1 ? 'Enter one serial number.' : `These are ${serials.length} serial numbers, and there are ${most} of them.`);
  return serials;
}

const serialWords = (serials: readonly string[]): string => (serials.length === 0 ? '' : `Serial number: ${serials.join(', ')}`);

export interface DeviceInput {
  serials: string;
  installedOn: Date | null;
  /** The day the maker's warranties count from. Left empty: the day it was installed. */
  warrantyFrom?: Date | null;
  /** The maker's years, where this one differs from the catalogue. */
  warrantyYears?: number | null;
  outputWarrantyYears?: number | null;
  note?: string;
}

function checkedDevice(ctx: Ctx, input: DeviceInput, quantity: number, errors: FieldErrors) {
  const serials = serialsIn(errors, 'serials', input.serials, quantity);
  const today = todayOf(ctx);
  if (!input.installedOn) errors.add('installedOn', 'Enter the day.');
  else if (input.installedOn > today) errors.add('installedOn', 'This day is still to come.');
  if (input.warrantyFrom && input.warrantyFrom > today) errors.add('warrantyFrom', 'This day is still to come.');
  const words = (input.note ?? '').trim();
  if (words.length > 2000) errors.add('note', 'Use at most 2,000 characters.');
  return { serials, installedOn: input.installedOn!, warrantyFrom: input.warrantyFrom ?? input.installedOn!, warrantyYears: years(errors, 'warrantyYears', input.warrantyYears), outputWarrantyYears: years(errors, 'outputWarrantyYears', input.outputWarrantyYears), note: words };
}

/** Changes what is on record of one: its serial numbers, its days and its warranty. */
export async function saveDevice(ctx: Ctx, input: DeviceInput & { deviceId: string }): Promise<void> {
  requireKeeper(ctx);
  await inTx(ctx.db, async (tx) => {
    const d = await lockDevice(tx, input.deviceId);
    const errors = new FieldErrors();
    const data = checkedDevice(ctx, input, d.quantity, errors);
    errors.throwIfAny();
    const before = { serials: d.serials, installedOn: d.installedOn, warrantyFrom: d.warrantyFrom, warrantyYears: d.warrantyYears, outputWarrantyYears: d.outputWarrantyYears, note: d.note };
    if (JSON.stringify(before) === JSON.stringify(data)) return;
    await tx.installedDevice.update({ where: { id: d.id }, data });
    await note(tx, ctx, d, 'update', `Installed equipment updated: ${deviceName({ ...d, serials: [] })}`, [serialWords(data.serials), data.note].filter(Boolean).join('\n'), { before, after: data });
  });
}

/**
 * The serial numbers of a whole job at once, as the platform for the certificates gives them: for
 * each model the list of its numbers. Inverters and batteries are one entry each, so the numbers
 * go to them one by one; an entry that has one of them already keeps it.
 */
export async function saveSerials(ctx: Ctx, input: { orderId: string; lists: Record<string, string> }): Promise<{ missing: number }> {
  requireKeeper(ctx);
  return inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const rows = await tx.installedDevice.findMany({ where: { orderId: input.orderId, state: 'IN_USE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true, quantity: true, serials: true, orderId: true, order: { select: { orderNo: true } }, property: { select: { customerId: true } } } });
    if (rows.length === 0) throw new NotFoundError('Nothing is written down for this job yet.');
    const errors = new FieldErrors();
    const next = new Map<string, string[]>();
    const said: string[] = [];
    for (const [first, text] of Object.entries(input.lists)) {
      const model = rows.find((r) => r.id === first)?.name;
      const same = rows.filter((r) => r.name === model);
      if (same.length === 0) continue;
      const serials = serialsIn(errors, `serials-${first}`, text, same.reduce((sum, r) => sum + r.quantity, 0));
      const left = new Set(serials);
      const kept = same.map((r) => r.serials.filter((s) => left.delete(s)));
      const rest = [...left];
      same.forEach((r, i) => next.set(r.id, [...kept[i]!, ...rest.splice(0, r.quantity - kept[i]!.length)]));
      if (serials.length > 0) said.push(`${model}: ${serials.join(', ')}`);
    }
    errors.throwIfAny();
    const changed = rows.filter((r) => next.has(r.id) && JSON.stringify(next.get(r.id)) !== JSON.stringify(r.serials));
    for (const r of changed) await tx.installedDevice.update({ where: { id: r.id }, data: { serials: next.get(r.id)! } });
    if (changed.length > 0) {
      const one = rows[0]!;
      const names = (of: typeof rows, serials: (r: (typeof rows)[number]) => string[]) => Object.fromEntries(of.map((r) => [r.id, serials(r)]));
      await addActivity(tx, ctx, { customerId: one.property.customerId, orderId: input.orderId, type: 'HANDOFF', summary: 'Serial numbers entered', body: said.join('\n'), opsSide: true });
      await audit(tx, ctx, { action: 'device.serials', entityType: 'Order', entityId: input.orderId, orderId: input.orderId, customerId: one.property.customerId, summary: `${one.order!.orderNo}: serial numbers entered`, before: names(changed, (r) => r.serials), after: names(changed, (r) => next.get(r.id)!) });
    }
    return { missing: rows.reduce((sum, r) => sum + Math.max(0, r.quantity - (next.get(r.id) ?? r.serials).length), 0) };
  });
}

/** A model: one of the catalogue, or only its name, for something we do not sell. */
async function modelOf(db: DbOrTx, errors: FieldErrors, input: { equipmentId?: string; name?: string; category?: string }): Promise<{ equipmentId: string | null; name: string; category: EquipmentCategory }> {
  if (input.equipmentId) {
    const entry = await db.equipment.findUnique({ where: { id: input.equipmentId }, select: { id: true, name: true, category: true } });
    if (entry) return { equipmentId: entry.id, name: entry.name, category: categoryOf(entry.category) };
    errors.add('equipmentId', 'Choose one from the catalogue.');
  }
  const name = (input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) errors.add('name', 'Choose one from the catalogue, or enter the make and model.');
  else if (name.length > 120) errors.add('name', 'Use at most 120 characters.');
  return { equipmentId: null, name, category: categoryOf(input.category ?? 'OTHER') };
}

/** Adds something by hand: what stood there before, or what the job's list did not have. */
export async function addDevice(ctx: Ctx, input: DeviceInput & { orderId: string; equipmentId?: string; name?: string; category?: string; quantity?: number }): Promise<{ id: string }> {
  requireKeeper(ctx);
  return inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: input.orderId }, select: { id: true, orderNo: true, customerId: true, propertyId: true, opsJob: { select: { commissionedOn: true } } } });
    const errors = new FieldErrors();
    const model = await modelOf(tx, errors, input);
    const quantity = input.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) errors.add('quantity', 'Enter a whole number from 1 to 500.');
    const data = { ...model, quantity, ...checkedDevice(ctx, input, quantity, errors) };
    errors.throwIfAny();
    const id = newId('dev');
    // What was there before the job belongs to the address alone: the company does not answer for that work.
    const ours = !!order.opsJob?.commissionedOn && data.installedOn >= order.opsJob.commissionedOn;
    await tx.installedDevice.create({ data: { id, propertyId: order.propertyId, orderId: ours ? order.id : null, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
    await note(tx, ctx, { id, orderId: order.id, customerId: order.customerId, order }, 'create', `Installed equipment added: ${deviceName(data)}`, [serialWords(data.serials), data.note].filter(Boolean).join('\n'), { after: data });
    return { id };
  });
}

export interface ReplaceInput {
  deviceId: string;
  /** What takes its place: an entry of the catalogue, or its name. Both left out: the same model. */
  equipmentId?: string;
  name?: string;
  /** How many of a lot of panels. */
  quantity?: number;
  /** The serial numbers of those that went, where it is a lot. */
  oldSerials?: string;
  serials?: string;
  on: Date | null;
  /** The maker gives a new warranty with it. Otherwise what was left of the old one goes on. */
  warrantyAnew?: boolean;
  note?: string;
}

/** Replaces one: the old one stays on record with its serial numbers, and the new one takes its place from that day. */
export async function replaceDevice(ctx: Ctx, input: ReplaceInput): Promise<{ id: string }> {
  requireKeeper(ctx);
  return inTx(ctx.db, async (tx) => {
    const old = await lockDevice(tx, input.deviceId);
    if (deviceStateOf(old.state) !== 'IN_USE') throw new ConflictError('This one is no longer in use.');
    const errors = new FieldErrors();
    const model = input.equipmentId || input.name?.trim() ? await modelOf(tx, errors, { ...input, category: old.category }) : { equipmentId: old.equipmentId, name: old.name, category: categoryOf(old.category) };
    const quantity = old.quantity === 1 ? 1 : (input.quantity ?? old.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > old.quantity) errors.add('quantity', `Enter a whole number from 1 to ${old.quantity}.`);
    const whole = quantity >= old.quantity;
    const on = input.on;
    if (!on) errors.add('on', 'Enter the day.');
    else if (on > todayOf(ctx)) errors.add('on', 'This day is still to come.');
    else if (on < old.installedOn) errors.add('on', `It was installed on ${formatDateOnly(old.installedOn)}.`);
    const serials = serialsIn(errors, 'serials', input.serials ?? '', Math.max(1, quantity));
    const went = whole ? old.serials : serialsIn(errors, 'oldSerials', input.oldSerials ?? '', quantity);
    const unknown = whole || old.serials.length === 0 ? [] : went.filter((s) => !old.serials.some((o) => o.toUpperCase() === s.toUpperCase()));
    if (unknown.length > 0) errors.add('oldSerials', `Not one of its serial numbers: ${unknown.slice(0, 5).join(', ')}`);
    const words = (input.note ?? '').trim();
    if (words.length > 2000) errors.add('note', 'Use at most 2,000 characters.');
    errors.throwIfAny();
    const sameModel = model.equipmentId === old.equipmentId && model.name === old.name;
    const gone = new Set(went.map((s) => s.toUpperCase()));
    await tx.installedDevice.update({ where: { id: old.id }, data: whole ? { state: 'REPLACED', endedOn: on } : { quantity: old.quantity - quantity, serials: old.serials.filter((s) => !gone.has(s.toUpperCase())) } });
    const id = newId('dev');
    const data = { ...model, quantity, serials, installedOn: on!, warrantyFrom: input.warrantyAnew ? on! : old.warrantyFrom, warrantyYears: sameModel ? old.warrantyYears : null, outputWarrantyYears: sameModel ? old.outputWarrantyYears : null, replacesId: old.id, replacedSerials: went, note: words };
    await tx.installedDevice.create({ data: { id, propertyId: old.propertyId, orderId: old.orderId, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
    const was = deviceName({ ...old, quantity, serials: went });
    await note(tx, ctx, { ...old, id }, 'replace', `Equipment replaced: ${was}`, [`In its place: ${deviceName(data)}`, ...(quantity > 1 && serials.length > 0 ? [serialWords(serials)] : []), ...(quantity > 1 && went.length > 0 ? [`Taken out: ${went.join(', ')}`] : []), `Day: ${formatDateOnly(on!)}`, ...(words ? [words] : [])].join('\n'), { before: { deviceId: old.id, serials: old.serials, quantity: old.quantity }, after: data });
    return { id };
  });
}

/** Takes a replacement back that was entered by mistake: the old one is in use again. */
export async function undoReplacement(ctx: Ctx, input: { deviceId: string }): Promise<void> {
  requireKeeper(ctx);
  await inTx(ctx.db, async (tx) => {
    const d = await lockDevice(tx, input.deviceId);
    if (!d.replacesId) throw new ConflictError('This one did not take the place of another.');
    if (d.replacedBy.length > 0) throw new ConflictError('This one has been replaced itself since. Take that back first.');
    const old = await lockDevice(tx, d.replacesId);
    if (old.replacedBy.at(-1)?.id !== d.id) throw new ConflictError('Something else was replaced later. Take the later replacement back first.');
    const state = deviceStateOf(old.state);
    if (state === 'REMOVED') throw new ConflictError('The old one was taken out since. Put it back first.');
    await tx.installedDevice.update({ where: { id: old.id }, data: state === 'REPLACED' ? { state: 'IN_USE', endedOn: null } : { quantity: old.quantity + d.quantity, serials: [...old.serials, ...d.replacedSerials] } });
    await tx.installedDevice.delete({ where: { id: d.id } });
    await note(tx, ctx, d, 'replace_undo', `Replacement taken back: ${deviceName(d)}`, `In use again: ${deviceName({ ...old, quantity: d.quantity, serials: d.replacedSerials })}`, { before: { deviceId: d.id, name: d.name, serials: d.serials }, after: { deviceId: old.id } });
  });
}

/** One that is no longer there and was not replaced, such as a battery the customer had taken away. */
export async function takeOutDevice(ctx: Ctx, input: { deviceId: string; on: Date | null; note?: string }): Promise<void> {
  requireKeeper(ctx);
  await inTx(ctx.db, async (tx) => {
    const d = await lockDevice(tx, input.deviceId);
    if (deviceStateOf(d.state) !== 'IN_USE') throw new ConflictError('This one is no longer in use.');
    const errors = new FieldErrors();
    if (!input.on) errors.add('on', 'Enter the day.');
    else if (input.on > todayOf(ctx)) errors.add('on', 'This day is still to come.');
    else if (input.on < d.installedOn) errors.add('on', `It was installed on ${formatDateOnly(d.installedOn)}.`);
    const words = (input.note ?? '').trim();
    if (words.length > 1000) errors.add('note', 'Use at most 1,000 characters.');
    errors.throwIfAny();
    await tx.installedDevice.update({ where: { id: d.id }, data: { state: 'REMOVED', endedOn: input.on } });
    await note(tx, ctx, d, 'take_out', `Equipment taken out: ${deviceName(d)}`, [`Day: ${formatDateOnly(input.on!)}`, ...(words ? [words] : [])].join('\n'), { before: { state: d.state }, after: { state: 'REMOVED', endedOn: input.on } });
  });
}

/** One that was marked as taken out is there after all. */
export async function putBackDevice(ctx: Ctx, input: { deviceId: string }): Promise<void> {
  requireKeeper(ctx);
  await inTx(ctx.db, async (tx) => {
    const d = await lockDevice(tx, input.deviceId);
    if (deviceStateOf(d.state) !== 'REMOVED') throw new ConflictError('This one is not marked as taken out.');
    await tx.installedDevice.update({ where: { id: d.id }, data: { state: 'IN_USE', endedOn: null } });
    await note(tx, ctx, d, 'put_back', `Equipment in use again: ${deviceName(d)}`, '', { before: { state: 'REMOVED' }, after: { state: 'IN_USE' } });
  });
}

/** Strikes out an entry that should never have been there. One that was replaced, or took the place of another, is taken back first. */
export async function removeDevice(ctx: Ctx, input: { deviceId: string }): Promise<void> {
  requireKeeper(ctx);
  await inTx(ctx.db, async (tx) => {
    const d = await lockDevice(tx, input.deviceId);
    if (d.replacesId || d.replacedBy.length > 0) throw new ConflictError('Take the replacement back first.');
    await tx.installedDevice.delete({ where: { id: d.id } });
    await note(tx, ctx, d, 'delete', `Struck out of the register: ${deviceName(d)}`, '', { before: { name: d.name, quantity: d.quantity, serials: d.serials, installedOn: d.installedOn } });
  });
}

// ---------------------------------------------------------------------------
// What the catalogue has on file: instructions, warranty conditions and the like
// ---------------------------------------------------------------------------

export async function listEquipmentFiles(db: DbOrTx): Promise<Map<string, EquipmentFileView[]>> {
  const rows = await db.equipmentFile.findMany({ select: { ...FILE_SELECT, equipmentId: true }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }] });
  const byEntry = new Map<string, EquipmentFileView[]>();
  for (const { equipmentId, ...f } of rows) byEntry.set(equipmentId, papersInOrder([...(byEntry.get(equipmentId) ?? []), fileView(f)]));
  return byEntry;
}

/** Files of the catalogue, by the entries' ids, with where they are stored. For a page that has settled who reads it. */
export const equipmentFileById = (db: DbOrTx, fileId: string) => db.equipmentFile.findUnique({ where: { id: fileId } });

/** Files a paper of the maker's with a catalogue entry. Every customer who has one of these gets it with the papers of their system. */
export async function addEquipmentFile(ctx: Ctx, input: { equipmentId: string; kind: string; file: StagedFile }): Promise<{ id: string; fileName: string }> {
  requireKeeper(ctx);
  const kind = equipmentFileKindOf(input.kind);
  if (!kind) throw new ValidationError('Choose what kind of paper this is.');
  const entry = await ctx.db.equipment.findUnique({ where: { id: input.equipmentId }, select: { id: true, name: true } });
  if (!entry) throw new NotFoundError('Equipment not found.');
  const same = await ctx.db.equipmentFile.findFirst({ where: { equipmentId: entry.id, kind, sha256: input.file.sha256 }, select: { fileName: true } });
  if (same) throw new ConflictError(`This file has already been uploaded here as “${same.fileName}”.`);
  const id = newId('eqf');
  const ext = safeExtension(input.file.fileName);
  const storageKey = `equipment/${entry.id}/${id}${ext ? `.${ext}` : ''}`;
  await getStorage().commit(input.file.tempPath, storageKey);
  input.file.committedKey = storageKey;
  await ctx.db.equipmentFile.create({ data: { id, equipmentId: entry.id, kind, fileName: input.file.fileName, mimeType: input.file.mimeType, sizeBytes: input.file.sizeBytes, storageKey, sha256: input.file.sha256, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
  input.file.committedKey = undefined;
  await audit(ctx.db, ctx, { action: 'equipment.file', entityType: 'Equipment', entityId: entry.id, summary: `Added to ${entry.name}: ${EQUIPMENT_FILE_LABEL[kind]}`, after: { fileName: input.file.fileName } });
  return { id, fileName: input.file.fileName };
}

export async function removeEquipmentFile(ctx: Ctx, input: { fileId: string }): Promise<void> {
  requireKeeper(ctx);
  const file = await ctx.db.equipmentFile.findUnique({ where: { id: input.fileId }, include: { equipment: { select: { name: true } } } });
  if (!file) throw new NotFoundError('File not found.');
  await ctx.db.equipmentFile.delete({ where: { id: file.id } });
  await audit(ctx.db, ctx, { action: 'equipment.file_remove', entityType: 'Equipment', entityId: file.equipmentId, summary: `Removed from ${file.equipment.name}: ${EQUIPMENT_FILE_LABEL[equipmentFileKindOf(file.kind) ?? 'MANUAL']}`, before: { fileName: file.fileName } });
  await getStorage().remove(file.storageKey).catch(() => undefined);
}

/** Opens one for somebody of the company. */
export async function openEquipmentFile(ctx: Ctx, fileId: string): Promise<{ storageKey: string; fileName: string; mimeType: string }> {
  const actor = requireUser(ctx);
  const file = await equipmentFileById(ctx.db, fileId);
  if (!file || !(seesOperations(actor) || isManager(actor) || can(actor, 'orders.work'))) throw new NotFoundError('File not found.');
  return file;
}
