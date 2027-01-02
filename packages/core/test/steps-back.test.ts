// Every step that moves an order on can be taken back by whoever took it: a push, a refusal or a
// return to sales, an acceptance, "job done", a cancellation, "lost" and a refund marked as paid.
// What the step did by itself goes with it. What has left the CRM cannot be recalled, and the
// result says so. A step is refused only while a later one stands on it.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  NOTICE_DELAY_MINUTES,
  THANK_YOU_TAKEN_BACK,
  WELCOME_TAKEN_BACK,
  acceptHandoff,
  addPurchaseLine,
  askForBalance,
  cancelOrder,
  changeJobLine,
  confirmFinalPayment,
  createEquipment,
  createPurchaseOrder,
  createSupplier,
  createTask,
  createWarehouse,
  getOperationsView,
  getPurchaseOrder,
  listHandoffs,
  listNotices,
  listPaidRefunds,
  listPendingRefunds,
  listStock,
  markJobDone,
  markJobNotDone,
  markPurchaseArrived,
  parseDateOnly,
  pushOrder,
  recordStockCount,
  reopenFinalPayment,
  restoreCancelled,
  retryNotice,
  returnHandoff,
  setJobEquipment,
  setRefundStatus,
  undoAcceptance,
  undoReturn,
  withdrawPush,
} from '../src';
import { recordsTranslator } from '../src/i18n/records';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const third = { phone: '0400 777 888', email: 'third@example.com', address: '3 Third Rd' };
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const sam = () => as(w.sam, w.clock);
const manager = () => as(w.manager, w.clock);
const order = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const submissions = async (orderId: string) => (await db.handoffPackage.findMany({ where: { orderId }, orderBy: { version: 'asc' } })).map((p) => p.decision);
const told = (userId: string, type: string) => db.notification.count({ where: { userId, type } });
const said = async (orderId: string, summary: string) => (await db.activity.findMany({ where: { orderId, summary }, orderBy: { createdAt: 'asc' } })).map((a) => a.body);
const tasks = async (orderId: string, kind: string) => (await db.task.findMany({ where: { orderId, kind }, orderBy: { createdAt: 'asc' } })).map((t) => t.status);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('a push to operations', () => {
  it('is taken back by the salesperson while operations has not decided', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    expect(await listHandoffs(ops(), 'PENDING')).toHaveLength(1);
    // Another salesperson has no say on the order.
    await expect(withdrawPush(as(w.alex, w.clock), { orderId })).rejects.toMatchObject({ code: 'not_found' });

    await withdrawPush(sam(), { orderId });
    // The order is the salesperson's again as it was before the push. Operations can still open it: it has been theirs to look at.
    expect(await order(orderId)).toMatchObject({ stage: 'DEPOSIT_PAID', sideState: 'NONE', pushedAt: null, firstPushedAt: expect.any(Date) });
    expect(await submissions(orderId)).toEqual(['WITHDRAWN']);
    expect(await db.handoffPackage.findFirstOrThrow({ where: { orderId } })).toMatchObject({ decidedById: w.sam.id, decidedAt: expect.any(Date) });
    expect(await listHandoffs(ops(), 'PENDING')).toHaveLength(0);
    expect(await said(orderId, 'Push to operations withdrawn')).toEqual(['']);
    expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'handoff.withdraw' } })).toMatchObject({ actorId: w.sam.id, summary: 'NSW-0001: push to operations withdrawn' });
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.ops.id, type: 'handoff.withdrawn' } })).toMatchObject({ title: 'NSW-0001 was withdrawn by sales', href: `/ops/orders/${orderId}` });
    // There is nothing to take back twice, and nothing for operations to decide.
    await expect(withdrawPush(sam(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'This order is not waiting for operations.' });
    await expect(acceptHandoff(ops(), { orderId, depositReceived: true })).rejects.toMatchObject({ code: 'conflict' });
    await expect(returnHandoff(ops(), { orderId, reason: 'No bill.' })).rejects.toMatchObject({ code: 'conflict' });

    // It goes again when it is ready, as the next submission.
    expect(await pushOrder(sam(), { orderId })).toEqual({ version: 2 });
    expect(await order(orderId)).toMatchObject({ stage: 'PUSHED' });
    expect(await submissions(orderId)).toEqual(['WITHDRAWN', 'PENDING']);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await order(orderId)).toMatchObject({ stage: 'IN_PROGRESS' });
    // Once operations has accepted, the order is theirs to send back.
    await expect(withdrawPush(sam(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'Operations has already accepted this order. Ask them to send it back.' });
  });

  it('that followed a refusal leaves the order where the refusal left it', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await returnHandoff(ops(), { orderId, reason: 'The meter box photo is missing.' });
    expect(await tasks(orderId, 'RETURNED')).toEqual(['OPEN']);
    w.clock.advanceMinutes(5);
    await pushOrder(sam(), { orderId });
    // Pushing again was what the task asked for.
    expect(await tasks(orderId, 'RETURNED')).toEqual(['DONE']);
    w.clock.advanceMinutes(1);
    await withdrawPush(sam(), { orderId });

    const first = await db.handoffPackage.findFirstOrThrow({ where: { orderId, version: 1 } });
    expect(await order(orderId)).toMatchObject({ stage: 'RETURNED', pushedAt: first.pushedAt, returnCount: 1 });
    expect(await submissions(orderId)).toEqual(['RETURNED', 'WITHDRAWN']);
    expect(await said(orderId, 'Push to operations withdrawn (submission 2)')).toEqual(['']);
    // The salesperson has it to sort out again.
    expect(await tasks(orderId, 'RETURNED')).toEqual(['OPEN']);
    expect(await db.task.findFirstOrThrow({ where: { orderId, kind: 'RETURNED' } })).toMatchObject({ completedAt: null, completedById: null });
    // Sales has moved since: what operations said before the push is history now.
    await expect(undoReturn(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'Sales has pushed this order again since, and took that back. It comes again when they push it.' });
  });
});

