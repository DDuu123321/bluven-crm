// What operations does with an order after accepting it: keeping the record of what has been
// arranged, telling the customer the dates, marking the job as done, and closing it when the
// final payment has arrived. The managers read all of it and change none of it. The salesperson
// reads how far the job has got (services/status.ts) and collects a balance that was not paid.
import { Prisma, type Db, type DbOrTx, type OpsJob, type Tx } from '@bluven/db';
import { actorId, inTx, nowOf, systemCtx, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import {
  CA_STATUSES,
  DELIVERY_MODES,
  NOTICE_KINDS,
  REBATE_METHODS,
  REBATE_METHOD_LABEL,
  STC_PLATFORMS,
  addWorkingDays,
  agreedTotalCents,
  can,
  deliveryArranged,
  deliveryState,
  deliveryWords,
  formatBsb,
  formatCents,
  formatDateOnly,
  fullName,
  installKinds,
  isWithOperations,
  jobTracks,
  opsItems,
  opsTodo,
  overBooked,
  rebateApplies,
  rebateShiftAhead,
  rebateShiftWords,
  seesDeliveryReport,
  supplyState,
  todayDateOnly,
  waitFrom,
  workingDaysBetween,
  type JobTrack,
  type OpsItem,
  type FormalityFacts,
  type OverBooked,
  type VariationFacts,
  type RebateShift,
  type JobOver,
  type OpsJobFacts,
  type DatesEmail,
  type DeliveryState,
  type OpsTodo,
  type OrderStage,
  type RebateMethod,
  type CompanyDetails,
  type JobSupply,
  type JobWaits,
  type Wait,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit, diff } from './audit';
import { createInstaller, type InstallerInput } from './installers';
import { withJobLock } from './jobs';
import { THANK_YOU_TAKEN_BACK, afterNoticeDelay, asksForBalance, customerAskedForBalance, getOperationsSettings, holdBalanceRequests, listNotices, queueNotice, releaseBalanceRequests, withdrawNotices, type NoticeView, type OperationsSettings, type QueueOutcome } from './notices';
import { managerIds, notifyRoles, notifyUsers, userIdsWithRoles } from './notify';
import { lockOrder, lockOrderForStaff, loadOrderState, orderHref, readsOpsSide, requireOrderView, syncOrderStage, type OrderState } from './orders';
import { AGREED_PRICE, CERTIFICATE_DOC_TYPE, CURRENT_DOCUMENT, VISIT_FACTS_SELECT } from './reference';
import { fixJobPrices } from './costs';
import { cleanupStaged, type StagedFile } from './documents';
import { financeHref, getCompanyDetails, holdInvoiceAfterFailure, invoiceAfterDepositCorrection, resettleInvoice, settleInvoice } from './invoices';
import { itemsOfJob, settleStockAtJobDone, stepRecord, type StepRecord } from './joblist';
import { itemsToReclaim, lockForReopening, reclaimGoods } from './reopen';
import { keepStockForJobs } from './stockkeep';
import { goodsAwaited, jobSupplies, loadJobSupply, supplyOfJob, type GoodsAwaited, type JobSupplyView } from './supply';
import { completeSystemTasks } from './timeline';
import { rebateBasisOf } from './pricing';
import { rebateShiftsOf, tellRebateShift, type JobRebateShift } from './rebate-period';
import { keepDevices, leaveDevices, moveWarranties } from './devices';
import { formalitiesOfJobs, listFormalities, type FormalityView } from './formalities';
import { variationsOfJobs } from './variations';
import { keepInstallVisit, visitViews, visitsForTodo, type MoveWhy, type VisitView } from './visits';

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

/**
 * What operations records about a job. Every field can be left out: what is left out stays as
 * it is on record. So the approval, the platform, the delivery and the booking are each saved
 * from their own place, and two people who change different things at once both keep theirs.
 */
export interface OpsJobInput {
  orderId: string;
  caStatus?: string;
  /** The network the connection is applied for with. */
  caParty?: string;
  /** The day it was approved. Left out or empty: today, when it is marked as approved now. */
  caApprovedOn?: Date | null;
  caReference?: string;
  /** Empty: not assigned yet. */
  stcPlatform?: string;
  stcReference?: string;
  /** An electrician from the list. Empty: nobody chosen yet. */
  installerId?: string;
  installDate?: Date | null;
  /** Why the installation is moved to another day, where somebody says so. */
  moved?: MoveWhy;
  /** Empty: not arranged yet. */
  deliveryMode?: string;
  deliveryEta?: Date | null;
  /** The day the system was switched on, for a job that is marked as done: warranties and the rebate count from it. */
  commissionedOn?: Date | null;
}

const JOB_FIELDS = ['caStatus', 'caReference', 'caParty', 'caApprovedOn', 'stcPlatform', 'stcReference', 'installerId', 'installDate', 'deliveryMode', 'deliveryEta', 'commissionedOn'] as const;
type JobFields = Pick<OpsJob, (typeof JOB_FIELDS)[number]>;
/** What a job keeps as it was once the balance has closed it. */
const KEPT_ONCE_CLOSED = ['installDate', 'deliveryMode', 'deliveryEta'] as const satisfies readonly (typeof JOB_FIELDS)[number][];

/** The record with the name of the electrician on it, which is what the items are worded from. */
export const OPS_JOB_WITH_INSTALLER = { installer: { select: { name: true } } } satisfies Prisma.OpsJobInclude;
type JobRow = Prisma.OpsJobGetPayload<{ include: typeof OPS_JOB_WITH_INSTALLER }>;

/** What the goods and the delivery are worded from: the job's list, or for a job from before there was one, what was noted then; and the day the goods were with the customer. */
interface SupplyFacts {
  supply: JobSupply | null;
  purchaseStatus: string;
  deliveredOn: Date | null;
}
const factsOf = (job: JobFields, installerName: string, installDateConfirmed: boolean, supply: SupplyFacts): OpsJobFacts => ({ ...job, installerName, installDateConfirmed, ...supply });
/**
 * What the list of items is worked out from, for a stored record. `supply` is what the job needs
 * with what is ordered and arrived; null for a job that does not follow its list of equipment.
 */
export const opsJobFacts = (job: JobRow, supply: JobSupply | null, closed: JobOver | null = null): OpsJobFacts => ({
  ...factsOf(job, job.installer?.name ?? '', !!job.installDateConfirmedAt, { supply: job.supplyTracked ? (supply ?? { lines: 0, checkDue: job.listCheckDue, needs: [] }) : null, purchaseStatus: job.purchaseStatus, deliveredOn: job.deliveredOn }),
  closed,
});

/** How the goods of a job get to the customer, from its record and what is known of its goods. */
const deliveryOf = (job: Pick<OpsJob, 'supplyTracked' | 'deliveryMode' | 'deliveryEta' | 'deliveredOn'>, supply: JobSupply | null): DeliveryState => deliveryState({ supply: job.supplyTracked ? supply : null, deliveryMode: job.deliveryMode, deliveryEta: job.deliveryEta, deliveredOn: job.deliveredOn });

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
 * changes only what was sent and is different, with one order among them: the electrician and
 * the installation date wait until everything the job needs has arrived. A date that moves has
 * to be agreed with the customer again.
 */
export async function updateOpsJob(ctx: Ctx, input: OpsJobInput): Promise<void> {
  const actor = requireOps(ctx);
  const errors = new FieldErrors();
  const oneOf = <T extends string>(list: readonly T[], value: string): T | null => ((list as readonly string[]).includes(value) ? (value as T) : null);
  const short = (field: string, value: string, max: number): string => {
    const text = value.trim();
    if (text.length > max) errors.add(field, `Use at most ${max} characters.`);
    return text;
  };
  // Only what was sent is looked at, and only that is changed.
  const sent: Partial<JobFields> = {};
  if (input.caStatus !== undefined) {
    const caStatus = oneOf(CA_STATUSES, input.caStatus);
    if (!caStatus) errors.add('caStatus', 'Choose how the connection approval stands.');
    sent.caStatus = caStatus ?? 'TODO';
  }
  if (input.caReference !== undefined) sent.caReference = short('caReference', input.caReference, 100);
  if (input.caParty !== undefined) sent.caParty = short('caParty', input.caParty, 120);
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  if (input.caApprovedOn && input.caApprovedOn > today) errors.add('caApprovedOn', 'This day is still to come.');
  if (input.stcPlatform !== undefined) {
    const stcPlatform = input.stcPlatform ? oneOf(STC_PLATFORMS, input.stcPlatform) : null;
    if (input.stcPlatform && !stcPlatform) errors.add('stcPlatform', 'Choose a platform.');
    sent.stcPlatform = stcPlatform;
  }
  if (input.stcReference !== undefined) sent.stcReference = short('stcReference', input.stcReference, 100);
  if (input.installerId !== undefined) sent.installerId = input.installerId || null;
  if (input.installDate !== undefined) sent.installDate = input.installDate;
  if (input.deliveryMode !== undefined) {
    const deliveryMode = input.deliveryMode ? oneOf(DELIVERY_MODES, input.deliveryMode) : null;
    if (input.deliveryMode && !deliveryMode) errors.add('deliveryMode', 'Choose how the equipment gets to the site.');
    sent.deliveryMode = deliveryMode;
  }
  if (input.deliveryEta !== undefined) sent.deliveryEta = input.deliveryEta;
  if (input.commissionedOn !== undefined) {
    if (!input.commissionedOn) errors.add('commissionedOn', 'Enter the day.');
    else if (input.commissionedOn > today) errors.add('commissionedOn', NOT_SWITCHED_ON_YET);
    sent.commissionedOn = input.commissionedOn;
  }
  errors.throwIfAny();
  await inTx(ctx.db, (tx) =>
    saveJobFields(
      tx,
      ctx,
      actor,
      input.orderId,
      (before) => {
        const next = { ...before, ...sent };
        // The day of an approval is the day it is noted, unless another is given, and goes with the approval.
        const caApprovedOn = next.caStatus !== 'APPROVED' ? null : (input.caApprovedOn ?? (before.caStatus === 'APPROVED' ? before.caApprovedOn : today));
        // A job number belongs to its platform, and a day of arrival only means something for a delivery.
        return { ...next, caApprovedOn, stcReference: next.stcPlatform ? next.stcReference : '', deliveryEta: next.deliveryMode === 'DELIVERY' ? next.deliveryEta : null };
      },
      input.moved,
    ),
  );
}

/**
 * Books the installation: the day, and the electrician who does it. The same rules as on the job's
 * own page, and nothing else on the job is touched: the goods come first, and a day that moves has
 * to be agreed with the customer again.
 */
export async function bookInstallation(ctx: Ctx, input: { orderId: string; installDate: Date | null; installerId: string; moved?: MoveWhy }): Promise<{ over: OverBooked | null; shift: JobRebateShift | null }> {
  const actor = requireOps(ctx);
  const installDate = input.installDate;
  if (!installDate) throw new ValidationError('Please correct the highlighted fields.', { installDate: 'Choose the day.' });
  return inTx(ctx.db, async (tx) => {
    await saveJobFields(tx, ctx, actor, input.orderId, (before) => ({ ...before, installDate, installerId: input.installerId || null }), input.moved);
    return { over: input.installerId ? await overBookedOn(tx, input.installerId, installDate) : null, shift: (await rebateShiftsOf(tx, [input.orderId])).get(input.orderId) ?? null };
  });
}

/** Whether an electrician has more on a day than one installer can claim certificates for. It is said, and it stops nothing. */
async function overBookedOn(db: DbOrTx, installerId: string, day: Date): Promise<OverBooked | null> {
  const jobs = await db.opsJob.findMany({
    where: { installerId, installDate: day, order: { sideState: 'NONE', stage: { in: ['IN_PROGRESS', 'INSTALLED', 'COMPLETED'] } } },
    select: { installer: { select: { name: true } }, order: { select: { equipment: { where: { kind: 'GOODS', equipmentId: { not: null } }, select: { equipment: { select: { category: true } } } } } } },
  });
  return overBooked(jobs.map((j) => ({ installerId, installer: j.installer?.name ?? null, ...installKinds(j.order.equipment.map((e) => e.equipment?.category)) })))[0] ?? null;
}

/** Saves what a job's fields become, worked out from what is on record once the order is locked. */
async function saveJobFields(tx: Tx, ctx: Ctx, actor: UserActor, orderId: string, become: (before: JobFields) => JobFields, why: MoveWhy = {}): Promise<void> {
  {
    const order = await lockForOperations(tx, orderId, ['IN_PROGRESS', 'INSTALLED', 'COMPLETED']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, include: OPS_JOB_WITH_INSTALLER });
    const before = Object.fromEntries(JOB_FIELDS.map((f) => [f, job[f]])) as JobFields;
    const next = become(before);
    // A closed job is a record of what was done: its day and its delivery stay. What may have been
    // left open when the balance came can still be recorded: the approval, the platform, the electrician.
    if (order.stage === 'COMPLETED' && KEPT_ONCE_CLOSED.some((f) => (before[f] instanceof Date ? before[f].getTime() : before[f]) !== (next[f] instanceof Date ? next[f].getTime() : next[f]))) {
      throw new ConflictError('This job is closed. Its day and its delivery stay as they are on record.');
    }
    if (order.stage === 'IN_PROGRESS' && next.commissionedOn) throw new ConflictError('The installation is not marked as done yet.');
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
    const supplyFacts: SupplyFacts = { supply, purchaseStatus: job.purchaseStatus, deliveredOn: job.deliveredOn };
    const names = { before: job.installer?.name ?? '', after: installer?.name ?? '' };
    const change = diff({ ...before, installer: names.before } as Record<string, unknown>, { ...next, installer: names.after } as Record<string, unknown>);
    if (!change) return;
    const confirmed = !!job.installDateConfirmedAt && !dateChanged;
    // The approval's wait is counted from the day it was recorded as applied for. That day stays once it
    // is approved, and through an approval taken back; only "not applied for yet" takes it away.
    const caAppliedAt = next.caStatus === 'TODO' ? null : next.caStatus === 'APPLIED' ? (job.caAppliedAt ?? nowOf(ctx)) : job.caAppliedAt;
    const shiftBefore = dateChanged ? (await rebateShiftsOf(tx, [order.id])).get(order.id) : undefined;
    await tx.opsJob.update({ where: { orderId: order.id }, data: { ...next, caAppliedAt, ...(dateChanged ? { installDateConfirmedAt: null, installDateConfirmedById: null } : {}), updatedById: actor.id } });
    await keepInstallVisit(tx, ctx, order.id, why);
    const switchedOn = before.commissionedOn?.getTime() !== next.commissionedOn?.getTime() ? next.commissionedOn : null;
    if (switchedOn) await moveWarranties(tx, order.id, before.commissionedOn, switchedOn);
    // The timeline shows the items that read differently now, in the words the page uses.
    const was = new Map(opsItems(opsJobFacts(job, supply)).map((i) => [i.key, i.detail]));
    const changed = opsItems(factsOf(next, names.after, confirmed, supplyFacts)).filter((i) => was.get(i.key) !== i.detail);
    // A day in a rebate period that brings in less than the price counts on: said the moment it is booked.
    const shift = dateChanged ? (await rebateShiftsOf(tx, [order.id])).get(order.id) : undefined;
    const shifted = shift && !shift.accepted && shift.to !== shiftBefore?.to ? shift : null;
    if (shifted) await tellRebateShift(tx, ctx, order, shifted);
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'HANDOFF',
      summary: 'Operations updated the job',
      body: [...changed.map((i) => `${i.label}: ${i.detail}`), ...(next.caParty !== before.caParty ? [`Network: ${next.caParty || 'not noted'}`] : []), ...(next.caApprovedOn && next.caApprovedOn.getTime() !== before.caApprovedOn?.getTime() ? [`Approved on: ${formatDateOnly(next.caApprovedOn)}`] : []), ...(switchedOn ? [`Switched on: ${formatDateOnly(switchedOn)}`] : []), ...(shifted ? [`Rebate: ${rebateShiftWords(shifted)}`] : [])].join('\n'),
      payload: { items: changed.map((i) => i.key) },
      opsSide: true,
    });
    await audit(tx, ctx, { action: 'ops.update', entityType: 'OpsJob', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: operations updated the job`, ...change });
  }
}

/**
 * The customer has agreed to the installation date, or it turns out they have not after all.
 * It is a note of where things stand and holds nothing up. Moving the date takes it away again.
 */
export async function confirmInstallDate(ctx: Ctx, input: { orderId: string; confirmed: boolean }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => agreeInstallDate(tx, ctx, await lockForOperations(tx, input.orderId, ['IN_PROGRESS', 'INSTALLED']), input.confirmed));
}

/** The customer's word on the day of the installation, noted by operations or said on the customer's own page. The caller has locked the order. */
export async function agreeInstallDate(tx: Tx, ctx: Ctx, order: OrderState, confirmed: boolean): Promise<void> {
  const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, include: OPS_JOB_WITH_INSTALLER });
  if (!!job.installDateConfirmedAt === confirmed) return;
  if (confirmed && !job.installDate) throw new ConflictError('Enter the installation date first.');
  const now = nowOf(ctx);
  const by = actorId(ctx);
  await tx.opsJob.update({ where: { orderId: order.id }, data: { installDateConfirmedAt: confirmed ? now : null, installDateConfirmedById: confirmed ? by : null, ...(by ? { updatedById: by } : {}) } });
  await keepInstallVisit(tx, ctx, order.id);
  if (by) {
    // Only the date is worded here: the equipment plays no part.
    const item = opsItems({ ...opsJobFacts(job, null), installDateConfirmed: confirmed }).find((i) => i.key === 'installDate')!;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Operations updated the job', body: `${item.label}: ${item.detail}`, payload: { items: [item.key] }, opsSide: true });
  }
  await audit(tx, ctx, {
    action: 'ops.install_date_confirm',
    entityType: 'OpsJob',
    entityId: order.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: installation date ${confirmed ? 'confirmed with the customer' : 'marked as not confirmed with the customer'}`,
    before: { confirmed: !confirmed },
    after: { confirmed, installDate: job.installDate },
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
  if (order.sideState !== 'NONE' || !isWithOperations(order.stage)) throw new ConflictError(NOT_IN_STAGE[order.stage] ?? 'This order is not with operations.');
  const job = await ctx.db.opsJob.findUnique({ where: { orderId: order.id } });
  if (!job) throw new ConflictError('Accept the order first.');
  const supply = await supplyOfJob(ctx.db, job);
  if (order.stage === 'IN_PROGRESS' && waitsForGoods(supply)) throw new ConflictError(waitField(supply, 'Book the electrician'));
  const installer = await createInstaller(ctx, input);
  await updateOpsJob(ctx, { orderId: order.id, installerId: installer.id });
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
    // The e-mail needs the date, and how the equipment gets there. Whether the customer has agreed to the date does not hold it back.
    const supply = await supplyOfJob(tx, job);
    const arranged = deliveryArranged(deliveryOf(job, supply));
    const open = opsItems(opsJobFacts(job, supply)).filter((i) => (i.key === 'installDate' && !job.installDate) || (i.key === 'delivery' && !arranged));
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
// Installation done, the balance and the rebate
// ---------------------------------------------------------------------------

/** Whether the certificate of compliance is on the order. It is filed when it is ready and holds nothing up. */
export async function certificateOnFile(db: DbOrTx, orderId: string): Promise<boolean> {
  return !!(await db.document.findFirst({ where: { orderId, type: { key: CERTIFICATE_DOC_TYPE }, ...CURRENT_DOCUMENT }, select: { id: true } }));
}

export interface ExpectedBalance {
  /** The total of the proposal the customer accepted, with what they agreed to since. Null: the CRM does not know it. */
  totalCents: number | null;
  /** The deposit as it came in. Null: none on record. */
  depositCents: number | null;
  /** The total less the deposit: what should still come in. Null when either is not known. */
  balanceCents: number | null;
}

/** What should still come in for a job once it is installed. */
export async function expectedBalance(db: DbOrTx, orderId: string): Promise<ExpectedBalance> {
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      quotes: { where: { isAccepted: true }, take: 1, select: AGREED_PRICE },
      deposits: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' }, take: 1, select: { amountCents: true, receivedAmountCents: true } },
    },
  });
  const totalCents = agreedTotalCents(order.quotes[0]) || null;
  const depositCents = order.deposits[0] ? (order.deposits[0].receivedAmountCents ?? order.deposits[0].amountCents) : null;
  return { totalCents, depositCents, balanceCents: totalCents !== null && depositCents !== null ? Math.max(0, totalCents - depositCents) : null };
}

