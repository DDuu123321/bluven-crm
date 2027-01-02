// How jobs stand for what they need, and how the stock stands. Read-only: the rules that change
// any of it are in purchasing.ts and stock.ts.
import type { DbOrTx } from '@bluven/db';
import {
  EQUIPMENT_CATEGORIES,
  LINE_KINDS,
  LIST_CHECK_REASONS,
  needAwaited,
  needMissing,
  onShelves,
  onTheWay,
  stockBalances,
  supplyState,
  type EquipmentCategory,
  type JobOver,
  type JobSupply,
  type LineKind,
  type LineSource,
  type ListCheckReason,
  type StockBalance,
  type StockFact,
  type StockFacts,
  type StockReason,
  type SupplyNeed,
  type SupplyState,
} from '../domain';
import { KEPT_SELECT, keptOfRows, type KeptAt } from './kept';
import { STANDING } from './ledger';

const kindOf = (value: string): LineKind => ((LINE_KINDS as readonly string[]).includes(value) ? (value as LineKind) : 'GOODS');
const categoryOf = (value: string): EquipmentCategory => ((EQUIPMENT_CATEGORIES as readonly string[]).includes(value) ? (value as EquipmentCategory) : 'OTHER');
const reasonOf = (value: string | null): ListCheckReason | null => ((LIST_CHECK_REASONS as readonly string[]).includes(value ?? '') ? (value as ListCheckReason) : null);

/** One line of a job's list. Goods lines carry how much of them is accounted for; work and fees carry zeros. */
export interface JobLine extends SupplyNeed {
  /** The line on the job. */
  id: string;
  kind: LineKind;
  /** The catalogue entry. Null: work, a fee, or goods not in the catalogue yet. */
  equipmentId: string | null;
  /** The catalogue name of a linked line, otherwise the line's own wording. */
  name: string;
  /** The wording on the quote, or what operations wrote. */
  text: string;
  category: EquipmentCategory | null;
  source: LineSource;
  /**
   * What is kept for it of the goods that are for stock, place by place: on shelves (`fromStock` is
   * how many), and on their way to one (counted in `ordered`, like goods ordered for the job).
   */
  kept: KeptAt[];
  /** The warehouse most of what it takes from a shelf is at. */
  stockWarehouseId: string | null;
  stockWarehouse: string | null;
  /** A person decides what the line takes from stock. False: the CRM keeps free stock for it by itself. */
  stockByHand: boolean;
  /** Still to order. */
  missing: number;
  /** Ordered, not here yet. */
  awaited: number;
}

/** How many were ordered or are brought over for the job itself. What is kept for it of the goods for stock is not among them. */
export const orderedForJob = (line: Pick<JobLine, 'ordered' | 'kept'>): number => line.ordered - onTheWay(line.kept);

/**
 * The lines of each of the given jobs, in the order they were put on. A job with nothing listed
 * has no entry. Units on purchase orders count for the job they were ordered for, and so do units
 * that are brought over from another warehouse for it, and units on their way for stock that are
 * kept for it.
 */
