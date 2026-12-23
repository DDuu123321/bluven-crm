// What operations does with an order after accepting it: keeping the record of what has been
// arranged, telling the customer the dates, marking the job as done, and closing it when the
// final payment has arrived. The managers read all of it and change none of it; sales does not
// follow it.
import type { Db, DbOrTx, OpsJob, Prisma, Tx } from '@bluven/db';
import { inTx, nowOf, systemCtx, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import {
  CA_STATUSES,
  DELIVERY_MODES,
  NOTICE_KINDS,
  REBATE_METHODS,
  REBATE_METHOD_LABEL,
  STC_PLATFORMS,
  addWorkingDays,
  can,
  formatAddress,
  formatCents,
  formatDateOnly,
  fullName,
  isWithOperations,
  opsItems,
  opsTodo,
  rebateApplies,
  supplyLabel,
  supplyState,
  todayDateOnly,
  workingDaysBetween,
  type OpsItem,
  type OpsJobFacts,
  type OpsTodo,
  type OrderStage,
  type RebateMethod,
  type JobSupply,
  type SupplyState,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit, diff } from './audit';
import { createInstaller, type InstallerInput } from './installers';
import { withJobLock } from './jobs';
import { getOperationsSettings, listNotices, queueNotice, type NoticeView, type QueueOutcome } from './notices';
import { managerIds, notifyRoles, notifyUsers } from './notify';
import { lockOrder, loadOrderState, orderHref, readsOpsSide, requireOrderView, syncOrderStage, type OrderState } from './orders';
import { CERTIFICATE_DOC_TYPE, CURRENT_DOCUMENT } from './reference';
import { fixJobPrices } from './costs';
import { cleanupStaged, type StagedFile } from './documents';
import { invoiceState, settleInvoice } from './invoices';
import { settleStockAtJobDone } from './joblist';
import { jobSupplies, loadJobSupply, supplyOfJob, type JobSupplyView } from './supply';
import { completeSystemTasks } from './timeline';

function requireOps(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can do this.');
  return ctx.actor;
}

const NOT_IN_STAGE: Partial<Record<OrderStage, string>> = {
  PUSHED: 'Accept the order first.',
  RETURNED: 'This order is back with sales.',
  INSTALLED: 'The job is already marked as done.',
  COMPLETED: 'This job is closed.',
};

/** Locks an order operations has accepted and checks that it is in one of the given stages. */
export async function lockForOperations(tx: Tx, orderId: string, stages: OrderStage[]): Promise<OrderState> {
  await lockOrder(tx, orderId);
  const order = await loadOrderState(tx, orderId);
  if (!order || !order.firstPushedAt) throw new NotFoundError('Order not found.');
  if (order.sideState !== 'NONE') throw new ConflictError(`This order is ${order.sideState === 'CANCELLED' ? 'cancelled' : 'not active'}.`);
  if (!stages.includes(order.stage)) throw new ConflictError(NOT_IN_STAGE[order.stage] ?? 'This order is not with operations.');
  return order;
}

// ---------------------------------------------------------------------------
// The record of what has been arranged
// ---------------------------------------------------------------------------

export interface OpsJobInput {
  orderId: string;
  caStatus: string;
  caReference: string;
  /** Empty: not assigned yet. */
  stcPlatform: string;
  stcReference: string;
  /** An electrician from the list. Empty: nobody chosen yet. */
  installerId: string;
  installDate: Date | null;
  /** Empty: not arranged yet. */
  deliveryMode: string;
  deliveryEta: Date | null;
}

const JOB_FIELDS = ['caStatus', 'caReference', 'stcPlatform', 'stcReference', 'installerId', 'installDate', 'deliveryMode', 'deliveryEta'] as const;
type JobFields = Pick<OpsJob, (typeof JOB_FIELDS)[number]>;

/** The record with the name of the electrician on it, which is what the items are worded from. */
export const OPS_JOB_WITH_INSTALLER = { installer: { select: { name: true } } } satisfies Prisma.OpsJobInclude;
type JobRow = Prisma.OpsJobGetPayload<{ include: typeof OPS_JOB_WITH_INSTALLER }>;

/** What the equipment item is worded from: the job's list, or for a job from before there was one, what was noted then. */
interface SupplyFacts {
  supply: JobSupply | null;
  purchaseStatus: string;
}
const factsOf = (job: JobFields, installerName: string, installDateConfirmed: boolean, supply: SupplyFacts): OpsJobFacts => ({ ...job, installerName, installDateConfirmed, ...supply });
/**
 * What the list of items is worked out from, for a stored record. `supply` is what the job needs
 * with what is ordered and arrived; null for a job that does not follow its list of equipment.
 */
export const opsJobFacts = (job: JobRow, supply: JobSupply | null): OpsJobFacts =>
  factsOf(job, job.installer?.name ?? '', !!job.installDateConfirmedAt, { supply: job.supplyTracked ? (supply ?? { lines: 0, checkDue: job.listCheckDue, needs: [] }) : null, purchaseStatus: job.purchaseStatus });

/** The goods come first: until everything a job needs is here, no electrician is booked and no date is set. */
const waitsForGoods = (supply: JobSupply | null): boolean => supply !== null && supplyState(supply) !== 'ARRIVED';
const GOODS_FIRST = 'The goods for this job are not all here yet.';
/** And before the goods, the list: one that is still to be checked against the quote holds the job up, whatever has arrived. */
const LIST_FIRST = 'Check this job’s list against the quote first.';
const listFirst = (supply: JobSupply | null): boolean => !!supply && supplyState(supply) === 'TO_CHECK';
/** What holds a job that waits up: its list, or its goods. */
const waitReason = (supply: JobSupply | null): string => (listFirst(supply) ? LIST_FIRST : GOODS_FIRST);
/** The same for a field, with what to do then: book the electrician, or set the date. */
const waitField = (supply: JobSupply | null, then: string): string => (listFirst(supply) ? `${LIST_FIRST} ${then} once it is checked.` : `${GOODS_FIRST} ${then} once they are.`);

/**
 * Saves what operations has arranged for the job. The items stand side by side and saving
 * changes only what is different, with one order among them: the electrician and the
 * installation date wait until everything the job needs has arrived. A date that moves has to
 * be agreed with the customer again.
 */
export async function updateOpsJob(ctx: Ctx, input: OpsJobInput): Promise<void> {
  const actor = requireOps(ctx);
  const errors = new FieldErrors();
  const oneOf = <T extends string>(list: readonly T[], value: string): T | null => ((list as readonly string[]).includes(value) ? (value as T) : null);
  const caStatus = oneOf(CA_STATUSES, input.caStatus);
  if (!caStatus) errors.add('caStatus', 'Choose how the connection approval stands.');
  const stcPlatform = input.stcPlatform ? oneOf(STC_PLATFORMS, input.stcPlatform) : null;
  if (input.stcPlatform && !stcPlatform) errors.add('stcPlatform', 'Choose a platform.');
  const deliveryMode = input.deliveryMode ? oneOf(DELIVERY_MODES, input.deliveryMode) : null;
  if (input.deliveryMode && !deliveryMode) errors.add('deliveryMode', 'Choose how the equipment gets to the site.');
  const short = (field: string, value: string, max: number): string => {
    const text = value.trim();
    if (text.length > max) errors.add(field, `Use at most ${max} characters.`);
    return text;
  };
  const next: JobFields = {
    caStatus: caStatus ?? 'TODO',
    caReference: short('caReference', input.caReference, 100),
    stcPlatform,
    stcReference: stcPlatform ? short('stcReference', input.stcReference, 100) : '',
    installerId: input.installerId || null,
    installDate: input.installDate,
    deliveryMode,
    // A day of arrival only means something for a delivery.
    deliveryEta: deliveryMode === 'DELIVERY' ? input.deliveryEta : null,
  };
  errors.throwIfAny();

  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS', 'INSTALLED']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, include: OPS_JOB_WITH_INSTALLER });
    const before = Object.fromEntries(JOB_FIELDS.map((f) => [f, job[f]])) as JobFields;
    // Someone who has been switched off stays on the jobs that have them, and cannot be put on another.
    const installer = next.installerId ? await tx.installer.findUnique({ where: { id: next.installerId }, select: { name: true, isActive: true } }) : null;
    if (next.installerId && (!installer || (!installer.isActive && next.installerId !== before.installerId))) {
      throw new ValidationError('Please correct the highlighted fields.', { installerId: 'Choose an electrician from the list.' });
    }
    const dateChanged = (before.installDate?.getTime() ?? null) !== (next.installDate?.getTime() ?? null);
    const supply = await supplyOfJob(tx, job);
    // Booking ahead of the goods is what this rule is there to stop. Taking a booking back is always possible.
    if (order.stage === 'IN_PROGRESS' && waitsForGoods(supply)) {
      const held: Record<string, string> = {};
      if (next.installerId && next.installerId !== before.installerId) held.installerId = waitField(supply, 'Book the electrician');
      if (next.installDate && dateChanged) held.installDate = waitField(supply, 'Set the date');
      if (Object.keys(held).length > 0) throw new ValidationError(waitReason(supply), held);
    }
    const supplyFacts: SupplyFacts = { supply, purchaseStatus: job.purchaseStatus };
    const names = { before: job.installer?.name ?? '', after: installer?.name ?? '' };
    const change = diff({ ...before, installer: names.before } as Record<string, unknown>, { ...next, installer: names.after } as Record<string, unknown>);
    if (!change) return;
    const confirmed = !!job.installDateConfirmedAt && !dateChanged;
    await tx.opsJob.update({ where: { orderId: order.id }, data: { ...next, ...(dateChanged ? { installDateConfirmedAt: null, installDateConfirmedById: null } : {}), updatedById: actor.id } });
    // The timeline shows the items that read differently now, in the words the page uses.
    const was = new Map(opsItems(opsJobFacts(job, supply)).map((i) => [i.key, i.detail]));
    const changed = opsItems(factsOf(next, names.after, confirmed, supplyFacts)).filter((i) => was.get(i.key) !== i.detail);
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'HANDOFF',
      summary: 'Operations updated the job',
      body: changed.map((i) => `${i.label}: ${i.detail}`).join('\n'),
      payload: { items: changed.map((i) => i.key) },
      opsSide: true,
    });
    await audit(tx, ctx, { action: 'ops.update', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: operations updated the job`, ...change });
  });
}

/**
 * The customer has agreed to the installation date, or it turns out they have not after all.
 * It is a note of where things stand and holds nothing up. Moving the date takes it away again.
 */
export async function confirmInstallDate(ctx: Ctx, input: { orderId: string; confirmed: boolean }): Promise<void> {
  const actor = requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS', 'INSTALLED']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, include: OPS_JOB_WITH_INSTALLER });
    if (!!job.installDateConfirmedAt === input.confirmed) return;
    if (input.confirmed && !job.installDate) throw new ConflictError('Enter the installation date first.');
    const now = nowOf(ctx);
    await tx.opsJob.update({ where: { orderId: order.id }, data: { installDateConfirmedAt: input.confirmed ? now : null, installDateConfirmedById: input.confirmed ? actor.id : null, updatedById: actor.id } });
    // Only the date is worded here: the equipment plays no part.
    const item = opsItems({ ...opsJobFacts(job, null), installDateConfirmed: input.confirmed }).find((i) => i.key === 'installDate')!;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Operations updated the job', body: `${item.label}: ${item.detail}`, payload: { items: [item.key] }, opsSide: true });
    await audit(tx, ctx, {
      action: 'ops.install_date_confirm',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: installation date ${input.confirmed ? 'confirmed with the customer' : 'marked as not confirmed with the customer'}`,
      before: { confirmed: !input.confirmed },
      after: { confirmed: input.confirmed, installDate: job.installDate },
    });
  });
}

