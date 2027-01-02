// What of the catalogue is looked at. It holds every model there is, some ten thousand of them, of
// which the company works with a few dozen. So nothing loads all of it: a page searches it, and a
// wording is compared with what the company uses and with the models whose number stands in it.
import { Prisma, type DbOrTx } from '@bluven/db';
import { nowOf, type Ctx } from '../context';
import { getConfig } from '../config';
import { EQUIPMENT_CATEGORIES, modelsNamedIn, todayDateOnly, type CatalogueEntry, type EquipmentCategory } from '../domain';

/**
 * The entries the company works with: those it added or chose, and those that a job, a purchase
 * order, a shelf or a customer's house has, which makes them so without anybody saying it.
 */
export const IN_USE: Prisma.EquipmentWhereInput = {
  OR: [{ inUse: true }, { needs: { some: {} } }, { lines: { some: {} } }, { movements: { some: {} } }, { transfers: { some: {} } }, { devices: { some: {} } }],
};

/** The same of the row `e` of a query. */
const IN_USE_SQL = Prisma.sql`(e."inUse" OR e."id" IN (
  SELECT "equipmentId" FROM "JobEquipment" WHERE "equipmentId" IS NOT NULL
  UNION ALL SELECT "equipmentId" FROM "PurchaseOrderLine" WHERE "equipmentId" IS NOT NULL
  UNION ALL SELECT "equipmentId" FROM "StockMovement"
  UNION ALL SELECT "equipmentId" FROM "StockTransfer"
  UNION ALL SELECT "equipmentId" FROM "InstalledDevice" WHERE "equipmentId" IS NOT NULL))`;

/** An entry as a wording, or a component of a design, is compared with it. */
export type ComparedEntry = CatalogueEntry & { model: string; modelKey: string; brand: string; category: string; pylonSku: string | null };

const COMPARED = { id: true, name: true, isActive: true, brand: true, model: true, modelKey: true, category: true, pylonSku: true } as const;

/**
 * What some wordings can be: everything the company works with, and of the other models those whose
 * number stands in one of them. `ids`: entries that are wanted besides, as they were chosen before.
 */
export async function catalogueFor(db: DbOrTx, texts: readonly string[], ids: readonly (string | null)[] = []): Promise<ComparedEntry[]> {
  const own = await db.equipment.findMany({ where: IN_USE, select: COMPARED });
  const there = new Set(own.map((e) => e.id));
  const named = [...new Set(texts.flatMap(modelsNamedIn))];
  const chosen = [...new Set(ids)].filter((id): id is string => !!id && !there.has(id));
  if (named.length + chosen.length === 0) return own;
  const others = await db.$queryRaw<ComparedEntry[]>(Prisma.sql`
    SELECT "id", "name", "isActive", "brand", "model", "modelKey", "category", "pylonSku" FROM "Equipment"
    WHERE "modelKey" = ANY(${named}::text[]) OR "id" = ANY(${chosen}::text[])
    ORDER BY "id"`);
  return [...own, ...others.filter((e) => !there.has(e.id)).map((e) => ({ ...e, library: true }))];
}

// ---------------------------------------------------------------------------
// Searching
// ---------------------------------------------------------------------------

export interface EquipmentQuery {
  /** Words of the name, the maker, the product line or the model number, or the number without its signs. */
  q?: string;
  /** One kind, and one maker. */
  category?: string;
  brand?: string;
  /** Only what the company works with. */
  inUse?: boolean;
  /** Only these, and all but these. */
  ids?: readonly string[];
  except?: readonly string[];
  /** These come before the others, also where one of them was switched off. */
  first?: readonly string[];
  /** These are found also where one of them was switched off, in the place they have. */
  also?: readonly string[];
  /** Of each kind these come before the others. */
  ahead?: readonly string[];
  /** Also what was switched off. */
  all?: boolean;
  page?: number;
  pageSize?: number;
}

export interface EquipmentFound {
  ids: string[];
  /** Those of them that the company works with. */
  ours: ReadonlySet<string>;
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** How many of each kind the same search finds. */
  kinds: Record<EquipmentCategory, number>;
}

/** How many models a page shows. */
export const MODELS_PER_PAGE = 50;

/** The words an entry is searched in, as they are and without what stands between them. */
const WORDS = Prisma.sql`lower(concat_ws(' ', e."name", e."brand", e."model", e."series", e."maker"))`;
const SQUEEZED = Prisma.sql`regexp_replace(lower(concat_ws('', e."brand", e."name", e."model", e."series")), '[^[:alnum:]]+', '', 'g')`;
const bare = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** What of the official list is there to be found: what is approved today. What the company has stays, also when its approval has ended. */
const shown = (ctx: Ctx): Prisma.Sql => {
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone).toISOString().slice(0, 10);
  return Prisma.sql`(e."approvedUntil" IS NULL OR e."approvedUntil" >= ${today}::date OR ${IN_USE_SQL})`;
};

