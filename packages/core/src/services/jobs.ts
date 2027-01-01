// Background jobs run by the worker. Each is idempotent and safe to run as often as you like.
import { openConnection, type Db } from '@bluven/db';
import { inTx, nowOf, systemCtx, type Ctx } from '../context';
import { getConfig } from '../config';
import { evaluateIdle, idleDays, isAutoReturnStage, isIdleTrackedStage, isWorkingDay, localDateString, localDateTimeInput, ORDER_STAGES, todayDateOnly, zonedTimeToUtc } from '../domain';
import { newId } from '../ids';
import { audit } from './audit';
import { setOrderOwner } from './assignment';
import { salesStepsOf } from './followups';
import { managerIds, notifyUsers } from './notify';
import { lockOrder, loadOrderState, orderHref } from './orders';
import { processRetention, purgeDeletedDocuments } from './retention';
import { getSettings } from './settings';
import { resumeOrderInTx } from './sidestate';
import { ordersToFollowUp } from './status';

/**
 * Runs `fn` unless another worker instance already holds the job's lock, and returns null then.
 *
 * The lock is held by a connection of its own, opened for this run and closed after it. It is not
 * taken from the pool, so the pool is all there for the job's own queries however many jobs run
 * at once. And it is a lock of the connection, not of a transaction: it lasts for as long as the
 * job takes, with no time limit that could end it while the job is still going. A worker that
 * crashes loses its connections, and the database releases the lock with them.
 */
export async function withJobLock<T>(db: Db, lockKey: number, fn: () => Promise<T>): Promise<T | null> {
  const connection = await openConnection(db);
  // Should this connection drop, the lock goes with it. The job is not stopped for that: every
  // job is safe to run twice. Without a listener the error would take the whole worker down.
  connection.on('error', (e) => console.error(`[jobs] the connection holding job lock ${lockKey} was lost`, e.message));
  try {
    const taken = await connection.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1::bigint) AS locked', [lockKey]);
    if (!taken.rows[0]?.locked) return null;
    try {
      return await fn();
    } finally {
      // Free from this moment, not from whenever the database notices that the connection is gone.
      await connection.query('SELECT pg_advisory_unlock($1::bigint)', [lockKey]).catch(() => undefined);
    }
  } finally {
    await connection.end().catch(() => undefined);
  }
}

export interface IdleRunResult {
  ownerReminders: number;
  managerReminders: number;
  returnedToPool: number;
}

/**
 * Nobody loses an order to the pool without having been warned. If the reminders could not go
 * out in time (the worker was down, the thresholds were lowered), the warning is sent first and
 * the order is only taken back this long after it.
 */
const RETURN_GRACE_DAYS = 2;

/**
 * The idle rules: remind the salesperson, tell the managers, and take orders without a deposit
 * back into the pool (after 5, 8 and 10 days unless the settings say otherwise).
 */
