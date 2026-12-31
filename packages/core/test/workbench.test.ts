// The workbenches as they are read from the database: what operations, a salesperson, finance,
// after-sales and the managers have in hand. The rules behind the rows are in work.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addJobCost,
  askForBalance,
  businessOverview,
  cancelOrder,
  confirmFinalPayment,
  createInstaller,
  createRequest,
  createTask,
  financeWorkbench,
  getOperationsView,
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
  returnHandoff,
  salesWorkbench,
  sayBalancePaid,
  setHasRebate,
  setRefundStatus,
  setRequestState,
  supportWorkbench,
  updateCompanyDetails,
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
    for (const [orderId, date] of [[booked, '2026-12-12'], [overdue, '2026-11-12']] as const) {
      await goodsFromStock(orderId);
      await updateOpsJob(ops(), { ...blank(orderId), caStatus: 'APPROVED', stcPlatform: 'greendeal', installerId: joe.id, installDate: parseDateOnly(date), deliveryMode: 'DELIVERY', deliveryEta: parseDateOnly('2026-11-11') });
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
    expect(rowOf(bench, overdue)!.status).toMatchObject({ key: 'INSTALLATION_DUE', late: true });
    expect(bench.counts.map((c) => [c.key, c.count, c.late])).toEqual([['LIST_TO_CHECK', 1, 0], ['DATE_TO_CONFIRM', 1, 0], ['INSTALLATION_DUE', 1, 1], ['BALANCE_DUE', 1, 0]]);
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
    expect(rowOf(bench, opened)!.actions).toEqual([{ key: 'followUp', urgent: false, title: 'Follow up with the customer', detail: 'No next step is planned.' }]);
    expect(keys(rowOf(bench, ready))).toEqual(['push']);
    // The customer has the proposal, operations has the two others.
    expect(inWaiting(bench)).toEqual([quoted, pushed, accepted]);
    expect(rowOf(bench, quoted)!.status).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'CUSTOMER' });
    expect(rowOf(bench, accepted)!.status).toMatchObject({ key: 'LIST_TO_CHECK', holder: 'OPERATIONS' });
    expect(bench.counts.map((c) => [c.key, c.count])).toEqual([['NEW_LEAD', 1], ['FOLLOW_UP', 1], ['PROPOSAL_SENT', 1], ['TO_HAND_OVER', 1], ['WAITING_FOR_OPERATIONS', 1], ['LIST_TO_CHECK', 1]]);
  });

  it('lets an order wait once its next step is planned, and brings it back on the day', async () => {
    const opened = await order('OPENED');
    await createTask(sam(), { orderId: opened, title: 'Call back about the roof', dueAt: new Date('2026-11-13T00:00:00Z') });
    let bench = await salesWorkbench(sam());
    expect(inWaiting(bench)).toEqual([opened]);
    expect(rowOf(bench, opened)!.next).toEqual({ title: 'Call back about the roof', kind: 'MANUAL', dueOn: parseDateOnly('2026-11-13') });

    w.clock.advanceDays(3);
    bench = await salesWorkbench(sam());
    expect(inTodo(bench)).toEqual([opened]);
    expect(rowOf(bench, opened)!.actions).toEqual([{ key: 'task', urgent: false, title: 'Call back about the roof', detail: 'Due today', written: true }]);
    expect(rowOf(bench, opened)!.next).toBeNull();

    w.clock.advanceDays(1);
    expect(rowOf(await salesWorkbench(sam()), opened)!.actions[0]).toMatchObject({ key: 'task', urgent: true, detail: 'Was due 13 Nov 2026' });
  });

  it('asks to follow up an order nothing has been done on for too long, whoever has the next move', async () => {
    const quoted = await order('QUOTED');
    expect(inWaiting(await salesWorkbench(sam()))).toEqual([quoted]);
    w.clock.advanceDays(5);
    expect(rowOf(await salesWorkbench(sam()), quoted)!.actions).toEqual([{ key: 'followUp', urgent: false, title: 'Follow up with the customer', detail: 'Nothing done for 5 days' }]);
    // From the day the manager is told, it is pressing.
    w.clock.advanceDays(3);
    expect(rowOf(await salesWorkbench(sam()), quoted)!.actions).toEqual([{ key: 'followUp', urgent: true, title: 'Follow up with the customer', detail: 'Nothing done for 8 days' }]);
    // Anything recorded on the order starts the count again.
    await logActivity(sam(), { orderId: quoted, type: 'CALL', body: 'Spoke to the customer: they decide next week.', outcome: 'connected', direction: 'outbound' });
    expect(inWaiting(await salesWorkbench(sam()))).toEqual([quoted]);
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
    expect(view.bench.counts.map((c) => [c.key, c.count])).toEqual([['FOLLOW_UP', 1], ['PROPOSAL_SENT', 1], ['RETURNED', 1], ['LIST_TO_CHECK', 1]]);
    // Only the order operations sent back needs a look. The others run as planned.
    expect(inTodo(view.bench)).toEqual([back]);
    expect(rowOf(view.bench, back)!.actions).toEqual([{ key: 'returned', urgent: false, title: 'Sent back by operations', detail: 'With the salesperson, to sort out and push again.' }]);
    expect(inWaiting(view.bench)).toEqual([opened, quoted, accepted]);
    // What the salesperson has planned for a later day is said with the order.
    expect(rowOf(view.bench, opened)!.next).toBeNull();
    await createTask(sam(), { orderId: opened, title: 'Call back about the roof', dueAt: new Date('2026-11-13T00:00:00Z') });
    expect(rowOf((await businessOverview(manager())).bench, opened)!.next).toEqual({ title: 'Call back about the roof', kind: 'MANUAL', dueOn: parseDateOnly('2026-11-13') });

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
    expect(now.support.todo).toEqual([{ id, requestNo: 'SR-2026-00001', subject: 'A panel rattles in the wind', who: 'Rita Test', orderNo: 'BLV-2026-00001', line: 'SUPPORT', state: 'OPEN', assignee: null }]);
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