/**
 * The electrician for this job is not on the list yet: adds them, and puts them on the job.
 * Everything else on the job stays as it is on record.
 */
export async function addInstallerToJob(ctx: Ctx, input: { orderId: string } & InstallerInput): Promise<void> {
  requireOps(ctx);
  // Checked before the list grows, so that a job that can no longer change does not leave a stray entry behind.
  const order = await loadOrderState(ctx.db, input.orderId);
  if (!order || !order.firstPushedAt) throw new NotFoundError('Order not found.');
  if (order.sideState !== 'NONE' || (order.stage !== 'IN_PROGRESS' && order.stage !== 'INSTALLED')) throw new ConflictError(NOT_IN_STAGE[order.stage] ?? 'This order is not with operations.');
  const job = await ctx.db.opsJob.findUnique({ where: { orderId: order.id } });
  if (!job) throw new ConflictError('Accept the order first.');
  const supply = await supplyOfJob(ctx.db, job);
  if (order.stage === 'IN_PROGRESS' && waitsForGoods(supply)) throw new ConflictError(waitField(supply, 'Book the electrician'));
  const installer = await createInstaller(ctx, input);
  await updateOpsJob(ctx, {
    orderId: order.id,
    caStatus: job.caStatus,
    caReference: job.caReference,
    stcPlatform: job.stcPlatform ?? '',
    stcReference: job.stcReference,
    installerId: installer.id,
    installDate: job.installDate,
    deliveryMode: job.deliveryMode ?? '',
    deliveryEta: job.deliveryEta,
  });
}