/** The day by which the customer is asked to pay the balance: the working days they are given, from the day the job was done. */
export function balanceDueOn(jobDoneAt: Date | null, settings: Pick<OperationsSettings, 'balanceDays'>, timeZone: string): Date | null {
  return jobDoneAt ? addWorkingDays(todayDateOnly(jobDoneAt, timeZone), settings.balanceDays) : null;
}

/**
 * Why nobody asks the customer for the balance when a job is done: the company's own thank-you
 * says nothing of it, the e-mail is switched off, or it cannot go out. What the timeline says, the
 * note on the salesperson's task, and what the salesperson is told.
 */
const NOBODY_ASKED = {
  SILENT: {
    said: 'The thank-you e-mail does not ask for the balance, so the salesperson is to ask for it.',
    note: 'The thank-you e-mail does not ask for the balance.',
    body: 'The installation is done. The thank-you e-mail does not ask for the balance: please ask the customer for the balance.',
  },
  OFF: {
    said: 'The thank-you e-mail is switched off, so the salesperson is to ask for it.',
    note: 'The thank-you e-mail is switched off.',
    body: 'The installation is done. The thank-you e-mail is switched off: please ask the customer for the balance.',
  },
  HELD: {
    said: 'The e-mail that asks the customer for the balance could not go out, so the salesperson is to ask for it.',
    note: 'The e-mail that asks the customer for the balance could not go out.',
    body: 'The installation is done. The e-mail that asks the customer for the balance could not go out: please ask the customer for the balance.',
  },
} as const;

