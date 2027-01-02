// Goods that are passed from one job to another: one job is put off, another cannot wait. What the
// first has of an item, on a shelf or on its way, becomes the second's. Where the second waits for
// goods of its own that are still on their way, the first gets as many of those in exchange, so that
// neither is short for it. Nothing comes onto a shelf or leaves it, and the way back is to pass them
// back. Operations' side only.
import type { DbOrTx, Prisma, Tx } from '@bluven/db';
import { inTx, type Ctx, type UserActor } from '../context';
import { can, fullName, mostToPass, sourceKey, sourceOf, supplyDetail, type SourceRef } from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, ValidationError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { lockItems, lockJobs, noteOnJobs, times } from './joblist';
import { changeKept, placeOfKept } from './kept';
import { book } from './ledger';
import { lockPurchaseOrder } from './purchasing';
import { keepStockForJobs } from './stockkeep';
import { OPEN_JOB, jobLines, jobSupplies, loadStockBalances, supplyStates } from './supply';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations keeps the stock.');
  return ctx.actor;
}

// ---------------------------------------------------------------------------
// What each job has
// ---------------------------------------------------------------------------

/** Units of an item that a job has at one place: on a shelf, or on their way. */
export interface SharePlace extends SourceRef {
  units: number;
  /** How many of them are for stock and kept for the job. The others were ordered or brought over for it. */
  kept: number;
  /** The warehouse they are at, or on their way to. Null: the customer, or nobody has said where they go. */
  warehouse: string | null;
  warehouseId: string | null;
  /** They go straight to the customer, so no other job can have them. */
  toSite: boolean;
  /** For goods on their way: the day they are expected. */
  expectedOn: Date | null;
  order: { id: string; poNumber: string; supplier: string; orderedOn: Date } | null;
  /** The warehouse they are brought over from. */
  from: string | null;
}

/** What a job has of an item, and what it still misses of it. */
export interface JobShare {
  equipmentId: string;
  equipment: string;
  lineId: string;
  orderId: string;
  orderNo: string;
  customerId: string;
  customerName: string;
  /** The planned day of the installation. Null: not booked yet. */
  installOn: Date | null;
  /** On shelves first, the most first, then what is on its way, the day it is expected first. */
  places: SharePlace[];
  units: number;
  /** Still to be found: nobody has them for the job. */
  missing: number;
  /** What is on its way for it, as far as it needs them. */
  awaited: number;
  /** What it has beyond what it needs. */
  tooMany: number;
  /** Other jobs can pass units to it: it is being arranged, and its list is checked. */
  takes: boolean;
}

const placeOrder = (a: SharePlace, b: SharePlace): number =>
  Number(a.kind !== 'SHELF') - Number(b.kind !== 'SHELF') || (a.kind === 'SHELF' ? b.units - a.units : (a.expectedOn?.getTime() ?? Infinity) - (b.expectedOn?.getTime() ?? Infinity) || 0) || (sourceKey(a) < sourceKey(b) ? -1 : 1);

/**
 * What the open jobs have of the given items, and what they miss, the job accepted first at the
 * top. Jobs that neither have nor need any are there as well: their list names the item.
 * `orderIds`: only these jobs.
 */
