// What is kept for the lines of jobs of the goods that are for stock: so many units on the shelf of
// a warehouse, or so many of goods that are still on their way to one. One row for each line and
// place, so that a line can take from several warehouses, and wait for goods somebody ordered for
// stock. Goods that were ordered or brought over for the job itself are not here: their own line
// says whose they are.
//
// This is the only file that writes those rows, and with them what the line itself says of them in
// short: how many are on shelves, and the warehouse most of them are at.
import type { DbOrTx, Prisma, Tx } from '@bluven/db';
import { nowOf, type Ctx } from '../context';
import { sourceKey, type KeptUnits, type SourceRef } from '../domain';
import { newId } from '../ids';

/** What is kept for a line at one place, with what a page says of the place. */
export interface KeptAt extends KeptUnits {
  /** The warehouse whose shelf they are on, or the one they are on their way to. Null: the order does not say where it goes. */
  warehouseId: string | null;
  warehouse: string | null;
  /** For goods on their way: the day they are expected. Null: not known, or they are on a shelf. */
  expectedOn: Date | null;
  /** The purchase order they are on. Null: they are on a shelf, or come from another warehouse. */
  order: { id: string; poNumber: string; supplier: string; orderedOn: Date } | null;
  /** The warehouse they come from, for goods that are brought over. */
  from: string | null;
}

export const KEPT_SELECT = {
  quantity: true,
  warehouseId: true,
  purchaseOrderLineId: true,
  transferId: true,
  warehouse: { select: { name: true } },
  purchaseOrderLine: { select: { purchaseOrder: { select: { id: true, poNumber: true, orderedOn: true, expectedOn: true, shipToWarehouse: { select: { id: true, name: true } }, supplier: { select: { name: true } } } } } },
  transfer: { select: { expectedOn: true, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { id: true, name: true } } } },
} as const satisfies Prisma.JobStockSelect;

export type KeptRow = Prisma.JobStockGetPayload<{ select: typeof KEPT_SELECT }>;

function keptAt(row: KeptRow): KeptAt {
  const { quantity } = row;
  if (row.warehouseId) return { kind: 'SHELF', id: row.warehouseId, quantity, warehouseId: row.warehouseId, warehouse: row.warehouse?.name ?? null, expectedOn: null, order: null, from: null };
  const po = row.purchaseOrderLine?.purchaseOrder;
  if (po) return { kind: 'ORDER', id: row.purchaseOrderLineId!, quantity, warehouseId: po.shipToWarehouse?.id ?? null, warehouse: po.shipToWarehouse?.name ?? null, expectedOn: po.expectedOn, order: { id: po.id, poNumber: po.poNumber, supplier: po.supplier.name, orderedOn: po.orderedOn }, from: null };
  return { kind: 'TRANSFER', id: row.transferId!, quantity, warehouseId: row.transfer?.toWarehouse?.id ?? null, warehouse: row.transfer?.toWarehouse?.name ?? null, expectedOn: row.transfer?.expectedOn ?? null, order: null, from: row.transfer?.fromWarehouse.name ?? null };
}

/** What is kept for a line: on shelves first, the most first, then what is on its way, the day it is expected first. */
export const keptOfRows = (rows: readonly KeptRow[]): KeptAt[] =>
  rows
    .map(keptAt)
    .sort(
      (a, b) =>
        Number(a.kind !== 'SHELF') - Number(b.kind !== 'SHELF') ||
        (a.kind === 'SHELF' ? b.quantity - a.quantity : (a.expectedOn?.getTime() ?? Infinity) - (b.expectedOn?.getTime() ?? Infinity) || 0) ||
        (a.warehouse ?? '').localeCompare(b.warehouse ?? '') ||
        (sourceKey(a) < sourceKey(b) ? -1 : 1),
    );

/** Where units are, or what they are on their way with, for the timeline: "at South", "on PO 0012". */
export function placeOfKept(k: Pick<KeptAt, 'kind' | 'warehouse' | 'order' | 'from'>): string {
  if (k.kind === 'SHELF') return `at ${k.warehouse ?? 'the warehouse'}`;
  if (k.order) return `on PO ${k.order.poNumber}`;
  return `on the way from ${k.from ?? 'the warehouse'}`;
}

/** What the timeline of a job says once goods that are on their way are not kept for it any more. */
export const noLongerWaits = (place: string, goods: string): string => `No longer waits for goods ${place}: ${goods}`;

const columnOf = (s: SourceRef) => (s.kind === 'SHELF' ? { warehouseId: s.id } : s.kind === 'ORDER' ? { purchaseOrderLineId: s.id } : { transferId: s.id });

/** So many more units of a place for a line, or so many fewer. */
export interface KeptStep extends KeptUnits {
  lineId: string;
}

