// Lost, on hold and cancelled: the side states that run alongside the main stages.
import { Prisma, type RefundStatus, type Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx } from '../context';
import { getConfig } from '../config';
import { can, canCancel, canHold, canMarkLost, canRestore, canResume, formatCents, formatDateOnly, hasRole, isFollowUpStep, isManager, isOrderStaff, isWithOperations, orderViewFor, todayDateOnly } from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { beginFollowUpsAgain } from './followups';
import { itemsOfJob, releaseStockOfCancelledJob, stepRecord, type StepRecord } from './joblist';
import { itemsToReclaim, lockForReopening, reclaimGoods } from './reopen';
import { HELD_BY_CANCELLATION, afterNoticeDelay, requeueNotices } from './notices';
import { financeHref } from './invoices';
import { managerIds, notifyFinance, notifyRoles, notifyUsers } from './notify';
import { accessFacts, lockOrder, lockOrderForStaff, loadOrderState, orderHref, syncOrderStage, touchStaffActivity, type OrderState } from './orders';
import { keepStockForJobs } from './stockkeep';
import { keepInstallVisit } from './visits';

function ensure(check: { ok: true } | { ok: false; reason: string }): void {
  if (!check.ok) throw new ConflictError(check.reason);
}

/** Closes the tasks that are open on an order. Returns which, for a step that may be taken back. */
async function cancelOpenTasks(tx: Tx, orderId: string): Promise<string[]> {
  const open = await tx.task.findMany({ where: { orderId, status: 'OPEN' }, select: { id: true } });
  await tx.task.updateMany({ where: { orderId, status: 'OPEN' }, data: { status: 'CANCELLED' } });
  return open.map((t) => t.id);
}

export async function markLost(ctx: Ctx, input: { orderId: string; reasonId: string; note?: string }): Promise<void> {
  const note = (input.note ?? '').trim().slice(0, 2000);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    ensure(canMarkLost(order));
    const reason = await tx.lostReason.findUnique({ where: { id: input.reasonId } });
    if (!reason || !reason.isActive) throw new ValidationError('Choose why the order was lost.', { reasonId: 'Choose a reason.' });
    const now = nowOf(ctx);
    await tx.order.update({
      where: { id: order.id },
      data: { sideState: 'LOST', lostReasonId: reason.id, lostNote: note, lostAt: now, onHoldUntil: null },
    });
    await cancelOpenTasks(tx, order.id);
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'SYSTEM', summary: `Marked as lost: ${reason.label}`, body: note });
    await touchStaffActivity(tx, ctx, order);
    await audit(tx, ctx, {
      action: 'order.lost',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo} marked as lost: ${reason.label}`,
      before: { sideState: order.sideState },
      after: { sideState: 'LOST', lostReason: reason.key, lostNote: note },
    });
  });
}

/**
 * Brings a lost order back to life in the stage it was in: it was marked by mistake, or the
 * customer comes back. Its salesperson can, and a manager.
 */
export async function restoreLost(ctx: Ctx, input: { orderId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    ensure(canRestore(order));
    const now = nowOf(ctx);
    const { lostAt } = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { lostAt: true } });
    await tx.order.update({
      where: { id: order.id },
      data: { sideState: 'NONE', lostReasonId: null, lostNote: '', lostAt: null, lastStaffActivityAt: now, idleLevel: 0 },
    });
    const summary = 'Restored from lost';
    if (!(await beginFollowUpsAgain(tx, ctx, order, lostAt, summary))) await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'SYSTEM', summary });
    await audit(tx, ctx, {
      action: 'order.restore',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo} restored from lost`,
      before: { sideState: 'LOST' },
      after: { sideState: 'NONE' },
    });
    await notifyUsers(tx, ctx, [order.ownerId], {
      type: 'order.restored',
      title: `${order.orderNo} has been restored`,
      href: orderHref(order.id),
      orderId: order.id,
    });
  });
}