export async function jobShares(db: DbOrTx, equipmentIds: readonly string[], orderIds?: readonly string[]): Promise<JobShare[]> {
  const items = [...new Set(equipmentIds)];
  if (items.length === 0) return [];
  const orders = await db.order.findMany({
    where: { ...OPEN_JOB, equipment: { some: { kind: 'GOODS', equipmentId: { in: items } } }, ...(orderIds ? { id: { in: [...orderIds] } } : {}) },
    select: { id: true, orderNo: true, stage: true, sideState: true, customerId: true, customer: { select: { firstName: true, lastName: true } }, opsJob: { select: { installDate: true, supplyTracked: true, listCheckDue: true } } },
    orderBy: [{ opsJob: { createdAt: 'asc' } }, { id: 'asc' }],
  });
  if (orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const lines = await jobLines(db, ids);
  const balances = [...(await loadStockBalances(db, { equipmentIds: items })).values()];
  const warehouses = new Map((await db.warehouse.findMany({ where: { id: { in: [...new Set(balances.map((b) => b.warehouseId))] } }, select: { id: true, name: true } })).map((w) => [w.id, w.name]));
  const own = { orderId: { in: ids }, equipmentId: { in: items }, arrivedOn: null };
  const ordered = await db.purchaseOrderLine.findMany({ where: own, select: { id: true, orderId: true, equipmentId: true, quantity: true, purchaseOrder: { select: { id: true, poNumber: true, orderedOn: true, expectedOn: true, shipTo: true, shipToWarehouse: { select: { id: true, name: true } }, supplier: { select: { name: true } } } } } });
  const moving = await db.stockTransfer.findMany({ where: own, select: { id: true, orderId: true, equipmentId: true, quantity: true, expectedOn: true, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { id: true, name: true } } } });
  return orders.flatMap((o) =>
    (lines.get(o.id) ?? []).flatMap((l): JobShare[] => {
      const equipmentId = l.equipmentId;
      if (l.kind !== 'GOODS' || !equipmentId || !items.includes(equipmentId)) return [];
      const mine = (r: { orderId: string | null; equipmentId: string }) => r.orderId === o.id && r.equipmentId === equipmentId;
      const places: SharePlace[] = [
        ...balances.flatMap((b): SharePlace[] => {
          const units = b.equipmentId === equipmentId ? (b.heldBy.get(o.id) ?? 0) : 0;
          if (units <= 0) return [];
          const kept = l.kept.find((k) => k.kind === 'SHELF' && k.id === b.warehouseId)?.quantity ?? 0;
          return [{ kind: 'SHELF', id: b.warehouseId, units, kept: Math.min(kept, units), warehouse: warehouses.get(b.warehouseId) ?? null, warehouseId: b.warehouseId, toSite: false, expectedOn: null, order: null, from: null }];
        }),
        ...l.kept.filter((k) => k.kind !== 'SHELF').map((k): SharePlace => ({ kind: k.kind, id: k.id, units: k.quantity, kept: k.quantity, warehouse: k.warehouse, warehouseId: k.warehouseId, toSite: false, expectedOn: k.expectedOn, order: k.order, from: k.from })),
        ...ordered.filter(mine).map(({ id, quantity, purchaseOrder: { shipTo, shipToWarehouse: to, expectedOn, supplier, ...po } }): SharePlace => ({ kind: 'ORDER', id, units: quantity, kept: 0, warehouse: to?.name ?? null, warehouseId: to?.id ?? null, toSite: shipTo === 'SITE', expectedOn, order: { ...po, supplier: supplier.name }, from: null })),
        ...moving.filter(mine).map((t): SharePlace => ({ kind: 'TRANSFER', id: t.id, units: t.quantity, kept: 0, warehouse: t.toWarehouse?.name ?? null, warehouseId: t.toWarehouse?.id ?? null, toSite: !t.toWarehouse, expectedOn: t.expectedOn, order: null, from: t.fromWarehouse.name })),
      ].sort(placeOrder);
      return [
        {
          equipmentId,
          equipment: l.name,
          lineId: l.id,
          orderId: o.id,
          orderNo: o.orderNo,
          customerId: o.customerId,
          customerName: fullName(o.customer),
          installOn: o.opsJob?.installDate ?? null,
          places,
          units: places.reduce((sum, p) => sum + p.units, 0),
          missing: l.missing,
          awaited: l.awaited,
          tooMany: Math.max(0, l.fromStock + l.otherSupply + l.ordered - l.lost - l.quantity),
          takes: o.stage === 'IN_PROGRESS' && o.sideState === 'NONE' && !!o.opsJob?.supplyTracked && !o.opsJob.listCheckDue,
        },
      ];
    }),
  );
}