/** What the thank-you e-mail says about the balance and how to pay it. */
function balanceWords(orderNo: string, askedCents: number | null, dueOn: Date, company: CompanyDetails): { balance: string; payment_details: string } {
  if (askedCents === 0) return { balance: 'Your system is paid in full: there is nothing left to pay.', payment_details: 'Thank you for your payment.' };
  const by = formatDateOnly(dueOn);
  return {
    balance: askedCents === null ? `The remaining balance is now due. Please pay it by ${by}.` : `The remaining balance of ${formatCents(askedCents)} is now due. Please pay it by ${by}.`,
    payment_details:
      company.bsb && company.accountNumber
        ? [`Please pay by bank transfer to ${company.accountName || company.legalName || 'our account'}:`, `BSB ${formatBsb(company.bsb)}, account ${company.accountNumber}`, `Reference ${orderNo}`].join('\n')
        : `Please pay to the account on your contract and give ${orderNo} as the reference. If you do not have the details at hand, reply to this e-mail and we will send them to you.`,
  };
}

/** The balance goes to the salesperson to collect: they get a task for it and are told. */
async function handBalanceToSales(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id' | 'orderNo' | 'ownerId'>, how: { byId: string | null; note: string; body: string }): Promise<void> {
  const now = nowOf(ctx);
  const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { balanceChaseAskedAt: true } });
  // The day it first went to them stays: that is how long they have had it.
  await tx.opsJob.update({ where: { orderId: order.id }, data: { ...(job.balanceChaseAskedAt ? {} : { balanceChaseAskedAt: now, balanceChaseAskedById: how.byId }), balancePaidSaidAt: null, balancePaidSaidById: null } });
  await tx.task.create({
    data: { id: newId('tsk'), orderId: order.id, assigneeId: order.ownerId, title: 'Ask the customer for the balance', notes: how.note, dueAt: now, kind: 'BALANCE', remindedAt: now, createdById: how.byId, createdAt: now },
  });
  await notifyUsers(tx, ctx, order.ownerId ? [order.ownerId] : await managerIds(tx), {
    type: 'ops.balance_chase',
    title: `${order.orderNo}: please ask the customer for the balance`,
    body: how.body,
    href: orderHref(order.id),
    orderId: order.id,
  });
}

export interface JobDoneInput {
  orderId: string;
  /** What the customer is asked to pay. Left out: what the order says is still open. Null: asked without an amount. Zero: nothing is left to pay. */
  balanceCents?: number | null;
  /** The day the system was switched on. Left out: the day it was booked for, or today if that is still to come. */
  commissionedOn?: Date | null;
}

const NOT_SWITCHED_ON_YET = 'The system cannot have been switched on after today.';

/**
 * Operations marks the installation as done. The customer is thanked by e-mail and asked for the
 * balance in the same letter, to be paid within the working days set for it; the salesperson and
 * the managers are told. The certificate of compliance is filed when it is ready and holds
 * nothing up. When the e-mail cannot go out, nobody has asked the customer: then the balance is
 * the salesperson's to collect from the start.
 */
export async function markJobDone(ctx: Ctx, input: JobDoneInput): Promise<void> {
  const actor = requireOps(ctx);
  if (input.balanceCents != null && (!Number.isInteger(input.balanceCents) || input.balanceCents < 0)) {
    const errors = new FieldErrors();
    errors.add('balance', 'Enter what the customer still has to pay, or leave it empty.');
    errors.throwIfAny();
  }
  const freed = await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    const now = nowOf(ctx);
    const today = todayDateOnly(now, getConfig().timeZone);
    if (input.commissionedOn && input.commissionedOn > today) throw new ValidationError('Please correct the highlighted fields.', { commissionedOn: NOT_SWITCHED_ON_YET });
    const { installDate } = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { installDate: true } });
    const commissionedOn = input.commissionedOn ?? (installDate && installDate <= today ? installDate : today);
    const items = await itemsOfJob(tx, order.id);
    // While the job still holds its goods: what it used leaves the warehouse, the rest is free stock.
    // What goes to stock does so at the moment written as the job done.
    const { said: stock, released, transfers, coming } = await settleStockAtJobDone(tx, ctx, order.id, now);
    const asked = input.balanceCents === undefined ? (await expectedBalance(tx, order.id)).balanceCents : input.balanceCents;
    // What the step moved elsewhere is kept with it, for taking it back.
    const record: StepRecord = { step: 'DONE', poLines: released, transfers, stock: [], coming, tasks: [], handoffId: null, notices: [] };
    await tx.order.update({ where: { id: order.id }, data: { jobDoneAt: now, jobDoneById: actor.id, undo: record as unknown as Prisma.InputJsonValue } });
    await tx.opsJob.update({
      where: { orderId: order.id },
      data: { commissionedOn, balanceAskedCents: asked, balanceChaseAskedAt: null, balanceChaseAskedById: null, balancePaidSaidAt: null, balancePaidSaidById: null, balanceRemindedAt: null, rebateRemindedAt: null, updatedById: actor.id },
    });
    await keepInstallVisit(tx, ctx, order.id);
    await keepDevices(tx, ctx, order.id, commissionedOn);
    const settings = await getOperationsSettings(tx);
    const dueOn = balanceDueOn(now, settings, getConfig().timeZone)!;
    // The company's own text may thank the customer without a word about the balance: then nobody has asked them.
    const inWriting = asksForBalance(settings.notices.JOB_DONE.body);
    const outcome = await queueNotice(tx, ctx, order.id, 'JOB_DONE', {
      values: balanceWords(order.orderNo, asked, dueOn, await getCompanyDetails(tx)),
      payload: { balance: asked === 0 ? 'none' : inWriting ? 'asked' : 'not_asked' },
      sendAt: afterNoticeDelay(now),
    });
    const customerIsAsked = outcome === 'queued' && inWriting;
    const unasked = NOBODY_ASKED[outcome === 'queued' ? 'SILENT' : outcome === 'off' ? 'OFF' : 'HELD'];
    const asks = asked === 0 ? 'Nothing is left to pay.' : customerIsAsked ? `The customer is asked by e-mail to pay ${asked === null ? 'the balance' : `the balance of ${formatCents(asked)}`} by ${formatDateOnly(dueOn)}.` : unasked.said;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Installation done', body: asks });
    if (stock.length > 0) await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Stock after the job', body: stock.join('\n'), payload: { items: ['purchase'] }, opsSide: true });
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, { action: 'ops.job_done', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: installation done`, after: { jobDoneAt: now, commissionedOn, balanceAskedCents: asked, balanceDueOn: dueOn } });
    await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], {
      type: 'ops.job_done',
      title: `${order.orderNo}: the installation is done`,
      body: asks,
      href: orderHref(order.id),
      orderId: order.id,
    });
    if (asked !== 0 && !customerIsAsked) {
      await handBalanceToSales(tx, ctx, order, { byId: null, note: unasked.note, body: unasked.body });
    }
    return items;
  });
  // What the job held and did not use is free stock again: the jobs that wait for it get it.
  await keepStockForJobs(ctx, freed);
}

export interface JobNotDone {
  /** What became of the thank-you e-mail: held back before it went out, already with the customer, or there was none waiting. */
  thankYou: 'HELD_BACK' | 'SENT' | 'NONE';
  /** A warehouse was counted while the job's goods were booked as used: the timeline says what to count again. */
  countAgain: boolean;
}

/**
 * Operations takes "installation done" back: it was the wrong job, or the installation is not finished
 * after all. The job is being arranged again as it was. Its goods are held for it again: what it
 * used is back on the shelf, and what was still on order for it comes in for it. Nothing is asked
 * of the customer: the balance, the reminders and the salesperson's task to collect it are gone,
 * and a thank-you e-mail that has not gone out does not go. One that has gone out cannot be
 * recalled, and the result says so. Not once the final payment is recorded: that is taken back first.
 */
export async function markJobNotDone(ctx: Ctx, input: { orderId: string }): Promise<JobNotDone> {
  const actor = requireOps(ctx);
  // Read before anything is locked, to know which jobs to lock with this one.
  const before = await ctx.db.order.findUnique({ where: { id: input.orderId }, select: { undo: true } });
  const letGo = stepRecord(before?.undo, 'DONE');
  const items = await itemsToReclaim(ctx.db, input.orderId, letGo);
  const result = await inTx(ctx.db, async (tx) => {
    const locked = await lockForReopening(tx, input.orderId, items, letGo);
    const order = await loadOrderState(tx, input.orderId);
    if (!order || !order.firstPushedAt) throw new NotFoundError('Order not found.');
    if (order.sideState !== 'NONE') throw new ConflictError(`This order is ${order.sideState === 'CANCELLED' ? 'cancelled' : 'not active'}.`);
    if (order.stage === 'COMPLETED') throw new ConflictError('The final payment is recorded and the job is closed. Take the payment back first.');
    if (order.stage !== 'INSTALLED') throw new ConflictError('This job is not marked as done.');
    const was = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { jobDoneAt: true, undo: true, opsJob: { select: { balanceAskedCents: true } } } });
    const record = stepRecord(was.undo, 'DONE');
    await tx.order.update({ where: { id: order.id }, data: { jobDoneAt: null, jobDoneById: null, undo: Prisma.DbNull } });
    await tx.opsJob.update({
      where: { orderId: order.id },
      data: { commissionedOn: null, balanceAskedCents: null, balanceChaseAskedAt: null, balanceChaseAskedById: null, balancePaidSaidAt: null, balancePaidSaidById: null, balanceRemindedAt: null, rebateRemindedAt: null, updatedById: actor.id },
    });
    await keepInstallVisit(tx, ctx, order.id);
    await leaveDevices(tx, order.id);
    // Nobody is to collect a balance that is not due.
    await tx.task.updateMany({ where: { orderId: order.id, kind: 'BALANCE', status: 'OPEN' }, data: { status: 'CANCELLED' } });
    const { withdrawn, sent } = await withdrawNotices(tx, order.id, 'JOB_DONE', THANK_YOU_TAKEN_BACK, was.jobDoneAt);
    const thankYou: JobNotDone['thankYou'] = withdrawn > 0 ? 'HELD_BACK' : sent > 0 ? 'SENT' : 'NONE';
    const { said: stock, countAgain } = await reclaimGoods(tx, ctx, order.id, record, locked, 'A job that held these goods was marked as done by mistake, and is being arranged again.');
    const told = thankYou === 'HELD_BACK' ? 'The thank-you e-mail had not gone out, and does not go.' : thankYou === 'SENT' ? 'The customer has already received the thank-you e-mail that asks for the balance.' : '';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Job marked as not done after all', body: told });
    if (stock.length > 0) await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Stock after the job was opened again', body: stock.join('\n'), payload: { items: ['purchase'] }, opsSide: true });
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'ops.job_done_undone',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: job marked as not done after all`,
      before: { jobDoneAt: was.jobDoneAt, balanceAskedCents: was.opsJob?.balanceAskedCents ?? null },
      after: { jobDoneAt: null, thankYou, stock },
    });
    await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], {
      type: 'ops.job_done_undone',
      title: `${order.orderNo}: the installation is not done after all`,
      body: thankYou === 'SENT' ? 'Operations took it back. The customer has already received the thank-you e-mail that asks for the balance: there is nothing to collect yet.' : 'Operations took it back. Nothing is asked of the customer for now.',
      href: orderHref(order.id),
      orderId: order.id,
    });
    return { thankYou, countAgain };
  });
  // The job is served again like any job being arranged, and what it no longer claims goes to the others.
  await keepStockForJobs(ctx, items);
  return result;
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