describe('a refusal, and a return to sales', () => {
  it('a refusal is taken back by operations: the order waits for their decision again', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await returnHandoff(ops(), { orderId, reason: 'Wrong order: I meant the one below.' });
    expect(await order(orderId)).toMatchObject({ stage: 'RETURNED', returnCount: 1, returnedAt: expect.any(Date) });
    // Not for sales, and not for an order that was not sent back.
    await expect(undoReturn(sam(), { orderId })).rejects.toMatchObject({ code: 'forbidden' });

    await undoReturn(ops(), { orderId });
    expect(await order(orderId)).toMatchObject({ stage: 'PUSHED', returnCount: 0, returnedAt: null });
    expect(await db.handoffPackage.findFirstOrThrow({ where: { orderId } })).toMatchObject({ decision: 'PENDING', decidedById: null, decidedAt: null, acceptedAt: null, returnReason: '', returnMissing: [] });
    expect(await listHandoffs(ops(), 'PENDING')).toHaveLength(1);
    expect(await listHandoffs(ops(), 'RETURNED')).toHaveLength(0);
    // The salesperson has nothing to sort out, and is told so. What the refusal said stays on the timeline.
    expect(await tasks(orderId, 'RETURNED')).toEqual(['CANCELLED']);
    expect(await said(orderId, 'Refusal taken back by operations')).toEqual(['It had said: Wrong order: I meant the one below.']);
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'handoff.return_undone' } })).toMatchObject({
      title: 'NSW-0001: operations took the refusal back',
      body: 'It was refused by mistake. It waits for operations to accept it: there is nothing for you to sort out.',
    });
    expect(await told(w.manager.id, 'handoff.return_undone')).toBe(1);
    expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'handoff.return_undone' } })).toMatchObject({ actorId: w.ops.id, summary: 'NSW-0001: refusal taken back by operations' });
    await expect(undoReturn(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'This order was not sent back to sales.' });
    // And the order is accepted like any other.
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await order(orderId)).toMatchObject({ stage: 'IN_PROGRESS' });
  });

  it('a return after acceptance is taken back: the job is theirs again as it was, and is served again', async () => {
    const supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
    const panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
    const store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
    void supplierId;
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const accepted = await db.handoffPackage.findFirstOrThrow({ where: { orderId } });
    await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 6, otherSupply: 0 });
    w.clock.advanceMinutes(30);
    await returnHandoff(ops(), { orderId, reason: 'The customer will only talk to Sam.' });
    expect(await order(orderId)).toMatchObject({ stage: 'RETURNED', returnCount: 1 });
    // While it is with sales, stock that comes in is not kept for it.
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 6 }], takeBackKept: false });
    expect((await db.jobEquipment.findFirstOrThrow({ where: { orderId, equipmentId: panel } })).fromStock).toBe(0);

    w.clock.advanceMinutes(2);
    await undoReturn(ops(), { orderId });
    // Accepted as before, by whoever accepted it, on the day they did.
    expect(await db.handoffPackage.findFirstOrThrow({ where: { orderId } })).toMatchObject({ decision: 'ACCEPTED', decidedById: w.ops.id, decidedAt: accepted.acceptedAt, acceptedAt: accepted.acceptedAt, returnReason: '' });
    expect(await order(orderId)).toMatchObject({ stage: 'IN_PROGRESS', returnCount: 0, returnedAt: null });
    expect(await tasks(orderId, 'RETURNED')).toEqual(['CANCELLED']);
    expect(await said(orderId, 'Return to sales taken back by operations')).toEqual(['It had said: The customer will only talk to Sam.']);
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'handoff.return_undone' } })).toMatchObject({
      title: 'NSW-0001: operations took the return back',
      body: 'It came back to you by mistake. Operations goes on with the job: there is nothing for you to sort out.',
    });
    // The job is being arranged again, so the free stock is kept for it.
    expect(await db.jobEquipment.findFirstOrThrow({ where: { orderId, equipmentId: panel } })).toMatchObject({ fromStock: 6, stockWarehouseId: store });
    // Nothing went to the customer about any of this: one welcome, from the acceptance.
    expect((await listNotices(db, orderId)).map((n) => n.kind)).toEqual(['WELCOME']);
  });

  it('is not taken back once sales has pushed the order again', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await returnHandoff(ops(), { orderId, reason: 'The bill is unreadable.' });
    await pushOrder(sam(), { orderId });
    await expect(undoReturn(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'Sales has pushed this order again since. Decide on the new submission.' });
    expect(await submissions(orderId)).toEqual(['RETURNED', 'PENDING']);
  });
});

