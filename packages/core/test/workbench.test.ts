// The workbenches as they are read from the database: what operations, a salesperson, finance,
// after-sales and the managers have in hand. The rules behind the rows are in work.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addJobCost,
  askForBalance,
  businessOverview,
  cancelOrder,
  confirmFinalPayment,
  confirmInstallDate,
  createInstaller,
  createRequest,
  createTask,
  financeWorkbench,
  getOperationsSettings,
  getOperationsView,
  getOrderProgress,
  holdOrder,
  installationCostMissingCount,
  invoicesToDoCount,
  logActivity,
  markLost,
  opsWork,
  opsWorkbench,
  parseDateOnly,
  passRequest,
  pendingRefundCount,
  recordFollowUp,
  returnHandoff,
  salesWorkbench,
  sayBalancePaid,
  sendScheduleNotice,
  setHasRebate,
  setRebateApplied,
  setRebateReceived,
  setRefundStatus,
  setRequestState,
  setTaskStatus,
  supportWorkbench,
  updateCompanyDetails,
  updateOperationsSettings,
  updateOpsJob,
  type OpsJobInput,
  type WorkRow,
  type Workbench,
} from '../src';
import { as, goodsFromStock, makeUser, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type Upto, type World } from './setup-order';

const db = testDb();
let w: World;
let seq = 0;
const ops = () => as(w.ops, w.clock);
const sam = () => as(w.sam, w.clock);
const manager = () => as(w.manager, w.clock);
/** Another customer at another address, so that no two orders are taken for the same job. */
const order = async (upto: Upto, name = `Person${++seq}`) => (await orderAt(w, upto, { firstName: name, lastName: 'Test', phone: `0400 ${String(100 + ++seq)} ${String(200 + seq)}`, email: `${name.toLowerCase()}@example.com`, address: `${seq} Test St` })).orderId;
const rowOf = (bench: Workbench, orderId: string): WorkRow | undefined => [...bench.todo, ...bench.waiting].find((r) => r.orderId === orderId);
const keys = (row: WorkRow | undefined) => row?.actions.map((a) => a.key);
const inTodo = (bench: Workbench) => bench.todo.map((r) => r.orderId);
const inWaiting = (bench: Workbench) => bench.waiting.map((r) => r.orderId);
const blank = (orderId: string): OpsJobInput => ({ orderId, caStatus: '', caReference: '', stcPlatform: '', stcReference: '', installerId: '', installDate: null, deliveryMode: '', deliveryEta: null });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  seq = 0;
});