/** The job is installed and its balance is open: the only time the steps around the balance mean anything. */
async function lockForBalance(tx: Tx, orderId: string) {
  const order = await lockForOperations(tx, orderId, ['INSTALLED']);
  const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
  return { order, job };
}

/**
 * Operations or finance hands the balance to the salesperson before its day, or asks them again
 * when they have had it and the money is still not there. On the day the customer was given, a
 * balance that has not come in goes to the salesperson by itself (see runOperationsReminders).
 */
export async function askForBalance(ctx: Ctx, input: { orderId: string; note?: string }): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const note = (input.note ?? '').trim().slice(0, 2000);
  await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockForBalance(tx, input.orderId);
    if (job.balanceAskedCents === 0) throw new ConflictError('Nothing is left to pay on this job. Close it instead.');
    const again = !!job.balanceChaseAskedAt;
    const now = nowOf(ctx);
    if (await tx.task.findFirst({ where: { orderId: order.id, kind: 'BALANCE', status: 'OPEN' }, select: { id: true } })) {
      // Their task to collect it is still open: a second one would only be in the way. They are told again.
      await notifyUsers(tx, ctx, order.ownerId ? [order.ownerId] : await managerIds(tx), {
        type: 'ops.balance_chase',
        title: `${order.orderNo}: the balance has still not arrived`,
        body: note || 'Please ask the customer for it again.',
        href: orderHref(order.id),
        orderId: order.id,
      });
    } else {
      await handBalanceToSales(tx, ctx, order, { byId: actor.id, note, body: note || (again ? 'The final payment has still not arrived.' : 'The installation is done and the final payment has not arrived. Please ask the customer for it.') });
    }
    const summary = again ? 'Sales asked again to collect the balance' : 'Balance handed to sales to collect from the customer';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, body: note });
    await audit(tx, ctx, { action: 'ops.balance_chase', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, before: { withSalesAt: job.balanceChaseAskedAt }, after: { withSalesAt: job.balanceChaseAskedAt ?? now, note } });
  });
}

/**
 * Takes back a balance that was handed to the salesperson before its day, by mistake: the
 * customer's days run on. Once the day has come the balance is the salesperson's by the rule,
 * and so it is when the thank-you e-mail never asked the customer.
 */
export async function takeBalanceBack(ctx: Ctx, input: { orderId: string }): Promise<void> {
  requireAccountAccess(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockForBalance(tx, input.orderId);
    if (!job.balanceChaseAskedAt) return;
    const settings = await getOperationsSettings(tx);
    const timeZone = getConfig().timeZone;
    const { jobDoneAt } = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { jobDoneAt: true } });
    const dueOn = balanceDueOn(jobDoneAt, settings, timeZone);
    if (!dueOn || todayDateOnly(nowOf(ctx), timeZone) >= dueOn) throw new ConflictError('The day the customer was given has come, so the balance stays with the salesperson.');
    if (!(await customerAskedForBalance(tx, order.id, jobDoneAt))) throw new ConflictError('Nobody has asked the customer for the balance by e-mail, so it stays with the salesperson.');
    await tx.opsJob.update({ where: { orderId: order.id }, data: { balanceChaseAskedAt: null, balanceChaseAskedById: null, balancePaidSaidAt: null, balancePaidSaidById: null } });
    await tx.task.updateMany({ where: { orderId: order.id, kind: 'BALANCE', status: 'OPEN' }, data: { status: 'CANCELLED' } });
    const summary = 'Balance taken back from sales';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, body: `The customer has until ${formatDateOnly(dueOn)} to pay.` });
    await audit(tx, ctx, { action: 'ops.balance_chase_undone', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: balance taken back from sales`, before: { withSalesAt: job.balanceChaseAskedAt }, after: { withSalesAt: null } });
    await notifyUsers(tx, ctx, [order.ownerId], {
      type: 'ops.balance_chase',
      title: `${order.orderNo}: no need to ask for the balance yet`,
      body: `It was handed to you by mistake. The customer has until ${formatDateOnly(dueOn)} to pay.`,
      href: orderHref(order.id),
      orderId: order.id,
    });
  });
}

/** Tells whoever sees the account, each once: finance where they find the payments, operations on the job. */
async function tellAccounts(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id'>, n: { type: string; title: string; body: string }): Promise<void> {
  const finance = await userIdsWithRoles(tx, ['FINANCE']);
  const ops = (await userIdsWithRoles(tx, ['OPS'])).filter((id) => !finance.includes(id));
  await notifyUsers(tx, ctx, finance, { ...n, href: '/finance?tab=final', orderId: order.id });
  await notifyUsers(tx, ctx, ops, { ...n, href: `/ops/orders/${order.id}#job-item-balance`, orderId: order.id });
}

/**
 * The salesperson says that the customer has paid the balance. They do not see the account, so
 * nothing is closed here: operations and finance are asked to check, and confirm the final
 * payment when it is there. The task to ask the customer is done with this.
 */
export async function sayBalancePaid(ctx: Ctx, input: { orderId: string; note?: string }): Promise<void> {
  const note = (input.note ?? '').trim().slice(0, 1000);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    if (order.sideState !== 'NONE' || order.stage !== 'INSTALLED') throw new ConflictError(order.stage === 'COMPLETED' ? 'The final payment has been confirmed already.' : 'This order is not waiting for its balance.');
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
    if (job.balancePaidSaidAt) return;
    const now = nowOf(ctx);
    const by = ctx.actor.kind === 'user' ? ctx.actor.id : null;
    await tx.opsJob.update({ where: { orderId: order.id }, data: { balancePaidSaidAt: now, balancePaidSaidById: by } });
    // Closed at the moment that is recorded: taking this back opens them again.
    await tx.task.updateMany({ where: { orderId: order.id, status: 'OPEN', kind: 'BALANCE' }, data: { status: 'DONE', completedAt: now, completedById: by } });
    const summary = 'The customer says the balance is paid';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary, body: note });
    await audit(tx, ctx, { action: 'ops.balance_said_paid', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: the customer says the balance is paid`, after: { saidAt: now, note } });
    await tellAccounts(tx, ctx, order, { type: 'ops.balance_said_paid', title: `${order.orderNo}: the customer says the balance is paid`, body: note || 'Check the account, and confirm the final payment when it is there.' });
  });
}

/** The salesperson takes back that the customer has paid, said by mistake. A task this had closed is open again. */
export async function unsayBalancePaid(ctx: Ctx, input: { orderId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    if (order.sideState !== 'NONE' || order.stage !== 'INSTALLED') throw new ConflictError(order.stage === 'COMPLETED' ? 'The final payment has been confirmed already.' : 'This order is not waiting for its balance.');
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
    if (!job.balancePaidSaidAt) return;
    await tx.opsJob.update({ where: { orderId: order.id }, data: { balancePaidSaidAt: null, balancePaidSaidById: null } });
    // Closed at the very moment it was said: that one is open again.
    await tx.task.updateMany({ where: { orderId: order.id, kind: 'BALANCE', status: 'DONE', completedAt: job.balancePaidSaidAt }, data: { status: 'OPEN', completedAt: null, completedById: null } });
    const summary = 'Taken back: the balance is not paid after all';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary });
    await audit(tx, ctx, { action: 'ops.balance_said_paid_undone', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: taken back that the customer has paid the balance`, before: { saidAt: job.balancePaidSaidAt }, after: { saidAt: null } });
    await tellAccounts(tx, ctx, order, { type: 'ops.balance_said_paid', title: `${order.orderNo}: the balance is not paid after all`, body: 'The salesperson took back that the customer has paid. There is nothing to check.' });
  });
}

/**
 * Whoever sees the account has looked for the payment the salesperson spoke of, and it is not
 * there. The balance goes back to the salesperson, with a new task to ask the customer.
 */