describe('an acceptance', () => {
  it('is taken back with what it did by itself: the deposit is unconfirmed and the welcome does not go', async () => {
    const { orderId, depositId } = await orderAt(w, 'PUSHED');
    const acceptedAt = w.clock.now();
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await db.deposit.findUniqueOrThrow({ where: { id: depositId! } })).toMatchObject({ status: 'CONFIRMED', decidedById: w.ops.id });
    // The welcome waits, so that an acceptance by mistake can be taken back without the customer having heard of it.
    const [welcome] = await listNotices(db, orderId);
    expect(welcome).toMatchObject({ kind: 'WELCOME', status: 'PENDING', dueAt: new Date(acceptedAt.getTime() + NOTICE_DELAY_MINUTES * 60_000) });
    await expect(undoAcceptance(sam(), { orderId })).rejects.toMatchObject({ code: 'forbidden' });

    w.clock.advanceMinutes(3);
    expect(await undoAcceptance(ops(), { orderId })).toEqual({ welcome: 'HELD_BACK', depositUnconfirmed: true });
    expect(await order(orderId)).toMatchObject({ stage: 'PUSHED', handedOverAt: null });
    expect(await db.handoffPackage.findFirstOrThrow({ where: { orderId } })).toMatchObject({ decision: 'PENDING', decidedById: null, decidedAt: null, acceptedAt: null });
    expect(await listHandoffs(ops(), 'PENDING')).toHaveLength(1);
    // Nobody has vouched for the deposit after all, and finance hears of it.
    expect(await db.deposit.findUniqueOrThrow({ where: { id: depositId! } })).toMatchObject({ status: 'PENDING', receivedAmountCents: null, receivedOn: null, decidedById: null, decidedAt: null });
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.fin.id, type: 'deposit.unconfirmed' } })).toMatchObject({ title: 'Deposit not confirmed after all: NSW-0001, $900.00', href: `/finance/deposits/${depositId}` });
    expect(await said(orderId, 'Deposit of $900.00 no longer confirmed as received')).toEqual(['It was confirmed with an acceptance that operations took back.']);
    // The welcome is held back, for good: it cannot be sent again from the page.
    expect((await listNotices(db, orderId))[0]).toMatchObject({ kind: 'WELCOME', status: 'SKIPPED', note: WELCOME_TAKEN_BACK, dueAt: null });
    await expect(retryNotice(ops(), { noticeId: welcome!.id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('was taken back') });
    expect(await said(orderId, 'Acceptance taken back by operations')).toEqual(['The welcome e-mail had not gone out, and does not go.']);
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'handoff.accept_undone' } })).toMatchObject({
      title: 'NSW-0001: operations took their acceptance back',
      body: 'It was accepted by mistake and waits for their decision again. The deposit is not confirmed after all.',
    });
    expect(await db.auditLog.count({ where: { orderId, action: { in: ['handoff.accept_undone', 'deposit.unconfirm'] } } })).toBe(2);
    await expect(undoAcceptance(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'This order is not accepted.' });

    // Accepted for good this time: the deposit is confirmed again, and the customer is welcomed, once.
    w.clock.advanceMinutes(1);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await order(orderId)).toMatchObject({ stage: 'IN_PROGRESS', handedOverAt: w.clock.now() });
    expect(await db.deposit.findUniqueOrThrow({ where: { id: depositId! } })).toMatchObject({ status: 'CONFIRMED' });
    expect((await listNotices(db, orderId)).map((n) => `${n.kind} ${n.status}`).sort()).toEqual(['WELCOME PENDING', 'WELCOME SKIPPED']);
    expect(await db.opsJob.count({ where: { orderId } })).toBe(1);
    // The reminder to apply for the connection approval came with the first acceptance and is not repeated.
    expect(await told(w.ops.id, 'ops.ca_due')).toBe(1);
  });

  it('says so when the welcome has already gone out, and leaves a deposit confirmed before alone', async () => {
    const { orderId, depositId } = await orderAt(w, 'ACCEPTED');
    // The welcome went out, and the job then went back to sales and came again.
    await db.customerNotice.updateMany({ where: { orderId, kind: 'WELCOME' }, data: { status: 'SENT', sentAt: w.clock.now(), nextAttemptAt: null } });
    w.clock.advanceDays(1);
    await returnHandoff(ops(), { orderId, reason: 'The customer wants a bigger battery.' });
    await pushOrder(sam(), { orderId });
    w.clock.advanceMinutes(10);
    const first = await db.handoffPackage.findFirstOrThrow({ where: { orderId, version: 1 } });
    await acceptHandoff(ops(), { orderId, depositReceived: true });

    w.clock.advanceMinutes(1);
    // This acceptance welcomed nobody and confirmed nothing: both were done the first time.
    expect(await undoAcceptance(ops(), { orderId })).toEqual({ welcome: 'NONE', depositUnconfirmed: false });
    expect(await db.deposit.findUniqueOrThrow({ where: { id: depositId! } })).toMatchObject({ status: 'CONFIRMED' });
    expect(await submissions(orderId)).toEqual(['RETURNED', 'PENDING']);
    // The day the order was handed over is that of the acceptance before.
    expect(await order(orderId)).toMatchObject({ stage: 'PUSHED', handedOverAt: first.acceptedAt });
    expect(await told(w.fin.id, 'deposit.unconfirmed')).toBe(0);

    // A first acceptance whose welcome is already with the customer: it cannot be recalled, and the result says so.
    const other = await orderAt(w, 'ACCEPTED', second);
    await db.customerNotice.updateMany({ where: { orderId: other.orderId, kind: 'WELCOME' }, data: { status: 'SENT', sentAt: w.clock.now(), nextAttemptAt: null } });
    expect(await undoAcceptance(ops(), { orderId: other.orderId })).toEqual({ welcome: 'SENT', depositUnconfirmed: true });
    expect(await said(other.orderId, 'Acceptance taken back by operations')).toEqual(['The customer has already received the welcome e-mail.']);
    // The next acceptance does not welcome them a second time.
    await acceptHandoff(ops(), { orderId: other.orderId, depositReceived: true });
    expect((await listNotices(db, other.orderId)).map((n) => `${n.kind} ${n.status}`)).toEqual(['WELCOME SENT']);
  });

  it('leaves the job’s list as operations left it when the same submission is accepted again', async () => {
    const panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 6, otherSupply: 0 });
    const job = () => db.opsJob.findUniqueOrThrow({ where: { orderId }, select: { listCheckDue: true, listCheckReason: true } });
    expect(await job()).toEqual({ listCheckDue: false, listCheckReason: null });

    // Taken back and accepted again: it is the submission the list was made for, so there is nothing to check again.
    await undoAcceptance(ops(), { orderId });
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await job()).toEqual({ listCheckDue: false, listCheckReason: null });
    expect(await said(orderId, 'Accepted again: the list is to be checked')).toEqual([]);

    // A new submission is another matter: sales took the order back in between, and what they pushed then may read differently.
    await undoAcceptance(ops(), { orderId });
    await withdrawPush(sam(), { orderId });
    expect(await pushOrder(sam(), { orderId })).toEqual({ version: 2 });
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await job()).toEqual({ listCheckDue: true, listCheckReason: 'ACCEPTED_AGAIN' });
  });

  it('takes a welcome that could not go out with it, and the next acceptance writes a new one', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    const { customerId } = await order(orderId);
    await db.customerEmail.deleteMany({ where: { customerId } });
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    // Nobody to write to: it waits for an address, and for somebody to send it again.
    expect((await listNotices(db, orderId))[0]).toMatchObject({ kind: 'WELCOME', status: 'SKIPPED', note: expect.stringContaining('no e-mail address on record') });

    expect(await undoAcceptance(ops(), { orderId })).toMatchObject({ welcome: 'HELD_BACK' });
    const [held] = await listNotices(db, orderId);
    expect(held).toMatchObject({ status: 'SKIPPED', note: WELCOME_TAKEN_BACK });
    // With an address on record, it is the next acceptance that welcomes the customer: not this e-mail, sent again.
    await db.customerEmail.create({ data: { id: 'cem_test', customerId, email: 'jane.new@example.com', isPrimary: true } });
    await expect(retryNotice(ops(), { noticeId: held!.id })).rejects.toMatchObject({ code: 'conflict', message: 'The step this e-mail followed was taken back. A new one is written when the step is taken again.' });
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect((await listNotices(db, orderId)).find((n) => n.status === 'PENDING')).toMatchObject({ kind: 'WELCOME', toAddress: 'jane.new@example.com' });
  });

  it('is not taken back once the job is marked as done', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    await expect(undoAcceptance(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'The job is marked as done. Take that back first.' });
  });
});

