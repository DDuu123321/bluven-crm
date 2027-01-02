// What the pages of the stock show: how much of each model is where, whom it is kept for, what is on
// its way and when it comes, what is still to be done about it, and the ledger with every time
// something came or went. Reading only. What changes any of it is in stock.ts, purchasing.ts,
// transfers.ts and passing.ts, and none of those reads from here.
// Operations' side only.
import { Prisma, type DbOrTx } from '@bluven/db';
import { nowOf, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import { can, fullName, sourceKey, stockRowLabel, stockSteps, todayDateOnly, type EquipmentCategory, type SourceRef, type StockBalance, type StockReason, type StockStep } from '../domain';
import { ForbiddenError, NotFoundError } from '../errors';
import { equipmentBrands, findEquipment, modelsNotInUse, type BrandCount, type EquipmentFound } from './catalogue';
import { keptOf } from './kept';
import { jobShares, type JobShare } from './passing';
import { listOpenNeeds, type OpenNeed } from './purchasing';
import { listWarehouses, type WarehouseRow } from './stock';
import { OPEN_JOB, loadStockBalances } from './supply';
import { transferRows, type TransferRow } from './transfers';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations keeps the stock.');
  return ctx.actor;
}

// ---------------------------------------------------------------------------
// Models, and how much of each there is
// ---------------------------------------------------------------------------

/** A model as the lists of stock show it. */
const MODEL_OF_STOCK = { id: true, name: true, category: true, isActive: true, brand: true, maker: true, series: true, model: true, watts: true, usableWh: true, nominalWh: true } as const satisfies Prisma.EquipmentSelect;
type ModelOfStock = Prisma.EquipmentGetPayload<{ select: typeof MODEL_OF_STOCK }>;

/** What of something is there, what of it is held for jobs, and what is free. */
export interface StockFigures {
  onShelf: number;
  held: number;
  free: number;
}

export interface StockRow extends Omit<ModelOfStock, 'id' | 'name' | 'category'>, StockFigures {
  equipmentId: string;
  equipment: string;
  category: EquipmentCategory;
  /** The company works with it. The others are on the list of all the models there are. */
  inUse: boolean;
}

const stockRow = ({ id, name, category, ...model }: ModelOfStock, b: StockFigures | undefined): StockRow => ({
  ...model,
  equipmentId: id,
  equipment: name,
  category: category as EquipmentCategory,
  onShelf: b?.onShelf ?? 0,
  held: b?.held ?? 0,
  free: b?.free ?? 0,
  inUse: true,
});

export interface WarehouseStock {
  warehouse: WarehouseRow;
  items: StockRow[];
}

const CATEGORY_PLACE: Record<string, number> = { PANEL: 0, INVERTER: 1, BATTERY: 2, OTHER: 3 };
const byModel = (a: StockRow, b: StockRow): number => (CATEGORY_PLACE[a.category] ?? 9) - (CATEGORY_PLACE[b.category] ?? 9) || a.equipment.localeCompare(b.equipment);
const onRecord = (b: StockFigures): boolean => b.onShelf !== 0 || b.held !== 0;
const sumOf = (of: readonly StockFigures[]): StockFigures => of.reduce((n, b) => ({ onShelf: n.onShelf + b.onShelf, held: n.held + b.held, free: n.free + b.free }), { onShelf: 0, held: 0, free: 0 });

const modelsById = async (db: DbOrTx, ids: readonly string[]): Promise<Map<string, ModelOfStock>> => new Map((await db.equipment.findMany({ where: { id: { in: [...ids] } }, select: MODEL_OF_STOCK })).map((m) => [m.id, m]));

/** Every warehouse with what is on record there, item by item. */
export async function listStock(ctx: Ctx): Promise<WarehouseStock[]> {
  requireOps(ctx);
  const warehouses = await listWarehouses(ctx.db, { all: true });
  const balances = [...(await loadStockBalances(ctx.db)).values()].filter(onRecord);
  const models = await modelsById(ctx.db, [...new Set(balances.map((b) => b.equipmentId))]);
  return warehouses
    .map((warehouse) => ({ warehouse, items: balances.filter((b) => b.warehouseId === warehouse.id).map((b) => stockRow(models.get(b.equipmentId)!, b)).sort(byModel) }))
    .filter((w) => w.warehouse.isActive || w.items.length > 0);
}