export async function runIdleRules(base: Ctx | Db): Promise<IdleRunResult> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  const result: IdleRunResult = { ownerReminders: 0, managerReminders: 0, returnedToPool: 0 };
  await withJobLock(ctx.db, 760101, async () => {
    const thresholds = (await getSettings(ctx.db)).idle;
    const now = nowOf(ctx);
    const before = (days: number) => new Date(now.getTime() - days * 86_400_000);
    const graceMs = Math.min(RETURN_GRACE_DAYS, thresholds.returnToPoolDays - thresholds.remindOwnerDays) * 86_400_000;
    // Only orders something is due for. Orders that have had all their reminders and cannot be
    // returned (ones with a deposit) would otherwise fill the batch for ever and starve the rest.
    const candidates = await ctx.db.order.findMany({
      where: {
        ownerId: { not: null },
        sideState: 'NONE',
        stage: { in: ORDER_STAGES.filter(isIdleTrackedStage) },
        OR: [
          { idleLevel: { lt: 1 }, lastStaffActivityAt: { lte: before(thresholds.remindOwnerDays) } },
          { idleLevel: { lt: 2 }, lastStaffActivityAt: { lte: before(thresholds.remindManagerDays) } },
          { stage: { in: ORDER_STAGES.filter(isAutoReturnStage) }, lastStaffActivityAt: { lte: before(thresholds.returnToPoolDays) } },
        ],
      },
      select: { id: true },
      orderBy: { lastStaffActivityAt: 'asc' },
      take: 500,
    });

    for (const { id } of candidates) {
      await inTx(ctx.db, async (tx) => {
        await lockOrder(tx, id);
        const order = await tx.order.findUniqueOrThrow({
          where: { id },
          select: {
            id: true,
            orderNo: true,
            customerId: true,
            ownerId: true,
            stage: true,
            sideState: true,
            lastStaffActivityAt: true,
            idleLevel: true,
            owner: { select: { name: true } },
            deposits: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, select: { id: true }, take: 1 },
          },
        });
        let action = evaluateIdle(order, now, thresholds);
        if (action === 'NONE') return;
        const days = Math.floor(idleDays(order.lastStaffActivityAt, now));
        // Where the customer is followed up, quiet days are part of the plan until the next contact is due.
        const followUp = (await salesStepsOf(tx, [order], now)).get(id)?.followUp ?? null;
        if (action === 'REMIND_OWNER' && followUp && !followUp.due) return;

        let lastWarning = false;
        if (action === 'RETURN_TO_POOL') {
          // An order the customer has already paid towards is nobody's to hand around: it stays
          // with its salesperson and the managers are told instead.
          const paidTowards = order.deposits.length > 0;
          const warned = paidTowards ? null : await tx.auditLog.findFirst({ where: { orderId: id, action: 'order.idle_reminder', at: { gte: order.lastStaffActivityAt } }, orderBy: { at: 'asc' }, select: { at: true } });
          if (!paidTowards && warned && now.getTime() - warned.at.getTime() >= graceMs) {
            await setOrderOwner(tx, ctx, id, null, { kind: 'idle', days });
            result.returnedToPool++;
            return;
          }
          if (order.idleLevel >= 2) return; // warned, waiting out the grace period (or paid towards)
          action = 'REMIND_MANAGER';
          lastWarning = !paidTowards;
        }

        if (order.idleLevel < 1) {
          await notifyUsers(tx, ctx, [order.ownerId], {
            type: 'order.idle_owner',
            title: `${order.orderNo} has had no activity for ${days} days`,
            body: lastWarning
              ? `It will go back to the unassigned pool in ${Math.round(graceMs / 86_400_000)} days unless something is recorded on it. Your manager has been told as well.`
              : action === 'REMIND_OWNER'
                ? `Your manager will be told at ${thresholds.remindManagerDays} days.`
                : 'Your manager has been told as well.',
            href: orderHref(id),
            orderId: id,
          });
          // Also as a task, so it stays in view after the notification has been read. It closes
          // itself as soon as anything is recorded on the order. A follow-up that is due stays in
          // view by itself.
          if (!followUp && !(await tx.task.findFirst({ where: { orderId: id, kind: 'IDLE', status: 'OPEN' }, select: { id: true } }))) {
            await tx.task.create({
              data: { id: newId('tsk'), orderId: id, assigneeId: order.ownerId, title: `No activity for ${days} days: follow up with the customer, or record what happened`, dueAt: now, kind: 'IDLE', remindedAt: now, createdAt: now },
            });
          }
          result.ownerReminders++;
        }
        if (action === 'REMIND_MANAGER') {
          await notifyUsers(tx, ctx, await managerIds(tx), {
            type: 'order.idle_manager',
            title: `${order.orderNo} has been idle for ${days} days (${order.owner?.name ?? 'unassigned'})`,
            href: orderHref(id),
            orderId: id,
          });
          result.managerReminders++;
        }
        const level = action === 'REMIND_MANAGER' ? 2 : 1;
        await tx.order.update({ where: { id }, data: { idleLevel: level } });
        await audit(tx, ctx, {
          action: 'order.idle_reminder',
          entityType: 'Order',
          entityId: id,
          orderId: id,
          customerId: order.customerId,
          summary: `${order.orderNo}: idle for ${days} days, reminded ${level === 2 ? 'managers' : 'the salesperson'}`,
          meta: { days, level, thresholds },
        });
      });
    }
    return true;
  });
  return result;
}

/** Takes orders off hold on their follow-up date, with a task and a reminder for the salesperson. */
export async function runHoldExpiry(base: Ctx | Db): Promise<{ resumed: number }> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  let resumed = 0;
  await withJobLock(ctx.db, 760102, async () => {
    const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
    const due = await ctx.db.order.findMany({ where: { sideState: 'ON_HOLD', onHoldUntil: { lte: today } }, select: { id: true }, take: 500 });
    for (const { id } of due) {
      await inTx(ctx.db, async (tx) => {
        await lockOrder(tx, id);
        const order = await loadOrderState(tx, id);
        if (!order || order.sideState !== 'ON_HOLD') return;
        await resumeOrderInTx(tx, ctx, order, true);
        resumed++;
      });
    }
    return true;
  });
  return { resumed };
}