/** Keeps more units for lines, or fewer. Run with the jobs of the lines and the items locked. */
export async function changeKept(tx: Tx, ctx: Ctx, steps: readonly KeptStep[]): Promise<void> {
  // What a line lets go of first, so that no step finds a place fuller than it is.
  for (const s of [...steps].sort((a, b) => a.quantity - b.quantity)) {
    if (s.quantity === 0) continue;
    const row = await tx.jobStock.findFirst({ where: { jobEquipmentId: s.lineId, ...columnOf(s) }, select: { id: true, quantity: true } });
    const quantity = (row?.quantity ?? 0) + s.quantity;
    if (!row) await tx.jobStock.create({ data: { id: newId('jst'), jobEquipmentId: s.lineId, ...columnOf(s), quantity, createdAt: nowOf(ctx) } });
    else if (quantity > 0) await tx.jobStock.update({ where: { id: row.id }, data: { quantity } });
    else await tx.jobStock.delete({ where: { id: row.id } });
  }
  await sayInShort(tx, [...new Set(steps.map((s) => s.lineId))]);
}

/** Sets what is kept for a line: so many of each of these places, and nothing of any other. */
export async function setKept(tx: Tx, ctx: Ctx, lineId: string, kept: readonly KeptUnits[]): Promise<void> {
  const rows = await tx.jobStock.findMany({ where: { jobEquipmentId: lineId }, select: KEPT_SELECT });
  const has = new Map(rows.map(keptAt).map((k) => [sourceKey(k), k] as const));
  const wanted = new Map(kept.map((k) => [sourceKey(k), k] as const));
  const steps = [...new Map([...has, ...wanted])].map(([key, { kind, id }]) => ({ lineId, kind, id, quantity: (wanted.get(key)?.quantity ?? 0) - (has.get(key)?.quantity ?? 0) })).filter((s) => s.quantity !== 0);
  if (steps.length > 0) await changeKept(tx, ctx, steps);
}

/** Writes on the lines what their rows say in short. */
async function sayInShort(tx: Tx, lineIds: readonly string[]): Promise<void> {
  if (lineIds.length === 0) return;
  const rows = await tx.jobStock.findMany({ where: { jobEquipmentId: { in: [...lineIds] }, warehouseId: { not: null } }, select: { jobEquipmentId: true, warehouseId: true, quantity: true }, orderBy: [{ quantity: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] });
  for (const id of lineIds) {
    const mine = rows.filter((r) => r.jobEquipmentId === id);
    await tx.jobEquipment.updateMany({ where: { id }, data: { fromStock: mine.reduce((sum, r) => sum + r.quantity, 0), stockWarehouseId: mine[0]?.warehouseId ?? null } });
  }
}

/** A line of an open job that something of a place is kept for. */
export interface KeptForLine extends KeptUnits {
  lineId: string;
  orderId: string;
  orderNo: string;
  customerId: string;
  customer: { firstName: string; lastName: string };
  /** The state the job's address is in. */
  state: string;
  equipmentId: string;
  equipment: string;
  /** A person decides what the line takes. */
  byHand: boolean;
  /** When operations first accepted the job: who came first is served first, and gives up last. */
  acceptedAt: Date;
}

/** Who something of these places is kept for: the lines of open jobs, the job accepted first at the top. */
export async function keptOf(db: DbOrTx, places: readonly SourceRef[], openJobs: Prisma.OrderWhereInput): Promise<KeptForLine[]> {
  const ids = (kind: SourceRef['kind']) => places.filter((p) => p.kind === kind).map((p) => p.id);
  if (places.length === 0) return [];
  const rows = await db.jobStock.findMany({
    where: { OR: [{ warehouseId: { in: ids('SHELF') } }, { purchaseOrderLineId: { in: ids('ORDER') } }, { transferId: { in: ids('TRANSFER') } }], line: { order: openJobs } },
    select: {
      quantity: true,
      warehouseId: true,
      purchaseOrderLineId: true,
      transferId: true,
      line: {
        select: {
          id: true,
          orderId: true,
          equipmentId: true,
          text: true,
          stockByHand: true,
          equipment: { select: { name: true } },
          order: { select: { orderNo: true, customerId: true, customer: { select: { firstName: true, lastName: true } }, property: { select: { state: true } }, opsJob: { select: { createdAt: true } } } },
        },
      },
    },
  });
  return rows
    .map(({ line, quantity, warehouseId, purchaseOrderLineId, transferId }) => ({
      ...(warehouseId ? { kind: 'SHELF' as const, id: warehouseId } : purchaseOrderLineId ? { kind: 'ORDER' as const, id: purchaseOrderLineId } : { kind: 'TRANSFER' as const, id: transferId! }),
      quantity,
      lineId: line.id,
      orderId: line.orderId,
      orderNo: line.order.orderNo,
      customerId: line.order.customerId,
      customer: line.order.customer,
      state: line.order.property.state,
      equipmentId: line.equipmentId ?? '',
      equipment: line.equipment?.name ?? line.text,
      byHand: line.stockByHand,
      acceptedAt: line.order.opsJob?.createdAt ?? new Date(0),
    }))
    .sort((a, b) => a.acceptedAt.getTime() - b.acceptedAt.getTime() || (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0));
}