/** What is on its way for a job that could go to another one in exchange, what is expected last first. `not`: the place the units it gets come from. */
const toGiveBack = (job: JobShare, not: SourceRef): SharePlace[] => job.places.filter((p) => p.kind !== 'SHELF' && !p.toSite && sourceKey(p) !== sourceKey(not)).reverse();

/** How many of a place a job can pass to another at most. */
export function mostOf(from: JobShare, place: SharePlace, to: JobShare): number {
  if (place.toSite || !to.takes || from.orderId === to.orderId) return 0;
  const coming = Math.min(to.awaited, toGiveBack(to, place).reduce((sum, p) => sum + p.units, 0));
  return mostToPass({ there: place.units, tooMany: from.tooMany, missing: to.missing, coming });
}

/** Units of one job that another can have. */
export interface PassingChoice {
  from: JobShare;
  place: SharePlace;
  /**
   * The jobs that can have them: how many at most, and how many of those it misses. Beyond that it is an exchange. Jobs that
   * miss some come first, and among them the one accepted first.
   */
  to: { job: JobShare; most: number; missing: number }[];
}

/** What could be passed from which job to which, of the jobs given. */
export const passingChoices = (shares: readonly JobShare[]): PassingChoice[] =>
  shares.flatMap((from) =>
    from.places
      .map((place) => ({
        from,
        place,
        to: shares
          .filter((to) => to.equipmentId === from.equipmentId)
          .map((job) => ({ job, most: mostOf(from, place, job), missing: job.missing }))
          .filter((t) => t.most > 0)
          .sort((a, b) => Number(b.missing > 0) - Number(a.missing > 0)),
      }))
      .filter((c) => c.to.length > 0),
  );

// ---------------------------------------------------------------------------
// Passing them on
// ---------------------------------------------------------------------------

/** Where the units are, for the timeline. */
const placeWords = (p: SharePlace): string => placeOfKept({ kind: p.kind, warehouse: p.warehouse, order: p.order, from: p.from });

type OrderedLine = Prisma.PurchaseOrderLineGetPayload<object>;

/**
 * Gives units of a line of a purchase order to another job. All of them: the line is the other
 * job's from now on. Some of them: the line becomes two, at the same price. Where the other job has
 * a line on the order that is alike in everything, they go onto that one, so that goods passed back
 * leave the order as it was. Of goods that have come in, the ledger says which units went from the
 * one line to the other: the arrival of each line can be taken back by itself.
 */
async function giveLine(tx: Tx, ctx: Ctx, line: OrderedLine, orderId: string, units: number): Promise<void> {
  const { id, quantity, orderId: _was, ...same } = line;
  const { createdAt, arrivedMarkedById, ...alike } = same;
  const other = await tx.purchaseOrderLine.findFirst({ where: { ...alike, orderId, id: { not: id } }, select: { id: true } });
  const whole = units === quantity;
  if (whole && !other) {
    await tx.purchaseOrderLine.update({ where: { id }, data: { orderId } });
    return;
  }
  const to = other?.id ?? newId('pol');
  if (other) await tx.purchaseOrderLine.update({ where: { id: to }, data: { quantity: { increment: units } } });
  else await tx.purchaseOrderLine.create({ data: { ...same, id: to, orderId, quantity: units } });
  if (line.arrivedPlace === 'WAREHOUSE') {
    const document = (await tx.purchaseOrder.findUniqueOrThrow({ where: { id: line.purchaseOrderId }, select: { poNumber: true } })).poNumber;
    const row = { equipmentId: line.equipmentId, warehouseId: line.arrivedWarehouseId!, reason: 'PASSED', document } as const;
    await book(tx, ctx, [
      { ...row, quantity: -units, purchaseOrderLineId: id },
      { ...row, quantity: units, purchaseOrderLineId: to },
    ]);
  }
  if (whole) await tx.purchaseOrderLine.delete({ where: { id } });
  else await tx.purchaseOrderLine.update({ where: { id }, data: { quantity: quantity - units } });
}