describe('job done', () => {
  let supplierId: string;
  let panel: string;
  let store: string;
  let poSeq = 0;
  const stockAt = async (equipmentId: string) => {
    const row = (await listStock(ops())).find((s) => s.warehouse.id === store)?.items.find((i) => i.equipmentId === equipmentId);
    return row ? { onShelf: row.onShelf, held: row.held, free: row.free } : { onShelf: 0, held: 0, free: 0 };
  };
  const line = async (orderId: string) => {
    const l = (await getOperationsView(ops(), orderId))!.supply.lines.find((x) => x.equipmentId === panel)!;
    return { id: l.id, fromStock: l.fromStock, at: l.stockWarehouseId, missing: l.missing };
  };
  /** A purchase order with one line of panels, for a job or for stock. Returns the purchase order and the line. */
  const ordered = async (quantity: number, orderId: string | null) => {
    const { id } = await createPurchaseOrder(ops(), { supplierId, poNumber: `PO-${++poSeq}`, quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null });
    await addPurchaseLine(ops(), { purchaseOrderId: id, equipmentId: panel, quantity, orderId });
    return { id, lineId: (await getPurchaseOrder(ops(), id)).lines[0]!.id };
  };
  const arrives = (po: { id: string; lineId: string }, orderId: string | null) =>
    markPurchaseArrived(ops(), { purchaseOrderId: po.id, lineIds: [po.lineId], arrivedOn: day('2026-11-10'), freightCents: null, places: { [orderId ?? 'stock']: store } });

  beforeEach(async () => {
    poSeq = 0;
    supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
    panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
    store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  });

  it('is taken back: nothing is asked of the customer, and the thank-you does not go', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await expect(markJobNotDone(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'This job is not marked as done.' });
    w.clock.advanceDays(3);
    await markJobDone(ops(), { orderId });
    // Operations handed the balance to the salesperson as well, before its day.
    await askForBalance(ops(), { orderId });
    expect(await tasks(orderId, 'BALANCE')).toEqual(['OPEN']);
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ balanceAskedCents: 810_000, balanceChaseAskedAt: expect.any(Date) });
    await expect(markJobNotDone(sam(), { orderId })).rejects.toMatchObject({ code: 'forbidden' });

    w.clock.advanceMinutes(4);
    expect(await markJobNotDone(ops(), { orderId })).toEqual({ thankYou: 'HELD_BACK', countAgain: false });
    expect(await order(orderId)).toMatchObject({ stage: 'IN_PROGRESS', jobDoneAt: null, jobDoneById: null, undo: null });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ balanceAskedCents: null, balanceChaseAskedAt: null, balanceChaseAskedById: null, balanceRemindedAt: null });
    // Nobody is to collect a balance that is not due.
    expect(await tasks(orderId, 'BALANCE')).toEqual(['CANCELLED']);
    const thanks = (await listNotices(db, orderId)).find((n) => n.kind === 'JOB_DONE')!;
    expect(thanks).toMatchObject({ status: 'SKIPPED', note: THANK_YOU_TAKEN_BACK });
    await expect(retryNotice(ops(), { noticeId: thanks.id })).rejects.toMatchObject({ code: 'conflict' });
    expect(await said(orderId, 'Job marked as not done after all')).toEqual(['The thank-you e-mail had not gone out, and does not go.']);
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'ops.job_done_undone' } })).toMatchObject({
      title: 'NSW-0001: the installation is not done after all',
      body: 'Operations took it back. Nothing is asked of the customer for now.',
    });
    expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'ops.job_done_undone' } })).toMatchObject({ actorId: w.ops.id });
    expect((await getOperationsView(ops(), orderId))!.balance).toMatchObject({ askedCents: null, withSalesAt: null });

    // Done for good, later: the customer is thanked then, with a letter of its own.
    w.clock.advanceDays(2);
    await markJobDone(ops(), { orderId });
    expect(await order(orderId)).toMatchObject({ stage: 'INSTALLED', jobDoneAt: w.clock.now() });
    expect((await listNotices(db, orderId)).filter((n) => n.kind === 'JOB_DONE').map((n) => n.status).sort()).toEqual(['PENDING', 'SKIPPED']);
  });

  it('says so when the thank-you is already with the customer, and waits for the final payment to be taken back first', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    await db.customerNotice.updateMany({ where: { orderId, kind: 'JOB_DONE' }, data: { status: 'SENT', sentAt: w.clock.now(), nextAttemptAt: null } });
    await confirmFinalPayment(ops(), { orderId, amountCents: 810_000 });
    await expect(markJobNotDone(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'The final payment is recorded and the job is closed. Take the payment back first.' });
    await reopenFinalPayment(as(w.fin, w.clock), { orderId, reason: 'Entered on the wrong order.' });

    expect(await markJobNotDone(ops(), { orderId })).toEqual({ thankYou: 'SENT', countAgain: false });
    expect(await said(orderId, 'Job marked as not done after all')).toEqual(['The customer has already received the thank-you e-mail that asks for the balance.']);
    expect((await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'ops.job_done_undone' } })).body).toBe(
      'Operations took it back. The customer has already received the thank-you e-mail that asks for the balance: there is nothing to collect yet.',
    );
    expect(await order(orderId)).toMatchObject({ stage: 'IN_PROGRESS' });
  });

  it('looks at the thank-you of the step that is taken back, not at one from before', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await markJobDone(ops(), { orderId });
    expect(await markJobNotDone(ops(), { orderId })).toEqual({ thankYou: 'HELD_BACK', countAgain: false });
    // Done again the next day, and this time the letter goes out before anybody notices.
    w.clock.advanceDays(1);
    await markJobDone(ops(), { orderId });
    await db.customerNotice.updateMany({ where: { orderId, kind: 'JOB_DONE', status: 'PENDING' }, data: { status: 'SENT', sentAt: w.clock.now(), nextAttemptAt: null } });
    w.clock.advanceMinutes(30);
    expect(await markJobNotDone(ops(), { orderId })).toEqual({ thankYou: 'SENT', countAgain: false });
    // The one that was held back the first time stays as it is.
    expect((await listNotices(db, orderId)).filter((n) => n.kind === 'JOB_DONE').map((n) => n.status).sort()).toEqual(['SENT', 'SKIPPED']);
  });

  it('gives the job its goods back: what it used is on the shelf again, and what was on order comes in for it', async () => {
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 12 }], takeBackKept: false });
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 20, otherSupply: 0 });
    // Twelve from the shelf, five that came in for it, and three still on their way.
    const cameIn = await ordered(5, orderId);
    await arrives(cameIn, orderId);
    const coming = await ordered(3, orderId);
    expect(await line(orderId)).toMatchObject({ fromStock: 12, at: store, missing: 0 });
    expect(await stockAt(panel)).toEqual({ onShelf: 17, held: 17, free: 0 });

    w.clock.advanceDays(1);
    await markJobDone(ops(), { orderId });
    // The job used what it held, and the delivery that had not come is for stock.
    expect(await stockAt(panel)).toEqual({ onShelf: 0, held: 0, free: 0 });
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: coming.lineId } })).toMatchObject({ orderId: null, stockSince: w.clock.now() });
    expect((await order(orderId)).undo).toMatchObject({ step: 'DONE', poLines: [coming.lineId] });

    w.clock.advanceMinutes(5);
    await markJobNotDone(ops(), { orderId });
    // As it was before the click.
    expect(await stockAt(panel)).toEqual({ onShelf: 17, held: 17, free: 0 });
    expect(await line(orderId)).toMatchObject({ fromStock: 12, at: store, missing: 0 });
    // What it had used is in the ledger twice: off the shelf, and back on it.
    expect((await db.stockMovement.findMany({ where: { orderId, reason: 'USED' }, orderBy: { id: 'asc' } })).map((m) => [m.quantity, m.reversesId !== null])).toEqual([[-17, false], [17, true]]);
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: coming.lineId } })).toMatchObject({ orderId, stockSince: null });
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: cameIn.lineId } })).toMatchObject({ orderId, stockSince: null });
    const [stock] = await said(orderId, 'Stock after the job was opened again');
    expect(stock).toBe('Held for the job again at Main warehouse: 17 × Helio 440 W panel\nOn order for the job again: PO PO-2: 3 × Helio 440 W panel');
    // In Chinese, with the names as they are.
    expect(recordsTranslator('zh').retell(stock!)).toBe('在 Main warehouse 重新留给工单：17 × Helio 440 W panel\n已订未到，重新给这张工单：订货单 PO-2：3 × Helio 440 W panel');
    // The delivery comes in for the job, as it would have.
    await arrives(coming, orderId);
    expect(await stockAt(panel)).toEqual({ onShelf: 20, held: 20, free: 0 });

    // Done again, it is settled again like the first time.
    await markJobDone(ops(), { orderId });
    expect(await stockAt(panel)).toEqual({ onShelf: 0, held: 0, free: 0 });
  });

  it('puts back what it used while the other jobs keep theirs', async () => {
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 10 }], takeBackKept: false });
    const a = (await orderAt(w, 'ACCEPTED')).orderId;
    await setJobEquipment(ops(), { orderId: a, equipmentId: panel, quantity: 10, otherSupply: 4 });
    w.clock.advanceMinutes(1);
    const b = (await orderAt(w, 'ACCEPTED', second)).orderId;
    await setJobEquipment(ops(), { orderId: b, equipmentId: panel, quantity: 3, otherSupply: 0 });
    w.clock.advanceMinutes(1);
    const c = (await orderAt(w, 'ACCEPTED', third)).orderId;
    await setJobEquipment(ops(), { orderId: c, equipmentId: panel, quantity: 2, otherSupply: 0 });
    // Six for the first job, three for the second, and the one that is left for the third.
    expect(await line(a)).toMatchObject({ fromStock: 6, missing: 0 });
    expect(await line(b)).toMatchObject({ fromStock: 3, missing: 0 });
    expect(await line(c)).toMatchObject({ fromStock: 1, missing: 1 });

    await markJobDone(ops(), { orderId: a });
    expect(await stockAt(panel)).toEqual({ onShelf: 4, held: 4, free: 0 });
    // One more turns up in a count, and the third job gets the one it waited for.
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 5 }], takeBackKept: false });
    expect(await line(c)).toMatchObject({ fromStock: 2, missing: 0 });

    w.clock.advanceMinutes(5);
    await markJobNotDone(ops(), { orderId: a });
    // The six are back on the shelf and the first job's again. Nobody else gives anything up.
    expect(await stockAt(panel)).toEqual({ onShelf: 11, held: 11, free: 0 });
    expect(await line(a)).toMatchObject({ fromStock: 6, at: store, missing: 0 });
    expect(await line(b)).toMatchObject({ fromStock: 3 });
    expect(await line(c)).toMatchObject({ fromStock: 2 });
    expect(await said(b, 'Stock no longer kept for the job')).toEqual([]);
    expect(await said(a, 'Stock after the job was opened again')).toEqual(['Held for the job again at Main warehouse: 6 × Helio 440 W panel']);
  });

  it('takes back what the CRM gave to another job since', async () => {
    const a = (await orderAt(w, 'ACCEPTED')).orderId;
    await setJobEquipment(ops(), { orderId: a, equipmentId: panel, quantity: 6, otherSupply: 0 });
    // Ten were ordered for it, four more than it needs, and they are at the warehouse.
    const cameIn = await ordered(10, a);
    await arrives(cameIn, a);
    expect(await stockAt(panel)).toEqual({ onShelf: 10, held: 10, free: 0 });
    await markJobDone(ops(), { orderId: a });
    // It used six. The four it did not use are free stock.
    expect(await stockAt(panel)).toEqual({ onShelf: 4, held: 0, free: 4 });
    w.clock.advanceMinutes(1);
    const b = (await orderAt(w, 'ACCEPTED', second)).orderId;
    await setJobEquipment(ops(), { orderId: b, equipmentId: panel, quantity: 3, otherSupply: 0 });
    expect(await line(b)).toMatchObject({ fromStock: 3, missing: 0 });

    w.clock.advanceMinutes(5);
    await markJobNotDone(ops(), { orderId: a });
    // All ten are held for the first job again, as before the click. The later job gives back what it was given, and is told why.
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: cameIn.lineId } })).toMatchObject({ orderId: a, stockSince: null });
    expect(await stockAt(panel)).toEqual({ onShelf: 10, held: 10, free: 0 });
    expect(await line(b)).toMatchObject({ fromStock: 0, missing: 3 });
    expect(await said(b, 'Stock no longer kept for the job')).toEqual([expect.stringContaining('A job that held these goods was marked as done by mistake, and is being arranged again.\nNo longer kept at Main warehouse: 3 × Helio 440 W panel')]);
    expect(await said(a, 'Stock after the job was opened again')).toEqual(['Held for the job again at Main warehouse: 6 × Helio 440 W panel']);
    // The reason is one of the texts that are told in Chinese.
    expect(recordsTranslator('zh').retell('A job that held these goods was marked as done by mistake, and is being arranged again.')).toBe('原先留着这些货的一张工单被误标为安装已完成，现在重新安排。');
  });

  it('gives way to what a person took for another job since, and is served again from what is free', async () => {
    const a = (await orderAt(w, 'ACCEPTED')).orderId;
    await setJobEquipment(ops(), { orderId: a, equipmentId: panel, quantity: 6, otherSupply: 0 });
    const cameIn = await ordered(10, a);
    await arrives(cameIn, a);
    await markJobDone(ops(), { orderId: a });
    expect(await stockAt(panel)).toEqual({ onShelf: 4, held: 0, free: 4 });
    // Somebody takes the four that are left for another job, by hand.
    w.clock.advanceMinutes(1);
    const c = (await orderAt(w, 'ACCEPTED', second)).orderId;
    await setJobEquipment(ops(), { orderId: c, equipmentId: panel, quantity: 4, otherSupply: 0 });
    await changeJobLine(ops(), { orderId: c, lineId: (await line(c)).id, quantity: 4, stockByHand: true, fromStock: 4, stockWarehouseId: store });
    expect(await stockAt(panel)).toEqual({ onShelf: 4, held: 4, free: 0 });

    w.clock.advanceMinutes(5);
    await markJobNotDone(ops(), { orderId: a });
    // Ten are on the shelf again, and both jobs cannot hold fourteen. What a person decided stays: the delivery
    // that came in for the first job is stock, and the job takes the six it needs from what is free.
    expect(await line(c)).toMatchObject({ fromStock: 4, missing: 0 });
    expect(await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: cameIn.lineId } })).toMatchObject({ orderId: null, stockSince: w.clock.now() });
    expect(await line(a)).toMatchObject({ fromStock: 6, at: store, missing: 0 });
    expect(await stockAt(panel)).toEqual({ onShelf: 10, held: 10, free: 0 });
    expect(await said(c, 'Stock no longer kept for the job')).toEqual([]);
    const [stock] = await said(a, 'Stock after the job was opened again');
    expect(stock).toBe('Held for the job again at Main warehouse: 6 × Helio 440 W panel\nTaken for other jobs since, and no longer held for this one: 10 × Helio 440 W panel at Main warehouse');
    expect(recordsTranslator('zh').retell(stock!)).toBe('在 Main warehouse 重新留给工单：6 × Helio 440 W panel\n之后已被别的工单取走，不再留给这张工单：10 × Helio 440 W panel（Main warehouse）');
  });
});