/** Reminds assignees of tasks that have come due. Each task is reminded once per due date. */
export async function runTaskReminders(base: Ctx | Db): Promise<{ reminded: number }> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  let reminded = 0;
  await withJobLock(ctx.db, 760103, async () => {
    const now = nowOf(ctx);
    const due = await ctx.db.task.findMany({
      where: { status: 'OPEN', remindedAt: null, dueAt: { lte: now }, assigneeId: { not: null } },
      include: { order: { select: { id: true, orderNo: true } } },
      orderBy: { dueAt: 'asc' },
      take: 500,
    });
    for (const task of due) {
      await inTx(ctx.db, async (tx) => {
        const claimed = await tx.task.updateMany({ where: { id: task.id, status: 'OPEN', remindedAt: null }, data: { remindedAt: now } });
        if (claimed.count === 0) return;
        await notifyUsers(tx, ctx, [task.assigneeId], {
          type: 'task.due',
          title: `Reminder: ${task.title}`,
          body: task.order.orderNo,
          href: orderHref(task.order.id),
          orderId: task.order.id,
        });
        reminded++;
      });
    }
    return true;
  });
  return { reminded };
}

/**
 * The hours of the business day in which its follow-ups are announced. What becomes due later, such
 * as a lead that was opened or a letter that came in, is no news to anybody by then.
 */
const FOLLOW_UPS_FROM = 8;
const FOLLOW_UPS_UNTIL = 10;

/**
 * Tells each salesperson in the morning how many of their customers are to be followed up today:
 * one notification for all of them, in the CRM only, on working days. The workbench and the list
 * of orders say which they are, and follow every change during the day.
 */
export async function runFollowUpReminders(base: Ctx | Db): Promise<{ reminded: number }> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  let reminded = 0;
  await withJobLock(ctx.db, 760107, async () => {
    const now = nowOf(ctx);
    const timeZone = getConfig().timeZone;
    const day = localDateString(now, timeZone);
    const hour = Number(localDateTimeInput(now, timeZone).slice(11, 13));
    if (!isWorkingDay(todayDateOnly(now, timeZone)) || hour < FOLLOW_UPS_FROM || hour >= FOLLOW_UPS_UNTIL) return true;
    const [told, people] = [
      await ctx.db.notification.findMany({ where: { type: 'followup.due', createdAt: { gte: zonedTimeToUtc(day, timeZone)! } }, select: { userId: true }, distinct: ['userId'] }),
      await ctx.db.user.findMany({ where: { isActive: true, roles: { hasSome: ['SALES', 'MANAGER'] } }, select: { id: true } }),
    ];
    const done = new Set(told.map((n) => n.userId));
    const toTell = people.map((p) => p.id).filter((id) => !done.has(id));
    if (toTell.length === 0) return true;
    const due = await ordersToFollowUp(ctx.db, { ownerId: { in: toTell } }, now);
    for (const userId of toTell) {
      const theirs = due.filter((o) => o.ownerId === userId);
      if (theirs.length === 0) continue;
      await notifyUsers(ctx.db, ctx, [userId], {
        type: 'followup.due',
        title: theirs.length === 1 ? '1 order to follow up today' : `${theirs.length} orders to follow up today`,
        body: theirs.slice(0, 10).map((o) => o.orderNo).join(', '),
        href: '/orders?due=1',
        inAppOnly: true,
      });
      reminded++;
    }
    return true;
  });
  return { reminded };
}

export interface RetentionRunResult {
  /** Orders whose salesperson and managers were told that a retention period is about to end. */
  reminders: number;
  /** Orders the managers were reminded about again, a week or more after the last time. */
  repeatReminders: number;
  /** Documents deleted because nobody decided and automatic deletion is switched on. */
  deleted: number;
  /** Deleted documents whose record was closed, and how many files actually left storage. */
  purged: number;
  filesRemoved: number;
}

/**
 * Document retention, start to finish: the reminder before a period ends, the weekly reminder to
 * managers when nobody decides, automatic deletion when an admin has switched it on, and the
 * removal of files 30 days after their documents were deleted. Hourly is plenty.
 */
export async function runDocumentRetention(base: Ctx | Db): Promise<RetentionRunResult> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  const result: RetentionRunResult = { reminders: 0, repeatReminders: 0, deleted: 0, purged: 0, filesRemoved: 0 };
  await withJobLock(ctx.db, 760104, async () => {
    // The two halves do not depend on each other: trouble in one must not keep the other from running.
    const failures: unknown[] = [];
    await processRetention(ctx).then((r) => Object.assign(result, r), (e: unknown) => failures.push(e));
    await purgeDeletedDocuments(ctx).then((r) => Object.assign(result, r), (e: unknown) => failures.push(e));
    if (failures.length > 0) throw failures[0];
    return true;
  });
  return result;
}