/** A page of models. */
export interface ModelPage<Row> extends Omit<EquipmentFound, 'ids' | 'ours'> {
  items: Row[];
}

/** What of a model is at one warehouse. */
export interface StockAt extends StockFigures {
  warehouseId: string;
  warehouse: string;
}

const atEach = (balances: readonly StockBalance[], names: ReadonlyMap<string, string>): StockAt[] =>
  balances
    .filter(onRecord)
    .map(({ warehouseId, onShelf, held, free }) => ({ warehouseId, warehouse: names.get(warehouseId) ?? '', onShelf, held, free }))
    .sort((a, b) => b.onShelf - a.onShelf || a.warehouse.localeCompare(b.warehouse));

// ---------------------------------------------------------------------------
// Goods on their way
// ---------------------------------------------------------------------------

interface JobNamed {
  orderId: string;
  orderNo: string;
  customerName: string;
}

/** Goods that have not come in yet: on a purchase order, or brought over from a warehouse of ours. */
export interface ComingGoods extends SourceRef {
  equipmentId: string;
  quantity: number;
  /** The purchase order they are on. Null: they come from a warehouse of ours. */
  order: { id: string; poNumber: string; supplier: string } | null;
  from: string | null;
  /** They go straight to the customer. */
  toSite: boolean;
  /** The warehouse they go to. Null: the customer, or nobody has said. */
  warehouseId: string | null;
  warehouse: string | null;
  expectedOn: Date | null;
  /** The day they were expected on has passed. */
  late: boolean;
  /** The job they were ordered or are brought over for. Null: they are for stock. */
  job: JobNamed | null;
  /** Of those for stock: the jobs some are kept for. */
  kept: (JobNamed & { quantity: number })[];
  /** How many no job has a claim on. */
  spare: number;
}

const named = (o: { id: string; orderNo: string; customer: { firstName: string; lastName: string } }): JobNamed => ({ orderId: o.id, orderNo: o.orderNo, customerName: fullName(o.customer) });
const OF_JOB = { select: { id: true, orderNo: true, customer: { select: { firstName: true, lastName: true } } } } as const;

/** Everything that has not come in yet, or only that of some items, the day it is expected first. */
async function comingGoods(ctx: Ctx, equipmentIds?: readonly string[]): Promise<ComingGoods[]> {
  const where = { arrivedOn: null, ...(equipmentIds ? { equipmentId: { in: [...equipmentIds] } } : {}) };
  const oldestFirst = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
  const ordered = await ctx.db.purchaseOrderLine.findMany({
    where,
    select: { id: true, equipmentId: true, quantity: true, order: OF_JOB, purchaseOrder: { select: { id: true, poNumber: true, expectedOn: true, shipTo: true, shipToWarehouse: { select: { id: true, name: true } }, supplier: { select: { name: true } } } } },
    orderBy: oldestFirst,
  });
  const moving = await ctx.db.stockTransfer.findMany({ where, select: { id: true, equipmentId: true, quantity: true, expectedOn: true, order: OF_JOB, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { id: true, name: true } } }, orderBy: oldestFirst });
  const places: SourceRef[] = [...ordered.filter((l) => !l.order).map((l) => ({ kind: 'ORDER' as const, id: l.id })), ...moving.filter((t) => !t.order).map((t) => ({ kind: 'TRANSFER' as const, id: t.id }))];
  const kept = await keptOf(ctx.db, places, OPEN_JOB);
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone).getTime();
  const row = (ref: SourceRef, g: { equipmentId: string; quantity: number; order: Parameters<typeof named>[0] | null }, rest: Pick<ComingGoods, 'order' | 'from' | 'toSite' | 'warehouseId' | 'warehouse' | 'expectedOn'>): ComingGoods => {
    const mine = kept.filter((k) => sourceKey(k) === sourceKey(ref)).map((k) => ({ orderId: k.orderId, orderNo: k.orderNo, customerName: fullName(k.customer), quantity: k.quantity }));
    return { ...ref, equipmentId: g.equipmentId, quantity: g.quantity, ...rest, late: !!rest.expectedOn && rest.expectedOn.getTime() < today, job: g.order ? named(g.order) : null, kept: mine, spare: g.order ? 0 : g.quantity - mine.reduce((sum, k) => sum + k.quantity, 0) };
  };
  return [
    ...ordered.map(({ id, purchaseOrder: { id: orderId, poNumber, supplier, shipTo, shipToWarehouse: to, expectedOn }, ...l }) => row({ kind: 'ORDER', id }, l, { order: { id: orderId, poNumber, supplier: supplier.name }, from: null, toSite: shipTo === 'SITE', warehouseId: to?.id ?? null, warehouse: to?.name ?? null, expectedOn })),
    ...moving.map(({ id, fromWarehouse, toWarehouse: to, expectedOn, ...t }) => row({ kind: 'TRANSFER', id }, t, { order: null, from: fromWarehouse.name, toSite: !to, warehouseId: to?.id ?? null, warehouse: to?.name ?? null, expectedOn })),
  ].sort((a, b) => (a.expectedOn?.getTime() ?? Infinity) - (b.expectedOn?.getTime() ?? Infinity) || 0);
}