export async function reportBalanceNotArrived(ctx: Ctx, input: { orderId: string; note?: string }): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const note = (input.note ?? '').trim().slice(0, 2000);
  await inTx(ctx.db, async (tx) => {
    const { order, job } = await lockForBalance(tx, input.orderId);
    if (!job.balancePaidSaidAt) throw new ConflictError('Nobody has said that this balance is paid.');
    await handBalanceToSales(tx, ctx, order, { byId: actor.id, note: note || 'The payment the customer spoke of has not arrived.', body: note || 'The payment the customer spoke of is not in the account. Please ask them again.' });
    const summary = 'The balance has not arrived: back to sales';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary, body: note });
    await audit(tx, ctx, { action: 'ops.balance_not_arrived', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: the balance the customer spoke of has not arrived`, before: { saidAt: job.balancePaidSaidAt }, after: { saidAt: null, note } });
  });
}

export interface FinalPaymentInput {
  orderId: string;
  /** What arrived. */
  amountCents: number | null;
  /** Left out: today. */
  receivedOn?: Date | null;
  note?: string;
}

/** Checks what was typed about a final payment, for confirming it and for correcting it. */
function cleanFinalPayment(ctx: Ctx, input: FinalPaymentInput): { amountCents: number; receivedOn: Date; note: string } {
  const errors = new FieldErrors();
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  // Without the amount the invoice would have to make one up: it would say "paid in full" whatever came in.
  if (input.amountCents === null || !Number.isInteger(input.amountCents) || input.amountCents <= 0) errors.add('amount', 'Enter the amount that arrived.');
  const receivedOn = input.receivedOn ?? today;
  if (receivedOn > today) errors.add('receivedOn', 'This date cannot be in the future.');
  errors.throwIfAny();
  return { amountCents: input.amountCents!, receivedOn, note: (input.note ?? '').trim().slice(0, 1000) };
}

/** A payment cannot have come in before there was an order to pay for. */
async function notBeforeTheOrder(tx: Tx, orderId: string, receivedOn: Date): Promise<void> {
  const { createdAt } = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { createdAt: true } });
  if (receivedOn < todayDateOnly(createdAt, getConfig().timeZone)) {
    const errors = new FieldErrors();
    errors.add('receivedOn', 'This date is before the order came in. Check the year.');
    errors.throwIfAny();
  }
}

/**
 * The final payment has arrived: operations or finance says so, and the job is closed. Finance
 * is told, as are the salesperson and the managers. The customer gets the invoice, unless
 * something about it is in doubt: finance is told what. The invoice is dealt with after the
 * payment is on record, so that nothing about an invoice can undo a payment.
 */
export async function confirmFinalPayment(ctx: Ctx, input: FinalPaymentInput): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const { amountCents, receivedOn, note } = cleanFinalPayment(ctx, input);
  const order = await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['INSTALLED']);
    await notBeforeTheOrder(tx, order.id, receivedOn);
    const now = nowOf(ctx);
    await tx.order.update({ where: { id: order.id }, data: { completedAt: now, completedById: actor.id } });
    // What the job's goods cost is fixed at today's prices; nothing of it goes on the timeline sales sees.
    await fixJobPrices(tx, order.id);
    await tx.opsJob.update({ where: { orderId: order.id }, data: { finalAmountCents: amountCents, finalReceivedOn: receivedOn, finalNote: note, updatedById: actor.id } });
    // Closed at the moment of the payment: taking the payment back opens these again.
    await tx.task.updateMany({ where: { orderId: order.id, status: 'OPEN', kind: 'BALANCE' }, data: { status: 'DONE', completedAt: now, completedById: actor.id } });
    const summary = `Final payment of ${formatCents(amountCents)} received on ${formatDateOnly(receivedOn)}: job closed`;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary, body: note });
    // The thank-you waits ten minutes before it goes out, and may have been set aside: the customer is not asked for what has arrived.
    const { jobDoneAt } = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { jobDoneAt: true } });
    if ((await holdBalanceRequests(tx, order.id, jobDoneAt)) > 0) {
      await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Thank-you e-mail held back', body: 'It had not gone out yet and asks for the balance, which has arrived.', opsSide: true });
    }
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, { action: 'ops.final_payment', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, after: { amountCents, receivedOn, note } });
    await notifyRoles(tx, ctx, ['FINANCE'], {
      type: 'payment.final',
      title: `Final payment received: ${order.orderNo}, ${formatCents(amountCents)}`,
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
    return order;
  });
  const written: StagedFile[] = [];
  try {
    await inTx(ctx.db, async (tx) => {
      await lockOrder(tx, order.id);
      const closed = await loadOrderState(tx, order.id);
      // Somebody took the payment back in the meantime: then there is nothing to invoice for.
      if (closed?.stage === 'COMPLETED' && closed.sideState === 'NONE') await settleInvoice(tx, ctx, closed, written);
    });
  } catch (e) {
    await cleanupStaged(written);
    console.error('[invoice] not settled after the final payment', e);
    await holdInvoiceAfterFailure(ctx, order).catch(() => undefined);
  }
}

/**
 * Corrects what was recorded about a final payment: the amount, the day, the note. The job stays
 * closed. The invoice's file is written again with the payment as it now stands, and finance is
 * told when it no longer adds up or when the customer already holds the invoice as it was.
 */
export async function correctFinalPayment(ctx: Ctx, input: FinalPaymentInput): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const { amountCents, receivedOn, note } = cleanFinalPayment(ctx, input);
  const written: StagedFile[] = [];
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['COMPLETED']);
    await notBeforeTheOrder(tx, order.id, receivedOn);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
    const before = { amountCents: job.finalAmountCents, receivedOn: job.finalReceivedOn, note: job.finalNote };
    const change = diff(before, { amountCents, receivedOn, note });
    if (!change) return;
    const { completedAt } = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { completedAt: true } });
    await tx.opsJob.update({ where: { orderId: order.id }, data: { finalAmountCents: amountCents, finalReceivedOn: receivedOn, finalNote: note, updatedById: actor.id } });
    // The note is not on the invoice: where only it changed, the invoice and its e-mail stand as they are.
    const onInvoice = before.amountCents !== amountCents || before.receivedOn?.getTime() !== receivedOn.getTime();
    const invoice = onInvoice ? await resettleInvoice(tx, ctx, order, completedAt ?? nowOf(ctx), 'CORRECTED', written) : null;
    const summary = `Final payment corrected: ${formatCents(amountCents)} received on ${formatDateOnly(receivedOn)}`;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary, body: note });
    await audit(tx, ctx, { action: 'ops.final_payment_corrected', entityType: 'Order', entityId: order.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, ...change });
    await notifyRoles(tx, ctx, ['FINANCE'], {
      type: 'payment.final',
      title: `${order.orderNo}: the final payment was corrected to ${formatCents(amountCents)}`,
      body: !invoice?.sent ? '' : invoice.resent ? 'The customer had been sent the invoice as it was. The corrected one goes to them as well.' : 'The customer has been sent the invoice as it was. Send them the corrected one from the order.',
      href: `/finance/orders/${order.id}`,
      orderId: order.id,
    });
  }).catch(async (e: unknown) => {
    await cleanupStaged(written);
    throw e;
  });
}

export interface DepositCorrection {
  depositId: string;
  /** What arrived. */
  amountCents: number | null;
  /** The day it arrived. */
  receivedOn: Date | null;
  /** The bank's reference of the payment, where there is one to note. */
  bankReference?: string;
  /** Why it is corrected. */
  note?: string;
}

/**
 * Corrects what is on record as received for a deposit that was confirmed: the amount, the day and
 * the bank's reference. What sales recorded stays beside it. It is the word of somebody who sees
 * the account, so the deposit stays confirmed even when the acceptance that confirmed it is taken
 * back. The balance of the order follows, and so does the amount the customer was asked for where
 * that was the balance as it stood. The invoice follows as it does when a final payment is
 * corrected. Finance and the salesperson are told, and operations while the job is theirs.
 */
export async function correctDeposit(ctx: Ctx, input: DepositCorrection): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const errors = new FieldErrors();
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  if (input.amountCents === null || !Number.isInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > 100_000_000) errors.add('amount', 'Enter the amount that arrived.');
  if (!input.receivedOn) errors.add('receivedOn', 'Enter the day it arrived.');
  else if (input.receivedOn > today) errors.add('receivedOn', 'This date cannot be in the future.');
  const bankReference = (input.bankReference ?? '').trim();
  if (bankReference.length > 100) errors.add('bankReference', 'Use at most 100 characters.');
  errors.throwIfAny();
  const amountCents = input.amountCents!;
  const receivedOn = input.receivedOn!;
  const note = (input.note ?? '').trim().slice(0, 1000);
  const found = await ctx.db.deposit.findUnique({ where: { id: input.depositId }, select: { orderId: true } });
  if (!found) throw new NotFoundError('Deposit not found.');
  const written: StagedFile[] = [];
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, found.orderId);
    const order = await loadOrderState(tx, found.orderId);
    if (!order) throw new NotFoundError('Order not found.');
    const deposit = await tx.deposit.findUniqueOrThrow({ where: { id: input.depositId } });
    if (deposit.status === 'PENDING') throw new ConflictError('Nobody has confirmed this deposit yet. Sales can withdraw it and record it again.');
    if (deposit.status !== 'CONFIRMED') throw new ConflictError('This deposit record was taken back. It cannot be corrected.');
    await notBeforeTheOrder(tx, order.id, receivedOn);
    const before = { amountCents: deposit.receivedAmountCents ?? deposit.amountCents, receivedOn: deposit.receivedOn, bankReference: deposit.bankReference };
    const change = diff(before, { amountCents, receivedOn, bankReference });
    if (!change) return;
    const now = nowOf(ctx);
    const was = await expectedBalance(tx, order.id);
    await tx.deposit.update({ where: { id: deposit.id }, data: { receivedAmountCents: amountCents, receivedOn, bankReference, correctedAt: now, correctedById: actor.id } });
    const is = await expectedBalance(tx, order.id);
    const said: string[] = [`It had said ${formatCents(before.amountCents, deposit.currency)}${before.receivedOn ? ` on ${formatDateOnly(before.receivedOn)}` : ''}.`];
    // The customer was asked for the balance as it stood with the deposit as it was.
    const job = order.sideState === 'NONE' && order.stage === 'INSTALLED' ? await tx.opsJob.findUnique({ where: { orderId: order.id }, select: { balanceAskedCents: true } }) : null;
    const asked = job?.balanceAskedCents ?? null;
    if (job && asked !== null && is.balanceCents !== null && asked === was.balanceCents && asked !== is.balanceCents) {
      await tx.opsJob.update({ where: { orderId: order.id }, data: { balanceAskedCents: is.balanceCents, updatedById: actor.id } });
      said.push(`The balance to collect is ${formatCents(is.balanceCents)} now. The customer was asked for ${formatCents(asked)}: tell them the right amount.`);
    } else if (is.balanceCents !== null && was.balanceCents !== is.balanceCents && order.sideState === 'NONE' && order.stage !== 'COMPLETED') {
      said.push(`The balance to collect is ${formatCents(is.balanceCents)} now.`);
    }
    // The bank's reference is not on the invoice: where only it changed, the invoice and its e-mail stand as they are.
    const onInvoice = before.amountCents !== amountCents || before.receivedOn?.getTime() !== receivedOn.getTime();
    const invoice = onInvoice ? await invoiceAfterDepositCorrection(tx, ctx, order, deposit.decidedAt ?? now, written) : null;
    if (invoice?.number) {
      if (invoice.held) said.push(invoice.held);
      else if (invoice.resent) said.push(invoice.sent ? `The customer had been sent the invoice ${invoice.number} as it was. The corrected one goes to them as well.` : `The invoice ${invoice.number} goes to the customer with the deposit as corrected.`);
      else if (invoice.sent) said.push(`The customer has been sent the invoice ${invoice.number} as it was. Send them the corrected one from the order.`);
      else if (invoice.stopped) said.push(`An e-mail with the invoice ${invoice.number} was waiting to go out and has been held back. Send the invoice from the order.`);
      else said.push(`The file of the invoice ${invoice.number} is written again with the deposit as corrected.`);
    }
    const summary = `Deposit corrected: ${formatCents(amountCents, deposit.currency)} received on ${formatDateOnly(receivedOn)}`;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary, body: [said[0], note].filter(Boolean).join('\n'), payload: { depositId: deposit.id } });
    await audit(tx, ctx, { action: 'deposit.correct', entityType: 'Deposit', entityId: deposit.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, ...change, meta: note ? { note } : undefined });
    const title = `${order.orderNo}: the deposit was corrected to ${formatCents(amountCents, deposit.currency)}`;
    const body = [...said, note].filter(Boolean).join('\n');
    // Each is told once, where they work: finance at the payments, operations on the job, the salesperson on the order.
    const finance = await userIdsWithRoles(tx, ['FINANCE']);
    const theirs = order.sideState === 'NONE' && (order.stage === 'IN_PROGRESS' || order.stage === 'INSTALLED');
    const ops = theirs ? (await userIdsWithRoles(tx, ['OPS'])).filter((id) => !finance.includes(id)) : [];
    await notifyUsers(tx, ctx, finance, { type: 'deposit.corrected', title, body, href: invoice?.number ? financeHref(order.id) : `/finance/deposits/${deposit.id}`, orderId: order.id });
    await notifyUsers(tx, ctx, ops, { type: 'deposit.corrected', title, body, href: `/ops/orders/${order.id}`, orderId: order.id });
    const others = [order.ownerId].filter((id) => !!id && !finance.includes(id) && !ops.includes(id));
    await notifyUsers(tx, ctx, others, { type: 'deposit.corrected', title, body: [said[0], note].filter(Boolean).join('\n'), href: orderHref(order.id), orderId: order.id });
  }).catch(async (e: unknown) => {
    await cleanupStaged(written);
    throw e;
  });
}

/**
 * Takes back a final payment that was confirmed by mistake. The job is open again as it stood,
 * waiting for its balance: with the salesperson if it was, and their task open again. The prices
 * of its goods follow the catalogue again. An invoice the CRM made for the payment is voided, one
 * that was there before is written again without it, and an invoice e-mail that has not gone out
 * is held back. One that has gone cannot be recalled: finance is told to write to the customer.
 */
export async function reopenFinalPayment(ctx: Ctx, input: { orderId: string; reason: string }): Promise<void> {
  const actor = requireAccountAccess(ctx);
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) {
    const errors = new FieldErrors();
    errors.add('reason', 'Say why the payment is taken back.');
    errors.throwIfAny();
  }
  const written: StagedFile[] = [];
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['COMPLETED']);
    const job = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id } });
    const { completedAt } = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { completedAt: true } });
    await tx.order.update({ where: { id: order.id }, data: { completedAt: null, completedById: null } });
    await tx.opsJob.update({ where: { orderId: order.id }, data: { finalAmountCents: null, finalReceivedOn: null, finalNote: '', updatedById: actor.id } });
    // Fixed when the job was closed, and by nothing else.
    await tx.jobEquipment.updateMany({ where: { orderId: order.id, unitPriceCents: { not: null } }, data: { unitPriceCents: null } });
    if (completedAt) await tx.task.updateMany({ where: { orderId: order.id, kind: 'BALANCE', status: 'DONE', completedAt }, data: { status: 'OPEN', completedAt: null, completedById: null } });
    const { sent } = await resettleInvoice(tx, ctx, order, completedAt ?? nowOf(ctx), 'TAKEN_BACK', written);
    const summary = 'Final payment taken back: the job is open again';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DEPOSIT', summary, body: reason });
    // A thank-you that was held back because the balance had arrived asks for it after all.
    if ((await releaseBalanceRequests(tx, order.id, afterNoticeDelay(nowOf(ctx)))) > 0) {
      await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Thank-you e-mail goes out after all', body: 'It asks for the balance, and goes out in a few minutes.', opsSide: true });
    }
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'ops.final_payment_undone',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: final payment taken back, job open again`,
      before: { completedAt, amountCents: job.finalAmountCents, receivedOn: job.finalReceivedOn, note: job.finalNote },
      after: { completedAt: null, reason },
    });
    await notifyRoles(tx, ctx, ['FINANCE'], {
      type: 'payment.final',
      title: `${order.orderNo}: the final payment was taken back`,
      body: sent ? `${reason} The customer has already been sent an invoice that counts this payment: write to them.` : reason,
      href: '/finance?tab=final',
      orderId: order.id,
    });
    await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], {
      type: 'payment.final',
      title: `${order.orderNo}: the final payment was taken back, the job is open again`,
      body: reason,
      href: orderHref(order.id),
      orderId: order.id,
    });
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
  /** The same as the lines of the job, each with its light. Empty while the order is not with operations. */
  tracks: JobTrack[];
  /** The lines of a job nobody is working on, for whoever reads it: see jobTracksAtRest. Empty while the order is with operations. */
  restTracks: JobTrack[];
  job: JobFields;
  acceptedAt: Date | null;
  jobDoneAt: Date | null;
  completedAt: Date | null;
  /** The date and the delivery are on record, so the customer can be told them. */
  datesSettled: boolean;
  /** How the goods get from our warehouse to the customer, and the day they were there. */
  delivery: { state: DeliveryState; on: Date | null; words: string };
  /** What the job needs, what is ordered for it and what has arrived. */
  supply: JobSupplyView;
  /** The goods are not all here yet, so no electrician can be booked and no date set. */
  waitsForGoods: boolean;
  /** The installation is booked into a rebate period that brings in less than the price counts on. Null: it is not. */
  rebateShift: JobRebateShift | null;
  /** From when on the rebate gets smaller than the price counts on, for whoever chooses the day. Null: not in the periods that are known, or the job is past that. */
  rebateAhead: RebateShift | null;
  /** The installation, and the visits besides it, the first one first. */
  visits: VisitView[];
  /** What is to be settled with somebody outside besides what every job has. */
  formalities: FormalityView[];
  /** The network the connection is applied for with, and the day it said yes. */
  connection: { party: string; appliedAt: Date | null; approvedOn: Date | null; by: Date | null };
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
    /** The certificate of compliance is on the order. It holds nothing up. */
    certificateOnFile: boolean;
    /** What the customer was asked to pay. Null: asked without an amount. Zero: nothing is left to pay. */
    askedCents: number | null;
    /** What the order says should still come in, for whoever is about to mark the job as done. */
    expected: ExpectedBalance;
    /** The day by which the customer is asked to pay, counted from the day the job was done. */
    dueOn: Date | null;
    overdue: boolean;
    /** When it went to the salesperson to collect. Null: the customer's days still run. */
    withSalesAt: Date | null;
    /** It was handed over before its day and can still be taken back. */
    canTakeBack: boolean;
    /** When the salesperson said the customer has paid, and who it was. Null: nobody has. */
    paidSaidAt: Date | null;
    paidSaidBy: string | null;
    amountCents: number | null;
    receivedOn: Date | null;
    note: string;
  };
  /** The deposit as it stands now. Null: none on record. */
  deposit: {
    id: string;
    confirmed: boolean;
    currency: string;
    /** What sales recorded. */
    recordedCents: number;
    /** What is on record as received, once it is confirmed. */
    receivedCents: number | null;
    receivedOn: Date | null;
    bankReference: string;
    /** When what was received was corrected last. Null: never. */
    correctedAt: Date | null;
  } | null;
  notices: NoticeView[];
  /** The dates e-mail has gone out, or is on its way, with the dates as they stand now. */
  scheduleUpToDate: boolean;
  /** How the dates e-mail stands, for what the page offers next to the date. */
  datesEmail: DatesEmail;
  /** What operations wrote about the job, newest first. */
  notes: { id: string; body: string; at: Date; by: string }[];
}

