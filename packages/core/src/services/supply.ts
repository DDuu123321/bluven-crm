// How jobs stand for what they need, and how the stock stands. Read-only: the rules that change
// any of it are in purchasing.ts and stock.ts.
import type { DbOrTx } from '@bluven/db';
import {
  EQUIPMENT_CATEGORIES,
  LINE_KINDS,
  LIST_CHECK_REASONS,
  needAwaited,
  needMissing,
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
  stockWarehouseId: string | null;
  stockWarehouse: string | null;
  /** A person decides what the line takes from stock. False: the CRM keeps free stock for it by itself. */
  stockByHand: boolean;
  /** Still to order. */
  missing: number;
  /** Ordered, not here yet. */
  awaited: number;
}

/**
 * The lines of each of the given jobs, in the order they were put on. A job with nothing listed
 * has no entry. Units on purchase orders count for the job they were ordered for, and so do units
 * that are brought over from another warehouse for it.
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
      fromStock: true,
      stockWarehouseId: true,
      otherSupply: true,
      stockByHand: true,
      equipment: { select: { name: true, category: true } },
      stockWarehouse: { select: { name: true } },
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
    const need: SupplyNeed = { quantity: r.quantity, fromStock: r.fromStock, otherSupply: r.otherSupply, ...s };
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
      stockWarehouseId: r.stockWarehouseId,
      stockWarehouse: r.stockWarehouse?.name ?? null,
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

/** What the stock of the given items and warehouse is worked out from. */
export async function loadStockFacts(db: DbOrTx, filter: StockFilter = {}): Promise<StockFacts> {
  const items = filter.equipmentIds ? { equipmentId: { in: [...new Set(filter.equipmentIds)] } } : {};
  const arrivedLines = await db.purchaseOrderLine.findMany({
    where: { ...items, arrivedPlace: 'WAREHOUSE', ...(filter.warehouseId ? { arrivedWarehouseId: filter.warehouseId } : {}) },
    select: { equipmentId: true, arrivedWarehouseId: true, orderId: true, quantity: true },
  });
  const takenLines = await db.jobEquipment.findMany({
    where: { ...items, fromStock: { gt: 0 }, ...(filter.warehouseId ? { stockWarehouseId: filter.warehouseId } : {}) },
    select: { equipmentId: true, stockWarehouseId: true, orderId: true, fromStock: true },
  });
  const moved = await db.stockMovement.groupBy({
    by: ['equipmentId', 'warehouseId', 'orderId'],
    where: { ...items, ...(filter.warehouseId ? { warehouseId: filter.warehouseId } : {}) },
    _sum: { quantity: true },
  });
  const transfers = await db.stockTransfer.findMany({
    where: { ...items, ...(filter.warehouseId ? { OR: [{ fromWarehouseId: filter.warehouseId }, { toWarehouseId: filter.warehouseId, arrivedOn: { not: null } }] } : {}) },
    select: { equipmentId: true, fromWarehouseId: true, toWarehouseId: true, orderId: true, quantity: true, arrivedOn: true },
  });
  const arrivals: StockFact[] = arrivedLines.map((l) => ({ equipmentId: l.equipmentId, warehouseId: l.arrivedWarehouseId!, orderId: l.orderId, quantity: l.quantity }));
  const taken: StockFact[] = takenLines.map((l) => ({ equipmentId: l.equipmentId!, warehouseId: l.stockWarehouseId!, orderId: l.orderId, quantity: l.fromStock }));
  const movements: StockFact[] = moved.map((m) => ({ equipmentId: m.equipmentId, warehouseId: m.warehouseId, orderId: m.orderId, quantity: m._sum.quantity ?? 0 }));
  // Goods that are brought over are off the one shelf from the moment that is entered, and on the other once they have arrived.
  for (const t of transfers) {
    if (!filter.warehouseId || t.fromWarehouseId === filter.warehouseId) movements.push({ equipmentId: t.equipmentId, warehouseId: t.fromWarehouseId, orderId: null, quantity: -t.quantity });
    if (t.arrivedOn && t.toWarehouseId && (!filter.warehouseId || t.toWarehouseId === filter.warehouseId)) arrivals.push({ equipmentId: t.equipmentId, warehouseId: t.toWarehouseId, orderId: t.orderId, quantity: t.quantity });
  }
  const orderIds = [...new Set([...arrivals, ...taken, ...movements].flatMap((f) => (f.orderId ? [f.orderId] : [])))];
  const open = orderIds.length === 0 ? [] : await db.order.findMany({ where: { id: { in: orderIds }, ...OPEN_JOB }, select: { id: true } });
  return { arrivals, taken, movements, openJobs: new Set(open.map((o) => o.id)) };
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
  /** Goods that left a warehouse for the job, latest first: every stock movement of the job. */
  goneOut: { id: string; reason: StockReason; equipmentId: string; equipment: string; warehouse: string; quantity: number; note: string; at: Date }[];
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
    where: { orderId: job.orderId },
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