/** A note by operations about the job, for everyone who can see the order. */
export async function addOpsNote(ctx: Ctx, input: { orderId: string; body: string }): Promise<void> {
  requireOps(ctx);
  const body = input.body.trim();
  if (!body) throw new ValidationError('Write the note.', { body: 'Write the note.' });
  if (body.length > 10_000) throw new ValidationError('Use at most 10,000 characters.', { body: 'Use at most 10,000 characters.' });
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await loadOrderState(tx, input.orderId);
    if (!order || !order.firstPushedAt) throw new NotFoundError('Order not found.');
    const id = await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'NOTE', summary: 'Note from operations', body, payload: { opsNote: true }, opsSide: true });
    await audit(tx, ctx, { action: 'activity.log', entityType: 'Activity', entityId: id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: operations added a note`, after: { body } });
  });
}

/**
 * Tells the customer when the installation is and how the equipment arrives. Operations sends
 * it when both are settled, and again when either has changed.
 */
export async function sendScheduleNotice(ctx: Ctx, input: { orderId: string }): Promise<QueueOutcome> {
  requireOps(ctx);
  return inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, include: OPS_JOB_WITH_INSTALLER });
    // The e-mail needs the date and the delivery. Whether the customer has agreed to the date does not hold it back.
    const open = opsItems(opsJobFacts(job, null)).filter((i) => (i.key === 'installDate' && !job.installDate) || (i.key === 'delivery' && !i.done));
    if (open.length > 0) throw new ConflictError(`Fill in the ${open.map((i) => i.label.toLowerCase()).join(' and the ')} first: that is what this e-mail tells the customer.`);
    if (await tx.customerNotice.findFirst({ where: { orderId: order.id, kind: 'SCHEDULE', status: 'PENDING' }, select: { id: true } })) {
      throw new ConflictError('The dates e-mail is already waiting to be sent.');
    }
    const outcome = await queueNotice(tx, ctx, order.id, 'SCHEDULE');
    if (outcome === 'off') throw new ConflictError('The dates e-mail is switched off in the settings.');
    await audit(tx, ctx, { action: 'notice.queue', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: dates e-mail to the customer queued`, after: { installDate: job.installDate, deliveryMode: job.deliveryMode, deliveryEta: job.deliveryEta } });
    return outcome;
  });
}

// ---------------------------------------------------------------------------
// Job done, the balance and the rebate
// ---------------------------------------------------------------------------

/** Whether the certificate of compliance is on the order. The balance is asked for once it is. */
export async function certificateOnFile(db: DbOrTx, orderId: string): Promise<boolean> {
  return !!(await db.document.findFirst({ where: { orderId, type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT }, select: { id: true } }));
}

/**
 * Operations marks the installation as done. The customer is thanked and the managers are told.
 * The balance is not asked for here: that waits for the certificate of compliance. Two clocks
 * start: for the reminder to apply for the rebate, and for the one that the balance has not been
 * asked for yet.
 */