/** How the dates e-mail stands: whether the last one that went out, or is on its way, says what stands now. */
export function datesEmailOf(
  notices: readonly Pick<NoticeView, 'kind' | 'status' | 'payload'>[],
  job: Pick<OpsJob, 'installDate' | 'deliveryMode' | 'deliveryEta'>,
  delivery: DeliveryState,
  enabled: boolean,
): { datesEmail: DatesEmail; scheduleUpToDate: boolean } {
  const last = notices.find((n) => n.kind === 'SCHEDULE' && (n.status === 'SENT' || n.status === 'PENDING'));
  const { date: toldDate, all: scheduleUpToDate } = datesToldStand(last?.payload, job, delivery);
  return { datesEmail: !enabled ? 'OFF' : scheduleUpToDate ? 'SENT' : toldDate ? 'DELIVERY_MOVED' : 'TO_SEND', scheduleUpToDate };
}

/** What the list of things to do is worked out from, beyond the job's own record. */
export interface JobTodoSource {
  order: { stage: OrderStage; sideState: string; jobDoneAt: Date | null; hasRebate: boolean | null };
  job: JobRow;
  /** What the job needs, with what is ordered and arrived. Null: not read, or the job does not follow its list. */
  supply: JobSupply | null;
  /** The automatic e-mails of the order, newest first. */
  notices: readonly JobNotice[];
  certificateOnFile: boolean;
  /** The deliveries the job still waits for. Null: it waits for none, or they were not read. */
  awaited: GoodsAwaited | null;
  /** The day falls in a rebate period that brings in less than the price counts on. Left out or null: it does not. */
  rebateShift?: JobRebateShift | null;
  /** What was said about the installation from outside, and the visits besides it. Left out: none. */
  visits?: ReturnType<typeof visitsForTodo>;
  /** What else is to be settled with somebody outside. Left out: nothing. */
  formalities?: readonly FormalityFacts[];
  /** What the customer was asked to agree to since they accepted. Left out: nothing. */
  variations?: readonly VariationFacts[];
}

/** What the list of things to do reads of an automatic e-mail. */
export type JobNotice = Pick<NoticeView, 'kind' | 'status' | 'payload' | 'createdAt' | 'sentAt'>;

/**
 * What a job waits for, each with the day it should have come by: so many working days after it
 * began, as the rules page has them. One place for everybody who reads a job, so that a wait ends
 * on the same day wherever it is shown.
 */
export function jobWaits(
  source: {
    order: { hasRebate: boolean | null };
    job: Pick<OpsJob, 'caStatus' | 'caAppliedAt' | 'rebateAppliedAt' | 'rebateReceivedAt' | 'rebateMethod' | 'installDate' | 'supplyTracked' | 'deliveryMode' | 'deliveryEta' | 'deliveredOn'>;
    supply: JobSupply | null;
    notices: readonly JobNotice[];
    awaited: GoodsAwaited | null;
  },
  settings: OperationsSettings,
  timeZone: string,
): JobWaits {
  const { order, job, awaited } = source;
  const day = (at: Date | null): Date | null => (at ? todayDateOnly(at, timeZone) : null);
  const last = lastDatesEmail(source.notices);
  // Only a dates e-mail that says what stands now asks the customer anything: their answer is waited for from the day it went out.
  const asked = settings.notices.SCHEDULE.enabled && last && datesToldStand(last.payload, job, deliveryOf(job, source.supply)).all ? last : null;
  return {
    goodsExpectedOn: awaited?.firstExpectedOn ?? null,
    goodsDay: goodsDayWait(awaited, settings),
    dateAnswer: asked ? dateAnswerWait(asked.sentAt ?? asked.createdAt, settings, timeZone) : null,
    approval: job.caStatus === 'APPLIED' ? waitFrom(day(job.caAppliedAt), settings.waits.approval) : null,
    rebate: rebateApplies(order.hasRebate) && !job.rebateReceivedAt ? waitFrom(day(job.rebateAppliedAt), job.rebateMethod === 'NEXT_DAY' ? settings.waits.rebateQuick : settings.waits.rebate) : null,
  };
}