/** The one that is exactly as many as are wanted before the others: nothing has to be split then. */
const exactFirst = <T extends { quantity: number }>(rows: readonly T[], units: number): T[] => [...rows].sort((a, b) => Number(b.quantity === units) - Number(a.quantity === units));

/**
 * Gives units that one job has at a place to another. What is kept for it of the goods for stock
 * only changes hands. What was ordered for the job itself goes with its line of the purchase order,
 * and its price with it. Goods that are brought over from another warehouse have no price of their
 * own: where only some of them go, they are for stock from now on, and kept for both jobs.
 * `locked`: the purchase orders locked before.
 */
async function give(tx: Tx, ctx: Ctx, place: SharePlace, from: JobShare, to: JobShare, units: number, locked: ReadonlySet<string>): Promise<void> {
  const at = { kind: place.kind, id: place.id };
  const kept = Math.min(units, place.kept);
  if (kept > 0) await changeKept(tx, ctx, [{ ...at, lineId: from.lineId, quantity: -kept }, { ...at, lineId: to.lineId, quantity: kept }]);
  let rest = units - kept;
  const own = { orderId: from.orderId, equipmentId: from.equipmentId };
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
  const ordered = rest > 0 && place.kind !== 'TRANSFER' ? await tx.purchaseOrderLine.findMany({ where: { ...own, ...(place.kind === 'ORDER' ? { id: place.id, arrivedOn: null } : { arrivedPlace: 'WAREHOUSE', arrivedWarehouseId: place.id }) }, orderBy }) : [];
  for (const line of exactFirst(ordered, rest)) {
    if (rest <= 0) break;
    if (!locked.has(line.purchaseOrderId)) throw new ConflictError('Something changed on the purchase orders of these jobs. Try again.');
    const n = Math.min(rest, line.quantity);
    await giveLine(tx, ctx, line, to.orderId, n);
    rest -= n;
  }
  const moved = rest > 0 && place.kind !== 'ORDER' ? await tx.stockTransfer.findMany({ where: { ...own, ...(place.kind === 'TRANSFER' ? { id: place.id, arrivedOn: null } : { toWarehouseId: place.id, arrivedOn: { not: null } }) }, orderBy }) : [];
  for (const t of exactFirst(moved, rest)) {
    if (rest <= 0) break;
    const n = Math.min(rest, t.quantity);
    await tx.stockTransfer.update({ where: { id: t.id }, data: { orderId: n === t.quantity ? to.orderId : null } });
    if (n < t.quantity) await changeKept(tx, ctx, [{ ...at, lineId: from.lineId, quantity: t.quantity - n }, { ...at, lineId: to.lineId, quantity: n }]);
    rest -= n;
  }
  if (rest > 0) throw new ConflictError('Something changed on this page. Look at it again.');
}

export interface PassGoodsInput {
  equipmentId: string;
  /** The job that has them, and the place, as `sourceKey` has it. */
  from: string;
  source: string;
  /** The job that gets them. */
  to: string;
  count: number;
}

/**
 * Operations passes units that one job has to another: as many as the other misses, and beyond that
 * as many as it waits for, which the first then gets in exchange, what is expected last first. Both
 * jobs say so on their timelines. What the first misses from then on is kept for it from free stock
 * where there is any, and is to be ordered otherwise.
 */
