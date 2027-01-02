// All the models there are, in the catalogue. The official lists of approved products are taken in
// every day, so that operations finds, orders and counts a model without typing it in first. What
// the company has already is recognised and not listed twice, and what it wrote on it stays.
import { Prisma, type DbOrTx } from '@bluven/db';
import { actorId, inTx, nowOf, type Ctx } from '../context';
import { getConfig } from '../config';
import {
  EQUIPMENT_CATEGORY_LABEL,
  LISTED_KINDS,
  joinAllInOnes,
  can,
  kindsAgree,
  listedAs,
  modelKeyOf,
  modelsOf,
  readOfficialList,
  todayDateOnly,
  type ListedKind,
  type ListedModel,
  type OfficialList,
} from '../domain';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { IN_USE } from './catalogue';
import { matchWaitingLines } from './matching';

/** One at a time: whoever writes models into the catalogue from outside holds this lock. */
export const LIBRARY_LOCK = Prisma.sql`SELECT pg_advisory_xact_lock(760210)`;

export function mayFillCatalogue(ctx: Ctx): void {
  if (ctx.actor.kind === 'user' && !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can change the catalogue.');
}

// ---------------------------------------------------------------------------
// When the lists were read
// ---------------------------------------------------------------------------

/** Where it is kept. Emptying the catalogue forgets it, so that the lists are read again. */
export const LIBRARY_KEY = 'equipment.library';

const DAY_MS = 24 * 60 * 60 * 1000;
const READ_EVERY_MS = DAY_MS;
const TRY_AGAIN_MS = DAY_MS / 8;

export interface LibraryState {
  /** When the lists were last taken in. Null: never. */
  readAt: Date | null;
  /** The last try since then that did not work, and why. */
  failedAt: Date | null;
  problem: string;
}

export async function libraryState(db: DbOrTx): Promise<LibraryState> {
  const value = (await db.setting.findUnique({ where: { key: LIBRARY_KEY } }))?.value as { readAt?: unknown; failedAt?: unknown; problem?: unknown } | null | undefined;
  const at = (v: unknown): Date | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);
  return { readAt: at(value?.readAt), failedAt: at(value?.failedAt), problem: typeof value?.problem === 'string' ? value.problem : '' };
}

async function keepState(db: DbOrTx, ctx: Ctx, state: LibraryState): Promise<void> {
  const value = { readAt: state.readAt?.toISOString() ?? null, failedAt: state.failedAt?.toISOString() ?? null, problem: state.problem };
  await db.setting.upsert({ where: { key: LIBRARY_KEY }, create: { key: LIBRARY_KEY, value, updatedById: actorId(ctx) }, update: { value, updatedById: actorId(ctx) } });
}

/** The lists could not be read. What is in the catalogue stays as it is. */
export async function noteListsNotRead(ctx: Ctx, problem: string): Promise<void> {
  await keepState(ctx.db, ctx, { readAt: (await libraryState(ctx.db)).readAt, failedAt: nowOf(ctx), problem: problem.slice(0, 500) });
}

/** Whether the background process is to read them now: once a day, and some hours after a try that failed. */
export function listsAreDue(state: LibraryState, now: Date): boolean {
  if (state.failedAt && now.getTime() - state.failedAt.getTime() < TRY_AGAIN_MS) return false;
  return !state.readAt || now.getTime() - state.readAt.getTime() >= READ_EVERY_MS;
}

// ---------------------------------------------------------------------------
// Recognising
// ---------------------------------------------------------------------------

const ROW = { id: true, category: true, name: true, brand: true, maker: true, series: true, model: true, modelKey: true, listKey: true, approvedUntil: true, watts: true, usableWh: true, nominalWh: true } as const;
type Row = Prisma.EquipmentGetPayload<{ select: typeof ROW }>;

const kindOf = (listKey: string): ListedKind => listKey.slice(0, listKey.indexOf('|')) as ListedKind;