describe('a cancellation', () => {
  it('is taken back by whoever could cancel: the order stands where it stood, with its tasks', async () => {
    const { orderId } = await orderAt(w, 'PUSHED');
    await createTask(sam(), { orderId, title: 'Ring about the meter box', dueAt: new Date(w.clock.now().getTime() + 86_400_000) });
    w.clock.advanceMinutes(1);
    await cancelOrder(sam(), { orderId, note: 'Clicked on the wrong order.', refundStatus: 'PENDING' });
    expect(await order(orderId)).toMatchObject({ sideState: 'CANCELLED', refundStatus: 'PENDING' });
    expect(await submissions(orderId)).toEqual(['WITHDRAWN']);
    expect(await listPendingRefunds(as(w.fin, w.clock))).toHaveLength(1);
    await expect(restoreCancelled(as(w.alex, w.clock), { orderId })).rejects.toMatchObject({ code: 'not_found' });
    await expect(restoreCancelled(ops(), { orderId })).rejects.toMatchObject({ code: 'forbidden' });

    w.clock.advanceMinutes(2);
    expect(await restoreCancelled(sam(), { orderId })).toEqual({ notices: 0 });
    expect(await order(orderId)).toMatchObject({ sideState: 'NONE', stage: 'PUSHED', cancelledAt: null, cancelNote: '', refundStatus: 'NOT_REQUIRED', undo: null });
    // Back in operations' inbox as the same submission, and they are told.
    expect(await submissions(orderId)).toEqual(['PENDING']);
    expect(await db.handoffPackage.findFirstOrThrow({ where: { orderId } })).toMatchObject({ decidedAt: null, returnReason: '' });
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.ops.id, type: 'handoff.pushed', title: { contains: 'back in your inbox' } } })).toMatchObject({ href: `/ops/orders/${orderId}` });
    // The tasks the cancellation closed are open again.
    expect((await db.task.findMany({ where: { orderId, kind: 'MANUAL' } })).map((t) => t.status)).toEqual(['OPEN']);
    // No refund is to be paid, and finance hears of it.
    expect(await listPendingRefunds(as(w.fin, w.clock))).toHaveLength(0);
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.fin.id, type: 'refund.cancelled' } })).toMatchObject({ title: 'No refund for NSW-0001 after all' });
    expect(await said(orderId, 'Cancellation taken back: the order is open again')).toEqual(['It had said: Clicked on the wrong order.']);
    expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'order.uncancel' } })).toMatchObject({ actorId: w.sam.id, summary: 'NSW-0001: cancellation taken back' });
    // The managers hear of it where they heard of the cancellation.
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.manager.id, type: 'order.uncancelled' } })).toMatchObject({ title: 'NSW-0001 is open again: its cancellation was taken back' });
    await expect(restoreCancelled(sam(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'This order is not cancelled.' });
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    expect(await order(orderId)).toMatchObject({ stage: 'IN_PROGRESS' });
  });

  it('lets the e-mail go that was on its way to the customer when the order was cancelled', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const welcome = async () => {
      const [n] = await listNotices(db, orderId);
      return { status: n!.status, note: n!.note, dueAt: n!.dueAt };
    };
    const acceptedAt = w.clock.now();
    expect(await welcome()).toEqual({ status: 'PENDING', note: '', dueAt: new Date(acceptedAt.getTime() + NOTICE_DELAY_MINUTES * 60_000) });

    // Cancelled before the welcome went out: nothing goes to a customer whose order is off.
    w.clock.advanceMinutes(3);
    await cancelOrder(ops(), { orderId, note: 'Cancelled the wrong job.', refundStatus: 'NOT_REQUIRED' });
    expect(await welcome()).toEqual({ status: 'SKIPPED', note: 'The order was cancelled before this went out.', dueAt: null });
    await expect(retryNotice(ops(), { noticeId: (await listNotices(db, orderId))[0]!.id })).rejects.toMatchObject({ code: 'conflict', message: 'This order has been cancelled.' });

    // Taken back: the order goes ahead, so the welcome goes after all, after the wait that follows a step.
    w.clock.advanceMinutes(1);
    expect(await restoreCancelled(ops(), { orderId })).toEqual({ notices: 1 });
    expect(await welcome()).toEqual({ status: 'PENDING', note: '', dueAt: new Date(w.clock.now().getTime() + NOTICE_DELAY_MINUTES * 60_000) });
    expect(await said(orderId, 'Cancellation taken back: the order is open again')).toEqual(['It had said: Cancelled the wrong job.\nWhat was on its way to the customer when the order was cancelled goes out in a few minutes.']);
    expect(recordsTranslator('zh').retell('What was on its way to the customer when the order was cancelled goes out in a few minutes.')).toBe('取消时正要发给客户的邮件，过几分钟发出。');
    // It is the acceptance's welcome still: taking the acceptance back holds it for good.
    expect(await undoAcceptance(ops(), { orderId })).toMatchObject({ welcome: 'HELD_BACK' });
    expect(await welcome()).toMatchObject({ status: 'SKIPPED', note: WELCOME_TAKEN_BACK });

    // One that had gone out before the order was cancelled is not sent twice.
    const other = await orderAt(w, 'ACCEPTED', second);
    await db.customerNotice.updateMany({ where: { orderId: other.orderId, kind: 'WELCOME' }, data: { status: 'SENT', sentAt: w.clock.now(), nextAttemptAt: null } });
    await cancelOrder(ops(), { orderId: other.orderId, note: 'Cancelled the wrong job.', refundStatus: 'NOT_REQUIRED' });
    expect(await restoreCancelled(ops(), { orderId: other.orderId })).toEqual({ notices: 0 });
    expect((await listNotices(db, other.orderId)).map((n) => n.status)).toEqual(['SENT']);
  });

  it('stays once the deposit is marked as refunded, until finance sets that back', async () => {
    const { orderId } = await orderAt(w, 'DEPOSIT_PAID');
    const fin = as(w.fin, w.clock);
    await cancelOrder(sam(), { orderId, note: 'Customer changed their mind.', refundStatus: 'PENDING' });
    await setRefundStatus(fin, { orderId, refundStatus: 'REFUNDED' });
    expect((await listPaidRefunds(fin)).map((o) => o.id)).toEqual([orderId]);
    await expect(restoreCancelled(sam(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'The deposit is marked as refunded. If it was not paid back, finance sets that right first.' });

    // Marked as paid by mistake: finance sets it back, and it is to be paid again.
    await setRefundStatus(fin, { orderId, refundStatus: 'PENDING' });
    expect(await listPaidRefunds(fin)).toHaveLength(0);
    expect((await listPendingRefunds(fin)).map((o) => o.id)).toEqual([orderId]);
    expect(await said(orderId, 'Refund status: Refund to be paid')).toHaveLength(1);
    await restoreCancelled(manager(), { orderId });
    expect(await order(orderId)).toMatchObject({ sideState: 'NONE', stage: 'DEPOSIT_PAID' });
  });

  it('gives an accepted job its goods back, as far as they are still there', async () => {
    const supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
    const panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
    const store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
    const stockAt = async () => {
      const row = (await listStock(ops())).find((s) => s.warehouse.id === store)!.items.find((i) => i.equipmentId === panel)!;
      return { onShelf: row.onShelf, held: row.held, free: row.free };
    };
    const lineOf = async (orderId: string) => {
      const l = (await getOperationsView(ops(), orderId))!.supply.lines.find((x) => x.equipmentId === panel)!;
      return { fromStock: l.fromStock, at: l.stockWarehouseId, missing: l.missing };
    };
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 6 }], takeBackKept: false });
    const a = (await orderAt(w, 'ACCEPTED')).orderId;
    await setJobEquipment(ops(), { orderId: a, equipmentId: panel, quantity: 12, otherSupply: 0 });
    // Six from the shelf, four that came in for it and two on their way.
    const first = await createPurchaseOrder(ops(), { supplierId, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: day('2026-11-10'), payBy: null });
    await addPurchaseLine(ops(), { purchaseOrderId: first.id, equipmentId: panel, quantity: 4, orderId: a });
    const cameIn = (await getPurchaseOrder(ops(), first.id)).lines[0]!.id;
    await markPurchaseArrived(ops(), { purchaseOrderId: first.id, lineIds: [cameIn], arrivedOn: day('2026-11-10'), freightCents: null, places: { [a]: store } });
    const next = await createPurchaseOrder(ops(), { supplierId, poNumber: 'PO-2', quoteNumber: 'SQ-2', orderedOn: day('2026-11-10'), payBy: null });
    await addPurchaseLine(ops(), { purchaseOrderId: next.id, equipmentId: panel, quantity: 2, orderId: a });
    const coming = (await getPurchaseOrder(ops(), next.id)).lines[0]!.id;
    expect(await stockAt()).toEqual({ onShelf: 10, held: 10, free: 0 });
    // A later job waits for three.
    w.clock.advanceMinutes(1);
    const b = (await orderAt(w, 'ACCEPTED', second)).orderId;
    await setJobEquipment(ops(), { orderId: b, equipmentId: panel, quantity: 3, otherSupply: 0 });
    expect(await lineOf(b)).toEqual({ fromStock: 0, at: null, missing: 3 });

    w.clock.advanceMinutes(1);
    await cancelOrder(ops(), { orderId: a, note: 'Wrong job.', refundStatus: 'PENDING' });
    // Everything it held is free, and the job that waited has its three.
    expect(await lineOf(b)).toEqual({ fromStock: 3, at: store, missing: 0 });
    expect(await stockAt()).toEqual({ onShelf: 10, held: 3, free: 7 });
    expect(await db.purchaseOrderLine.findMany({ where: { id: { in: [cameIn, coming] } }, select: { orderId: true } })).toEqual([{ orderId: null }, { orderId: null }]);
    expect((await order(a)).undo).toMatchObject({ step: 'CANCELLED', stock: [{ fromStock: 6, warehouseId: store }] });

    w.clock.advanceMinutes(3);
    await expect(restoreCancelled(sam(), { orderId: a })).rejects.toMatchObject({ code: 'forbidden' });
    await restoreCancelled(manager(), { orderId: a });
    // As before the cancellation: its six from the shelf, the four that came in, and the two on their way.
    expect(await order(a)).toMatchObject({ sideState: 'NONE', stage: 'IN_PROGRESS' });
    expect(await lineOf(a)).toEqual({ fromStock: 6, at: store, missing: 0 });
    expect(await db.purchaseOrderLine.findMany({ where: { id: { in: [cameIn, coming] } }, select: { orderId: true, stockSince: true } })).toEqual([{ orderId: a, stockSince: null }, { orderId: a, stockSince: null }]);
    expect(await stockAt()).toEqual({ onShelf: 10, held: 10, free: 0 });
    // The later job gave back what it had been given, and is told why.
    expect(await lineOf(b)).toEqual({ fromStock: 0, at: null, missing: 3 });
    expect(await said(b, 'Stock no longer kept for the job')).toEqual([expect.stringContaining('An order that held these goods was cancelled by mistake, and is open again.\nNo longer kept at Main warehouse: 3 × Helio 440 W panel')]);
    const [stock] = await said(a, 'Stock after the order was opened again');
    expect(stock).toBe('On order for the job again: PO PO-2: 2 × Helio 440 W panel\nHeld for the job again: PO PO-1: 4 × Helio 440 W panel at Main warehouse');
    expect(recordsTranslator('zh').retell(stock!)).toBe('已订未到，重新给这张工单：订货单 PO-2：2 × Helio 440 W panel\n重新留给工单：订货单 PO-1：4 × Helio 440 W panel（Main warehouse）');
    // Operations hears that it is open again, with what became of the goods.
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.ops.id, type: 'handoff.restored', orderId: a } })).toMatchObject({ title: 'NSW-0001 is open again: its cancellation was taken back' });
  });
});