/** What of a model is on its way, in short. */
export interface ComingFigures {
  units: number;
  /** How many of them are for jobs already. */
  forJobs: number;
  /** The first day something is expected on. Null: nothing has a day. */
  firstOn: Date | null;
  late: boolean;
}

const comingFigures = (goods: readonly ComingGoods[]): ComingFigures => ({
  units: goods.reduce((sum, g) => sum + g.quantity, 0),
  forJobs: goods.reduce((sum, g) => sum + g.quantity - g.spare, 0),
  firstOn: goods[0]?.expectedOn ?? null,
  late: goods.some((g) => g.late),
});

// ---------------------------------------------------------------------------
// The overview
// ---------------------------------------------------------------------------

/** What a list of stock is narrowed down to. */
export interface StockQuery {
  q?: string;
  category?: string;
  brand?: string;
  /** Only what one warehouse has, or is to get. */
  warehouseId?: string;
  /** Only what is on record: on a shelf, or held for a job. */
  inStock?: boolean;
  page?: number;
}

/** A model on the overview, with what is to be done about it. */
export interface StockOverviewRow extends StockRow {
  /** Where it is, the most first. */
  at: StockAt[];
  coming: ComingFigures;
  /** What jobs miss of it, as what is to be done. Empty: nothing. */
  steps: StockStep[];
}

export interface StockOverview {
  /** The warehouses in use and those with something on record, with how much is there. */
  warehouses: (WarehouseRow & StockFigures & { models: number })[];
  /**
   * A page of the models the company works with, by kind, and of each kind first those with something
   * in stock, on its way or missed by a job. Those that were switched off come last. With a search,
   * the other approved models it finds come after them.
   */
  stock: ModelPage<StockOverviewRow>;
  /** How many items jobs miss: to be ordered, and standing free at a warehouse that serves other jobs. */
  toDo: { order: number; bring: number };
  /** The purchase orders with something that has not come in yet. */
  onOrder: { orders: number; firstOn: Date | null; late: number };
  /** The approved models the company does not work with. */
  notInUse: number;
}

/** What the jobs miss of each item, as what is to be done about it. */
function stepsByItem(needs: readonly OpenNeed[]): Map<string, StockStep[]> {
  const of = new Map<string, OpenNeed[]>();
  for (const n of needs) if (n.equipmentId) of.set(n.equipmentId, [...(of.get(n.equipmentId) ?? []), n]);
  return new Map([...of].map(([id, list]) => [id, stockSteps(list, list[0]!.free.reduce((sum, f) => sum + f.free, 0))]));
}