export async function holdOrder(ctx: Ctx, input: { orderId: string; until: Date | null; note?: string }): Promise<void> {
  const errors = new FieldErrors();
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  if (!input.until) errors.add('until', 'Choose the date to follow up.');
  else if (input.until.getTime() <= today.getTime()) errors.add('until', 'Choose a date after today.');
  else if (input.until.getTime() > today.getTime() + 730 * 86_400_000) errors.add('until', 'Choose a date within the next two years.');
  errors.throwIfAny();
  const note = (input.note ?? '').trim().slice(0, 2000);

  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    ensure(canHold(order));
    await tx.order.update({ where: { id: order.id }, data: { sideState: 'ON_HOLD', onHoldUntil: input.until, onHoldNote: note } });
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'SYSTEM',
      summary: `Put on hold until ${formatDateOnly(input.until)}`,
      body: note,
    });
    await touchStaffActivity(tx, ctx, order);
    await audit(tx, ctx, {
      action: 'order.hold',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo} put on hold until ${formatDateOnly(input.until)}`,
      before: { sideState: order.sideState },
      after: { sideState: 'ON_HOLD', onHoldUntil: input.until, onHoldNote: note },
    });
  });
}

/**
 * Takes an order off hold inside the caller's transaction. Used by the manual "Resume" action
 * and by the worker when the follow-up date arrives.
 */
export async function resumeOrderInTx(tx: Tx, ctx: Ctx, order: OrderState, automatic: boolean): Promise<void> {
  ensure(canResume(order));
  const now = nowOf(ctx);
  // The idle clock restarts from here.
  await tx.order.update({
    where: { id: order.id },
    data: { sideState: 'NONE', onHoldUntil: null, lastStaffActivityAt: now, idleLevel: 0 },
  });
  const held = await tx.auditLog.findFirst({ where: { orderId: order.id, action: 'order.hold' }, orderBy: { at: 'desc' }, select: { at: true } });
  const summary = automatic ? 'Hold ended: the follow-up date has arrived' : 'Taken off hold';
  if (!(await beginFollowUpsAgain(tx, ctx, order, held?.at ?? null, summary))) await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'SYSTEM', summary });
  await audit(tx, ctx, {
    action: 'order.resume',
    entityType: 'Order',
    entityId: order.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo} taken off hold${automatic ? ' automatically' : ''}`,
    before: { sideState: 'ON_HOLD' },
    after: { sideState: 'NONE' },
  });
  if (automatic) {
    // Where the customer is followed up, the next contact is due by itself and needs no task that says so.
    if (!isFollowUpStep(order.stage)) {
      await tx.task.create({
        data: {
          id: newId('tsk'),
          orderId: order.id,
          assigneeId: order.ownerId,
          title: 'Follow up: the hold period has ended',
          dueAt: now,
          kind: 'HOLD_ENDED',
          remindedAt: now, // the notification below is the reminder
          createdAt: now,
        },
      });
    }
    const recipients = order.ownerId ? [order.ownerId] : await managerIds(tx);
    await notifyUsers(tx, ctx, recipients, {
      type: 'order.hold_ended',
      title: `${order.orderNo} is off hold: time to follow up`,
      href: orderHref(order.id),
      orderId: order.id,
    });
  }
}

export async function resumeOrder(ctx: Ctx, input: { orderId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    await resumeOrderInTx(tx, ctx, order, false);
  });
}

const REFUND_STATUSES: RefundStatus[] = ['NOT_REQUIRED', 'PENDING', 'REFUNDED'];
export const REFUND_LABEL: Record<RefundStatus, string> = {
  NOT_REQUIRED: 'No refund needed',
  PENDING: 'Refund to be paid',
  REFUNDED: 'Refunded',
};

/**
 * Who may cancel, and take a cancellation back: the salesperson or a manager while the order is
 * still theirs; once operations has accepted it, operations or a manager.
 */
