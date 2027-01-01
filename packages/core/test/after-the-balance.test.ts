// What the final payment leaves open. The balance does not wait for the certificate of compliance,
// so a job may be closed with things still to do on it: those stay on operations' desk, and can
// still be done. And a thank-you that had not gone out yet does not ask for what has arrived.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BALANCE_ARRIVED_FIRST,
  askForBalance,
  bookInstallation,
  confirmFinalPayment,
  createInstaller,
  createTask,
  deleteDocument,
  getOperationsSettings,
  getOperationsView,
  listNotices,
  markJobDone,
  opsWorkbench,
  parseDateOnly,
  reopenFinalPayment,
  retryNotice,
  setHasRebate,
  setRebateApplied,
  setRebateReceived,
  setTaskStatus,
  taskOpensAgainByHand,
  updateOperationsSettings,
  updateOpsJob,
  uploadDocument,
  type OpsJobInput,
} from '../src';
import { as, docType, goodsFromStock, makeUser, pdf, resetDb, stream, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
const at = (iso: string) => {
  w.clock.current = new Date(iso);
};
const ops = () => as(w.ops, w.clock);
const fin = () => as(w.fin, w.clock);
const file = async (who: World['ops'], orderId: string, key: string, name: string) => uploadDocument(as(who, w.clock), { orderId, typeId: (await docType(key)).id, fileName: name, body: stream(pdf(name)) });
const thanks = async (orderId: string) => (await listNotices(db, orderId)).find((n) => n.kind === 'JOB_DONE')!;
const todo = async (orderId: string) => (await getOperationsView(ops(), orderId))!.todo.map((i) => `${i.state} ${i.key}`);
/** What operations' workbench says of an order: what is to do on it, or that it is not there. */
const onDesk = async (orderId: string) => {
  const bench = await opsWorkbench(ops());
  const row = [...bench.todo, ...bench.waiting].find((r) => r.orderId === orderId);
  return row ? { status: row.status.key, actions: row.actions.map((a) => a.key), waitingFor: row.waitingFor } : null;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('a thank-you that asks for the balance', () => {
  it('is held back when the balance arrives before it has gone out, and goes after all when the payment is taken back', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    at('2026-11-18T23:00:00Z');
    await markJobDone(ops(), { orderId });
    expect(await thanks(orderId)).toMatchObject({ status: 'PENDING', dueAt: new Date('2026-11-18T23:10:00Z') });

    // Five minutes later, before the letter has left, the money is found in the account.
    at('2026-11-18T23:05:00Z');
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect(await thanks(orderId)).toMatchObject({ status: 'SKIPPED', note: BALANCE_ARRIVED_FIRST, dueAt: null });
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Thank-you e-mail held back' } })).toMatchObject({ body: 'It had not gone out yet and asks for the balance, which has arrived.', opsSide: true });
    // Nobody sends it by hand either.
    await expect(retryNotice(ops(), { noticeId: (await thanks(orderId)).id })).rejects.toMatchObject({ code: 'conflict', message: 'The balance has arrived, and this e-mail asks for it. It is not sent again.' });

    // The transfer was for another job: the balance is owed after all, and the customer is asked for it.
    at('2026-11-19T01:00:00Z');
    await reopenFinalPayment(fin(), { orderId, reason: 'The transfer was for another job.' });
    expect(await thanks(orderId)).toMatchObject({ status: 'PENDING', note: '', dueAt: new Date('2026-11-19T01:10:00Z') });
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Thank-you e-mail goes out after all' } })).toMatchObject({ body: 'It asks for the balance, and goes out in a few minutes.' });
    // The letter counts as having asked, so the days run as they did.
    expect((await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'balance')).toMatchObject({ state: 'WAITING', title: 'The balance' });
  });

  it('is held back as well when it had failed and waited to be sent again', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await markJobDone(ops(), { orderId });
    const letter = await thanks(orderId);
    await db.customerNotice.update({ where: { id: letter.id }, data: { status: 'FAILED', nextAttemptAt: null, note: 'The mailbox refused it.' } });
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect(await thanks(orderId)).toMatchObject({ status: 'SKIPPED', note: BALANCE_ARRIVED_FIRST });
    await expect(retryNotice(ops(), { noticeId: letter.id })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('is left alone once it has gone out, and when it says nothing of the balance', async () => {
    // Gone out: the customer has it, and the record says so.
    const sent = (await orderAt(w, 'ACCEPTED')).orderId;
    await markJobDone(ops(), { orderId: sent });
    await db.customerNotice.update({ where: { id: (await thanks(sent)).id }, data: { status: 'SENT', sentAt: w.clock.now(), nextAttemptAt: null } });
    await confirmFinalPayment(fin(), { orderId: sent, amountCents: 810_000 });
    expect(await thanks(sent)).toMatchObject({ status: 'SENT', note: '' });
    expect(await db.activity.count({ where: { orderId: sent, summary: 'Thank-you e-mail held back' } })).toBe(0);
    await reopenFinalPayment(fin(), { orderId: sent, reason: 'Recorded twice.' });
    expect(await thanks(sent)).toMatchObject({ status: 'SENT' });

    // The company's own words, which only thank: that letter goes out as it was written.
    const admin = await makeUser(['ADMIN']);
    const settings = await getOperationsSettings(db);
    await updateOperationsSettings(as(admin), { ...settings, notices: { ...settings.notices, JOB_DONE: { ...settings.notices.JOB_DONE, body: 'Hi {{first_name}}, thank you for choosing us.' } } });
    const plain = (await orderAt(w, 'ACCEPTED', { externalId: 'plain-1', email: 'plain@example.com', phone: '0400 700 001', address: '1 Plain St' })).orderId;
    await markJobDone(ops(), { orderId: plain });
    await confirmFinalPayment(fin(), { orderId: plain, amountCents: 810_000 });
    expect(await thanks(plain)).toMatchObject({ status: 'PENDING', note: '' });
  });
});

describe('a task that is ticked as done', () => {
  it('is opened again when that was a mistake, unless it is the one the balance closes', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const sam = as(w.sam, w.clock);
    const own = await createTask(sam, { orderId, title: 'Send the warranty card', dueAt: new Date('2026-11-12T00:00:00Z') });
    await setTaskStatus(sam, { taskId: own.id, status: 'DONE' });
    await setTaskStatus(sam, { taskId: own.id, status: 'OPEN' });
    expect(await db.task.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject({ status: 'OPEN', completedAt: null, completedById: null });
    // The timeline says both, so that nobody wonders where the tick went.
    expect((await db.activity.findMany({ where: { orderId, type: 'TASK' }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: { summary: true } })).map((a) => a.summary)).toEqual(['Reminder done: Send the warranty card', 'Reminder open again: Send the warranty card']);

    // The balance goes to the salesperson, and the final payment closes that task. It is not opened by hand: taking the payment back does that.
    await askForBalance(ops(), { orderId });
    const balance = await db.task.findFirstOrThrow({ where: { orderId, kind: 'BALANCE' } });
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect((await db.task.findUniqueOrThrow({ where: { id: balance.id } })).status).toBe('DONE');
    await expect(setTaskStatus(sam, { taskId: balance.id, status: 'OPEN' })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('opens again by itself') });
    await reopenFinalPayment(fin(), { orderId, reason: 'Recorded for the wrong job.' });
    expect((await db.task.findUniqueOrThrow({ where: { id: balance.id } })).status).toBe('OPEN');

    // The same holds for every task the CRM raises for something it follows by itself: what closed it opens it again, not a hand.
    for (const kind of ['RETURNED', 'IDLE', 'DEPOSIT_REJECTED', 'PYLON_ACCEPTED']) {
      const raised = await db.task.create({ data: { id: `tsk_${kind.toLowerCase()}`, orderId, assigneeId: w.sam.id, title: 'Raised by the CRM', dueAt: new Date('2026-11-12T00:00:00Z'), kind, status: 'DONE', completedAt: new Date('2026-11-12T00:00:00Z') } });
      expect(taskOpensAgainByHand(raised)).toBe(false);
      await expect(setTaskStatus(sam, { taskId: raised.id, status: 'OPEN' })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('not by hand') });
    }
    expect(taskOpensAgainByHand({ status: 'DONE', kind: 'MANUAL' })).toBe(true);
    expect(taskOpensAgainByHand({ status: 'DONE', kind: 'HOLD_ENDED' })).toBe(true);
    expect(taskOpensAgainByHand({ status: 'OPEN', kind: 'MANUAL' })).toBe(false);
  });
});

describe('a job the balance has closed', () => {
  it('keeps its certificate and its rebate on the list and on the workbench until they are done', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
    await goodsFromStock(orderId);
    const settled: OpsJobInput = { orderId, caStatus: 'APPROVED', caReference: '', stcPlatform: 'formbay', stcReference: '', installerId: joe, installDate: parseDateOnly('2026-11-17'), deliveryMode: 'PICKUP', deliveryEta: null };
    await updateOpsJob(ops(), settled);
    at('2026-11-18T23:00:00Z');
    await markJobDone(ops(), { orderId });
    expect(await todo(orderId)).toEqual(['NOW rebate', 'NOW certificate', 'WAITING balance']);

    // The customer pays the next day. The certificate has not come from the electrician yet.
    at('2026-11-19T23:00:00Z');
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect(await todo(orderId)).toEqual(['NOW rebate', 'NOW certificate']);
    expect(await onDesk(orderId)).toEqual({ status: 'COMPLETED', actions: ['rebate', 'certificate'], waitingFor: [] });

    // It is filed on the closed job, and the salesperson is told as for any other.
    await file(w.ops, orderId, 'compliance_certificate', 'certificate.pdf');
    expect(await db.notification.count({ where: { userId: w.sam.id, type: 'ops.certificate' } })).toBe(1);
    expect(await todo(orderId)).toEqual(['NOW rebate']);
    // What operations put there by mistake they take back themselves; a closed job is no dead end.
    const wrong = await file(w.ops, orderId, 'installation_photos', 'wrong-roof.pdf');
    await deleteDocument(ops(), { documentId: wrong.id });
    expect(await db.document.count({ where: { id: wrong.id, deletedAt: null } })).toBe(0);

    // The rebate is applied for: the job waits for it, and leaves the desk once it has come in.
    await setRebateApplied(ops(), { orderId, applied: true, amountCents: 230_000 });
    expect(await onDesk(orderId)).toEqual({ status: 'COMPLETED', actions: [], waitingFor: ['The rebate'] });
    await setRebateReceived(ops(), { orderId, received: true });
    expect(await todo(orderId)).toEqual([]);
    expect(await onDesk(orderId)).toBeNull();
  });

  it('lets a rebate that was noted wrongly be corrected, so that nothing asks for one that does not exist', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    await file(w.ops, orderId, 'compliance_certificate', 'certificate.pdf');
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect((await onDesk(orderId))!.actions).toContain('rebate');
    await setHasRebate(ops(), { orderId, hasRebate: false });
    expect((await onDesk(orderId))?.actions ?? []).not.toContain('rebate');
  });

  it('still takes the approval, the platform and the electrician, and keeps its day and its delivery', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
    await goodsFromStock(orderId);
    // Done and paid with the approval only applied for, and nobody noted for the certificates or the work.
    const asDone: OpsJobInput = { orderId, caStatus: 'APPLIED', caReference: 'CA-1', stcPlatform: '', stcReference: '', installerId: '', installDate: parseDateOnly('2026-11-17'), deliveryMode: 'PICKUP', deliveryEta: null };
    await updateOpsJob(ops(), asDone);
    at('2026-11-18T23:00:00Z');
    await markJobDone(ops(), { orderId });
    await file(w.ops, orderId, 'compliance_certificate', 'certificate.pdf');
    await setHasRebate(ops(), { orderId, hasRebate: false });
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect(await todo(orderId)).toEqual(['NOW stc', 'NOW installer', 'WAITING ca']);
    expect(await onDesk(orderId)).toEqual({ status: 'COMPLETED', actions: ['stc', 'installer'], waitingFor: ['The connection approval'] });

    // The day and the delivery are history.
    await expect(updateOpsJob(ops(), { ...asDone, installDate: parseDateOnly('2026-11-20') })).rejects.toMatchObject({ code: 'conflict', message: 'This job is closed. Its day and its delivery stay as they are on record.' });
    await expect(updateOpsJob(ops(), { ...asDone, deliveryMode: 'DELIVERY', deliveryEta: parseDateOnly('2026-11-16') })).rejects.toMatchObject({ code: 'conflict' });
    await expect(bookInstallation(ops(), { orderId, installDate: parseDateOnly('2026-11-21'), installerId: joe })).rejects.toMatchObject({ code: 'conflict' });

    // What was left open is recorded, and the job is off the desk.
    await updateOpsJob(ops(), { ...asDone, caStatus: 'APPROVED', stcPlatform: 'greendeal', stcReference: 'GD-7', installerId: joe });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ caStatus: 'APPROVED', stcPlatform: 'greendeal', stcReference: 'GD-7', installerId: joe, installDate: parseDateOnly('2026-11-17'), deliveryMode: 'PICKUP' });
    expect(await todo(orderId)).toEqual([]);
    expect(await onDesk(orderId)).toBeNull();
  });
});