/** How the stock stands: every model the company works with, and how much of it is where. */
export async function getStockOverview(ctx: Ctx, query: StockQuery = {}): Promise<StockOverview> {
  requireOps(ctx);
  const warehouses = await listWarehouses(ctx.db, { all: true });
  const names = new Map(warehouses.map((w) => [w.id, w.name]));
  const balances = [...(await loadStockBalances(ctx.db)).values()].filter(onRecord);
  const coming = await comingGoods(ctx);
  const needs = await listOpenNeeds(ctx);
  const steps = stepsByItem(needs);

  const here = query.warehouseId ? balances.filter((b) => b.warehouseId === query.warehouseId) : balances;
  const comingHere = query.warehouseId ? coming.filter((g) => g.warehouseId === query.warehouseId) : coming;
  const there = [...new Set([...here, ...comingHere].map((g) => g.equipmentId))];
  const searched = !!query.q?.trim();
  const { ids, ours, ...found } = await findEquipment(ctx, { q: query.q, category: query.category, brand: query.brand, page: query.page, also: there, ahead: [...there, ...steps.keys()], ...(query.warehouseId || query.inStock ? { ids: there } : { inUse: !searched }) });
  const models = await modelsById(ctx.db, ids);
  const items = ids.flatMap((id): StockOverviewRow[] => {
    const model = models.get(id);
    const at = atEach(here.filter((b) => b.equipmentId === id), names);
    return model ? [{ ...stockRow(model, sumOf(at)), inUse: ours.has(id), at, coming: comingFigures(comingHere.filter((g) => g.equipmentId === id)), steps: steps.get(id) ?? [] }] : [];
  });

  const all = [...steps.values()].flat();
  // Goods that are not in the catalogue yet are still to be ordered, each line by itself.
  const unlinked = needs.filter((n) => !n.equipmentId).length;
  const open = coming.filter((g) => g.order);
  const lateOrders = new Set(open.filter((g) => g.late).map((g) => g.order!.id));
  return {
    warehouses: warehouses.map((w) => ({ ...w, models: balances.filter((b) => b.warehouseId === w.id).length, ...sumOf(balances.filter((b) => b.warehouseId === w.id)) })).filter((w) => w.isActive || w.models > 0),
    stock: { ...found, items },
    toDo: { order: all.filter((s) => s.kind === 'ORDER').length + unlinked, bring: all.filter((s) => s.kind === 'BRING').length },
    onOrder: { orders: new Set(open.map((g) => g.order!.id)).size, firstOn: open[0]?.expectedOn ?? null, late: lateOrders.size },
    notInUse: await modelsNotInUse(ctx),
  };
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

/** One time something came onto a shelf or left it. */
export interface LedgerRow {
  id: string;
  /** When it was entered. */
  at: Date;
  /** The day it happened. Null: the day it was entered, as far as anybody said. */
  happenedOn: Date | null;
  reason: StockReason;
  label: string;
  equipmentId: string;
  equipment: string;
  warehouseId: string;
  warehouse: string;
  /** Units onto the shelf (positive) or off it (negative). */
  quantity: number;
  /** For a count: what was on the shelf. */
  counted: number | null;
  /** What there was of the item after it, at the warehouses the list is of. */
  balance: number;
  note: string;
  /** The number of the purchase order they came on. Empty: on none. */
  document: string;
  /** Null: there is none, or it was deleted. */
  purchaseOrderId: string | null;
  /** The job they left for, or came in for. */
  job: JobNamed | null;
  by: string | null;
}

/** How many rows of the ledger a page shows. */
export const LEDGER_PER_PAGE = 50;

export interface LedgerPage {
  rows: LedgerRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/**
 * The ledger of one item, of one warehouse, or of an item at a warehouse, latest first. After each
 * row it says how many there were of the item: at the warehouse, or at all of them together.
 */
async function ledgerOf(ctx: Ctx, of: { equipmentId?: string; warehouseId?: string }, asked: number = 1): Promise<LedgerPage> {
  const total = await ctx.db.stockMovement.count({ where: of });
  const pageCount = Math.max(1, Math.ceil(total / LEDGER_PER_PAGE));
  const page = Math.min(pageCount, Math.max(1, Math.floor(asked) || 1));
  const where = Prisma.join([Prisma.sql`TRUE`, ...(of.equipmentId ? [Prisma.sql`"equipmentId" = ${of.equipmentId}`] : []), ...(of.warehouseId ? [Prisma.sql`"warehouseId" = ${of.warehouseId}`] : [])], ' AND ');
  const order = await ctx.db.$queryRaw<{ id: string; balance: number }[]>(Prisma.sql`
    SELECT "id", (SUM("quantity") OVER (PARTITION BY "equipmentId" ORDER BY "createdAt", "id"))::int AS "balance" FROM "StockMovement" WHERE ${where}
    ORDER BY "createdAt" DESC, "id" DESC LIMIT ${LEDGER_PER_PAGE} OFFSET ${(page - 1) * LEDGER_PER_PAGE}`);
  const rows = new Map(
    (
      await ctx.db.stockMovement.findMany({
        where: { id: { in: order.map((r) => r.id) } },
        select: {
          id: true,
          reason: true,
          quantity: true,
          counted: true,
          note: true,
          document: true,
          reversesId: true,
          happenedOn: true,
          createdAt: true,
          createdById: true,
          equipment: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
          order: OF_JOB,
          purchaseOrderLine: { select: { purchaseOrderId: true, order: OF_JOB } },
          transfer: { select: { order: OF_JOB } },
        },
      })
    ).map((r) => [r.id, r]),
  );
  const people = await ctx.db.user.findMany({ where: { id: { in: [...new Set([...rows.values()].flatMap((m) => (m.createdById ? [m.createdById] : [])))] } }, select: { id: true, name: true } });
  const personOf = new Map(people.map((p) => [p.id, p.name]));
  return {
    rows: order.flatMap(({ id, balance }): LedgerRow[] => {
      const m = rows.get(id);
      if (!m) return [];
      const reason = m.reason as StockReason;
      const job = m.order ?? m.purchaseOrderLine?.order ?? m.transfer?.order;
      return [
        {
          id,
          at: m.createdAt,
          happenedOn: m.happenedOn,
          reason,
          label: stockRowLabel({ reason, takesBack: !!m.reversesId }),
          equipmentId: m.equipment.id,
          equipment: m.equipment.name,
          warehouseId: m.warehouse.id,
          warehouse: m.warehouse.name,
          quantity: m.quantity,
          counted: m.counted,
          balance,
          note: m.note,
          document: m.document,
          purchaseOrderId: m.purchaseOrderLine?.purchaseOrderId ?? null,
          job: job ? named(job) : null,
          by: m.createdById ? (personOf.get(m.createdById) ?? null) : null,
        },
      ];
    }),
    total,
    page,
    pageSize: LEDGER_PER_PAGE,
    pageCount,
  };
}

// ---------------------------------------------------------------------------
// The page of one model
// ---------------------------------------------------------------------------

export interface ModelStockView {
  model: StockRow & { at: StockAt[] };
  coming: ComingGoods[];
  /** The open jobs that have some of it or still miss some, the one accepted first at the top. */
  jobs: JobShare[];
  steps: StockStep[];
  ledger: LedgerPage;
  /** The warehouses the ledger of the model names, for narrowing it down. */
  warehouses: { id: string; name: string }[];
}

/** Everything about the stock of one model. `warehouseId`: the ledger of that warehouse only. */
export async function getModelStock(ctx: Ctx, equipmentId: string, query: { warehouseId?: string; page?: number } = {}): Promise<ModelStockView> {
  requireOps(ctx);
  const model = (await modelsById(ctx.db, [equipmentId])).get(equipmentId);
  if (!model) throw new NotFoundError('This model is not in the catalogue.');
  const names = new Map((await listWarehouses(ctx.db, { all: true })).map((w) => [w.id, w.name]));
  const at = atEach([...(await loadStockBalances(ctx.db, { equipmentIds: [equipmentId] })).values()], names);
  const found = await findEquipment(ctx, { ids: [equipmentId], all: true, pageSize: 1 });
  const needs = (await listOpenNeeds(ctx)).filter((n) => n.equipmentId === equipmentId);
  const used = await ctx.db.stockMovement.findMany({ where: { equipmentId }, select: { warehouseId: true }, distinct: ['warehouseId'] });
  return {
    model: { ...stockRow(model, sumOf(at)), inUse: found.ours.has(equipmentId), at },
    coming: await comingGoods(ctx, [equipmentId]),
    jobs: (await jobShares(ctx.db, [equipmentId])).filter((j) => j.units > 0 || j.missing > 0),
    steps: stepsByItem(needs).get(equipmentId) ?? [],
    ledger: await ledgerOf(ctx, { equipmentId, ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}) }, query.page),
    warehouses: used.map((u) => ({ id: u.warehouseId, name: names.get(u.warehouseId) ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// ---------------------------------------------------------------------------
// The page of one warehouse
// ---------------------------------------------------------------------------

export interface HeldHere extends JobNamed {
  equipmentId: string;
  equipment: string;
  quantity: number;
}

export interface WarehouseView {
  warehouse: WarehouseRow;
  /** A page of the models there are: what is on record here first, then what the company works with, then the others. Of a warehouse that is switched off, only what is on record. */
  stock: ModelPage<StockRow> & { brands: BrandCount[] };
  /** What is free here, for bringing it to another warehouse. */
  spare: { equipmentId: string; equipment: string; free: number }[];
  /** What is on record here, all of it. */
  totals: StockFigures & { models: number };
  /** What of it is held for which job. */
  held: HeldHere[];
  /** When something here was counted last. Null: never, and the first count is the opening stock. */
  lastCount: Date | null;
  /** Every time something came or went, latest first. */
  ledger: LedgerPage;
  /** Goods brought over from here or to here: those on their way first, then the latest. */
  transfers: TransferRow[];
}

/** Everything about one warehouse. `page` is that of the models, `ledgerPage` that of the ledger. */
export async function getWarehouse(ctx: Ctx, warehouseId: string, query: Omit<StockQuery, 'warehouseId'> & { ledgerPage?: number } = {}): Promise<WarehouseView> {
  requireOps(ctx);
  const warehouse = await ctx.db.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true, name: true, states: true, address: true, isActive: true } });
  if (!warehouse) throw new NotFoundError('Warehouse not found.');
  const balances = [...(await loadStockBalances(ctx.db, { warehouseId })).values()].filter((b) => onRecord(b) || [...b.heldBy.values()].some((n) => n !== 0));
  const balanceOf = new Map(balances.map((b) => [b.equipmentId, b]));
  const models = await modelsById(ctx.db, [...balanceOf.keys()]);
  const here = balances.map((b) => stockRow(models.get(b.equipmentId)!, b)).sort(byModel);
  const orderIds = [...new Set(balances.flatMap((b) => [...b.heldBy.keys()]))];
  const orderOf = new Map((orderIds.length === 0 ? [] : await ctx.db.order.findMany({ where: { id: { in: orderIds } }, ...OF_JOB })).map((o) => [o.id, named(o)]));
  const held = here.flatMap((i) =>
    [...balanceOf.get(i.equipmentId)!.heldBy]
      .filter(([, quantity]) => quantity !== 0)
      .map(([orderId, quantity]) => ({ equipmentId: i.equipmentId, equipment: i.equipment, quantity, ...(orderOf.get(orderId) ?? { orderId, orderNo: '', customerName: '' }) }))
      .sort((a, b) => a.orderNo.localeCompare(b.orderNo)),
  );
  const asked = { q: query.q, category: query.category, first: [...balanceOf.keys()], ...(query.inStock || !warehouse.isActive ? { ids: [...balanceOf.keys()] } : {}) };
  const { ids, ours, ...found } = await findEquipment(ctx, { ...asked, brand: query.brand, page: query.page });
  const shown = await modelsById(ctx.db, ids);
  return {
    warehouse,
    stock: { ...found, brands: await equipmentBrands(ctx, asked), items: ids.flatMap((id) => (shown.has(id) ? [{ ...stockRow(shown.get(id)!, balanceOf.get(id)), inUse: ours.has(id) }] : [])) },
    spare: warehouse.isActive ? here.filter((i) => i.isActive && i.free > 0).map(({ equipmentId, equipment, free }) => ({ equipmentId, equipment, free })) : [],
    totals: { models: here.length, ...sumOf(here) },
    held,
    lastCount: (await ctx.db.stockMovement.findFirst({ where: { warehouseId, reason: 'COUNT' }, select: { createdAt: true }, orderBy: { createdAt: 'desc' } }))?.createdAt ?? null,
    ledger: await ledgerOf(ctx, { warehouseId }, query.ledgerPage),
    transfers: await transferRows(ctx, { warehouseId }),
  };
}