export async function passGoods(ctx: Ctx, input: PassGoodsInput): Promise<void> {
  requireOps(ctx);
  const source = sourceOf(input.source);
  const errors = new FieldErrors();
  if (!source || !input.from) errors.add('source', 'Choose which ones.');
  if (!input.to) errors.add('to', 'Choose the job they go to.');
  else if (input.to === input.from) errors.add('to', 'They are this job’s already. Choose another one.');
  if (!Number.isInteger(input.count) || input.count < 1) errors.add('count', 'Enter how many, as a whole number from 1.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const jobIds = [input.from, input.to];
    // A line of a purchase order may change hands or become two: those orders are locked before the jobs.
    const orders = await tx.purchaseOrderLine.findMany({ where: { orderId: { in: jobIds }, equipmentId: input.equipmentId }, select: { purchaseOrderId: true }, distinct: ['purchaseOrderId'] });
    const locked = new Set(orders.map((l) => l.purchaseOrderId).sort());
    for (const id of locked) await lockPurchaseOrder(tx, id);
    await lockJobs(tx, jobIds);
    await lockItems(tx, [input.equipmentId]);
    const shares = await jobShares(tx, [input.equipmentId], jobIds);
    const from = shares.find((s) => s.orderId === input.from);
    const place = from?.places.find((p) => sourceKey(p) === sourceKey(source!));
    if (!from || !place) throw new ConflictError('These are not there for this job any more. Look at the page again.');
    if (place.toSite) throw new ConflictError(`These go straight to the customer of ${from.orderNo}. Change where they go first.`);
    const to = shares.find((s) => s.orderId === input.to);
    if (!to?.takes) throw new ValidationError('Please correct the highlighted fields.', { to: 'Choose a job that is being arranged, with a checked list that has this on it.' });
    const most = mostOf(from, place, to);
    if (input.count > most) throw new ValidationError('Please correct the highlighted fields.', { count: most <= 0 ? `${to.orderNo} waits for none of these.` : `${to.orderNo} can have ${most} of these at most.` });
    const before = await supplyStates(tx, jobIds);

    await give(tx, ctx, place, from, to, input.count, locked);
    const passed = [{ place: placeWords(place), quantity: input.count }];
    const exchanged: typeof passed = [];
    let owed = input.count - to.missing;
    for (const p of toGiveBack(to, place)) {
      if (owed <= 0) break;
      const n = Math.min(owed, p.units);
      await give(tx, ctx, p, to, from, n, locked);
      exchanged.push({ place: placeWords(p), quantity: n });
      owed -= n;
    }

    const supplies = await jobSupplies(tx, jobIds);
    const say = (words: string, list: typeof passed) => list.map((g) => `${words}, ${g.place}: ${times(g.quantity, from.equipment)}`);
    const goods = (orderId: string) => `Goods: ${supplyDetail(supplies.get(orderId)!.supply)}`;
    await noteOnJobs(
      tx,
      ctx,
      [
        { orderId: from.orderId, summary: `Goods passed on to ${to.orderNo}`, body: [...say(`Passed on to ${to.orderNo}`, passed), ...say(`Had from ${to.orderNo} in exchange`, exchanged), goods(from.orderId)].join('\n'), cameIn: false },
        { orderId: to.orderId, summary: `Goods had from ${from.orderNo}`, body: [...say(`Had from ${from.orderNo}`, passed), ...say(`Passed on to ${from.orderNo} in exchange`, exchanged), goods(to.orderId)].join('\n'), cameIn: place.kind === 'SHELF' },
      ],
      before,
    );
    const facts = { equipment: from.equipment, from: from.orderNo, to: to.orderNo, passed, exchanged };
    await audit(tx, ctx, { action: 'ops.goods_passed', entityType: 'OpsJob', entityId: from.orderId, orderId: from.orderId, customerId: from.customerId, summary: `${from.orderNo}: passed on to ${to.orderNo}: ${times(input.count, from.equipment)}`, after: facts });
    await audit(tx, ctx, { action: 'ops.goods_passed', entityType: 'OpsJob', entityId: to.orderId, orderId: to.orderId, customerId: to.customerId, summary: `${to.orderNo}: had from ${from.orderNo}: ${times(input.count, from.equipment)}`, after: facts });
  });
  await keepStockForJobs(ctx, [input.equipmentId]);
}