/** What an entry learns from the list. What the company wrote itself stays: only what is empty is filled. */
function learnedFrom(entry: Pick<Row, 'category' | 'brand' | 'model' | 'watts' | 'usableWh' | 'nominalWh'>, listed: Pick<Row, 'brand' | 'maker' | 'series' | 'model' | 'approvedUntil' | 'watts' | 'usableWh' | 'nominalWh'> & { key: string }) {
  const model = entry.model || listed.model;
  const kind = kindOf(listed.key);
  // A size belongs to its kind: a battery looked for as the inverter in it has only what that gives.
  const sameKind = entry.category === kind;
  const battery = sameKind && kind === 'BATTERY';
  // What can be used is never more than what there is, whichever of the two the company wrote.
  const usable = battery && (entry.nominalWh === null || (listed.usableWh ?? 0) <= entry.nominalWh) ? listed.usableWh : null;
  const nominal = battery && (entry.usableWh === null || (listed.nominalWh ?? 0) >= entry.usableWh) ? listed.nominalWh : null;
  return {
    listKey: listed.key,
    brand: entry.brand || listed.brand,
    maker: listed.maker,
    series: listed.series,
    model,
    modelKey: modelKeyOf(model),
    approvedUntil: listed.approvedUntil,
    watts: entry.watts ?? (sameKind || entry.category === 'INVERTER' ? listed.watts : null),
    usableWh: entry.usableWh ?? usable,
    nominalWh: entry.nominalWh ?? nominal,
  };
}

const sameDay = (a: Date | null, b: Date | null): boolean => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/** The listed model nobody has used yet that something the company adds or names is. Null: none. */
export async function unusedModelFor(db: DbOrTx, e: { category: string; name: string; brand: string; model: string }): Promise<Row | null> {
  const found = await db.equipment.findMany({
    where: { NOT: IN_USE, listKey: { not: null }, OR: [{ modelKey: { in: modelsOf(e) } }, { name: { equals: e.name, mode: 'insensitive' } }] },
    select: ROW,
  });
  const fits = found.filter((f) => kindsAgree(e.category, kindOf(f.listKey!)));
  return listedAs(e, fits) ?? fits.find((f) => f.name.toLowerCase() === e.name.toLowerCase()) ?? null;
}

/** An entry that is, by its name or model number, one of the lists becomes that one: the other, which nobody has used, goes. */
export async function joinTheList(db: DbOrTx, equipmentId: string): Promise<void> {
  const entry = await db.equipment.findUnique({ where: { id: equipmentId }, select: ROW });
  if (!entry) return;
  const listed = entry.listKey ? null : await unusedModelFor(db, entry);
  const { id: _, ...data } = listed ? { id: '', ...learnedFrom(entry, { ...listed, key: listed.listKey! }) } : { id: '', modelKey: modelKeyOf(entry.model) };
  if (listed) await db.equipment.delete({ where: { id: listed.id } });
  await db.equipment.update({ where: { id: entry.id }, data });
}

// ---------------------------------------------------------------------------
// Taking the lists in
// ---------------------------------------------------------------------------

export interface ListsTaken {
  /** How many models the lists have. */
  models: number;
  /** New in the catalogue, and recognised as something the company had. */
  added: number;
  recognised: number;
  /** No longer on the list: they cannot be found any more, save what the company has. */
  ended: number;
}

/** A list that has lost more than this part of its models since the last time is taken for one that was cut short. */
const ENOUGH = 0.8;
const BATCH = 1000;

/**
 * Takes official lists into the catalogue, one of them or all three. A model that is new is added,
 * with nothing in stock and not counted among what the company works with; one that is known gets
 * what the list says of it now; one that is no longer listed cannot be found any more, and stays
 * where the company has it. All of it is written, or nothing.
 */
