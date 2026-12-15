// How jobs stand for their equipment: what each needs, what is on purchase orders for it and
// what has arrived. Read-only. The rules that change any of it are in purchasing.ts.
import type { DbOrTx } from '@bluven/db';
import { needAwaited, needMissing, supplyState, type SupplyNeed, type SupplyState } from '../domain';

/** One piece of equipment on a job's list, with how much of it is accounted for. */
export interface JobNeed extends SupplyNeed {
  /** The line on the job. */
  id: string;
  equipmentId: string;
  name: string;
  category: string;
  /** Still to order. */
  missing: number;
  /** Ordered, not here yet. */
  awaited: number;
}

/**
 * The equipment listed on each of the given jobs, in the order it was listed. A job with nothing
 * listed has no entry. Units on purchase orders count for the job they were ordered for.
 */
export async function jobNeeds(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, JobNeed[]>> {
  const out = new Map<string, JobNeed[]>();
  if (orderIds.length === 0) return out;
  const ids = [...new Set(orderIds)];
  // One after the other: inside a transaction both run on the same connection.
  const needs = await db.jobEquipment.findMany({
    where: { orderId: { in: ids } },
    select: { id: true, orderId: true, equipmentId: true, quantity: true, fromStock: true, equipment: { select: { name: true, category: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (needs.length === 0) return out;
  const lines = await db.purchaseOrderLine.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, equipmentId: true, quantity: true, arrivedOn: true } });
  const ordered = new Map<string, { ordered: number; arrived: number }>();
  for (const l of lines) {
    const key = `${l.orderId}|${l.equipmentId}`;
    const sum = ordered.get(key) ?? { ordered: 0, arrived: 0 };
    sum.ordered += l.quantity;
    if (l.arrivedOn) sum.arrived += l.quantity;
    ordered.set(key, sum);
  }
  for (const n of needs) {
    const sum = ordered.get(`${n.orderId}|${n.equipmentId}`) ?? { ordered: 0, arrived: 0 };
    const need: SupplyNeed = { quantity: n.quantity, fromStock: n.fromStock, ordered: sum.ordered, arrived: sum.arrived };
    const list = out.get(n.orderId) ?? [];
    list.push({ ...need, id: n.id, equipmentId: n.equipmentId, name: n.equipment.name, category: n.equipment.category, missing: needMissing(need), awaited: needAwaited(need) });
    out.set(n.orderId, list);
  }
  return out;
}

/**
 * What one job needs, or null for a job that does not follow its list of equipment: one accepted
 * before equipment was listed here, which goes by what was noted about its stock then.
 */
export async function supplyOfJob(db: DbOrTx, job: { orderId: string; supplyTracked: boolean }): Promise<JobNeed[] | null> {
  if (!job.supplyTracked) return null;
  return (await jobNeeds(db, [job.orderId])).get(job.orderId) ?? [];
}

/** How each of the given jobs stands. A job with nothing listed is UNLISTED. */
export async function supplyStates(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, SupplyState>> {
  const needs = await jobNeeds(db, orderIds);
  return new Map([...new Set(orderIds)].map((id) => [id, supplyState(needs.get(id) ?? [])]));
}

export interface JobSupplyView {
  /** False for a job from before equipment was listed here. It follows its list once something is listed. */
  tracked: boolean;
  /** Null for a job that does not follow its list. */
  state: SupplyState | null;
  needs: JobNeed[];
  /** The purchase orders that have something for this job, latest first, with the lines that are for it. */
  purchaseOrders: {
    id: string;
    poNumber: string;
    supplier: string;
    orderedOn: Date;
    lines: { id: string; equipment: string; quantity: number; arrivedOn: Date | null }[];
  }[];
}

/** Everything the page shows about a job's equipment. */
export async function loadJobSupply(db: DbOrTx, job: { orderId: string; supplyTracked: boolean }): Promise<JobSupplyView> {
  const needs = (await jobNeeds(db, [job.orderId])).get(job.orderId) ?? [];
  const lines = await db.purchaseOrderLine.findMany({
    where: { orderId: job.orderId },
    select: { id: true, quantity: true, arrivedOn: true, equipment: { select: { name: true } }, purchaseOrder: { select: { id: true, poNumber: true, orderedOn: true, supplier: { select: { name: true } } } } },
    orderBy: [{ purchaseOrder: { orderedOn: 'desc' } }, { purchaseOrder: { id: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const purchaseOrders: JobSupplyView['purchaseOrders'] = [];
  for (const l of lines) {
    let po = purchaseOrders.find((p) => p.id === l.purchaseOrder.id);
    if (!po) {
      po = { id: l.purchaseOrder.id, poNumber: l.purchaseOrder.poNumber, supplier: l.purchaseOrder.supplier.name, orderedOn: l.purchaseOrder.orderedOn, lines: [] };
      purchaseOrders.push(po);
    }
    po.lines.push({ id: l.id, equipment: l.equipment.name, quantity: l.quantity, arrivedOn: l.arrivedOn });
  }
  return { tracked: job.supplyTracked, state: job.supplyTracked ? supplyState(needs) : null, needs, purchaseOrders };
}
