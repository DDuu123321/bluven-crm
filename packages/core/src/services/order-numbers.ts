// The numbers of the orders. An order gets its number when the lead comes in: the state, and the
// next number of that state (WA-0043). While the order is with sales the number follows the state
// of the address; finance can give an order any other number, and say with which number a state
// goes on. Whatever numbers an order had before are kept, so that it is still found by them.
import { Prisma, type DbOrTx, type Tx } from '@bluven/db';
import { nowOf, requireUser, inTx, type Ctx } from '../context';
import {
  MAX_ORDER_COUNT,
  OLD_ORDER_NO,
  ORDER_NO_PREFIXES,
  can,
  formatOrderNo,
  fullName,
  orderNoPrefixFor,
  parseOrderNo,
  prefixOfOrderNo,
  type OrderNoPrefix,
} from '../domain';
import { FieldErrors, ForbiddenError } from '../errors';
import { addActivity } from './activity';
import { audit } from './audit';
import { loadOrderState, lockOrder, type OrderState } from './orders';

const counterOf = (prefix: OrderNoPrefix): string => `orderNo:${prefix}`;

/** The first number after `after` that no order of this state has or had. */
async function firstFree(db: DbOrTx, prefix: OrderNoPrefix, after: number): Promise<number> {
  const ours = `^${prefix}-[0-9]+$`;
  const rows = await db.$queryRaw<{ n: number }[]>(Prisma.sql`
    WITH taken AS (
      SELECT split_part("orderNo", '-', 2)::int AS n FROM "Order" WHERE "orderNo" ~ ${ours}
      UNION
      SELECT split_part("orderNo", '-', 2)::int FROM "FormerOrderNo" WHERE "orderNo" ~ ${ours}
    )
    SELECT s.n FROM generate_series(${after + 1}::int, ${after + 1}::int + (SELECT COUNT(*) FROM taken WHERE taken.n > ${after}::int)::int) AS s(n)
    WHERE NOT EXISTS (SELECT 1 FROM taken WHERE taken.n = s.n)
    ORDER BY s.n LIMIT 1`);
  return rows[0]!.n;
}

/** How far a state has counted. The row is held until the transaction ends, so that no two orders get one number. */
async function lockCounter(tx: Tx, prefix: OrderNoPrefix): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>(Prisma.sql`
    INSERT INTO "Counter" ("key", "value") VALUES (${counterOf(prefix)}, 0)
    ON CONFLICT ("key") DO UPDATE SET "value" = "Counter"."value"
    RETURNING "value"`);
  return rows[0]!.value;
}

/** Allocates the next number of a state. Numbers that an order has already, or had before, are left out. */
export async function nextOrderNo(tx: Tx, prefix: OrderNoPrefix): Promise<string> {
  const next = await firstFree(tx, prefix, await lockCounter(tx, prefix));
  await tx.counter.update({ where: { key: counterOf(prefix) }, data: { value: next } });
  return formatOrderNo(prefix, next);
}

/** Why an order has another number than before, for whoever reads it on the timeline. */
const WHY = {
  hand: 'Finance changed it.',
  state: 'The number goes with the state of the address.',
  form: 'The numbers of the old kind were replaced.',
} as const;