describe('the workbench of operations', () => {
  it('starts with the orders that wait to be accepted', async () => {
    const pushed = await order('PUSHED', 'Penny');
    const bench = await opsWorkbench(ops());
    expect(inTodo(bench)).toEqual([pushed]);
    const row = rowOf(bench, pushed)!;
    expect(row).toMatchObject({ orderNo: 'BLV-2026-00001', customer: 'Penny Test', place: 'Parramatta NSW', salesperson: 'Sam Sales', heardFrom: false, waitingFor: [] });
    expect(row.status).toMatchObject({ key: 'WAITING_FOR_OPERATIONS', holder: 'OPERATIONS' });
    expect(row.actions).toEqual([{ key: 'accept', urgent: false, title: 'Accept or refuse the order', detail: 'Check the handover and that the deposit has arrived.' }]);
    expect(bench.counts).toEqual([{ key: 'WAITING_FOR_OPERATIONS', label: 'Pushed to Ops', count: 1, late: 0 }]);
  });

  it('says of every job what the job’s own page says', async () => {
    // A job nothing has been done on, one that is booked, one whose day has passed, and one that is installed.
    const fresh = await order('ACCEPTED');
    const booked = await order('ACCEPTED');
    const overdue = await order('ACCEPTED');
    const installed = await order('INSTALLED');
    const joe = await createInstaller(ops(), { name: 'Joe Volt' });
    for (const [orderId, date, delivery] of [[booked, '2026-12-12', '2026-12-10'], [overdue, '2026-11-12', '2026-11-11']] as const) {
      await goodsFromStock(orderId);
      await updateOpsJob(ops(), { ...blank(orderId), caStatus: 'APPROVED', stcPlatform: 'greendeal', installerId: joe.id, installDate: parseDateOnly(date), deliveryMode: 'DELIVERY', deliveryEta: parseDateOnly(delivery) });
    }
    w.clock.advanceDays(4);

    const bench = await opsWorkbench(ops());
    const seen: string[] = [];
    for (const orderId of [fresh, booked, overdue, installed]) {
      const view = (await getOperationsView(ops(), orderId))!;
      const row = rowOf(bench, orderId)!;
      expect({ actions: row.actions, waitingFor: row.waitingFor }).toEqual(opsWork(view.todo, false));
      seen.push(...row.actions.map((a) => a.key));
      // A job with something to do is on the left, one that only waits on the right.
      expect(inTodo(bench).includes(orderId)).toBe(view.todo.some((i) => i.state !== 'WAITING'));
    }
    // The four jobs are far enough apart to show most of what a job can ask for.
    expect(new Set(seen)).toEqual(new Set(['list', 'ca', 'stc', 'delivery', 'confirmDate', 'jobDone', 'rebate', 'installer', 'certificate']));
    expect(rowOf(bench, fresh)!.waitingFor).toEqual(['The electrician and the date']);
    expect(rowOf(bench, installed)!.waitingFor).toEqual(['The balance']);
    // The job whose day has passed is pressing, and comes first.
    expect(inTodo(bench)[0]).toBe(overdue);
    expect(rowOf(bench, overdue)!.actions[0]).toMatchObject({ key: 'jobDone', urgent: true });
    expect(rowOf(bench, overdue)!.status).toMatchObject({ key: 'INSTALLING', late: true });
    // One that is booked still has its goods at a warehouse: they are on their way to the customer until somebody says they are there.
    expect(rowOf(bench, booked)!.status).toMatchObject({ key: 'TO_CUSTOMER', detail: 'To be delivered on 10 Dec 2026', late: false });
    expect(bench.counts.map((c) => [c.key, c.count, c.late])).toEqual([['TO_ORDER', 1, 0], ['TO_CUSTOMER', 1, 0], ['INSTALLING', 1, 1], ['BALANCE_DUE', 1, 0]]);
  });

  it('marks an order that has waited too long to be accepted, for operations, its salesperson and the managers', async () => {
    const pushed = await order('PUSHED', 'Penny');
    // Pushed on Tuesday 10 November: operations has two working days, until Thursday.
    const status = async () => rowOf(await opsWorkbench(ops()), pushed)!.status;
    expect(await status()).toMatchObject({ key: 'WAITING_FOR_OPERATIONS', detail: 'To be accepted by 12 Nov 2026', late: false, overdue: '' });
    w.clock.advanceDays(2);
    expect((await status()).late).toBe(false);
    w.clock.advanceDays(1);
    const bench = await opsWorkbench(ops());
    expect(rowOf(bench, pushed)!.status).toMatchObject({ key: 'WAITING_FOR_OPERATIONS', late: true, overdue: 'Operations has not accepted the order in time' });
    // First on the list now, and it says by when it was to be answered.
    expect(rowOf(bench, pushed)!.actions).toEqual([{ key: 'accept', urgent: true, title: 'Accept or refuse the order', detail: 'To be accepted by 12 Nov 2026' }]);
    expect(bench.counts).toEqual([{ key: 'WAITING_FOR_OPERATIONS', label: 'Pushed to Ops', count: 1, late: 1 }]);
    // The salesperson still waits, and sees that it is late. The managers are to look at it.
    const mine = await salesWorkbench(sam());
    expect(inWaiting(mine)).toEqual([pushed]);
    expect(rowOf(mine, pushed)!.status.late).toBe(true);
    expect(rowOf((await businessOverview(manager())).bench, pushed)!.actions).toEqual([{ key: 'late', urgent: true, title: 'Operations has not accepted the order in time', detail: 'To be accepted by 12 Nov 2026' }]);

    // The rules page says how long: given a week, the same order is in time again.
    const admin = await makeUser(['ADMIN']);
    const settings = await getOperationsSettings(db);
    await updateOperationsSettings(as(admin, w.clock), { ...settings, waits: { ...settings.waits, accept: 5 } });
    expect(await status()).toMatchObject({ detail: 'To be accepted by 17 Nov 2026', late: false });
  });

  it('asks after an approval and an answer on the date that have taken too long, on the job and for whoever reads it', async () => {
    const orderId = await order('ACCEPTED', 'Wanda');
    const joe = await createInstaller(ops(), { name: 'Joe Volt' });
    await goodsFromStock(orderId);
    const job: OpsJobInput = { ...blank(orderId), caStatus: 'APPLIED', caReference: 'AUS-1', stcPlatform: 'greendeal', installerId: joe.id, installDate: parseDateOnly('2026-12-14'), deliveryMode: 'PICKUP' };
    // Tuesday 10 November: the approval is applied for, the installation booked, and the customer asked by e-mail.
    await updateOpsJob(ops(), job);
    await sendScheduleNotice(ops(), { orderId });
    const view = async () => (await getOperationsView(ops(), orderId))!;
    const todo = async () => (await view()).todo.map((i) => `${i.state} ${i.key}`);
    const appliedAt = async () => (await db.opsJob.findUniqueOrThrow({ where: { orderId } })).caAppliedAt;
    const applied = w.clock.now();
    expect(await appliedAt()).toEqual(applied);
    expect(await todo()).toEqual(['WAITING ca', 'WAITING confirmDate']);
    expect((await view()).todo[0]).toEqual({ key: 'ca', state: 'WAITING', title: 'The connection approval', detail: 'Expected by 24 Nov 2026' });

    // Three working days for the customer's answer: on Friday they still have, on Saturday somebody is to call.
    w.clock.advanceDays(3);
    expect(await todo()).toEqual(['WAITING ca', 'WAITING confirmDate']);
    w.clock.advanceDays(1);
    expect(await todo()).toEqual(['URGENT chaseDate', 'WAITING ca']);
    expect((await view()).todo[0]).toEqual({ key: 'chaseDate', state: 'URGENT', title: 'Call the customer about the date', detail: 'No answer to the dates e-mail of 10 Nov 2026' });
    let bench = await opsWorkbench(ops());
    expect(inTodo(bench)).toEqual([orderId]);
    expect(rowOf(bench, orderId)!.status).toMatchObject({ key: 'BOOKED', holder: 'OPERATIONS', detail: '14 Dec 2026, no answer since 10 Nov 2026', late: true });
    expect(rowOf(bench, orderId)!.actions[0]).toMatchObject({ key: 'chaseDate', urgent: true });
    expect(rowOf((await businessOverview(manager())).bench, orderId)!.actions).toEqual([{ key: 'late', urgent: true, title: 'The customer has not answered about the installation date', detail: '14 Dec 2026, no answer since 10 Nov 2026' }]);
    // They agree on the telephone: nothing is waited for on the date any more.
    await confirmInstallDate(ops(), { orderId, confirmed: true });
    expect(await todo()).toEqual(['WAITING ca']);
    expect(inTodo((await businessOverview(manager())).bench)).toEqual([]);

    // Ten working days for the approval: on Tuesday 24 November it may still come, from Wednesday it is asked after.
    w.clock.advanceDays(10);
    expect(await todo()).toEqual(['WAITING ca']);
    w.clock.advanceDays(1);
    expect((await view()).todo).toEqual([{ key: 'ca', state: 'URGENT', title: 'Ask where the connection approval is', detail: 'Applied for on 10 Nov 2026, expected by 24 Nov 2026' }]);
    expect((await view()).tracks.find((tr) => tr.key === 'ca')).toMatchObject({ light: 'LATE' });
    bench = await opsWorkbench(ops());
    expect(inTodo(bench)).toEqual([orderId]);
    // The status of the order is not late, the approval runs beside it: the salesperson sees the red light, the managers the reason.
    expect(rowOf(bench, orderId)!.status).toMatchObject({ key: 'BOOKED', late: false });
    expect((await getOrderProgress(sam(), orderId)).job!.tracks.find((tr) => tr.key === 'ca')).toEqual({ key: 'ca', light: 'LATE' });
    const overview = await businessOverview(manager());
    expect(rowOf(overview.bench, orderId)!.actions).toEqual([{ key: 'approval', urgent: true, title: 'The connection approval has not come in time', detail: 'Applied for on 10 Nov 2026' }]);
    expect(overview.holders).toEqual([{ holder: 'NOBODY', label: 'Nobody', count: 1, late: 0 }]);

    // The day it was applied for stays through an approval, and through one that is taken back.
    await updateOpsJob(ops(), { orderId, caStatus: 'APPROVED' });
    expect(await todo()).toEqual([]);
    expect(await appliedAt()).toEqual(applied);
    await updateOpsJob(ops(), { orderId, caStatus: 'APPLIED' });
    expect(await appliedAt()).toEqual(applied);
    expect(await todo()).toEqual(['URGENT ca']);
    // Only "not applied for yet" takes it away: applied for anew, the days run from that day.
    await updateOpsJob(ops(), { orderId, caStatus: 'TODO' });
    expect(await appliedAt()).toBeNull();
    await updateOpsJob(ops(), { orderId, caStatus: 'APPLIED' });
    expect(await appliedAt()).toEqual(w.clock.now());
    expect((await view()).todo).toEqual([{ key: 'ca', state: 'WAITING', title: 'The connection approval', detail: 'Expected by 9 Dec 2026' }]);
  });

  it('asks after a rebate by how it was applied for, on a closed job as well', async () => {
    const usual = await order('INSTALLED', 'Rita');
    const quick = await order('INSTALLED', 'Quentin');
    await setRebateApplied(ops(), { orderId: usual, applied: true, amountCents: 230_000, method: 'STANDARD' });
    await setRebateApplied(ops(), { orderId: quick, applied: true, amountCents: 230_000, method: 'NEXT_DAY' });
    const rebate = async (orderId: string) => (await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'rebate');
    // Applied for on Tuesday 10 November: the quicker way is given three working days, the usual one twenty.
    expect(await rebate(usual)).toEqual({ key: 'rebate', state: 'WAITING', title: 'The rebate', detail: 'Expected by 8 Dec 2026' });
    expect(await rebate(quick)).toEqual({ key: 'rebate', state: 'WAITING', title: 'The rebate', detail: 'Expected by 13 Nov 2026' });
    w.clock.advanceDays(4);
    expect(await rebate(quick)).toEqual({ key: 'rebate', state: 'URGENT', title: 'Ask where the rebate is', detail: 'It was expected by 13 Nov 2026' });
    expect((await rebate(usual))!.state).toBe('WAITING');
    expect(rowOf((await businessOverview(manager())).bench, quick)!.actions).toEqual([{ key: 'rebate', urgent: true, title: 'The rebate has not come in in time', detail: 'Applied for on 10 Nov 2026' }]);
    expect(rowOf((await businessOverview(manager())).bench, usual)!.actions).toEqual([]);
    // The balance closes the job, and the rebate is still asked after on operations' workbench.
    await confirmFinalPayment(as(w.fin, w.clock), { orderId: quick, amountCents: 810_000 });
    const row = rowOf(await opsWorkbench(ops()), quick)!;
    expect(row.status.key).toBe('COMPLETED');
    expect(row.actions.find((a) => a.key === 'rebate')).toMatchObject({ urgent: true, title: 'Ask where the rebate is' });
    // Once it has come in nothing is asked.
    await setRebateReceived(ops(), { orderId: quick, received: true });
    expect(await rebate(quick)).toBeUndefined();
  });

  it('keeps an order that is back with sales in sight, as something to wait for', async () => {
    const refused = await order('PUSHED');
    const sentBack = await order('ACCEPTED');
    await returnHandoff(ops(), { orderId: refused, reason: 'The meter box photo is missing.' });
    await returnHandoff(ops(), { orderId: sentBack, reason: 'The customer wants another battery.' });
    const bench = await opsWorkbench(ops());
    expect(bench.todo).toEqual([]);
    expect(new Set(inWaiting(bench))).toEqual(new Set([refused, sentBack]));
    expect(rowOf(bench, refused)!.status).toMatchObject({ key: 'RETURNED', holder: 'SALES' });
  });

  it('leaves out what is closed, cancelled or still with sales', async () => {
    await order('READY');
    await order('QUOTED');
    expect(await opsWorkbench(ops())).toEqual({ todo: [], waiting: [], counts: [], requests: { todo: [], waiting: [] } });
  });

  it('is for operations', async () => {
    await expect(opsWorkbench(sam())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(opsWorkbench(manager())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(opsWorkbench(as(w.fin, w.clock))).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('the workbench of a salesperson', () => {
  it('has what is theirs to do on the left and what waits on the right', async () => {
    const assigned = await order('ASSIGNED');
    const opened = await order('OPENED');
    const quoted = await order('QUOTED');
    const ready = await order('READY');
    const pushed = await order('PUSHED');
    const accepted = await order('ACCEPTED');
    const bench = await salesWorkbench(sam());

    // Along the line: the lead to open, the one to follow up, the order to push.
    expect(inTodo(bench)).toEqual([assigned, opened, ready]);
    expect(keys(rowOf(bench, assigned))).toEqual(['open']);
    expect(rowOf(bench, opened)!.actions).toEqual([{ key: 'followUp', urgent: false, title: 'Contact the customer', detail: 'Not contacted yet' }]);
    expect(keys(rowOf(bench, ready))).toEqual(['push']);
    // The customer has the proposal, operations has the two others.
    expect(inWaiting(bench)).toEqual([quoted, pushed, accepted]);
    expect(rowOf(bench, quoted)!.status).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'CUSTOMER' });
    expect(rowOf(bench, accepted)!.status).toMatchObject({ key: 'TO_ORDER', holder: 'OPERATIONS' });
    expect(bench.counts.map((c) => [c.key, c.count])).toEqual([['NEW_LEAD', 1], ['FOLLOW_UP', 1], ['PROPOSAL_SENT', 1], ['TO_HAND_OVER', 1], ['WAITING_FOR_OPERATIONS', 1], ['TO_ORDER', 1]]);
  });

  it('lets an order wait until the day of its next step, and brings it back then with what was planned', async () => {
    const opened = await order('OPENED');
    await recordFollowUp(sam(), { orderId: opened, result: 'TALKED', nextOn: parseDateOnly('2026-11-16') });
    await createTask(sam(), { orderId: opened, title: 'Ask about the roof', dueAt: new Date('2026-11-13T00:00:00Z') });
    let bench = await salesWorkbench(sam());
    expect(inWaiting(bench)).toEqual([opened]);
    // The first of the two: the reminder they wrote, before the day of the next contact.
    expect(rowOf(bench, opened)!.next).toEqual({ title: 'Ask about the roof', kind: 'MANUAL', dueOn: parseDateOnly('2026-11-13') });

    w.clock.advanceDays(3);
    bench = await salesWorkbench(sam());
    expect(inTodo(bench)).toEqual([opened]);
    expect(rowOf(bench, opened)!.actions).toEqual([{ key: 'task', urgent: false, title: 'Ask about the roof', detail: 'Due today', written: true }]);
    expect(rowOf(bench, opened)!.next).toBeNull();

    w.clock.advanceDays(3);
    expect(rowOf(await salesWorkbench(sam()), opened)!.actions).toEqual([
      { key: 'task', urgent: true, title: 'Ask about the roof', detail: 'Was due 13 Nov 2026', written: true },
      { key: 'followUp', urgent: false, title: 'Contact the customer again', detail: 'Contacted once' },
    ]);
  });

  it('brings back an order that is over for the reminder they wrote on it, on its day, and nothing else of it', async () => {
    const done = await order('INSTALLED');
    const given = await order('OPENED');
    await confirmFinalPayment(as(w.fin, w.clock), { orderId: done, amountCents: 810_000 });
    await markLost(sam(), { orderId: given, reasonId: (await db.lostReason.findFirstOrThrow({ orderBy: { sortOrder: 'asc' } })).id });
    await createTask(sam(), { orderId: done, title: 'Send the warranty card', dueAt: new Date('2026-11-13T00:00:00Z') });
    await createTask(sam(), { orderId: given, title: 'Ask again once they have moved', dueAt: new Date('2026-11-16T00:00:00Z') });
    const empty = await salesWorkbench(sam());
    expect([inTodo(empty), inWaiting(empty)]).toEqual([[], []]);

    w.clock.advanceDays(3);
    const bench = await salesWorkbench(sam());
    expect([inTodo(bench), inWaiting(bench)]).toEqual([[done], []]);
    expect(rowOf(bench, done)!.status.key).toBe('COMPLETED');
    expect(rowOf(bench, done)!.actions).toEqual([{ key: 'task', urgent: false, title: 'Send the warranty card', detail: 'Due today', written: true }]);

    w.clock.advanceDays(3);
    const later = await salesWorkbench(sam());
    expect(new Set(inTodo(later))).toEqual(new Set([done, given]));
    expect(rowOf(later, given)!.status.key).toBe('LOST');
    // Once it is done the order is out of the way again.
    await setTaskStatus(sam(), { taskId: (await db.task.findFirstOrThrow({ where: { orderId: done } })).id, status: 'DONE' });
    expect(inTodo(await salesWorkbench(sam()))).toEqual([given]);
  });

  it('asks to follow up a proposal that has gone unanswered, and to work on an order nothing has been done on for long', async () => {
    const quoted = await order('QUOTED');
    const paid = await order('DEPOSIT_PAID');
    expect(inWaiting(await salesWorkbench(sam()))).toEqual([quoted]);
    w.clock.advanceDays(2);
    expect(rowOf(await salesWorkbench(sam()), quoted)!.actions).toEqual([{ key: 'followUp', urgent: false, title: 'Follow-up 1', detail: 'No answer for 2 days' }]);
    // The day after, it is pressing. So is the other one from the day the manager is told.
    w.clock.advanceDays(6);
    expect(rowOf(await salesWorkbench(sam()), quoted)!.actions).toEqual([{ key: 'followUp', urgent: true, title: 'Follow-up 1', detail: 'No answer for 8 days · was due 12 Nov 2026' }]);
    expect(rowOf(await salesWorkbench(sam()), paid)!.actions).toEqual([{ key: 'push', urgent: true, title: 'Complete the handover and push the order', detail: 'Nothing done for 8 days' }]);
    // A call that is on record is a follow-up: the order waits until the next one.
    await logActivity(sam(), { orderId: quoted, type: 'CALL', body: 'Spoke to the customer: they decide next week.', outcome: 'connected', direction: 'outbound' });
    const bench = await salesWorkbench(sam());
    expect(inWaiting(bench)).toEqual([quoted]);
    expect(rowOf(bench, quoted)!.next).toEqual({ title: 'Follow-up 2', kind: 'FOLLOW_UP', dueOn: parseDateOnly('2026-11-23') });
  });

  it('puts an order operations sent back first, and says so once', async () => {
    const opened = await order('OPENED');
    const back = await order('PUSHED');
    await returnHandoff(ops(), { orderId: back, reason: 'The meter box photo is missing.' });
    const bench = await salesWorkbench(sam());
    expect(inTodo(bench)).toEqual([back, opened]);
    // The task the CRM raised for the return says the same as the status, and is not repeated.
    expect(rowOf(bench, back)!.actions).toEqual([{ key: 'returned', urgent: true, title: 'Sort out what operations sent back', detail: 'Then push the order again.' }]);
    expect(await db.task.count({ where: { orderId: back, kind: 'RETURNED', status: 'OPEN' } })).toBe(1);
  });

  it('shows a balance that came to the salesperson as theirs to collect', async () => {
    const installed = await order('INSTALLED');
    expect(inWaiting(await salesWorkbench(sam()))).toEqual([installed]);
    await askForBalance(ops(), { orderId: installed });
    const row = rowOf(await salesWorkbench(sam()), installed)!;
    expect(row.status).toMatchObject({ key: 'BALANCE_WITH_SALES', holder: 'SALES' });
    expect(row.actions).toEqual([{ key: 'balance', urgent: false, title: 'Collect the balance from the customer', detail: 'Since 10 Nov 2026' }]);
  });

  it('keeps an order on hold in sight, and drops the ones that are lost', async () => {
    const held = await order('OPENED');
    const lost = await order('OPENED');
    await holdOrder(sam(), { orderId: held, until: parseDateOnly('2026-12-01'), note: 'Back from holiday then.' });
    await markLost(sam(), { orderId: lost, reasonId: (await db.lostReason.findFirstOrThrow({ where: { key: 'price' } })).id });
    const bench = await salesWorkbench(sam());
    expect(bench.todo).toEqual([]);
    expect(inWaiting(bench)).toEqual([held]);
    expect(rowOf(bench, held)!.status).toMatchObject({ key: 'ON_HOLD', detail: 'Until 1 Dec 2026' });
  });

  it('is each person’s own', async () => {
    const mine = await order('OPENED');
    await order('NEW');
    expect(inTodo(await salesWorkbench(sam()))).toEqual([mine]);
    expect(await salesWorkbench(as(w.alex, w.clock))).toEqual({ todo: [], waiting: [], counts: [], requests: { todo: [], waiting: [] } });
    // A manager who sells nothing has nothing of their own; the whole business is in the overview.
    expect(await salesWorkbench(manager())).toEqual({ todo: [], waiting: [], counts: [], requests: { todo: [], waiting: [] } });
    await expect(salesWorkbench(ops())).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('the overview of the managers', () => {
  it('counts every open order somebody has, says whose move they wait for, and lists the ones to look at', async () => {
    await order('NEW');
    const opened = await order('OPENED');
    const quoted = await order('QUOTED');
    const back = await order('PUSHED');
    await returnHandoff(ops(), { orderId: back, reason: 'The meter box photo is missing.' });
    const accepted = await order('ACCEPTED');
    const lost = await order('OPENED');
    await markLost(sam(), { orderId: lost, reasonId: (await db.lostReason.findFirstOrThrow({ where: { key: 'price' } })).id });

    let view = await businessOverview(manager());
    expect(view.open).toBe(4);
    expect(view.unassigned).toBe(1);
    expect(view.holders).toEqual([
      { holder: 'SALES', label: 'Sales', count: 2, late: 0 },
      { holder: 'OPERATIONS', label: 'Operations', count: 1, late: 0 },
      { holder: 'CUSTOMER', label: 'The customer', count: 1, late: 0 },
    ]);
    expect(view.bench.counts.map((c) => [c.key, c.count])).toEqual([['FOLLOW_UP', 1], ['PROPOSAL_SENT', 1], ['RETURNED', 1], ['TO_ORDER', 1]]);
    // Only the order operations sent back needs a look. The others run as planned.
    expect(inTodo(view.bench)).toEqual([back]);
    expect(rowOf(view.bench, back)!.actions).toEqual([{ key: 'returned', urgent: false, title: 'Sent back by operations', detail: 'With the salesperson, to sort out and push again.' }]);
    expect(inWaiting(view.bench)).toEqual([opened, quoted, accepted]);
    // What comes next on a later day is said with the order: the follow-up, or what the salesperson has planned before it.
    expect(rowOf(view.bench, opened)!.next).toBeNull();
    expect(rowOf(view.bench, quoted)!.next).toEqual({ title: 'Follow-up 1', kind: 'FOLLOW_UP', dueOn: parseDateOnly('2026-11-12') });
    await createTask(sam(), { orderId: quoted, title: 'Call back about the roof', dueAt: new Date('2026-11-11T00:00:00Z') });
    expect(rowOf((await businessOverview(manager())).bench, quoted)!.next).toEqual({ title: 'Call back about the roof', kind: 'MANUAL', dueOn: parseDateOnly('2026-11-11') });

    // Eight days on, nothing has been done on the orders sales has: the managers have been told, and see them here.
    w.clock.advanceDays(8);
    view = await businessOverview(manager());
    expect(new Set(inTodo(view.bench))).toEqual(new Set([back, opened, quoted]));
    expect(rowOf(view.bench, quoted)!.actions).toEqual([{ key: 'idle', urgent: false, title: 'Nothing has been done for long', detail: 'Nothing done for 8 days' }]);
    // Ten days: about to go back to the pool.
    w.clock.advanceDays(2);
    view = await businessOverview(manager());
    expect(rowOf(view.bench, quoted)!.actions[0]).toMatchObject({ key: 'idle', urgent: true, detail: 'Nothing done for 10 days' });
    // A job with operations is not counted as idle: its own days are what matter.
    expect(inWaiting(view.bench)).toEqual([accepted]);
  });

  it('lists a job whose day has passed', async () => {
    const overdue = await order('ACCEPTED');
    const joe = await createInstaller(ops(), { name: 'Joe Volt' });
    await goodsFromStock(overdue);
    await updateOpsJob(ops(), { ...blank(overdue), caStatus: 'APPROVED', stcPlatform: 'greendeal', installerId: joe.id, installDate: parseDateOnly('2026-11-12'), deliveryMode: 'DELIVERY', deliveryEta: parseDateOnly('2026-11-11') });
    expect(inTodo((await businessOverview(manager())).bench)).toEqual([]);
    w.clock.advanceDays(4);
    const view = await businessOverview(manager());
    expect(rowOf(view.bench, overdue)!.actions).toEqual([{ key: 'late', urgent: true, title: 'The installation day has passed, and the job is not marked as done', detail: 'Booked for 12 Nov 2026' }]);
    expect(view.holders).toEqual([{ holder: 'OPERATIONS', label: 'Operations', count: 1, late: 1 }]);
  });

  it('says what the day that has passed was for', async () => {
    const installed = await order('INSTALLED');
    expect(inTodo((await businessOverview(manager())).bench)).toEqual([]);
    // The customer was asked to pay within five working days of the job being done.
    w.clock.advanceDays(10);
    const row = rowOf((await businessOverview(manager())).bench, installed)!;
    expect(row.status).toMatchObject({ key: 'BALANCE_DUE', holder: 'CUSTOMER', late: true });
    expect(row.status.detail).toMatch(/^Due by \d+ Nov 2026$/);
    expect(row.actions).toEqual([{ key: 'late', urgent: true, title: 'The balance is past its day', detail: row.status.detail }]);
  });

  it('is for the managers', async () => {
    await expect(businessOverview(sam())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(businessOverview(ops())).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('the workbench of finance', () => {
  const fin = () => as(w.fin, w.clock);
  const said = (row: WorkRow | undefined) => row?.actions.map((a) => [a.key, a.title, a.urgent]);
  /** The company can write invoices, so that the CRM makes one by itself with the final payment of a job without a rebate. */
  const company = async () =>
    updateCompanyDetails(as(await makeUser(['ADMIN']), w.clock), { legalName: 'Sunny Example Pty Ltd', abn: '51824753556', address: '1 Example St\nSydney NSW 2000', email: 'accounts@example.com', phone: '02 5550 0000', accountName: '', bsb: '062000', accountNumber: '12345678', footer: '' });

  it('lists a job that is done with what its money still needs, and waits for the balance', async () => {
    const done = await order('INSTALLED');
    let bench = await financeWorkbench(fin());
    // The customer has the balance. The invoice cannot be made by the CRM itself, and nobody has said what the installation cost.
    expect(rowOf(bench, done)!.status).toMatchObject({ key: 'BALANCE_DUE', holder: 'CUSTOMER' });
    expect(said(rowOf(bench, done))).toEqual([
      ['invoice', 'Make the invoice', false],
      ['cost', 'Enter what the installation cost', false],
    ]);
    expect(bench.counts).toEqual([{ key: 'BALANCE_DUE', label: 'Installed, balance due', count: 1, late: 0 }]);
    // The same jobs the menu counts on Invoices and on Costs.
    expect([await invoicesToDoCount(db), await installationCostMissingCount(db)]).toEqual([1, 1]);

    await addJobCost(fin(), { orderId: done, kind: 'INSTALLATION', amountCents: 150_000, note: '' });
    await company();
    await setHasRebate(ops(), { orderId: done, hasRebate: false });
    bench = await financeWorkbench(fin());
    // Nothing is left for finance: the CRM makes the invoice when the balance is confirmed.
    expect([inTodo(bench), inWaiting(bench), await invoicesToDoCount(db), await installationCostMissingCount(db)]).toEqual([[], [done], 0, 0]);

    await sayBalancePaid(sam(), { orderId: done, note: 'Paid this morning.' });
    bench = await financeWorkbench(fin());
    expect(rowOf(bench, done)!.status).toMatchObject({ key: 'BALANCE_TO_CHECK', holder: 'ACCOUNTS' });
    expect(said(rowOf(bench, done))).toEqual([['balance', 'Check whether the balance has arrived', true]]);

    await confirmFinalPayment(fin(), { orderId: done, amountCents: 810_000 });
    // Closed, with its invoice made: off the workbench, unless the invoice does not reach the customer.
    expect((await financeWorkbench(fin())).todo.map((r) => r.actions.map((a) => a.key))).toEqual(await invoicesToDoCount(db) ? [['invoice']] : []);
  });

  it('asks for the deposit of a cancelled order to be paid back', async () => {
    const cancelled = await order('DEPOSIT_PAID');
    expect(await financeWorkbench(fin())).toMatchObject({ todo: [], waiting: [] });
    await cancelOrder(sam(), { orderId: cancelled, note: 'The customer is selling the house.', refundStatus: 'PENDING' });
    const bench = await financeWorkbench(fin());
    expect(rowOf(bench, cancelled)).toMatchObject({ status: { key: 'CANCELLED' }, salesperson: 'Sam Sales', actions: [{ key: 'refund', urgent: true, title: 'Pay the deposit back', detail: 'Cancelled on 10 Nov 2026' }] });
    expect(await pendingRefundCount(db)).toBe(1);
    await setRefundStatus(fin(), { orderId: cancelled, refundStatus: 'REFUNDED' });
    expect(await financeWorkbench(fin())).toMatchObject({ todo: [], waiting: [] });
  });

  it('is for finance', async () => {
    for (const who of [sam, ops, manager]) await expect(financeWorkbench(who())).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('what customers ask after the sale, on the workbench', () => {
  const titles = (list: { subject: string }[]) => list.map((r) => r.subject);

  it('is with whoever it waits for: after-sales, operations, the salesperson, or the managers when nobody else can take it', async () => {
    const sue = await makeUser(['SUPPORT'], 'Sue Support');
    const support = () => as(sue, w.clock);
    const accepted = await order('ACCEPTED', 'Rita');
    const { customerId } = await db.order.findUniqueOrThrow({ where: { id: accepted }, select: { customerId: true } });
    const { id } = await createRequest(support(), { customerId, channel: 'PHONE', subject: 'A panel rattles in the wind' });
    const asked = async () => ({
      support: await supportWorkbench(support()).then((b) => b.requests),
      ops: await opsWorkbench(ops()).then((b) => b.requests),
      sam: await salesWorkbench(sam()).then((b) => b.requests),
      managers: await businessOverview(manager()).then((v) => v.bench.requests),
    });
    const nothing = { todo: [], waiting: [] };

    // After-sales has it. Their workbench has no orders at all.
    let now = await asked();
    expect(now.support.todo).toEqual([{ id, requestNo: 'SR-2026-00001', subject: 'A panel rattles in the wind', who: 'Rita Test', orderNo: 'BLV-2026-00001', line: 'SUPPORT', state: 'OPEN', assignee: null, visit: null }]);
    expect([now.support.waiting, now.ops, now.sam, now.managers]).toEqual([[], nothing, nothing, nothing]);
    expect(await supportWorkbench(support())).toMatchObject({ todo: [], waiting: [], counts: [] });

    // Passed on to operations: theirs to do, and after-sales follows it.
    await passRequest(support(), { requestId: id, line: 'OPERATIONS', note: 'Can the electrician go back?' });
    now = await asked();
    expect([titles(now.ops.todo), now.support.todo, titles(now.support.waiting), now.sam, now.managers]).toEqual([['A panel rattles in the wind'], [], ['A panel rattles in the wind'], nothing, nothing]);
    expect(now.support.waiting[0]).toMatchObject({ line: 'OPERATIONS', state: 'OPEN' });

    // On to the salesperson, by name.
    await passRequest(ops(), { requestId: id, line: 'SALES', assigneeId: w.sam.id });
    now = await asked();
    expect([titles(now.sam.todo), now.ops, now.managers]).toEqual([['A panel rattles in the wind'], nothing, nothing]);
    expect(now.support.waiting[0]).toMatchObject({ line: 'SALES', assignee: 'Sam Sales' });
    expect((await salesWorkbench(as(w.alex, w.clock))).requests).toEqual(nothing);

    // The salesperson answered and waits for the customer: it is theirs to follow.
    await setRequestState(sam(), { requestId: id, state: 'WAITING' });
    now = await asked();
    expect([now.sam.todo, titles(now.sam.waiting), now.support.todo, titles(now.support.waiting)]).toEqual([[], ['A panel rattles in the wind'], [], ['A panel rattles in the wind']]);
    await setRequestState(sam(), { requestId: id, state: 'OPEN' });

    // To sales without a name: the managers say who.
    await passRequest(sam(), { requestId: id, line: 'SALES' });
    now = await asked();
    expect([titles(now.managers.todo), now.managers.waiting, now.sam]).toEqual([['A panel rattles in the wind'], [], nothing]);
  });

  it('gives after-sales a workbench, and nobody else that one', async () => {
    for (const who of [sam, ops, manager]) await expect(supportWorkbench(who())).rejects.toMatchObject({ code: 'forbidden' });
  });
});