function conditions(ctx: Ctx, query: EquipmentQuery): Prisma.Sql[] {
  const where: Prisma.Sql[] = [shown(ctx)];
  const words = (query.q ?? '').normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 12);
  if (words.length > 0) {
    const whole = bare(words.join(''));
    const each = words.map((w) => (bare(w) ? Prisma.sql`(strpos(${WORDS}, ${w}) > 0 OR strpos(${SQUEEZED}, ${bare(w)}) > 0)` : Prisma.sql`strpos(${WORDS}, ${w}) > 0`));
    where.push(whole ? Prisma.sql`((${Prisma.join(each, ' AND ')}) OR strpos(${SQUEEZED}, ${whole}) > 0)` : Prisma.sql`(${Prisma.join(each, ' AND ')})`);
  }
  if (query.brand) where.push(Prisma.sql`e."brand" = ${query.brand}`);
  if (query.inUse) where.push(IN_USE_SQL);
  if (query.ids) where.push(Prisma.sql`e."id" = ANY(${[...query.ids]}::text[])`);
  if (query.except?.length) where.push(Prisma.sql`NOT e."id" = ANY(${[...query.except]}::text[])`);
  if (!query.all) where.push(Prisma.sql`(e."isActive" OR e."id" = ANY(${[...(query.first ?? []), ...(query.also ?? [])]}::text[]))`);
  return where;
}

const KIND_PLACE = Prisma.sql`array_position(${[...EQUIPMENT_CATEGORIES]}::text[], e."category")`;

/**
 * Looks for models: `first` before the others, then what the company works with, then by kind, and
 * of each kind `ahead` before the others, then by maker and name. Returns their ids, so that each
 * list reads of them what it shows.
 */
export async function findEquipment(ctx: Ctx, query: EquipmentQuery): Promise<EquipmentFound> {
  const where = conditions(ctx, query);
  const counted = await ctx.db.$queryRaw<{ category: string; n: number }[]>(Prisma.sql`SELECT e."category", COUNT(*)::int AS "n" FROM "Equipment" e WHERE ${Prisma.join(where, ' AND ')} GROUP BY e."category"`);
  const kinds = Object.fromEntries(EQUIPMENT_CATEGORIES.map((c) => [c, counted.find((r) => r.category === c)?.n ?? 0])) as Record<EquipmentCategory, number>;
  const one = (EQUIPMENT_CATEGORIES as readonly string[]).includes(query.category ?? '') ? (query.category as EquipmentCategory) : null;
  const total = one ? kinds[one] : EQUIPMENT_CATEGORIES.reduce((n, c) => n + kinds[c], 0);
  const pageSize = Math.min(200, Math.max(1, Math.floor(query.pageSize ?? MODELS_PER_PAGE)));
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageCount, Math.max(1, Math.floor(query.page ?? 1) || 1));
  if (one) where.push(Prisma.sql`e."category" = ${one}`);
  const rows = await ctx.db.$queryRaw<{ id: string; ours: boolean }[]>(Prisma.sql`
    SELECT e."id", ${IN_USE_SQL} AS "ours" FROM "Equipment" e WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY (e."id" = ANY(${[...(query.first ?? [])]}::text[])) DESC, ${IN_USE_SQL} DESC, e."isActive" DESC, ${KIND_PLACE}, (e."id" = ANY(${[...(query.ahead ?? [])]}::text[])) DESC, lower(coalesce(nullif(e."brand", ''), e."name")), lower(e."name"), e."id"
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`);
  return { ids: rows.map((r) => r.id), ours: new Set(rows.filter((r) => r.ours).map((r) => r.id)), total, page, pageSize, pageCount, kinds };
}

/** How many approved models there are that the company does not work with. */
export async function modelsNotInUse(ctx: Ctx): Promise<number> {
  const [counted] = await ctx.db.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT COUNT(*)::int AS "n" FROM "Equipment" e WHERE ${Prisma.join([...conditions(ctx, {}), Prisma.sql`NOT ${IN_USE_SQL}`], ' AND ')}`);
  return counted?.n ?? 0;
}

export interface BrandCount {
  brand: string;
  count: number;
  /** The company works with something of this maker. */
  inUse: boolean;
}

/** The makers of what the same search finds, those the company works with first, each group by name. */
export async function equipmentBrands(ctx: Ctx, query: Omit<EquipmentQuery, 'brand' | 'page' | 'pageSize'>): Promise<BrandCount[]> {
  const where = [...conditions(ctx, query), Prisma.sql`e."brand" <> ''`];
  if (query.category) where.push(Prisma.sql`e."category" = ${query.category}`);
  return ctx.db.$queryRaw<BrandCount[]>(Prisma.sql`
    SELECT e."brand", COUNT(*)::int AS "count", bool_or(${IN_USE_SQL}) AS "inUse" FROM "Equipment" e
    WHERE ${Prisma.join(where, ' AND ')} GROUP BY e."brand" ORDER BY 3 DESC, lower(e."brand")`);
}