async function lockOrderForCancel(tx: Tx, ctx: Ctx, orderId: string): Promise<OrderState> {
  await lockOrder(tx, orderId);
  const order = await loadOrderState(tx, orderId);
  if (!order) throw new NotFoundError('Order not found.');
  if (ctx.actor.kind !== 'user') return order;
  if (!orderViewFor(ctx.actor, accessFacts(order))) throw new NotFoundError('Order not found.');
  if (isWithOperations(order.stage)) {
    if (!isManager(ctx.actor) && !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Operations has accepted this order. Only operations or a manager can do this now.');
  } else if (!isOrderStaff(ctx.actor, order)) {
    throw new ForbiddenError('Only the salesperson for this order or a manager can do this.');
  }
  return order;
}

export async function cancelOrder(ctx: Ctx, input: { orderId: string; note: string; refundStatus: string }): Promise<void> {
  const errors = new FieldErrors();
  const note = input.note.trim().slice(0, 2000);
  if (!note) errors.add('note', 'Say why the order is being cancelled.');
  const refundStatus = REFUND_STATUSES.find((s) => s === input.refundStatus);
  if (!refundStatus) errors.add('refundStatus', 'Choose the refund status.');
  errors.throwIfAny();

  const freed = await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForCancel(tx, ctx, input.orderId);
    ensure(canCancel(order));
    const now = nowOf(ctx);
    const items = await itemsOfJob(tx, order.id);
    // If operations has it in their inbox, take it out.
    const pending = await tx.handoffPackage.findFirst({ where: { orderId: order.id, decision: 'PENDING' } });
    if (pending) {
      await tx.handoffPackage.update({ where: { id: pending.id }, data: { decision: 'WITHDRAWN', decidedAt: now, returnReason: 'Order cancelled by sales' } });
      await notifyRoles(tx, ctx, ['OPS'], {
        type: 'handoff.withdrawn',
        title: `${order.orderNo} was cancelled and withdrawn from your inbox`,
        body: note,
      });
    }
    // Nothing more goes to the customer by itself.
    const waiting = (await tx.customerNotice.findMany({ where: { orderId: order.id, status: 'PENDING' }, select: { id: true } })).map((n) => n.id);
    if (waiting.length > 0) await tx.customerNotice.updateMany({ where: { id: { in: waiting }, status: 'PENDING' }, data: { status: 'SKIPPED', nextAttemptAt: null, note: HELD_BY_CANCELLATION } });
    // Whatever stage it is in now: what operations took from stock or ordered for it is not for this
    // job any more. What goes to stock does so at the moment written as the cancellation.
    const { said: stock, released, transfers, stock: taken, coming } = await releaseStockOfCancelledJob(tx, ctx, order.id, now);
    const tasks = await cancelOpenTasks(tx, order.id);
    // What the step moved elsewhere is kept with it, for taking it back.
    const record: StepRecord = { step: 'CANCELLED', poLines: released, transfers, stock: taken, coming, tasks, handoffId: pending?.id ?? null, notices: waiting };
    await tx.order.update({
      where: { id: order.id },
      data: { sideState: 'CANCELLED', cancelledAt: now, cancelNote: note, refundStatus: refundStatus!, onHoldUntil: null, undo: record as unknown as Prisma.InputJsonValue },
    });
    await keepInstallVisit(tx, ctx, order.id);
    if (stock.length > 0) {
      await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Stock after the cancellation', body: stock.join('\n'), payload: { items: ['purchase'] }, opsSide: true });
    }
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'SYSTEM',
      summary: `Order cancelled (${REFUND_LABEL[refundStatus!].toLowerCase()})`,
      body: note,
    });
    await touchStaffActivity(tx, ctx, order);
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'order.cancel',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo} cancelled`,
      before: { sideState: order.sideState },
      after: { sideState: 'CANCELLED', cancelNote: note, refundStatus },
    });
    // Once operations has the order, its salesperson hears about the cancellation too, and so does operations.
    const afterAcceptance = isWithOperations(order.stage);
    await notifyUsers(tx, ctx, [...(await managerIds(tx)), ...(afterAcceptance ? [order.ownerId] : [])], {
      type: 'order.cancelled',
      title: `${order.orderNo} was cancelled after a deposit`,
      body: note,
      href: orderHref(order.id),
      orderId: order.id,
    });
    if (afterAcceptance || stock.length > 0) {
      await notifyRoles(tx, ctx, ['OPS'], {
        type: 'handoff.withdrawn',
        title: `${order.orderNo} was cancelled`,
        body: stock.length > 0 ? `${note}\n${stock.join('\n')}` : note,
        href: `/ops/orders/${order.id}`,
        orderId: order.id,
      });
    }
    if (refundStatus === 'PENDING') {
      await notifyRoles(tx, ctx, ['FINANCE'], {
        type: 'refund.pending',
        title: `Refund needed for ${order.orderNo}`,
        body: note,
        href: '/finance?tab=refunds',
        orderId: order.id,
      });
    }
    // What the cancellation leaves on finance's side, beyond a refund to pay: an invoice that still
    // stands, and a deposit that is on record while nobody is asked to pay it back.
    const invoice = await tx.invoice.findFirst({ where: { orderId: order.id, status: 'ISSUED' }, select: { number: true } });
    if (invoice) {
      await notifyFinance(tx, ctx, {
        type: 'payment.invoice_stands',
        title: `${order.orderNo} was cancelled and still has the invoice ${invoice.number}`,
        body: 'Void the invoice if nothing of it is owed.',
        href: financeHref(order.id),
        orderId: order.id,
      });
    }
    const deposit = await tx.deposit.findFirst({ where: { orderId: order.id, status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' } });
    if (deposit && refundStatus !== 'PENDING') {
      await notifyFinance(tx, ctx, {
        type: 'deposit.order_cancelled',
        title: `${order.orderNo} was cancelled with a deposit of ${formatCents(deposit.receivedAmountCents ?? deposit.amountCents, deposit.currency)} on record`,
        body: [refundStatus === 'REFUNDED' ? 'It was marked as refunded already.' : 'It was marked as needing no refund.', deposit.status === 'PENDING' ? 'Nobody had confirmed that the deposit arrived.' : '', note].filter(Boolean).join('\n'),
        href: `/finance/deposits/${deposit.id}`,
        orderId: order.id,
      });
    }
    return items;
  });
  // What the order held is free stock again: the jobs that wait for it get it.
  await keepStockForJobs(ctx, freed);
}

export interface CancellationUndone {
  /** How many e-mails to the customer that the cancellation held back go out after all. */
  notices: number;
}

/**
 * Takes a cancellation back: it was the wrong order, or the customer goes ahead after all. Whoever
 * could cancel it can. The order stands where it stood: the tasks the cancellation closed are open
 * again, it is back in operations' inbox if it was taken out of there, its goods come back to it
 * as far as they are still there, and the e-mails to the customer that were waiting to go out when
 * it was cancelled go after all, after the wait that follows a step. Not once the deposit is
 * marked as refunded: then the money has gone back, and finance sets that right first if it has not.
 */
export async function restoreCancelled(ctx: Ctx, input: { orderId: string }): Promise<CancellationUndone> {
  // Read before anything is locked, to know which jobs to lock with this one.
  const before = await ctx.db.order.findUnique({ where: { id: input.orderId }, select: { undo: true } });
  const letGo = stepRecord(before?.undo, 'CANCELLED');
  const items = await itemsToReclaim(ctx.db, input.orderId, letGo);
  const result = await inTx(ctx.db, async (tx) => {
    const locked = await lockForReopening(tx, input.orderId, items, letGo);
    const order = await lockOrderForCancel(tx, ctx, input.orderId);
    if (order.sideState !== 'CANCELLED') throw new ConflictError('This order is not cancelled.');
    const was = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { cancelledAt: true, cancelNote: true, refundStatus: true, undo: true, opsJob: { select: { orderId: true } } } });
    if (was.refundStatus === 'REFUNDED') throw new ConflictError('The deposit is marked as refunded. If it was not paid back, finance sets that right first.');
    const record = stepRecord(was.undo, 'CANCELLED');
    const now = nowOf(ctx);
    await tx.order.update({ where: { id: order.id }, data: { sideState: 'NONE', cancelledAt: null, cancelNote: '', refundStatus: 'NOT_REQUIRED', undo: Prisma.DbNull, lastStaffActivityAt: now, idleLevel: 0 } });
    await keepInstallVisit(tx, ctx, order.id);
    // Back in operations' inbox, if the cancellation took it out of there and nothing was pushed since.
    const withdrawn = record?.handoffId ? await tx.handoffPackage.findFirst({ where: { id: record.handoffId, orderId: order.id, decision: 'WITHDRAWN' }, select: { id: true, version: true } }) : null;
    const backInInbox = !!withdrawn && (await tx.handoffPackage.count({ where: { orderId: order.id, version: { gt: withdrawn.version } } })) === 0;
    if (withdrawn && backInInbox) await tx.handoffPackage.update({ where: { id: withdrawn.id }, data: { decision: 'PENDING', decidedById: null, decidedAt: null, returnReason: '' } });
    if (record && record.tasks.length > 0) await tx.task.updateMany({ where: { id: { in: record.tasks }, orderId: order.id, status: 'CANCELLED' }, data: { status: 'OPEN' } });
    // A cancellation books nothing off the shelves, so no count made in between is put wrong by taking it back.
    const stock = was.opsJob ? (await reclaimGoods(tx, ctx, order.id, record, locked, 'An order that held these goods was cancelled by mistake, and is open again.')).said : [];
    // What was on its way to the customer when the order was cancelled goes after all.
    const notices = await requeueNotices(tx, order.id, record?.notices ?? [], afterNoticeDelay(now));
    const told = [was.cancelNote ? `It had said: ${was.cancelNote}` : '', notices > 0 ? 'What was on its way to the customer when the order was cancelled goes out in a few minutes.' : ''];
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'SYSTEM', summary: 'Cancellation taken back: the order is open again', body: told.filter(Boolean).join('\n') });
    if (stock.length > 0) await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Stock after the order was opened again', body: stock.join('\n'), payload: { items: ['purchase'] }, opsSide: true });
    const stage = await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'order.uncancel',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: cancellation taken back`,
      before: { sideState: 'CANCELLED', cancelledAt: was.cancelledAt, cancelNote: was.cancelNote, refundStatus: was.refundStatus },
      after: { sideState: 'NONE', backInInbox, stock, notices },
    });
    await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], {
      type: 'order.uncancelled',
      title: `${order.orderNo} is open again: its cancellation was taken back`,
      href: orderHref(order.id),
      orderId: order.id,
    });
    if (backInInbox || isWithOperations(stage) || stock.length > 0) {
      await notifyRoles(tx, ctx, ['OPS'], {
        type: backInInbox ? 'handoff.pushed' : 'handoff.restored',
        title: backInInbox ? `${order.orderNo} is back in your inbox: its cancellation was taken back` : `${order.orderNo} is open again: its cancellation was taken back`,
        body: stock.join('\n'),
        href: `/ops/orders/${order.id}`,
        orderId: order.id,
      });
    }
    if (was.refundStatus === 'PENDING') {
      await notifyRoles(tx, ctx, ['FINANCE'], {
        type: 'refund.cancelled',
        title: `No refund for ${order.orderNo} after all`,
        body: 'The cancellation of the order was taken back.',
        href: '/finance?tab=refunds',
        orderId: order.id,
      });
    }
    return { notices };
  });
  // An order that is being arranged again is served like any other, and what it no longer claims goes to the others.
  await keepStockForJobs(ctx, items);
  return result;
}