export async function jobLines(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, JobLine[]>> {
  const out = new Map<string, JobLine[]>();
  if (orderIds.length === 0) return out;
  const ids = [...new Set(orderIds)];
  // One after the other: inside a transaction they all run on the same connection.
  const rows = await db.jobEquipment.findMany({
    where: { orderId: { in: ids } },
    select: {
      id: true,
      orderId: true,
      kind: true,
      equipmentId: true,
      text: true,
      source: true,
      quantity: true,
      otherSupply: true,
      stockByHand: true,
      equipment: { select: { name: true, category: true } },
      kept: { select: KEPT_SELECT },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (rows.length === 0) return out;
  const ordered = await db.purchaseOrderLine.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, equipmentId: true, quantity: true, arrivedOn: true, arrivedPlace: true } });
  const transfers = await db.stockTransfer.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, equipmentId: true, quantity: true, arrivedOn: true, toWarehouseId: true } });
  const gone = await db.stockMovement.groupBy({ by: ['orderId', 'equipmentId', 'reason'], where: { orderId: { in: ids }, reason: { in: ['LOST', 'SENT', 'USED'] } }, _sum: { quantity: true } });
  type Sums = Pick<SupplyNeed, 'ordered' | 'arrived' | 'lost' | 'onSite'>;
  const nothing: Sums = { ordered: 0, arrived: 0, lost: 0, onSite: 0 };
  const sums = new Map<string, Sums>();
  const sum = (key: string) => {
    let s = sums.get(key);
    if (!s) sums.set(key, (s = { ...nothing }));
    return s;
  };
  const coming = [
    ...ordered.map((l) => ({ ...l, atSite: l.arrivedPlace === 'SITE' })),
    ...transfers.map((t) => ({ ...t, atSite: !t.toWarehouseId })),
  ];
  for (const l of coming) {
    const s = sum(`${l.orderId}|${l.equipmentId}`);
    s.ordered += l.quantity;
    if (!l.arrivedOn) continue;
    s.arrived += l.quantity;
    if (l.atSite) s.onSite += l.quantity;
  }
  // What left a warehouse for the job went to the customer, unless it was damaged or lost.
  for (const m of gone) {
    const s = sum(`${m.orderId}|${m.equipmentId}`);
    if (m.reason === 'LOST') s.lost -= m._sum.quantity ?? 0;
    else s.onSite -= m._sum.quantity ?? 0;
  }
  for (const r of rows) {
    const kind = kindOf(r.kind);
    const s = (kind === 'GOODS' && r.equipmentId && sums.get(`${r.orderId}|${r.equipmentId}`)) || nothing;
    const kept = keptOfRows(r.kept);
    const shelf = kept.find((k) => k.kind === 'SHELF');
    const need: SupplyNeed = { quantity: r.quantity, fromStock: onShelves(kept), otherSupply: r.otherSupply, ...s, ordered: s.ordered + onTheWay(kept) };
    const list = out.get(r.orderId) ?? [];
    list.push({
      ...need,
      id: r.id,
      kind,
      equipmentId: r.equipmentId,
      name: r.equipment?.name ?? r.text,
      text: r.text,
      category: r.equipment ? categoryOf(r.equipment.category) : null,
      source: r.source === 'QUOTE' ? 'QUOTE' : 'MANUAL',
      kept,
      stockWarehouseId: shelf?.warehouseId ?? null,
      stockWarehouse: shelf?.warehouse ?? null,
      stockByHand: r.stockByHand,
      missing: kind === 'GOODS' ? needMissing(need) : 0,
      awaited: kind === 'GOODS' ? needAwaited(need) : 0,
    });
    out.set(r.orderId, list);
  }
  return out;
}

/** A job's list as far as its goods go. */
export const jobSupplyOf = (lines: readonly JobLine[], checkDue: boolean): JobSupply => ({ lines: lines.length, checkDue, needs: lines.filter((l) => l.kind === 'GOODS') });

/** How each of the given jobs stands, with its list. */
export async function jobSupplies(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, { lines: JobLine[]; supply: JobSupply }>> {
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) return new Map();
  const lines = await jobLines(db, ids);
  const jobs = await db.opsJob.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, listCheckDue: true } });
  const due = new Map(jobs.map((j) => [j.orderId, j.listCheckDue]));
  return new Map(ids.map((id) => [id, { lines: lines.get(id) ?? [], supply: jobSupplyOf(lines.get(id) ?? [], due.get(id) ?? false) }]));
}

/** What is known of the goods a job still waits for, from suppliers and from our other warehouses: the days they are expected on, and the orders that have none. */
export interface GoodsAwaited {
  /** The earliest and the latest day a delivery that has not come is expected on. Null: none of them has a day. */
  firstExpectedOn: Date | null;
  lastExpectedOn: Date | null;
  /** The day of the earliest order that has not come and has no day from the supplier. Null: every one has a day. */
  undatedSince: Date | null;
  /** All of it goes straight to the customer. False: some of it comes to a warehouse first, or nobody has said where it goes. */
  toCustomer: boolean;
  /** All of it comes from a warehouse of ours: no supplier is waited for. */
  fromOurs: boolean;
}