/** Goods on order without a day from the supplier: by when the day should be known. */
export const goodsDayWait = (awaited: GoodsAwaited | null | undefined, settings: Pick<OperationsSettings, 'waits'>): Wait | null => waitFrom(awaited?.undatedSince, settings.waits.goodsDay);

/** The customer's answer to a dates e-mail that went out at a moment: by when it should have come. */
export const dateAnswerWait = (askedAt: Date | null, settings: Pick<OperationsSettings, 'waits'>, timeZone: string): Wait | null => waitFrom(askedAt ? todayDateOnly(askedAt, timeZone) : null, settings.waits.dateAnswer);

/** An order that is pushed and waits for operations to decide: by when they should have. */
export const acceptanceWait = (pushedAt: Date | null, settings: Pick<OperationsSettings, 'waits'>, timeZone: string): Wait | null => waitFrom(pushedAt ? todayDateOnly(pushedAt, timeZone) : null, settings.waits.accept);

/** The last dates e-mail that went out, or is on its way. */
const lastDatesEmail = (notices: readonly JobNotice[]): JobNotice | undefined => notices.find((n) => n.kind === 'SCHEDULE' && (n.status === 'SENT' || n.status === 'PENDING'));

/** What the last dates e-mail that went out, or is on its way, told the customer. */
export interface DatesTold {
  installDate?: string | null;
  deliveryMode?: string | null;
  deliveryEta?: string | null;
}

/**
 * Whether the customer has been sent the installation date and the delivery as they stand now. The
 * day the goods were to come does not matter any more once they are there.
 */
export function datesToldStand(told: DatesTold | null | undefined, job: { installDate: Date | null; deliveryMode: string | null; deliveryEta: Date | null }, delivery: DeliveryState): { date: boolean; all: boolean } {
  const dayOf = (d: Date | null): string | null => d?.toISOString().slice(0, 10) ?? null;
  const date = !!told && told.installDate === dayOf(job.installDate);
  const settled = delivery === 'DELIVERED' || delivery === 'NOTHING';
  return { date, all: date && (settled || ((told.deliveryMode ?? null) === job.deliveryMode && (told.deliveryEta ?? null) === dayOf(job.deliveryEta))) };
}

/**
 * What operations has to do for a job now, and what is waited for. One place for the job's own
 * page and for the workbench, which reads many jobs at once, so that both say the same. Nothing
 * for an order that is off the line or not with operations.
 */
export function jobTodo(source: JobTodoSource, settings: OperationsSettings, now: Date): OpsTodo[] {
  const { order, job } = source;
  if (order.sideState !== 'NONE' || !isWithOperations(order.stage)) return [];
  const timeZone = getConfig().timeZone;
  const applies = rebateApplies(order.hasRebate);
  const doneOn = order.jobDoneAt ? todayDateOnly(order.jobDoneAt, timeZone) : null;
  return opsTodo({
    stage: order.stage,
    job: opsJobFacts(job, source.supply),
    today: todayDateOnly(now, timeZone),
    datesEmail: datesEmailOf(source.notices, job, deliveryOf(job, source.supply), settings.notices.SCHEDULE.enabled).datesEmail,
    // Newest first: the first of each kind is its last attempt.
    notSent: NOTICE_KINDS.filter((kind) => ['FAILED', 'SKIPPED'].includes(source.notices.find((n) => n.kind === kind)?.status ?? '')),
    rebate: { applies, applied: !!job.rebateAppliedAt, received: !!job.rebateReceivedAt, dueOn: applies && doneOn ? addWorkingDays(doneOn, settings.rebateReminderDays) : null },
    rebateShift: source.rebateShift && !source.rebateShift.accepted ? source.rebateShift : null,
    outside: source.visits?.outside ?? null,
    visits: source.visits?.visits ?? [],
    formalities: source.formalities ?? [],
    variations: source.variations ?? [],
    waits: jobWaits(source, settings, timeZone),
    balance: { certificateOnFile: source.certificateOnFile, dueOn: balanceDueOn(order.jobDoneAt, settings, timeZone), withSales: !!job.balanceChaseAskedAt, paidSaid: !!job.balancePaidSaidAt, nothingDue: job.balanceAskedCents === 0 },
  });
}

/**
 * The lines of a job with their lights, from what its list of things to do is worked out from, so
 * that everybody who reads a job sees the same lights. Empty while the order is off the line or
 * not with operations.
 */
export function jobTracksOf(source: JobTodoSource, settings: OperationsSettings, now: Date): JobTrack[] {
  const { order, job } = source;
  if (order.sideState !== 'NONE' || !isWithOperations(order.stage)) return [];
  const items = opsItems(opsJobFacts(job, source.supply, order.jobDoneAt ? 'DONE' : null));
  return jobTracks({ stage: order.stage, items, todo: jobTodo(source, settings, now), rebate: { applies: rebateApplies(order.hasRebate), received: !!job.rebateReceivedAt }, certificateOnFile: source.certificateOnFile, visits: source.visits?.visits, formalities: source.formalities });
}

/**
 * The lines of a job nobody is working on: cancelled, on hold, or back with sales. Nothing is to do
 * on any of them, so each is settled as far as it got, or not on. Empty while the order is with
 * operations, where jobTracksOf has its lines.
 */
export function jobTracksAtRest(source: Pick<JobTodoSource, 'order' | 'job' | 'supply' | 'certificateOnFile' | 'visits' | 'formalities'>): JobTrack[] {
  const { order, job } = source;
  if (order.sideState === 'NONE' && isWithOperations(order.stage)) return [];
  const items = opsItems(opsJobFacts(job, source.supply, order.sideState === 'CANCELLED' ? 'CANCELLED' : order.jobDoneAt ? 'DONE' : null));
  const stage = order.stage === 'COMPLETED' ? 'COMPLETED' : order.jobDoneAt ? 'INSTALLED' : 'IN_PROGRESS';
  return jobTracks({ stage, items, todo: [], rebate: { applies: rebateApplies(order.hasRebate), received: !!job.rebateReceivedAt }, certificateOnFile: source.certificateOnFile, visits: source.visits?.visits, formalities: source.formalities });
}

/**
 * How the job stands with operations, for operations themselves and the managers, with everything
 * they arrange and note. Null before operations has accepted it, and for the salesperson, who
 * reads how far the job has got from getOrderProgress instead.
 */