/** Finance or a manager records how the refund of a cancelled order stands. */
export async function setRefundStatus(ctx: Ctx, input: { orderId: string; refundStatus: string }): Promise<void> {
  if (ctx.actor.kind === 'user' && !(hasRole(ctx.actor, 'FINANCE') || isManager(ctx.actor))) throw new ForbiddenError();
  const refundStatus = REFUND_STATUSES.find((s) => s === input.refundStatus);
  if (!refundStatus) throw new ValidationError('Choose the refund status.');
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await loadOrderState(tx, input.orderId);
    if (!order) throw new NotFoundError('Order not found.');
    if (order.sideState !== 'CANCELLED') throw new ConflictError('Only a cancelled order has a refund status.');
    const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { refundStatus: true } });
    if (current.refundStatus === refundStatus) return;
    await tx.order.update({ where: { id: order.id }, data: { refundStatus } });
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary: `Refund status: ${REFUND_LABEL[refundStatus]}` });
    await audit(tx, ctx, {
      action: 'order.refund_status',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo} refund status set to ${REFUND_LABEL[refundStatus]}`,
      before: { refundStatus: current.refundStatus },
      after: { refundStatus },
    });
    await notifyUsers(tx, ctx, [order.ownerId], {
      type: 'refund.updated',
      title: `${order.orderNo}: ${REFUND_LABEL[refundStatus]}`,
      href: orderHref(order.id),
      orderId: order.id,
    });
  });
}

/** Managers clear the "possible duplicate" flag once they have looked at it. */
export async function dismissDuplicateFlag(ctx: Ctx, input: { orderId: string }): Promise<void> {
  if (ctx.actor.kind === 'user' && !isManager(ctx.actor)) throw new ForbiddenError();
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: input.orderId }, select: { id: true, orderNo: true, customerId: true, possibleDuplicateOfId: true } });
    if (!order.possibleDuplicateOfId) return;
    await tx.order.update({ where: { id: order.id }, data: { duplicateDismissedAt: nowOf(ctx) } });
    await audit(tx, ctx, {
      action: 'order.duplicate_dismissed',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: possible-duplicate flag dismissed`,
      meta: { possibleDuplicateOfId: order.possibleDuplicateOfId },
    });
  });
}