/** The goods each of the given jobs still waits for. A job that waits for none is not in the result. */
export async function goodsAwaited(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, GoodsAwaited>> {
  const ids = [...new Set(orderIds)];
  const out = new Map<string, GoodsAwaited>();
  if (ids.length === 0) return out;
  const lines = await db.purchaseOrderLine.findMany({ where: { orderId: { in: ids }, arrivedOn: null }, select: { orderId: true, purchaseOrder: { select: { orderedOn: true, expectedOn: true, shipTo: true } } } });
  const transfers = await db.stockTransfer.findMany({ where: { orderId: { in: ids }, arrivedOn: null }, select: { orderId: true, expectedOn: true, toWarehouseId: true } });
  // What is on its way for stock, and kept for the job. It comes to a warehouse.
  const kept = await db.jobStock.findMany({ where: { warehouseId: null, line: { orderId: { in: ids } } }, select: { ...KEPT_SELECT, line: { select: { orderId: true } } } });
  const earlier = (a: Date | null, b: Date): Date => (a && a.getTime() <= b.getTime() ? a : b);
  const later = (a: Date | null, b: Date): Date => (a && a.getTime() >= b.getTime() ? a : b);
  const add = (orderId: string | null, goods: { expectedOn: Date | null; orderedOn: Date | null; toCustomer: boolean }) => {
    if (!orderId) return;
    const known = out.get(orderId) ?? { firstExpectedOn: null, lastExpectedOn: null, undatedSince: null, toCustomer: true, fromOurs: true };
    const { expectedOn, orderedOn } = goods;
    out.set(orderId, {
      firstExpectedOn: expectedOn ? earlier(known.firstExpectedOn, expectedOn) : known.firstExpectedOn,
      lastExpectedOn: expectedOn ? later(known.lastExpectedOn, expectedOn) : known.lastExpectedOn,
      undatedSince: !expectedOn && orderedOn ? earlier(known.undatedSince, orderedOn) : known.undatedSince,
      toCustomer: known.toCustomer && goods.toCustomer,
      fromOurs: known.fromOurs && !orderedOn,
    });
  };
  for (const l of lines) add(l.orderId, { expectedOn: l.purchaseOrder.expectedOn, orderedOn: l.purchaseOrder.orderedOn, toCustomer: l.purchaseOrder.shipTo === 'SITE' });
  for (const t of transfers) add(t.orderId, { expectedOn: t.expectedOn, orderedOn: null, toCustomer: !t.toWarehouseId });
  for (const row of kept) for (const k of keptOfRows([row])) add(row.line.orderId, { expectedOn: k.expectedOn, orderedOn: k.order?.orderedOn ?? null, toCustomer: false });
  return out;
}

/**
 * What one job needs, or null for a job that does not follow its list: one accepted before the
 * list was kept here, which goes by what was noted about its stock then.
 */
export async function supplyOfJob(db: DbOrTx, job: { orderId: string; supplyTracked: boolean; listCheckDue: boolean }): Promise<JobSupply | null> {
  if (!job.supplyTracked) return null;
  return jobSupplyOf((await jobLines(db, [job.orderId])).get(job.orderId) ?? [], job.listCheckDue);
}

/** How each of the given jobs stands. A job with nothing listed is UNLISTED. */
export async function supplyStates(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, SupplyState>> {
  const supplies = await jobSupplies(db, orderIds);
  return new Map([...supplies].map(([id, s]) => [id, supplyState(s.supply)]));
}

// ---------------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------------

/**
 * The jobs that hold goods at a warehouse: accepted by operations, not done and not cancelled.
 * Once a job is done or cancelled, what it still had there is free stock.
 */
export const OPEN_JOB = { opsJob: { isNot: null }, jobDoneAt: null, sideState: { not: 'CANCELLED' } } as const;

/** The same as OPEN_JOB, for an order already read. */
export const isOpenJob = (order: { opsJob: unknown; jobDoneAt: Date | null; sideState: string }): boolean => !!order.opsJob && !order.jobDoneAt && order.sideState !== 'CANCELLED';

/** Which part of the stock to work out. Leave both out for all of it. */
export interface StockFilter {
  equipmentIds?: readonly string[];
  warehouseId?: string;
}

/**
 * What the stock of the given items and warehouse is worked out from: the ledger, and what of the
 * shelves is a job's. Jobs that are done or cancelled hold nothing, so only open ones are read.
 */
export async function loadStockFacts(db: DbOrTx, filter: StockFilter = {}): Promise<StockFacts> {
  const items = filter.equipmentIds ? { equipmentId: { in: [...new Set(filter.equipmentIds)] } } : {};
  const at = filter.warehouseId ? { warehouseId: filter.warehouseId } : {};
  // What left for a job that is open is told apart: it is no longer held for it.
  const left = await db.stockMovement.groupBy({ by: ['equipmentId', 'warehouseId', 'orderId'], where: { ...items, ...at, order: { is: OPEN_JOB } }, _sum: { quantity: true } });
  const rest = await db.stockMovement.groupBy({ by: ['equipmentId', 'warehouseId'], where: { ...items, ...at, OR: [{ orderId: null }, { order: { isNot: OPEN_JOB } }] }, _sum: { quantity: true } });
  const cameIn = await db.purchaseOrderLine.findMany({
    where: { ...items, arrivedPlace: 'WAREHOUSE', order: { is: OPEN_JOB }, ...(filter.warehouseId ? { arrivedWarehouseId: filter.warehouseId } : {}) },
    select: { equipmentId: true, arrivedWarehouseId: true, orderId: true, quantity: true },
  });
  const broughtOver = await db.stockTransfer.findMany({
    where: { ...items, arrivedOn: { not: null }, order: { is: OPEN_JOB }, toWarehouseId: filter.warehouseId ?? { not: null } },
    select: { equipmentId: true, toWarehouseId: true, orderId: true, quantity: true },
  });
  const kept = await db.jobStock.findMany({
    where: { warehouseId: filter.warehouseId ?? { not: null }, line: { ...items, order: OPEN_JOB } },
    select: { warehouseId: true, quantity: true, line: { select: { equipmentId: true, orderId: true } } },
  });
  const movements: StockFact[] = [
    ...left.map((m) => ({ equipmentId: m.equipmentId, warehouseId: m.warehouseId, orderId: m.orderId, quantity: m._sum.quantity ?? 0 })),
    ...rest.map((m) => ({ equipmentId: m.equipmentId, warehouseId: m.warehouseId, orderId: null, quantity: m._sum.quantity ?? 0 })),
  ];
  const claims: StockFact[] = [
    ...cameIn.map((l) => ({ equipmentId: l.equipmentId, warehouseId: l.arrivedWarehouseId!, orderId: l.orderId, quantity: l.quantity })),
    ...broughtOver.map((t) => ({ equipmentId: t.equipmentId, warehouseId: t.toWarehouseId!, orderId: t.orderId, quantity: t.quantity })),
    ...kept.flatMap((k) => (k.line.equipmentId ? [{ equipmentId: k.line.equipmentId, warehouseId: k.warehouseId!, orderId: k.line.orderId, quantity: k.quantity }] : [])),
  ];
  return { movements, claims, openJobs: new Set([...movements, ...claims].flatMap((f) => (f.orderId ? [f.orderId] : []))) };
}

/** How the stock of the given items and warehouse stands, by item and warehouse. */
export async function loadStockBalances(db: DbOrTx, filter: StockFilter = {}): Promise<Map<string, StockBalance>> {
  return stockBalances(await loadStockFacts(db, filter));
}

// ---------------------------------------------------------------------------
// The page of a job
// ---------------------------------------------------------------------------

export interface JobSupplyView {
  /** False for a job from before the list was kept here. It follows its list once something is listed. */
  tracked: boolean;
  /**
   * The job is done, or its order was cancelled: the page says how its goods came, not what it
   * would still need. What it had on order went to stock, and what it held and did not use is free.
   */
  closed: JobOver | null;
  /** Null for a job that does not follow its list. */
  state: SupplyState | null;
  supply: JobSupply;
  lines: JobLine[];
  /** The list is to be checked against the quote. */
  checkDue: boolean;
  /** Why it is to be checked. Null while it is not, and for a list marked before the reason was kept. */
  checkReason: ListCheckReason | null;
  /** When the list was last marked as checked, and by whom. */
  checked: { at: Date; by: string | null } | null;
  /** The purchase orders that have something for this job, latest first, with the lines that are for it. */
  purchaseOrders: {
    id: string;
    poNumber: string;
    supplier: string;
    orderedOn: Date;
    /** The day the supplier says the goods come. Null: not known. */
    expectedOn: Date | null;
    /** Where the goods are to go: the name of a warehouse, or straight to the customer. Null: not said. */
    shipTo: { site: boolean; warehouse: string | null } | null;
    lines: { id: string; equipmentId: string; equipment: string; quantity: number; arrivedOn: Date | null; arrivedPlace: 'WAREHOUSE' | 'SITE' | null; warehouse: string | null }[];
  }[];
  /** What is brought over for the job from another warehouse, latest first. `to` is null for goods that go straight to the customer. */
  transfers: { id: string; equipmentId: string; equipment: string; quantity: number; from: string; to: string | null; sentOn: Date; expectedOn: Date | null; arrivedOn: Date | null; note: string }[];
  /** What is held for the job at warehouses, by item and warehouse: what can be sent to the site, or written off. */
  held: { equipmentId: string; equipment: string; warehouseId: string; warehouse: string; quantity: number }[];
  /** Goods that left a warehouse for the job, latest first. What was taken back since is not among them. */
  goneOut: { id: string; reason: StockReason; equipmentId: string; equipment: string; warehouse: string; quantity: number; note: string; at: Date }[];
}

/** Units on their way for a line of a job. */
export interface ComingForLine {
  /** The purchase order or the transfer they come with. */
  id: string;
  units: number;
  /** Null: nobody has said when they come. */
  expectedOn: Date | null;
  /** The number of the purchase order they are on. Null: they come from a warehouse of ours. */
  poNumber: string | null;
  /** The warehouse of ours they come from. */
  from: string | null;
}

/**
 * What is on its way for a line of a job: what was ordered or is brought over for the job itself,
 * and what is for stock and kept for it. What comes on one purchase order is said once. The day
 * they are expected first.
 */
export function comingForLine(view: Pick<JobSupplyView, 'purchaseOrders' | 'transfers'>, line: JobLine): ComingForLine[] {
  const rows = new Map<string, ComingForLine>();
  const add = (row: ComingForLine) => {
    const known = rows.get(row.id);
    if (known) known.units += row.units;
    else if (row.units > 0) rows.set(row.id, row);
  };
  for (const po of view.purchaseOrders) {
    const units = po.lines.filter((l) => l.equipmentId === line.equipmentId && !l.arrivedOn).reduce((sum, l) => sum + l.quantity, 0);
    add({ id: po.id, units, expectedOn: po.expectedOn, poNumber: po.poNumber, from: null });
  }
  for (const t of view.transfers) if (t.equipmentId === line.equipmentId && !t.arrivedOn) add({ id: t.id, units: t.quantity, expectedOn: t.expectedOn, poNumber: null, from: t.from });
  for (const k of line.kept) if (k.kind !== 'SHELF') add({ id: k.order?.id ?? k.id, units: k.quantity, expectedOn: k.expectedOn, poNumber: k.order?.poNumber ?? null, from: k.from });
  return [...rows.values()].sort((a, b) => (a.expectedOn?.getTime() ?? Infinity) - (b.expectedOn?.getTime() ?? Infinity) || 0);
}

/**
 * Whether a shelf was counted after a moment. A count sets the record to what is on the shelf, so
 * a step from before it that is taken back afterwards leaves a figure the count did not find:
 * the shelf is to be counted again. Counts themselves are never rewritten.
 */
export async function countedSince(db: DbOrTx, spot: { equipmentId: string; warehouseId: string }, since: Date): Promise<boolean> {
  return (await db.stockMovement.count({ where: { equipmentId: spot.equipmentId, warehouseId: spot.warehouseId, reason: 'COUNT', createdAt: { gt: since } } })) > 0;
}

/** Everything the page shows about what a job needs. */
export async function loadJobSupply(
  db: DbOrTx,
  job: { orderId: string; supplyTracked: boolean; listCheckDue: boolean; listCheckReason: string | null; listCheckedAt: Date | null; listCheckedById: string | null },
  closed: JobOver | null = null,
): Promise<JobSupplyView> {
  const lines = (await jobLines(db, [job.orderId])).get(job.orderId) ?? [];
  const supply = jobSupplyOf(lines, job.listCheckDue);
  const poLines = await db.purchaseOrderLine.findMany({
    where: { orderId: job.orderId },
    select: {
      id: true,
      equipmentId: true,
      quantity: true,
      arrivedOn: true,
      arrivedPlace: true,
      equipment: { select: { name: true } },
      arrivedWarehouse: { select: { name: true } },
      purchaseOrder: { select: { id: true, poNumber: true, orderedOn: true, expectedOn: true, shipTo: true, shipToWarehouse: { select: { name: true } }, supplier: { select: { name: true } } } },
    },
    orderBy: [{ purchaseOrder: { orderedOn: 'desc' } }, { purchaseOrder: { id: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const purchaseOrders: JobSupplyView['purchaseOrders'] = [];
  for (const l of poLines) {
    let po = purchaseOrders.find((p) => p.id === l.purchaseOrder.id);
    if (!po) {
      po = { id: l.purchaseOrder.id, poNumber: l.purchaseOrder.poNumber, supplier: l.purchaseOrder.supplier.name, orderedOn: l.purchaseOrder.orderedOn, expectedOn: l.purchaseOrder.expectedOn, shipTo: l.purchaseOrder.shipTo ? { site: l.purchaseOrder.shipTo === 'SITE', warehouse: l.purchaseOrder.shipToWarehouse?.name ?? null } : null, lines: [] };
      purchaseOrders.push(po);
    }
    po.lines.push({ id: l.id, equipmentId: l.equipmentId, equipment: l.equipment.name, quantity: l.quantity, arrivedOn: l.arrivedOn, arrivedPlace: l.arrivedPlace === 'SITE' ? 'SITE' : l.arrivedPlace === 'WAREHOUSE' ? 'WAREHOUSE' : null, warehouse: l.arrivedWarehouse?.name ?? null });
  }
  const transfers = await db.stockTransfer.findMany({
    where: { orderId: job.orderId },
    select: { id: true, equipmentId: true, quantity: true, sentOn: true, expectedOn: true, arrivedOn: true, note: true, equipment: { select: { name: true } }, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const items = [...new Set(lines.flatMap((l) => (l.equipmentId ? [l.equipmentId] : [])))];
  const balances = items.length === 0 ? new Map<string, StockBalance>() : await loadStockBalances(db, { equipmentIds: items });
  const names = new Map(lines.flatMap((l) => (l.equipmentId ? [[l.equipmentId, l.name] as const] : [])));
  const warehouseIds = [...new Set([...balances.values()].filter((b) => (b.heldBy.get(job.orderId) ?? 0) !== 0).map((b) => b.warehouseId))];
  const movements = await db.stockMovement.findMany({
    where: { orderId: job.orderId, ...STANDING },
    select: { id: true, reason: true, equipmentId: true, quantity: true, note: true, createdAt: true, equipment: { select: { name: true } }, warehouse: { select: { name: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const warehouses = warehouseIds.length === 0 ? [] : await db.warehouse.findMany({ where: { id: { in: warehouseIds } }, select: { id: true, name: true } });
  const warehouseName = new Map(warehouses.map((w) => [w.id, w.name]));
  const held = [...balances.values()]
    .map((b) => ({ equipmentId: b.equipmentId, equipment: names.get(b.equipmentId) ?? '', warehouseId: b.warehouseId, warehouse: warehouseName.get(b.warehouseId) ?? '', quantity: b.heldBy.get(job.orderId) ?? 0 }))
    .filter((h) => h.quantity > 0)
    .sort((a, b) => a.equipment.localeCompare(b.equipment) || a.warehouse.localeCompare(b.warehouse));
  const checkedBy = job.listCheckedById ? await db.user.findUnique({ where: { id: job.listCheckedById }, select: { name: true } }) : null;
  return {
    tracked: job.supplyTracked,
    closed,
    state: job.supplyTracked ? supplyState(supply) : null,
    supply,
    lines,
    checkDue: job.listCheckDue,
    checkReason: job.listCheckDue ? reasonOf(job.listCheckReason) : null,
    checked: job.listCheckedAt ? { at: job.listCheckedAt, by: checkedBy?.name ?? null } : null,
    purchaseOrders,
    transfers: transfers.map((t) => ({ id: t.id, equipmentId: t.equipmentId, equipment: t.equipment.name, quantity: t.quantity, from: t.fromWarehouse.name, to: t.toWarehouse?.name ?? null, sentOn: t.sentOn, expectedOn: t.expectedOn, arrivedOn: t.arrivedOn, note: t.note })),
    held,
    goneOut: movements.map((m) => ({ id: m.id, reason: m.reason as StockReason, equipmentId: m.equipmentId, equipment: m.equipment.name, warehouse: m.warehouse.name, quantity: -m.quantity, note: m.note, at: m.createdAt })),
  };
}