export async function getOperationsView(ctx: Ctx, orderId: string): Promise<OperationsView | null> {
  const { order, view } = await requireOrderView(ctx.db, ctx, orderId);
  if ((view !== 'FULL' && view !== 'OPS') || !readsOpsSide(ctx)) return null;
  const row = await ctx.db.order.findUniqueOrThrow({ where: { id: order.id }, select: { handedOverAt: true, jobDoneAt: true, completedAt: true, hasRebate: true, opsJob: { include: OPS_JOB_WITH_INSTALLER } } });
  const job = row.opsJob;
  if (!job) return null;
  const closed: JobOver | null = order.sideState === 'CANCELLED' ? 'CANCELLED' : row.jobDoneAt ? 'DONE' : null;
  const supply = await loadJobSupply(ctx.db, job, closed);
  const items = opsItems(opsJobFacts(job, supply.supply, closed));
  const delivery = deliveryOf(job, supply.supply);
  const applies = rebateApplies(row.hasRebate);
  const settings = await getOperationsSettings(ctx.db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(nowOf(ctx), timeZone);
  const doneOn = row.jobDoneAt ? todayDateOnly(row.jobDoneAt, timeZone) : null;
  const rebateDue = doneOn ? addWorkingDays(doneOn, settings.rebateReminderDays) : null;
  const balanceDue = balanceDueOn(row.jobDoneAt, settings, timeZone);
  const balanceLate = !!balanceDue && today >= balanceDue;
  const paidSaidBy = job.balancePaidSaidById ? await ctx.db.user.findUnique({ where: { id: job.balancePaidSaidById }, select: { name: true } }) : null;
  const notices = await listNotices(ctx.db, order.id);
  const deposit = await ctx.db.deposit.findFirst({ where: { orderId: order.id, status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' } });
  const notes = await ctx.db.activity.findMany({
    where: { orderId: order.id, type: 'NOTE', payload: { path: ['opsNote'], equals: true } },
    select: { id: true, body: true, occurredAt: true, actor: { select: { name: true } } },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  const { datesEmail, scheduleUpToDate } = datesEmailOf(notices, job, delivery, settings.notices.SCHEDULE.enabled);
  const hasCertificate = await certificateOnFile(ctx.db, order.id);
  const awaited = (await goodsAwaited(ctx.db, [order.id])).get(order.id) ?? null;
  const shift = (await rebateShiftsOf(ctx.db, [order.id])).get(order.id) ?? null;
  const sold = order.stage === 'IN_PROGRESS' ? (await rebateBasisOf(ctx.db, [order.id])).get(order.id) : undefined;
  const visits = await visitViews(ctx.db, { orderId: order.id }, today);
  const visitRows = await ctx.db.visit.findMany({ where: { orderId: order.id }, select: { requestId: true, ...VISIT_FACTS_SELECT } });
  const source: JobTodoSource = { order: { stage: order.stage, sideState: order.sideState, jobDoneAt: row.jobDoneAt, hasRebate: row.hasRebate }, job, supply: supply.supply, notices, certificateOnFile: hasCertificate, awaited, rebateShift: shift, visits: visitsForTodo(visitRows), formalities: (await formalitiesOfJobs(ctx.db, [order.id], settings)).get(order.id), variations: (await variationsOfJobs(ctx.db, [order.id], settings)).get(order.id) };
  const todo = jobTodo(source, settings, nowOf(ctx));
  return {
    stage: order.stage,
    items,
    todo,
    tracks: jobTracksOf(source, settings, nowOf(ctx)),
    restTracks: jobTracksAtRest(source),
    job: Object.fromEntries(JOB_FIELDS.map((f) => [f, job[f]])) as JobFields,
    acceptedAt: row.handedOverAt,
    jobDoneAt: row.jobDoneAt,
    completedAt: row.completedAt,
    datesSettled: !!job.installDate && deliveryArranged(delivery),
    delivery: { state: delivery, on: job.deliveredOn, words: deliveryWords(delivery, job) },
    supply,
    waitsForGoods: order.stage === 'IN_PROGRESS' && waitsForGoods(supply.tracked ? supply.supply : null),
    rebateShift: shift,
    rebateAhead: sold ? rebateShiftAhead(sold, today) : null,
    visits,
    formalities: await listFormalities(ctx.db, order.id, { installed: !!row.jobDoneAt, today, settings }),
    connection: { party: job.caParty, appliedAt: job.caAppliedAt, approvedOn: job.caApprovedOn, by: jobWaits(source, settings, getConfig().timeZone).approval?.by ?? null },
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
      askedCents: job.balanceAskedCents,
      expected: await expectedBalance(ctx.db, order.id),
      dueOn: balanceDue,
      overdue: balanceLate && !row.completedAt,
      withSalesAt: job.balanceChaseAskedAt,
      canTakeBack: order.stage === 'INSTALLED' && !!job.balanceChaseAskedAt && !balanceLate && (await customerAskedForBalance(ctx.db, order.id, row.jobDoneAt)),
      paidSaidAt: job.balancePaidSaidAt,
      paidSaidBy: paidSaidBy?.name ?? null,
      amountCents: job.finalAmountCents,
      receivedOn: job.finalReceivedOn,
      note: job.finalNote,
    },
    deposit: deposit
      ? {
          id: deposit.id,
          confirmed: deposit.status === 'CONFIRMED',
          currency: deposit.currency,
          recordedCents: deposit.amountCents,
          receivedCents: deposit.status === 'CONFIRMED' ? (deposit.receivedAmountCents ?? deposit.amountCents) : null,
          receivedOn: deposit.receivedOn,
          bankReference: deposit.bankReference,
          correctedAt: deposit.correctedAt,
        }
      : null,
    notices,
    scheduleUpToDate,
    datesEmail,
    notes: notes.map((n) => ({ id: n.id, body: n.body, at: n.occurredAt, by: n.actor?.name ?? 'Operations' })),
  };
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
  /** What the customer was asked to pay when the job was done. Null: asked without an amount, or not kept. */
  askedCents: number | null;
  /** The day by which the customer is asked to pay. */
  balanceDueOn: Date | null;
  overdue: boolean;
  /** When the balance went to the salesperson to collect. Null: the customer's days still run. */
  withSalesAt: Date | null;
  /** When the salesperson said the customer has paid: the account is to be checked. Null: nobody has. */
  paidSaidAt: Date | null;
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
  // Read by whoever sees the account, and by whoever reads the report on what is owed. Confirming a payment stays with the first.
  if (ctx.actor.kind !== 'user' || !(can(ctx.actor, 'ops.handoffs') || can(ctx.actor, 'finance.deposits') || seesDeliveryReport(ctx.actor))) throw new ForbiddenError('Only operations, finance or a manager can read this.');
  const rows = await ctx.db.order.findMany({
    where: { stage: which === 'DUE' ? 'INSTALLED' : 'COMPLETED', sideState: 'NONE', opsJob: { isNot: null } },
    select: {
      id: true,
      orderNo: true,
      jobDoneAt: true,
      completedAt: true,
      customer: { select: { firstName: true, lastName: true } },
      owner: { select: { name: true } },
      opsJob: { select: { finalAmountCents: true, finalReceivedOn: true, finalNote: true, balanceChaseAskedAt: true, balancePaidSaidAt: true, balanceAskedCents: true } },
      quotes: { where: { isAccepted: true }, take: 1, select: AGREED_PRICE },
      deposits: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' }, take: 1, select: { amountCents: true, receivedAmountCents: true } },
    },
    orderBy: which === 'DUE' ? [{ jobDoneAt: 'asc' }] : [{ completedAt: 'desc' }],
    take: which === 'DUE' ? 500 : 100,
  });
  const settings = await getOperationsSettings(ctx.db);
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(nowOf(ctx), timeZone);
  return rows.map((o) => {
    const total = agreedTotalCents(o.quotes[0]);
    const deposit = o.deposits[0] ? (o.deposits[0].receivedAmountCents ?? o.deposits[0].amountCents) : null;
    const due = balanceDueOn(o.jobDoneAt, settings, timeZone);
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      customerName: fullName(o.customer),
      salesperson: o.owner?.name ?? null,
      totalCents: total,
      depositCents: deposit,
      balanceCents: total !== null && deposit !== null ? Math.max(0, total - deposit) : null,
      jobDoneAt: o.jobDoneAt,
      askedCents: o.opsJob?.balanceAskedCents ?? null,
      balanceDueOn: due,
      overdue: which === 'DUE' && !!due && today >= due,
      withSalesAt: o.opsJob?.balanceChaseAskedAt ?? null,
      paidSaidAt: o.opsJob?.balancePaidSaidAt ?? null,
      receivedCents: o.opsJob?.finalAmountCents ?? null,
      receivedOn: o.opsJob?.finalReceivedOn ?? null,
      completedAt: o.completedAt,
      note: o.opsJob?.finalNote ?? '',
    };
  });
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

export interface OperationsReminderResult {
  rebateReminders: number;
  /** Times whoever sees the account was told that a balance falls due the next working day. */
  balanceReminders: number;
  /** Balances that went to the salesperson because their day had come. */
  balancesToSales: number;
}

/**
 * After a job is done: operations is reminded once to apply for the rebate, where the job comes
 * with one. For the balance, whoever sees the account is told once, a working day before the
 * customer's days end, to record a payment that has come in; on the day itself a balance that is
 * still open goes to the salesperson to collect. Working days are counted from the day the job
 * was done. Public holidays are not known here and count as working days.
 */
export async function runOperationsReminders(base: Ctx | Db): Promise<OperationsReminderResult> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  const result: OperationsReminderResult = { rebateReminders: 0, balanceReminders: 0, balancesToSales: 0 };
  await withJobLock(ctx.db, 760105, async () => {
    const settings = await getOperationsSettings(ctx.db);
    const timeZone = getConfig().timeZone;
    const today = todayDateOnly(nowOf(ctx), timeZone);
    const candidates = await ctx.db.order.findMany({
      where: {
        sideState: 'NONE',
        jobDoneAt: { not: null },
        // Only jobs something can still be due for: a job without a rebate is not looked at again for one, nor is a
        // closed job, or one whose balance is with the salesperson or being checked, looked at for its balance.
        OR: [
          { OR: [{ hasRebate: null }, { hasRebate: true }], opsJob: { rebateAppliedAt: null, rebateRemindedAt: null } },
          { completedAt: null, opsJob: { balanceChaseAskedAt: null, balancePaidSaidAt: null } },
        ],
      },
      select: { id: true },
      orderBy: { jobDoneAt: 'asc' },
      take: 500,
    });
    for (const { id } of candidates) {
      await inTx(ctx.db, async (tx) => {
        await lockOrder(tx, id);
        const order = await tx.order.findUniqueOrThrow({ where: { id }, select: { id: true, orderNo: true, ownerId: true, customerId: true, stage: true, sideState: true, jobDoneAt: true, completedAt: true, hasRebate: true, opsJob: true, customer: { select: { firstName: true, lastName: true } } } });
        const job = order.opsJob;
        if (!job || !order.jobDoneAt || order.sideState !== 'NONE' || !isWithOperations(order.stage)) return;
        const passed = workingDaysBetween(todayDateOnly(order.jobDoneAt, timeZone), today);
        const now = nowOf(ctx);
        const name = `${order.customer.firstName} ${order.customer.lastName}`.trim();
        if (rebateApplies(order.hasRebate) && !job.rebateAppliedAt && !job.rebateRemindedAt && passed >= settings.rebateReminderDays) {
          await tx.opsJob.update({ where: { orderId: id }, data: { rebateRemindedAt: now } });
          await notifyRoles(tx, ctx, ['OPS'], { type: 'ops.rebate_due', title: `${order.orderNo}: apply for the rebate`, body: `The job for ${name} was done on ${formatDateOnly(todayDateOnly(order.jobDoneAt, timeZone))}.`, href: `/ops/orders/${id}#job-item-rebate`, orderId: id });
          result.rebateReminders++;
        }
        // The balance: the customer was asked when the job was done. Nothing is done for one that is paid, said to be paid, or with the salesperson already.
        if (order.stage !== 'INSTALLED' || order.completedAt || job.balanceChaseAskedAt || job.balancePaidSaidAt || job.balanceAskedCents === 0) return;
        const dueOn = formatDateOnly(addWorkingDays(todayDateOnly(order.jobDoneAt, timeZone), settings.balanceDays));
        if (!(await customerAskedForBalance(tx, id, order.jobDoneAt))) {
          // The e-mail that was to ask them failed or was held back, or the job was done before the customer was asked this way.
          await handBalanceToSales(tx, ctx, order, { byId: null, note: 'Nobody has asked the customer by e-mail.', body: `Nobody has asked ${name} for the balance by e-mail. Please ask them for it.` });
          const summary = 'Nobody asked the customer for the balance: handed to sales to collect';
          await addActivity(tx, ctx, { customerId: order.customerId, orderId: id, type: 'HANDOFF', summary });
          await audit(tx, ctx, { action: 'ops.balance_chase', entityType: 'Order', entityId: id, orderId: id, customerId: order.customerId, summary: `${order.orderNo}: nobody asked the customer for the balance, handed to sales`, after: { withSalesAt: now } });
          result.balancesToSales++;
        } else if (passed >= settings.balanceDays) {
          await handBalanceToSales(tx, ctx, order, {
            byId: null,
            note: `The customer was asked to pay by ${dueOn}. No payment has been recorded.`,
            body: `${name} was asked to pay by ${dueOn}, and no payment has been recorded. Please ask them for it.`,
          });
          const summary = 'Balance not paid by its day: handed to sales to collect';
          await addActivity(tx, ctx, { customerId: order.customerId, orderId: id, type: 'HANDOFF', summary, body: `It was due by ${dueOn}.` });
          await audit(tx, ctx, { action: 'ops.balance_chase', entityType: 'Order', entityId: id, orderId: id, customerId: order.customerId, summary: `${order.orderNo}: balance not paid by ${dueOn}, handed to sales`, after: { withSalesAt: now } });
          result.balancesToSales++;
        } else if (!job.balanceRemindedAt && settings.balanceDays > 1 && passed >= settings.balanceDays - 1) {
          await tx.opsJob.update({ where: { orderId: id }, data: { balanceRemindedAt: now } });
          await tellAccounts(tx, ctx, order, {
            type: 'ops.balance_due',
            title: `${order.orderNo}: the balance falls due on ${dueOn}`,
            body: `Record the final payment of ${name} if it has come in. A balance that is still open on that day goes to the salesperson to collect.`,
          });
          result.balanceReminders++;
        }
      });
    }
    return true;
  });
  return result;
}