/** Gives the order another number and keeps the one it had. The caller holds the lock on the order. */
async function renumber(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id' | 'orderNo' | 'customerId'>, orderNo: string, why: keyof typeof WHY): Promise<void> {
  const until = nowOf(ctx);
  await tx.formerOrderNo.upsert({
    where: { orderId_orderNo: { orderId: order.id, orderNo: order.orderNo } },
    create: { orderId: order.id, orderNo: order.orderNo, until },
    update: { until },
  });
  // It goes back to one of its own earlier numbers: that one is not an earlier one any more.
  await tx.formerOrderNo.deleteMany({ where: { orderId: order.id, orderNo } });
  await tx.order.update({ where: { id: order.id }, data: { orderNo, orderNoByHand: why === 'hand' } });
  await addActivity(tx, ctx, {
    customerId: order.customerId,
    orderId: order.id,
    type: 'SYSTEM',
    summary: `Order number changed from ${order.orderNo} to ${orderNo}`,
    body: WHY[why],
    payload: { from: order.orderNo, to: orderNo },
  });
  await audit(tx, ctx, {
    action: 'order.number',
    entityType: 'Order',
    entityId: order.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${orderNo}: the order number was ${order.orderNo} before`,
    before: { orderNo: order.orderNo },
    after: { orderNo },
  });
}

/**
 * Lets the numbers of the orders at an address follow its state, when the state became known or was
 * corrected. That is for orders that are still with sales: after that the number stands on purchase
 * orders and invoices, and only finance changes it. A number finance has given stays in any case.
 * The caller holds the lock on the property. An order that somebody else is changing at this very
 * moment is left alone rather than waited for.
 */
export async function followTheState(tx: Tx, ctx: Ctx, propertyId: string): Promise<void> {
  const property = await tx.property.findUniqueOrThrow({ where: { id: propertyId }, select: { state: true, postcode: true } });
  const prefix = orderNoPrefixFor(property);
  const orders = await tx.$queryRaw<{ id: string; orderNo: string; customerId: string }[]>(Prisma.sql`
    SELECT "id", "orderNo", "customerId" FROM "Order"
    WHERE "propertyId" = ${propertyId} AND "firstPushedAt" IS NULL AND NOT "orderNoByHand"
    ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED`);
  for (const order of orders) {
    const has = prefixOfOrderNo(order.orderNo);
    if (has && has !== prefix) await renumber(tx, ctx, order, await nextOrderNo(tx, prefix), 'state');
  }
}

/** The order that has this number. Otherwise the one that had it last. */
export async function findByOrderNo(db: DbOrTx, orderNo: string): Promise<{ id: string } | null> {
  const has = await db.order.findUnique({ where: { orderNo }, select: { id: true } });
  if (has) return has;
  const had = await db.formerOrderNo.findFirst({ where: { orderNo }, orderBy: { until: 'desc' }, select: { orderId: true } });
  return had && { id: had.orderId };
}

/** Orders with one of these numbers, now or before. */
export const withOrderNo = (orderNos: string[]): Prisma.OrderWhereInput => ({ OR: [{ orderNo: { in: orderNos } }, { formerNos: { some: { orderNo: { in: orderNos } } } }] });

/** Orders whose number, now or before, contains what somebody typed. "WA43" is WA-0043 as well. */
export function likeOrderNo(typed: string): Prisma.OrderWhereInput {
  const no = parseOrderNo(typed);
  const contains = { contains: typed.trim(), mode: 'insensitive' as const };
  return { OR: [{ orderNo: contains }, { formerNos: { some: { orderNo: contains } } }, ...(no ? [{ orderNo: formatOrderNo(no.prefix, no.count) }] : [])] };
}

// ---------------------------------------------------------------------------
// What finance decides
// ---------------------------------------------------------------------------

function requireFinance(ctx: Ctx): void {
  if (!can(requireUser(ctx), 'finance.numbers')) throw new ForbiddenError();
}

/** How far one state has counted. */
export interface StateCount {
  prefix: OrderNoPrefix;
  /** The number the next order of this state gets. */
  next: number;
  /** The highest number an order of this state has. Null: there is none yet. */
  highest: number | null;
}

/** With which number each state goes on, and how far it has got. */
export async function listStateCounts(ctx: Ctx): Promise<StateCount[]> {
  requireFinance(ctx);
  const [counters, highest] = [
    new Map((await ctx.db.counter.findMany({ where: { key: { in: ORDER_NO_PREFIXES.map(counterOf) } } })).map((c) => [c.key, c.value])),
    new Map(
      (
        await ctx.db.$queryRaw<{ prefix: string; n: number }[]>(Prisma.sql`
          SELECT split_part("orderNo", '-', 1) AS "prefix", MAX(split_part("orderNo", '-', 2)::int) AS "n"
          FROM "Order" WHERE "orderNo" ~ ${`^(${ORDER_NO_PREFIXES.join('|')})-[0-9]+$`} GROUP BY 1`)
      ).map((row) => [row.prefix, row.n]),
    ),
  ];
  const counts: StateCount[] = [];
  for (const prefix of ORDER_NO_PREFIXES) counts.push({ prefix, next: await firstFree(ctx.db, prefix, counters.get(counterOf(prefix)) ?? 0), highest: highest.get(prefix) ?? null });
  return counts;
}

/**
 * Says with which number each state goes on, so that the orders in the CRM follow those the company
 * has numbered elsewhere. A state that is not named stays as it is. Numbers that are taken are left
 * out, so a number below them only fills what is free.
 */
export async function setNextOrderNos(ctx: Ctx, next: Partial<Record<OrderNoPrefix, string>>): Promise<void> {
  requireFinance(ctx);
  const errors = new FieldErrors();
  const wanted = ORDER_NO_PREFIXES.flatMap((prefix) => {
    const typed = next[prefix]?.trim();
    if (typed === undefined) return [];
    // The whole number is understood as well: "WA-0044".
    const count = parseOrderNo(/^\d/.test(typed) ? `${prefix}-${typed}` : typed);
    if (count?.prefix === prefix) return [{ prefix, count: count.count }];
    errors.add(`next.${prefix}`, `Enter a number from 1 to ${MAX_ORDER_COUNT}.`);
    return [];
  });
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    for (const { prefix, count } of wanted) {
      const stands = await firstFree(tx, prefix, await lockCounter(tx, prefix));
      const goesOn = await firstFree(tx, prefix, count - 1);
      // Also when a lead has taken the number that stood in the field in the meantime.
      if (goesOn === stands) continue;
      await tx.counter.update({ where: { key: counterOf(prefix) }, data: { value: goesOn - 1 } });
      before[prefix] = formatOrderNo(prefix, stands);
      after[prefix] = formatOrderNo(prefix, goesOn);
    }
    if (Object.keys(after).length === 0) return;
    await audit(tx, ctx, { action: 'order.next_numbers', entityType: 'Setting', entityId: 'orderNo', summary: `Order numbers go on with ${Object.values(after).join(', ')}`, before, after });
  });
}

/**
 * Gives an order the number finance wants it to have. What it had before is kept, and typing one of
 * those again puts it back. A number another order has is refused.
 */
export async function setOrderNo(ctx: Ctx, input: { orderId: string; orderNo: string }): Promise<{ orderNo: string }> {
  requireFinance(ctx);
  const errors = new FieldErrors();
  return inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = (await loadOrderState(tx, input.orderId))!;
    const typed = input.orderNo.trim().toUpperCase();
    const own = await tx.formerOrderNo.findUnique({ where: { orderId_orderNo: { orderId: order.id, orderNo: typed } }, select: { orderNo: true } });
    const no = parseOrderNo(typed);
    if (!own && !no) errors.add('orderNo', 'Enter the state and the number, like WA-0043.');
    errors.throwIfAny();
    const wanted = no ? formatOrderNo(no.prefix, no.count) : typed;
    if (wanted === order.orderNo) return { orderNo: wanted };
    // Nobody gets this number from the counter while it is looked up.
    if (no) await lockCounter(tx, no.prefix);
    const other = await tx.order.findUnique({ where: { orderNo: wanted }, select: { customer: { select: { firstName: true, lastName: true } } } });
    if (other) errors.add('orderNo', `The order of ${fullName(other.customer)} has the number ${wanted} already.`);
    errors.throwIfAny();
    await renumber(tx, ctx, order, wanted, 'hand');
    return { orderNo: wanted };
  });
}

/** How many orders still have a number from before the numbers began with the state. */
export async function countOldOrderNos(ctx: Ctx): Promise<number> {
  requireFinance(ctx);
  return ctx.db.order.count({ where: { orderNo: { startsWith: OLD_ORDER_NO } } });
}

/**
 * Gives every order with a number from before the next number of its state, the oldest first. Each
 * is changed by itself, so an interruption leaves whole orders, and doing it again goes on with the rest.
 */
export async function renumberOldOrders(ctx: Ctx): Promise<number> {
  requireFinance(ctx);
  const old = await ctx.db.order.findMany({ where: { orderNo: { startsWith: OLD_ORDER_NO } }, orderBy: [{ createdAt: 'asc' }, { orderNo: 'asc' }], select: { id: true } });
  let changed = 0;
  for (const { id } of old) {
    changed += await inTx(ctx.db, async (tx) => {
      await lockOrder(tx, id);
      const order = await tx.order.findUniqueOrThrow({ where: { id }, select: { id: true, orderNo: true, customerId: true, property: { select: { state: true, postcode: true } } } });
      if (!order.orderNo.startsWith(OLD_ORDER_NO)) return 0;
      await renumber(tx, ctx, order, await nextOrderNo(tx, orderNoPrefixFor(order.property)), 'form');
      return 1;
    });
  }
  return changed;
}