export async function takeInLists(ctx: Ctx, lists: readonly OfficialList[]): Promise<ListsTaken> {
  mayFillCatalogue(ctx);
  const now = nowOf(ctx);
  const today = todayDateOnly(now, getConfig().timeZone);
  const given = new Map(lists.map((l) => [l.kind, l.models]));
  const taken = await inTx(ctx.db, async (tx): Promise<ListsTaken> => {
    await tx.$executeRaw(LIBRARY_LOCK);
    const rows = await tx.equipment.findMany({ select: ROW, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const used = new Set((await tx.equipment.findMany({ where: IN_USE, select: { id: true } })).map((r) => r.id));
    const kindKnown = (kind: ListedKind) => rows.filter((r) => r.listKey && kindOf(r.listKey) === kind);
    const asListed = (kind: ListedKind): ListedModel[] => kindKnown(kind).map(({ id: _, listKey, ...r }) => ({ ...r, key: listKey!, category: kind, approvedUntil: r.approvedUntil ?? today }));

    // A battery with an inverter in it is one thing and stands on two lists. Where one of the two is not given, it is known from before.
    const [batteries, inverters] = [given.get('BATTERY'), given.get('INVERTER')];
    const joined = joinAllInOnes(batteries ?? asListed('BATTERY'), inverters ?? asListed('INVERTER'));
    const own = new Set(joined.inverters.map((m) => m.key));
    const listed: ListedModel[] = [...(given.get('PANEL') ?? []), ...(inverters ? joined.inverters : []), ...(batteries ? joined.batteries : [])];
    for (const kind of LISTED_KINDS) {
      if (!given.has(kind)) continue;
      const [there, before] = [listed.filter((m) => m.category === kind).length, kindKnown(kind).filter((r) => r.approvedUntil && r.approvedUntil >= today).length];
      if (there === 0 || there < before * ENOUGH) throw new ConflictError(`The list of ${EQUIPMENT_CATEGORY_LABEL[kind].toLowerCase()} has ${there} models, and ${before} are known. It seems to be cut short, so nothing was taken from it.`);
    }

    const keys = new Set(listed.map((m) => m.key));
    const byKey = new Map(rows.flatMap((r) => (r.listKey && keys.has(r.listKey) ? [[r.listKey, r] as const] : [])));
    const byModel = new Map<string, ListedModel[]>();
    for (const m of listed) byModel.set(m.modelKey, [...(byModel.get(m.modelKey) ?? []), m]);
    const gone = new Set<string>();
    const recognised = new Set<string>();
    for (const entry of rows) {
      // One that is listed in another way than before is recognised again, like one the company added.
      if (entry.listKey && (keys.has(entry.listKey) || !given.has(kindOf(entry.listKey)))) continue;
      const fits = modelsOf(entry).flatMap((key) => byModel.get(key) ?? []);
      const model = listedAs(entry, fits.filter((m) => kindsAgree(entry.category, m.category)));
      const there = model && byKey.get(model.key);
      if (!model || (there && (used.has(there.id) || recognised.has(there.id)))) continue;
      if (there) gone.add(there.id);
      byKey.set(model.key, entry);
      recognised.add(entry.id);
    }

    const names = new Set(rows.filter((r) => !gone.has(r.id)).map((r) => r.name.toLowerCase()));
    const ownName = (name: string): string => {
      let free = name;
      for (let n = 2; names.has(free.toLowerCase()); n++) free = `${name} (${n})`;
      names.add(free.toLowerCase());
      return free;
    };
    const added: Prisma.EquipmentCreateManyInput[] = [];
    const changes: { id: string; data: Prisma.EquipmentUpdateInput }[] = [];
    for (const m of listed) {
      const entry = byKey.get(m.key);
      const { key, category, ...facts } = m;
      if (!entry) {
        added.push({ id: newId('eqp'), category, ...facts, name: ownName(m.name), listKey: key, inUse: false, createdAt: now });
        continue;
      }
      // What only the list says is the list's: an entry nobody has used yet follows it in everything.
      const next = used.has(entry.id) ? learnedFrom(entry, m) : { ...facts, listKey: key, name: entry.name.toLowerCase() === m.name.toLowerCase() || names.has(m.name.toLowerCase()) ? entry.name : m.name };
      const same = (Object.keys(next) as (keyof typeof next)[]).every((k) => (k === 'approvedUntil' ? sameDay(next.approvedUntil, entry.approvedUntil) : next[k] === entry[k as keyof Row]));
      // The inverter in a battery is not known from the list of batteries alone.
      const keepsPower = m.watts === null && entry.watts !== null && m.category === 'BATTERY';
      if (!same) changes.push({ id: entry.id, data: keepsPower ? { ...next, watts: entry.watts } : next });
    }

    const yesterday = new Date(today.getTime() - DAY_MS);
    const offTheList = (key: string): boolean => (given.has(kindOf(key)) ? !keys.has(key) : kindOf(key) === 'INVERTER' && !!batteries && !own.has(key));
    const ended = rows.filter((r) => r.listKey && !gone.has(r.id) && !recognised.has(r.id) && offTheList(r.listKey) && (!r.approvedUntil || r.approvedUntil >= today)).map((r) => r.id);

    if (gone.size > 0) await tx.equipment.deleteMany({ where: { id: { in: [...gone] } } });
    for (const { id, data } of changes) await tx.equipment.update({ where: { id }, data });
    for (let i = 0; i < ended.length; i += BATCH) await tx.equipment.updateMany({ where: { id: { in: ended.slice(i, i + BATCH) } }, data: { approvedUntil: yesterday } });
    for (let i = 0; i < added.length; i += BATCH) await tx.equipment.createMany({ data: added.slice(i, i + BATCH) });
    await keepState(tx, ctx, { readAt: now, failedAt: null, problem: '' });
    const result = { models: listed.length, added: added.length, recognised: recognised.size, ended: ended.length };
    // It is read every day, and most days nothing has changed.
    if (added.length + changes.length + ended.length + gone.size === 0) return result;
    await audit(tx, ctx, { action: 'equipment.library', entityType: 'Equipment', entityId: LIBRARY_KEY, summary: `Read the official lists: ${listed.length} models, ${added.length} of them new`, after: result });
    return result;
  });
  await matchWaitingLines(ctx);
  return taken;
}

/** The same from files somebody fetched by hand, for when the server itself cannot reach the site the lists are on. */
export async function takeInListFiles(ctx: Ctx, files: readonly { name: string; text: string }[]): Promise<ListsTaken> {
  mayFillCatalogue(ctx);
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  const refuse = (message: string): never => {
    throw new ValidationError('Please correct the highlighted fields.', { files: message });
  };
  if (files.length === 0) refuse('Choose the files you saved.');
  const lists = new Map<ListedKind, OfficialList>();
  for (const { name, text } of files) {
    const list = readOfficialList(text, today) ?? refuse(`“${name}” is none of the three lists. Save them as CSV files, and do not change them.`);
    if (lists.has(list.kind)) refuse(`Two of the files are the list of ${EQUIPMENT_CATEGORY_LABEL[list.kind].toLowerCase()}.`);
    lists.set(list.kind, list);
  }
  return takeInLists(ctx, [...lists.values()]);
}

// ---------------------------------------------------------------------------
// What the company works with
// ---------------------------------------------------------------------------

/**
 * Counts a model among what the company works with, or no longer. Those come first wherever a model
 * is chosen. One that a job, an order, a shelf or a customer's house has stays among them anyway.
 */
export async function setEquipmentInUse(ctx: Ctx, input: { equipmentId: string; inUse: boolean }): Promise<void> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can change the catalogue.');
  const entry = await ctx.db.equipment.findUnique({ where: { id: input.equipmentId }, select: { id: true, name: true, inUse: true } });
  if (!entry) throw new NotFoundError('Equipment not found.');
  if (entry.inUse === input.inUse) return;
  await ctx.db.equipment.update({ where: { id: entry.id }, data: { inUse: input.inUse } });
  await audit(ctx.db, ctx, {
    action: 'equipment.update',
    entityType: 'Equipment',
    entityId: entry.id,
    summary: input.inUse ? `${entry.name} is one of the models we use` : `${entry.name} is no longer one of the models we use`,
    before: { inUse: entry.inUse },
    after: { inUse: input.inUse },
  });
}