export async function markJobDone(ctx: Ctx, input: { orderId: string }): Promise<void> {
  const actor = requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    const now = nowOf(ctx);
    // While the job still holds its goods: what it used leaves the warehouse, the rest is free stock.
    // What goes to stock does so at the moment written as the job done.
    const stock = await settleStockAtJobDone(tx, ctx, order.id, now);
    await tx.order.update({ where: { id: order.id }, data: { jobDoneAt: now, jobDoneById: actor.id } });
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Job done' });
    if (stock.length > 0) await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Stock after the job', body: stock.join('\n'), payload: { items: ['purchase'] }, opsSide: true });
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, { action: 'ops.job_done', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: job done`, after: { jobDoneAt: now } });
    await queueNotice(tx, ctx, order.id, 'JOB_DONE');
    // What operations has done on a job is theirs and the managers' to see, not the salesperson's.
    await notifyUsers(tx, ctx, await managerIds(tx), {
      type: 'ops.job_done',
      title: `${order.orderNo}: the installation is done`,
      body: 'The balance is asked for once the certificate of compliance is on file.',
      href: orderHref(order.id),
      orderId: order.id,
    });
  });
}

export interface RebateInput {
  orderId: string;
  applied: boolean;
  /** What was applied for. Left out: as it was. Null: not noted. */
  amountCents?: number | null;
  /** "STANDARD" or "NEXT_DAY". Left out: as it was. Null or empty: not noted. */
  method?: string | null;
}

/**
 * Operations records that the rebate has been applied for, with the amount and the way it was
 * applied for where they want to note them, or takes that back. The application itself is made
 * elsewhere. A job without a rebate has nothing to record here.
 */
export async function setRebateApplied(ctx: Ctx, input: RebateInput): Promise<void> {
  const actor = requireOps(ctx);
  const errors = new FieldErrors();
  if (input.amountCents != null && (!Number.isInteger(input.amountCents) || input.amountCents <= 0)) errors.add('amount', 'Enter the amount applied for, or leave it empty.');
  const method = input.method ? ((REBATE_METHODS as readonly string[]).includes(input.method) ? (input.method as RebateMethod) : undefined) : null;
  if (method === undefined) errors.add('method', 'Choose one of the two.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['INSTALLED', 'COMPLETED']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
    const { hasRebate } = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { hasRebate: true } });
    const now = nowOf(ctx);
    if (!input.applied) {
      if (!job.rebateAppliedAt) return;
      await tx.opsJob.update({ where: { orderId: order.id }, data: { rebateAppliedAt: null, rebateAppliedById: null, rebateReceivedAt: null, rebateReceivedById: null, updatedById: actor.id } });
      const summary = 'Rebate marked as not applied for yet';
      await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, opsSide: true });
      await audit(tx, ctx, { action: 'ops.rebate', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: rebate marked as not applied for yet`, before: { applied: true, received: !!job.rebateReceivedAt }, after: { applied: false, received: false } });
      return;
    }
    if (!rebateApplies(hasRebate)) throw new ConflictError('This job is marked as one without a rebate. Change that first if it has one after all.');
    const before = { applied: !!job.rebateAppliedAt, amountCents: job.rebateAmountCents, method: job.rebateMethod };
    const after = { applied: true, amountCents: input.amountCents === undefined ? job.rebateAmountCents : input.amountCents, method: input.method === undefined ? job.rebateMethod : (method ?? null) };
    const change = diff(before, after);
    if (!change) return;
    await tx.opsJob.update({
      where: { orderId: order.id },
      data: { rebateAppliedAt: job.rebateAppliedAt ?? now, rebateAppliedById: job.rebateAppliedById ?? actor.id, rebateAmountCents: after.amountCents, rebateMethod: after.method, updatedById: actor.id },
    });
    const summary = before.applied ? 'Rebate details updated' : 'Rebate applied for';
    const details = [after.amountCents !== null ? `Amount: ${formatCents(after.amountCents)}` : null, after.method ? `Applied for: ${REBATE_METHOD_LABEL[after.method as RebateMethod] ?? after.method}` : null].filter(Boolean).join('\n');
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, body: details, opsSide: true });
    await audit(tx, ctx, { action: 'ops.rebate', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, ...change });
  });
}

/** Operations records that the rebate has come in, or takes that back. It can come in after the job is closed. */
export async function setRebateReceived(ctx: Ctx, input: { orderId: string; received: boolean }): Promise<void> {
  const actor = requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['INSTALLED', 'COMPLETED']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
    if (!!job.rebateReceivedAt === input.received) return;
    if (input.received && !job.rebateAppliedAt) throw new ConflictError('Mark the rebate as applied for first.');
    const now = nowOf(ctx);
    await tx.opsJob.update({ where: { orderId: order.id }, data: { rebateReceivedAt: input.received ? now : null, rebateReceivedById: input.received ? actor.id : null, updatedById: actor.id } });
    const summary = input.received ? 'Rebate received' : 'Rebate marked as not received yet';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, opsSide: true });
    await audit(tx, ctx, { action: 'ops.rebate_received', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, before: { received: !input.received }, after: { received: input.received } });
  });
}

/** Who may say that money has arrived: operations and finance, the people who see the account. */
function requireAccountAccess(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !(can(ctx.actor, 'ops.handoffs') || can(ctx.actor, 'finance.deposits'))) throw new ForbiddenError('Only operations or finance can do this.');
  return ctx.actor;
}

/**
 * The balance is asked for once the certificate of compliance is on the order, and not before.
 * Operations (or finance) starts it; it is the salesperson who asks the customer, so they get a
 * task for it, and the certificate to pass on. From that day the customer has the working days
 * set for the balance. When the money has not come in, the same step asks the salesperson again,
 * and the days start afresh.
 */
export async function askForBalance(ctx: Ctx, input: { orderId: string; note?: string }): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const note = (input.note ?? '').trim().slice(0, 2000);
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['INSTALLED']);
    if (!(await certificateOnFile(tx, order.id))) throw new ConflictError('File the certificate of compliance first. The balance is asked for once it is on the order.');
    const now = nowOf(ctx);
    if (await tx.task.findFirst({ where: { orderId: order.id, kind: 'BALANCE', status: 'OPEN' }, select: { id: true } })) {
      throw new ConflictError('The salesperson already has an open task to ask for the balance.');
    }
    const { balanceChaseAskedAt: before } = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { balanceChaseAskedAt: true } });
    // Asking again gives the customer the days again, and operations their reminder after them.
    await tx.opsJob.update({ where: { orderId: order.id }, data: { balanceChaseAskedAt: now, balanceChaseAskedById: actor.id, balanceRemindedAt: null } });
    await tx.task.create({
      data: { id: newId('tsk'), orderId: order.id, assigneeId: order.ownerId, title: 'Ask the customer for the balance', notes: note, dueAt: now, kind: 'BALANCE', remindedAt: now, createdById: actor.id, createdAt: now },
    });
    const summary = before ? 'Sales asked again to collect the balance' : 'Balance asked for: sales to collect it from the customer';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, body: note });
    await audit(tx, ctx, { action: 'ops.balance_chase', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, before: { askedAt: before }, after: { askedAt: now, note } });
    await notifyUsers(tx, ctx, order.ownerId ? [order.ownerId] : await managerIds(tx), {
      type: 'ops.balance_chase',
      title: `${order.orderNo}: please ask the customer for the balance`,
      body: note || (before ? 'The final payment has still not arrived.' : 'The installation is done and the certificate of compliance is on file. Pass it on to the customer and ask for the final payment.'),
      href: orderHref(order.id),
      orderId: order.id,
    });
  });
}

export interface FinalPaymentInput {
  orderId: string;
  /** What arrived. Left out when only the fact is known. */
  amountCents?: number | null;
  receivedOn?: Date | null;
  note?: string;
}

/**
 * The final payment has arrived: operations or finance says so, and the job is closed. Finance
 * is told, as are the salesperson and the managers. The customer gets the invoice, unless
 * something about it is in doubt: operations is told what.
 */
export async function confirmFinalPayment(ctx: Ctx, input: FinalPaymentInput): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const errors = new FieldErrors();
  const now = nowOf(ctx);
  const today = todayDateOnly(now, getConfig().timeZone);
  const amountCents = input.amountCents ?? null;
  if (amountCents !== null && amountCents <= 0) errors.add('amount', 'Enter the amount that arrived, or leave it empty.');
  const receivedOn = input.receivedOn ?? today;
  if (receivedOn > today) errors.add('receivedOn', 'This date cannot be in the future.');
  const note = (input.note ?? '').trim().slice(0, 1000);
  errors.throwIfAny();
  const written: StagedFile[] = [];
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['INSTALLED']);
    await tx.order.update({ where: { id: order.id }, data: { completedAt: now, completedById: actor.id } });
    // What the job's goods cost is fixed at today's prices; nothing of it goes on the timeline sales sees.
    await fixJobPrices(tx, order.id);
    await tx.opsJob.update({ where: { orderId: order.id }, data: { finalAmountCents: amountCents, finalReceivedOn: receivedOn, finalNote: note, updatedById: actor.id } });
    await completeSystemTasks(tx, ctx, order.id, ['BALANCE']);
    const summary = `Final payment${amountCents !== null ? ` of ${formatCents(amountCents)}` : ''} received on ${formatDateOnly(receivedOn)}: job closed`;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary, body: note });
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, { action: 'ops.final_payment', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, after: { amountCents, receivedOn, note } });
    await notifyRoles(tx, ctx, ['FINANCE'], {
      type: 'payment.final',
      title: `Final payment received: ${order.orderNo}${amountCents !== null ? `, ${formatCents(amountCents)}` : ''}`,
      body: 'The job is closed.',
      href: '/finance?tab=closed',
      orderId: order.id,
    });
    await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], {
      type: 'payment.final',
      title: `${order.orderNo}: final payment received, job closed`,
      href: orderHref(order.id),
      orderId: order.id,
    });
    await settleInvoice(tx, ctx, order, written);
  }).catch(async (e: unknown) => {
    await cleanupStaged(written);
    throw e;
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface OperationsView {
  stage: OrderStage;
  items: OpsItem[];
  /** What there is to do now, and what is being waited for. Empty while the order is not with operations. */
  todo: OpsTodo[];
  job: JobFields;
  acceptedAt: Date | null;
  jobDoneAt: Date | null;
  completedAt: Date | null;
  /** The date and the delivery are on record, so the customer can be told them. */
  datesSettled: boolean;
  /** What the job needs, what is ordered for it and what has arrived. */
  supply: JobSupplyView;
  /** The goods are not all here yet, so no electrician can be booked and no date set. */
  waitsForGoods: boolean;
  /** When the customer agreed to the installation date as it stands. Null: not yet. */
  installDateConfirmedAt: Date | null;
  rebate: {
    /** False for a job that comes without one: there is nothing to apply for. */
    applies: boolean;
    appliedAt: Date | null;
    amountCents: number | null;
    method: RebateMethod | null;
    receivedAt: Date | null;
    dueOn: Date | null;
    overdue: boolean;
  };
  balance: {
    /** The certificate of compliance is on the order: the balance can be asked for. */
    certificateOnFile: boolean;
    /** When the salesperson was last asked to collect it. Null: not asked for yet. */
    askedAt: Date | null;
    /** The day by which it should have come in, counted from the day it was asked for. */
    dueOn: Date | null;
    overdue: boolean;
    amountCents: number | null;
    receivedOn: Date | null;
    note: string;
  };
  notices: NoticeView[];
  /** The dates e-mail has gone out, or is on its way, with the dates as they stand now. */
  scheduleUpToDate: boolean;
  /** What operations wrote about the job, newest first. */
  notes: { id: string; body: string; at: Date; by: string }[];
}

/** The day by which the balance should have come in: the working days the customer is given, from the day it was asked for. */
const dueAfterAsking = (askedAt: Date | null, days: number, timeZone: string): Date | null => (askedAt ? addWorkingDays(todayDateOnly(askedAt, timeZone), days) : null);

/**
 * How the job stands with operations, for operations themselves and the managers. Null before
 * operations has accepted it, and for the salesperson: once the order is pushed, sales does
 * not follow what operations arrange.
 */
export async function getOperationsView(ctx: Ctx, orderId: string): Promise<OperationsView | null> {
  const { order, view } = await requireOrderView(ctx.db, ctx, orderId);
  if ((view !== 'FULL' && view !== 'OPS') || !readsOpsSide(ctx)) return null;
  const row = await ctx.db.order.findUniqueOrThrow({ where: { id: order.id }, select: { handedOverAt: true, jobDoneAt: true, completedAt: true, hasRebate: true, opsJob: { include: OPS_JOB_WITH_INSTALLER } } });
  const job = row.opsJob;
  if (!job) return null;
  const supply = await loadJobSupply(ctx.db, job);
  const items = opsItems(opsJobFacts(job, supply.supply));
  const applies = rebateApplies(row.hasRebate);
  const settings = await getOperationsSettings(ctx.db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(nowOf(ctx), timeZone);
  const doneOn = row.jobDoneAt ? todayDateOnly(row.jobDoneAt, timeZone) : null;
  const rebateDue = doneOn ? addWorkingDays(doneOn, settings.rebateReminderDays) : null;
  const balanceDue = dueAfterAsking(job.balanceChaseAskedAt, settings.balanceDays, timeZone);
  const notices = await listNotices(ctx.db, order.id);
  const notes = await ctx.db.activity.findMany({
    where: { orderId: order.id, type: 'NOTE', payload: { path: ['opsNote'], equals: true } },
    select: { id: true, body: true, occurredAt: true, actor: { select: { name: true } } },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  const lastSchedule = notices.find((n) => n.kind === 'SCHEDULE' && (n.status === 'SENT' || n.status === 'PENDING'));
  const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
  const scheduleUpToDate =
    !!lastSchedule && lastSchedule.payload.installDate === day(job.installDate) && (lastSchedule.payload.deliveryMode ?? null) === job.deliveryMode && (lastSchedule.payload.deliveryEta ?? null) === day(job.deliveryEta);
  const hasCertificate = await certificateOnFile(ctx.db, order.id);
  const installationCosts = await ctx.db.jobCost.count({ where: { orderId: order.id, kind: 'INSTALLATION' } });
  const invoice = await invoiceState(ctx.db, order.id, order.stage);
  // Newest first: the first of each kind is its last attempt. For the invoice, only the one that counts.
  const notSent = NOTICE_KINDS.filter((kind) => ['FAILED', 'SKIPPED'].includes(notices.find((n) => n.kind === kind && (kind !== 'INVOICE' || n.payload.invoiceId === invoice.liveId))?.status ?? ''));
  return {
    stage: order.stage,
    items,
    todo:
      order.sideState === 'NONE' && isWithOperations(order.stage)
        ? opsTodo({
            stage: order.stage,
            job: opsJobFacts(job, supply.supply),
            today,
            datesToSend: settings.notices.SCHEDULE.enabled && !scheduleUpToDate,
            notSent,
            rebate: { applies, applied: !!job.rebateAppliedAt, received: !!job.rebateReceivedAt, dueOn: applies ? rebateDue : null },
            balance: { certificateOnFile: hasCertificate, asked: !!job.balanceChaseAskedAt, dueOn: balanceDue },
            installationCost: installationCosts > 0,
            invoice: { missing: invoice.missing, held: job.invoiceHeld },
          })
        : [],
    job: Object.fromEntries(JOB_FIELDS.map((f) => [f, job[f]])) as JobFields,
    acceptedAt: row.handedOverAt,
    jobDoneAt: row.jobDoneAt,
    completedAt: row.completedAt,
    datesSettled: !!job.installDate && items.some((i) => i.key === 'delivery' && i.done),
    supply,
    waitsForGoods: order.stage === 'IN_PROGRESS' && waitsForGoods(supply.tracked ? supply.supply : null),
    installDateConfirmedAt: job.installDateConfirmedAt,
    rebate: {
      applies,
      appliedAt: job.rebateAppliedAt,
      amountCents: job.rebateAmountCents,
      method: (REBATE_METHODS as readonly string[]).includes(job.rebateMethod ?? '') ? (job.rebateMethod as RebateMethod) : null,
      receivedAt: job.rebateReceivedAt,
      dueOn: applies ? rebateDue : null,
      overdue: applies && !!rebateDue && !job.rebateAppliedAt && today >= rebateDue,
    },
    balance: {
      certificateOnFile: hasCertificate,
      askedAt: job.balanceChaseAskedAt,
      dueOn: balanceDue,
      overdue: !!balanceDue && !row.completedAt && today >= balanceDue,
      amountCents: job.finalAmountCents,
      receivedOn: job.finalReceivedOn,
      note: job.finalNote,
    },
    notices,
    scheduleUpToDate,
    notes: notes.map((n) => ({ id: n.id, body: n.body, at: n.occurredAt, by: n.actor?.name ?? 'Operations' })),
  };
}

export interface OpsJobRow {
  orderId: string;
  orderNo: string;
  stage: OrderStage;
  customerName: string;
  address: string;
  salesperson: string | null;
  acceptedAt: Date | null;
  /** How many of the items are settled, and which are still open. */
  itemsDone: number;
  itemsTotal: number;
  openItems: string[];
  /** How the job stands for what it needs. Null for a job that does not follow its list. */
  supply: SupplyState | null;
  /** What the badge says about it. */
  supplyLabel: string | null;
  installDate: Date | null;
  jobDoneAt: Date | null;
  completedAt: Date | null;
  /** False for a job that comes without a rebate. */
  rebateApplies: boolean;
  rebateApplied: boolean;
  rebateReceived: boolean;
  rebateOverdue: boolean;
  /** The certificate of compliance is on the order. Only looked up for installed jobs. */
  certificateOnFile: boolean;
  /** When the salesperson was last asked to collect the balance. Null: not asked for yet. */
  balanceAskedAt: Date | null;
  balanceDueOn: Date | null;
  balanceOverdue: boolean;
}

/**
 * The jobs operations has in one stage: being arranged (soonest installation first, undated ones
 * at the end), installed and waiting for the balance (longest first), or closed (latest first).
 */
export async function listOpsJobs(ctx: Ctx, stage: 'IN_PROGRESS' | 'INSTALLED' | 'COMPLETED'): Promise<OpsJobRow[]> {
  requireOps(ctx);
  const rows = await ctx.db.order.findMany({
    where: { stage, sideState: 'NONE', opsJob: { isNot: null } },
    select: {
      id: true,
      orderNo: true,
      stage: true,
      handedOverAt: true,
      jobDoneAt: true,
      completedAt: true,
      customer: { select: { firstName: true, lastName: true } },
      property: { select: { addressLine1: true, addressLine2: true, suburb: true, state: true, postcode: true } },
      owner: { select: { name: true } },
      hasRebate: true,
      opsJob: { include: OPS_JOB_WITH_INSTALLER },
    },
    orderBy: stage === 'IN_PROGRESS' ? [{ opsJob: { installDate: { sort: 'asc', nulls: 'last' } } }, { handedOverAt: 'asc' }] : stage === 'INSTALLED' ? [{ jobDoneAt: 'asc' }] : [{ completedAt: 'desc' }],
    take: stage === 'COMPLETED' ? 100 : 500,
  });
  const settings = await getOperationsSettings(ctx.db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(nowOf(ctx), timeZone);
  // Only a job that is being arranged is still waiting for anything.
  const supplies = stage === 'IN_PROGRESS' ? await jobSupplies(ctx.db, rows.map((o) => o.id)) : new Map<string, { supply: JobSupply }>();
  const withCertificate =
    stage === 'INSTALLED'
      ? new Set((await ctx.db.document.findMany({ where: { orderId: { in: rows.map((o) => o.id) }, type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT }, select: { orderId: true }, distinct: ['orderId'] })).map((d) => d.orderId))
      : new Set<string | null>();
  return rows.map((o) => {
    const job = o.opsJob!;
    const supply = supplies.get(o.id)?.supply ?? { lines: 0, checkDue: job.listCheckDue, needs: [] };
    const items = opsItems(opsJobFacts(job, supply));
    const applies = rebateApplies(o.hasRebate);
    const doneOn = o.jobDoneAt ? todayDateOnly(o.jobDoneAt, timeZone) : null;
    const rebateDue = doneOn ? addWorkingDays(doneOn, settings.rebateReminderDays) : null;
    const balanceDue = dueAfterAsking(job.balanceChaseAskedAt, settings.balanceDays, timeZone);
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      stage: o.stage,
      customerName: fullName(o.customer),
      address: formatAddress(o.property),
      salesperson: o.owner?.name ?? null,
      acceptedAt: o.handedOverAt,
      itemsDone: items.filter((i) => i.done).length,
      itemsTotal: items.length,
      openItems: items.filter((i) => !i.done).map((i) => i.label),
      supply: job.supplyTracked ? supplyState(supply) : null,
      supplyLabel: job.supplyTracked ? supplyLabel(supply) : null,
      installDate: job.installDate,
      jobDoneAt: o.jobDoneAt,
      completedAt: o.completedAt,
      rebateApplies: applies,
      rebateApplied: !!job.rebateAppliedAt,
      rebateReceived: !!job.rebateReceivedAt,
      rebateOverdue: applies && !!rebateDue && !job.rebateAppliedAt && today >= rebateDue,
      certificateOnFile: withCertificate.has(o.id),
      balanceAskedAt: job.balanceChaseAskedAt,
      balanceDueOn: balanceDue,
      balanceOverdue: !!balanceDue && !o.completedAt && today >= balanceDue,
    };
  });
}

/** How many accepted jobs are being arranged, and how many are installed and waiting for the balance. */
export async function opsJobCounts(db: Db): Promise<{ inProgress: number; installed: number }> {
  const groups = await db.order.groupBy({ by: ['stage'], where: { stage: { in: ['IN_PROGRESS', 'INSTALLED'] }, sideState: 'NONE' }, _count: { _all: true } });
  const of = (stage: OrderStage) => groups.find((g) => g.stage === stage)?._count._all ?? 0;
  return { inProgress: of('IN_PROGRESS'), installed: of('INSTALLED') };
}

export interface FinalPaymentRow {
  orderId: string;
  orderNo: string;
  customerName: string;
  salesperson: string | null;
  /** The total of the proposal the customer accepted, when the CRM knows it. */
  totalCents: number | null;
  depositCents: number | null;
  /** The total less the deposit: what should still come in. Null when either is not known. */
  balanceCents: number | null;
  jobDoneAt: Date | null;
  /** When the salesperson was last asked to collect the balance. Null: not asked for yet. */
  askedAt: Date | null;
  balanceDueOn: Date | null;
  overdue: boolean;
  receivedCents: number | null;
  receivedOn: Date | null;
  completedAt: Date | null;
  note: string;
}

/**
 * Final payments, for finance: the jobs that are done and waiting for the balance (longest
 * first), or the ones whose balance has come in (latest first).
 */
export async function listFinalPayments(ctx: Ctx, which: 'DUE' | 'RECEIVED'): Promise<FinalPaymentRow[]> {
  requireAccountAccess(ctx);
  const rows = await ctx.db.order.findMany({
    where: { stage: which === 'DUE' ? 'INSTALLED' : 'COMPLETED', sideState: 'NONE', opsJob: { isNot: null } },
    select: {
      id: true,
      orderNo: true,
      jobDoneAt: true,
      completedAt: true,
      customer: { select: { firstName: true, lastName: true } },
      owner: { select: { name: true } },
      opsJob: { select: { finalAmountCents: true, finalReceivedOn: true, finalNote: true, balanceChaseAskedAt: true } },
      quotes: { where: { isAccepted: true }, take: 1, select: { totalCents: true } },
      deposits: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' }, take: 1, select: { amountCents: true, receivedAmountCents: true } },
    },
    orderBy: which === 'DUE' ? [{ jobDoneAt: 'asc' }] : [{ completedAt: 'desc' }],
    take: which === 'DUE' ? 500 : 100,
  });
  const settings = await getOperationsSettings(ctx.db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(nowOf(ctx), timeZone);
  return rows.map((o) => {
    const total = o.quotes[0]?.totalCents ?? null;
    const deposit = o.deposits[0] ? (o.deposits[0].receivedAmountCents ?? o.deposits[0].amountCents) : null;
    const due = dueAfterAsking(o.opsJob?.balanceChaseAskedAt ?? null, settings.balanceDays, timeZone);
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      customerName: fullName(o.customer),
      salesperson: o.owner?.name ?? null,
      totalCents: total,
      depositCents: deposit,
      balanceCents: total !== null && deposit !== null ? Math.max(0, total - deposit) : null,
      jobDoneAt: o.jobDoneAt,
      askedAt: o.opsJob?.balanceChaseAskedAt ?? null,
      balanceDueOn: due,
      overdue: which === 'DUE' && !!due && today >= due,
      receivedCents: o.opsJob?.finalAmountCents ?? null,
      receivedOn: o.opsJob?.finalReceivedOn ?? null,
      completedAt: o.completedAt,
      note: o.opsJob?.finalNote ?? '',
    };
  });
}

/** How many installed jobs are waiting for the balance, for finance's menu. */
export async function finalPaymentsDueCount(db: Db): Promise<number> {
  return db.order.count({ where: { stage: 'INSTALLED', sideState: 'NONE' } });
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

export interface OperationsReminderResult {
  rebateReminders: number;
  balanceReminders: number;
}

/**
 * After a job is done, operations is reminded, each time once: to apply for the rebate, where the
 * job comes with one; that the balance has not been asked for yet; and, once it has been, that
 * it has not come in by the day the customer was given. The first two count working days from
 * the day the job was done, the last from the day the balance was asked for. Public holidays are
 * not known here and count as working days.
 */
export async function runOperationsReminders(base: Ctx | Db): Promise<OperationsReminderResult> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  const result: OperationsReminderResult = { rebateReminders: 0, balanceReminders: 0 };
  await withJobLock(ctx.db, 760105, async () => {
    const settings = await getOperationsSettings(ctx.db);
    const timeZone = getConfig().timeZone;
    const today = todayDateOnly(nowOf(ctx), timeZone);
    const candidates = await ctx.db.order.findMany({
      where: {
        sideState: 'NONE',
        jobDoneAt: { not: null },
        // Only jobs a reminder can still be due for: a job without a rebate, or one that is closed, is not looked at again.
        OR: [
          { OR: [{ hasRebate: null }, { hasRebate: true }], opsJob: { rebateAppliedAt: null, rebateRemindedAt: null } },
          { completedAt: null, opsJob: { balanceRemindedAt: null } },
        ],
      },
      select: { id: true },
      orderBy: { jobDoneAt: 'asc' },
      take: 500,
    });
    for (const { id } of candidates) {
      await inTx(ctx.db, async (tx) => {
        await lockOrder(tx, id);
        const order = await tx.order.findUniqueOrThrow({ where: { id }, select: { id: true, orderNo: true, stage: true, sideState: true, jobDoneAt: true, completedAt: true, hasRebate: true, opsJob: true, customer: { select: { firstName: true, lastName: true } } } });
        const job = order.opsJob;
        if (!job || !order.jobDoneAt || order.sideState !== 'NONE' || !isWithOperations(order.stage)) return;
        const passed = workingDaysBetween(todayDateOnly(order.jobDoneAt, timeZone), today);
        const now = nowOf(ctx);
        const name = `${order.customer.firstName} ${order.customer.lastName}`.trim();
        if (rebateApplies(order.hasRebate) && !job.rebateAppliedAt && !job.rebateRemindedAt && passed >= settings.rebateReminderDays) {
          await tx.opsJob.update({ where: { orderId: id }, data: { rebateRemindedAt: now } });
          await notifyRoles(tx, ctx, ['OPS'], { type: 'ops.rebate_due', title: `${order.orderNo}: apply for the rebate`, body: `The job for ${name} was done on ${formatDateOnly(todayDateOnly(order.jobDoneAt, timeZone))}.`, href: `/ops/orders/${id}#after`, orderId: id });
          result.rebateReminders++;
        }
        // One reminder for each wait: until the balance is asked for, and after it has been. Asking clears the mark.
        const asked = job.balanceChaseAskedAt;
        const waited = asked ? workingDaysBetween(todayDateOnly(asked, timeZone), today) : passed;
        if (!order.completedAt && !job.balanceRemindedAt && waited >= settings.balanceDays) {
          await tx.opsJob.update({ where: { orderId: id }, data: { balanceRemindedAt: now } });
          await notifyRoles(tx, ctx, ['OPS'], {
            type: 'ops.balance_due',
            title: asked ? `${order.orderNo}: the balance was due` : `${order.orderNo}: the balance has not been asked for`,
            body: asked
              ? `Sales was asked to collect it from ${name} on ${formatDateOnly(todayDateOnly(asked, timeZone))}. Check the account. If the money is not there, ask sales again.`
              : `The job for ${name} was done on ${formatDateOnly(todayDateOnly(order.jobDoneAt, timeZone))}. ${(await certificateOnFile(tx, id)) ? 'The certificate of compliance is on file: ask for the balance.' : 'File the certificate of compliance, then ask for the balance.'}`,
            href: `/ops/orders/${id}#after`,
            orderId: id,
          });
          result.balanceReminders++;
        }
      });
    }
    return true;
  });
  return result;
}
