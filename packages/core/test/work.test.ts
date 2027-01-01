// The rules of the workbench: what is a salesperson's to do on an order and what waits, how a
// job's own list is told there, what finance has to do about the money of an order, and how the
// rows are put in order and counted.
import { describe, expect, it } from 'vitest';
import { boardOf, financeCounts, financeKindsOf, financeListsOf, financeWork, opsWork, orderStatus, plannedTask, salesWork, workbenchOf, type FinanceWorkFacts, type Idle, type JobStatusFacts, type OpsTodo, type OrderStage, type PlannedTask, type SalesWorkFacts, type StatusFacts, type WorkAction, type WorkRow } from '../src/domain';
import { recordsTranslator } from '../src/i18n/records';

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const today = day('2026-11-10');
const status = (stage: OrderStage, more: Partial<StatusFacts> = {}) => orderStatus({ stage, sideState: 'NONE', assigned: true, onHoldUntil: null, acceptance: null, job: null, today, ...more });
const job = (more: Partial<JobStatusFacts> = {}): JobStatusFacts => ({
  supply: 'ARRIVED',
  goodsSettled: true,
  goodsExpectedOn: null,
  goodsFirstExpectedOn: null,
  goodsDay: null,
  installerChosen: true,
  installDate: null,
  installDateConfirmed: false,
  dateAsked: false,
  dateAnswer: null,
  balanceDueOn: null,
  balanceWithSalesAt: null,
  balancePaidSaidAt: null,
  balanceNothingDue: false,
  ...more,
});
const work = (stage: OrderStage, more: Partial<SalesWorkFacts> & { facts?: Partial<StatusFacts> } = {}) => {
  const { facts, ...rest } = more;
  return salesWork({ status: status(stage, facts), tasks: [], today, heardFrom: false, idle: { days: 0, tier: 0 }, ...rest });
};
const task = (title: string, dueOn: string, kind = 'MANUAL'): PlannedTask => ({ title, kind, dueOn: day(dueOn) });
const idle = (days: number, tier: Idle['tier']): Idle => ({ days, tier });
const said = (actions: WorkAction[]) => actions.map((a) => [a.key, a.title, a.detail, a.urgent]);

describe('what a salesperson has to do on an order', () => {
  it('is to open a lead that was given to them', () => {
    expect(said(work('NEW'))).toEqual([['open', 'Open the job', 'A new lead: nobody has worked on it yet.', false]]);
  });

  it('is to follow up while the next move is theirs and no day is set for it', () => {
    expect(said(work('FOLLOW_UP'))).toEqual([['followUp', 'Follow up with the customer', 'No next step is planned.', false]]);
    expect(said(work('DESIGN'))).toEqual([['design', 'Finish the design and send the proposal', 'No next step is planned.', false]]);
  });

  it('is nothing once the next step is planned for a later day: the order waits until then', () => {
    const later = [task('Call back about the roof', '2026-11-12')];
    expect(work('FOLLOW_UP', { tasks: later })).toEqual([]);
    expect(work('DESIGN', { tasks: later })).toEqual([]);
    expect(plannedTask(status('FOLLOW_UP'), later, null)).toEqual(later[0]);
  });

  it('is the task they planned, on its day and after it', () => {
    expect(work('FOLLOW_UP', { tasks: [task('Call back about the roof', '2026-11-10')] })).toEqual([{ key: 'task', urgent: false, title: 'Call back about the roof', detail: 'Due today', written: true }]);
    expect(work('FOLLOW_UP', { tasks: [task('Call back about the roof', '2026-11-09')] })).toEqual([{ key: 'task', urgent: true, title: 'Call back about the roof', detail: 'Was due 9 Nov 2026', written: true }]);
    // A task the CRM raised is told in the language of the page, so it is not marked as somebody's own words.
    expect(work('FOLLOW_UP', { tasks: [task('Follow up: the hold period has ended', '2026-11-10', 'HOLD_ENDED')] })[0]).toEqual({ key: 'task', urgent: false, title: 'Follow up: the hold period has ended', detail: 'Due today' });
  });

  it('is nothing while the customer has the proposal, until nothing has been done for too long', () => {
    expect(work('PROPOSAL_SENT')).toEqual([]);
    expect(said(work('PROPOSAL_SENT', { idle: idle(5, 1) }))).toEqual([['followUp', 'Follow up with the customer', 'Nothing done for 5 days', false]]);
    // The manager has been told: it is pressing now.
    expect(said(work('PROPOSAL_SENT', { idle: idle(8, 2) }))).toEqual([['followUp', 'Follow up with the customer', 'Nothing done for 8 days', true]]);
    // A day planned for later does not excuse an order that has lain for too long.
    expect(said(work('FOLLOW_UP', { idle: idle(6, 1), tasks: [task('Call back', '2026-11-20')] }))).toEqual([['followUp', 'Follow up with the customer', 'Nothing done for 6 days', false]]);
  });

  it('says an order has lain for long once, not also as the task the CRM raised about it', () => {
    const raised = [task('No activity for 6 days: follow up with the customer, or record what happened', '2026-11-10', 'IDLE')];
    expect(said(work('FOLLOW_UP', { idle: idle(6, 1), tasks: raised }))).toEqual([['followUp', 'Follow up with the customer', 'Nothing done for 6 days', false]]);
    expect(said(work('NEW', { idle: idle(9, 2), tasks: raised }))).toEqual([['open', 'Open the job', 'Nothing done for 9 days', true]]);
  });

  it('is to push the order once the deposit is on record', () => {
    expect(said(work('DEPOSIT_PAID'))).toEqual([['push', 'Complete the handover and push the order to operations', 'The deposit is on record.', false]]);
    expect(said(work('DEPOSIT_PAID', { idle: idle(5, 1) }))).toEqual([['push', 'Complete the handover and push the order to operations', 'Nothing done for 5 days', false]]);
  });

  it('is first of all to sort out an order operations sent back', () => {
    const tasks = [task('Returned by operations: sort it out and push again', '2026-11-10', 'RETURNED'), task('Send the meter box photo', '2026-11-10')];
    expect(said(work('RETURNED', { tasks, heardFrom: true }))).toEqual([
      ['returned', 'Sort out what operations sent back', 'Then push the order again.', true],
      ['answer', 'Read what the customer wrote', '', false],
      // Their own task, not the one the CRM raised for the return.
      ['task', 'Send the meter box photo', 'Due today', false],
    ]);
  });

  it('is nothing while operations has the order, apart from what the customer writes and what was planned', () => {
    expect(work('PUSHED')).toEqual([]);
    expect(work('IN_PROGRESS', { facts: { job: job() }, idle: null })).toEqual([]);
    expect(said(work('IN_PROGRESS', { facts: { job: job() }, idle: null, heardFrom: true }))).toEqual([['answer', 'Read what the customer wrote', '', false]]);
    expect(work('INSTALLED', { facts: { job: job({ balanceDueOn: day('2026-11-20') }) }, idle: null })).toEqual([]);
  });

  it('is to collect a balance that came to them, pressing once its day has come', () => {
    const withSales = (dueOn: string) => ({ job: job({ balanceDueOn: day(dueOn), balanceWithSalesAt: day('2026-11-08') }) });
    const raised = [task('Ask the customer for the balance', '2026-11-08', 'BALANCE')];
    expect(said(work('INSTALLED', { facts: withSales('2026-11-20'), idle: null, tasks: raised }))).toEqual([['balance', 'Collect the balance from the customer', 'Since 8 Nov 2026', false]]);
    expect(said(work('INSTALLED', { facts: withSales('2026-11-10'), idle: null, tasks: raised }))).toEqual([['balance', 'Collect the balance from the customer', 'Since 8 Nov 2026', true]]);
    // Once they say it is paid, the account is somebody else's to check.
    expect(work('INSTALLED', { facts: { job: job({ balanceWithSalesAt: day('2026-11-08'), balancePaidSaidAt: day('2026-11-09') }) }, idle: null })).toEqual([]);
  });

  it('is nothing on an order that is closed, lost, cancelled or on hold', () => {
    const everything = { heardFrom: true, tasks: [task('Call back', '2026-11-01')], idle: idle(20, 3) };
    expect(work('COMPLETED', everything)).toEqual([]);
    expect(work('FOLLOW_UP', { ...everything, facts: { sideState: 'LOST' } })).toEqual([]);
    expect(work('DEPOSIT_PAID', { ...everything, facts: { sideState: 'CANCELLED' } })).toEqual([]);
    expect(work('FOLLOW_UP', { facts: { sideState: 'ON_HOLD', onHoldUntil: day('2026-12-01') }, idle: null })).toEqual([]);
  });

  it('puts what is pressing first', () => {
    const actions = work('FOLLOW_UP', { heardFrom: true, tasks: [task('Call back', '2026-11-03')] });
    expect(actions.map((a) => [a.key, a.urgent])).toEqual([['task', true], ['answer', false]]);
  });
});

describe('what operations has to do for a job, on the workbench', () => {
  const todo: OpsTodo[] = [
    { key: 'jobDone', state: 'URGENT', title: 'Mark the job as done', detail: 'The installation day has passed.' },
    { key: 'ca', state: 'NOW', title: 'Apply for the connection', detail: '' },
    { key: 'purchase', state: 'WAITING', title: 'Goods on order', detail: 'Expected 20 Nov 2026' },
  ];

  it('is the list of its own page: what is theirs as things to do, the rest as what is waited for', () => {
    expect(opsWork(todo, false)).toEqual({
      actions: [
        { key: 'jobDone', urgent: true, title: 'Mark the job as done', detail: 'The installation day has passed.' },
        { key: 'ca', urgent: false, title: 'Apply for the connection', detail: '' },
      ],
      waitingFor: ['Goods on order'],
    });
  });

  it('puts a letter from the customer after what is pressing and before the rest', () => {
    expect(opsWork(todo, true).actions.map((a) => a.key)).toEqual(['jobDone', 'answer', 'ca']);
    expect(opsWork([todo[2]!], true)).toEqual({ actions: [{ key: 'answer', urgent: false, title: 'Read what the customer wrote', detail: '' }], waitingFor: ['Goods on order'] });
  });
});

describe('what finance has to do on an order', () => {
  const money = (stage: OrderStage, more: Partial<FinanceWorkFacts> & { facts?: Partial<StatusFacts> } = {}) => {
    const { facts, ...rest } = more;
    return financeWork({ status: status(stage, facts), refundSince: null, paidSaid: false, nothingDue: false, invoiceNotDelivered: null, invoiceToMake: null, installationCostMissing: false, ...rest });
  };
  const installed = (more: Partial<JobStatusFacts> = {}) => ({ job: job({ balanceDueOn: day('2026-11-17'), ...more }) });

  it('is nothing while the customer or the salesperson has the balance', () => {
    expect(money('INSTALLED', { facts: installed() })).toEqual([]);
    // Also once its day has passed: the salesperson is after it, and finance hears when it is said to be paid.
    expect(money('INSTALLED', { facts: installed({ balanceDueOn: day('2026-11-09'), balanceWithSalesAt: day('2026-11-09') }) })).toEqual([]);
  });

  it('is to look for a balance the salesperson says is paid, at once', () => {
    expect(said(money('INSTALLED', { facts: installed({ balancePaidSaidAt: day('2026-11-10') }), paidSaid: true }))).toEqual([['balance', 'Check whether the balance has arrived', 'The salesperson says the customer has paid.', true]]);
  });

  it('is to close a job on which nothing is left to pay', () => {
    expect(said(money('INSTALLED', { facts: installed({ balanceNothingDue: true }), nothingDue: true }))).toEqual([['balance', 'Close the job', 'Nothing is left to pay.', false]]);
  });

  it('is to pay back the deposit of a cancelled order, at once', () => {
    expect(said(money('DEPOSIT_PAID', { facts: { sideState: 'CANCELLED' }, refundSince: day('2026-11-09') }))).toEqual([['refund', 'Pay the deposit back', 'Cancelled on 9 Nov 2026', true]]);
  });

  it('is the invoice and the cost of a job that is done, whether or not it is paid', () => {
    const open = { invoiceToMake: 'The job comes with a rebate.', installationCostMissing: true };
    expect(said(money('COMPLETED', open))).toEqual([
      ['invoice', 'Make the invoice', 'The job comes with a rebate.', false],
      ['cost', 'Enter what the installation cost', 'The job is done.', false],
    ]);
    // An invoice that is made and did not reach the customer comes before what can wait.
    expect(said(money('INSTALLED', { facts: installed(), ...open, invoiceToMake: null, invoiceNotDelivered: 'The e-mail did not go out.' })).map((x) => [x[0], x[3]])).toEqual([
      ['invoice', true],
      ['cost', false],
    ]);
  });
});

describe('a workbench', () => {
  let n = 0;
  const row = (stage: OrderStage, more: { actions?: WorkAction[]; since?: string; facts?: Partial<StatusFacts> } = {}): WorkRow => {
    n++;
    return { orderId: `o${n}`, orderNo: `BLV-2026-${String(n).padStart(5, '0')}`, customer: `Customer ${n}`, place: 'Parramatta NSW', salesperson: 'Sam Sales', status: status(stage, more.facts), actions: more.actions ?? [], waitingFor: [], heardFrom: false, next: null, since: day(more.since ?? '2026-11-01') };
  };
  const act = (urgent = false): WorkAction => ({ key: 'x', urgent, title: 'Something', detail: '' });

  it('lists what is to do with the pressing first, then along the line, the one that has waited longest first', () => {
    const rows = [
      row('DEPOSIT_PAID', { actions: [act()] }),
      row('FOLLOW_UP', { actions: [act()], since: '2026-11-05' }),
      row('FOLLOW_UP', { actions: [act()], since: '2026-11-02' }),
      row('RETURNED', { actions: [act(true)] }),
      row('NEW', { actions: [act()] }),
      row('PROPOSAL_SENT'),
    ];
    const bench = workbenchOf(rows);
    expect(bench.todo.map((r) => r.orderId)).toEqual(['o4', 'o5', 'o3', 'o2', 'o1']);
    expect(bench.waiting.map((r) => r.orderId)).toEqual(['o6']);
  });

  it('lists what waits with what is late first, and counts every row at its status in the order of the line', () => {
    n = 0;
    const rows = [
      row('INSTALLED', { facts: { job: job({ balanceDueOn: day('2026-11-20') }) } }),
      row('IN_PROGRESS', { facts: { job: job({ supply: 'ORDERED', goodsExpectedOn: day('2026-11-05'), goodsFirstExpectedOn: day('2026-11-05') }) } }),
      row('IN_PROGRESS', { facts: { job: job({ supply: 'ORDERED', goodsExpectedOn: day('2026-11-25'), goodsFirstExpectedOn: day('2026-11-25') }) } }),
      row('PROPOSAL_SENT'),
      row('FOLLOW_UP', { actions: [act()] }),
    ];
    const bench = workbenchOf(rows);
    // The goods that should have come by now, then the proposal, the goods on their way and the balance.
    expect(bench.waiting.map((r) => r.orderId)).toEqual(['o2', 'o4', 'o3', 'o1']);
    expect(bench.counts).toEqual([
      { key: 'FOLLOW_UP', label: 'Following up', count: 1, late: 0 },
      { key: 'PROPOSAL_SENT', label: 'Proposal sent', count: 1, late: 0 },
      { key: 'WAITING_FOR_GOODS', label: 'Waiting for goods', count: 2, late: 1 },
      { key: 'BALANCE_DUE', label: 'Installed, balance due', count: 1, late: 0 },
    ]);
  });

  it('is empty without orders', () => {
    expect(workbenchOf([])).toEqual({ todo: [], waiting: [], counts: [], requests: { todo: [], waiting: [] } });
  });

  it('is laid out as a board with a column for each milestone the orders work towards, and in it the orders by status', () => {
    n = 0;
    const rows = [
      row('PROPOSAL_SENT'),
      row('FOLLOW_UP', { actions: [act()] }),
      row('NEW', { actions: [act()] }),
      row('FOLLOW_UP'),
      row('FOLLOW_UP', { actions: [act(true)] }),
      row('IN_PROGRESS', { facts: { job: job({ supply: 'ORDERED', goodsExpectedOn: day('2026-11-25'), goodsFirstExpectedOn: day('2026-11-25') }) } }),
      row('FOLLOW_UP', { facts: { sideState: 'ON_HOLD', onHoldUntil: day('2026-12-01') } }),
    ];
    const board = boardOf(workbenchOf(rows), ['PROPOSAL', 'DEPOSIT', 'HANDOVER']);
    // The three columns asked for are there, the empty one too. Goods has an order, so it has a column. What is on hold comes last.
    expect(board.map((c) => [c.milestone, c.label, c.count, c.todo])).toEqual([
      ['PROPOSAL', 'Proposal', 4, 3],
      ['DEPOSIT', 'Deposit', 1, 0],
      ['HANDOVER', 'Handover', 0, 0],
      ['GOODS', 'Goods', 1, 0],
      [null, 'Other', 1, 0],
    ]);
    // In a column the statuses follow the line. In a status what is pressing comes first, then what is to do, then what waits.
    expect(board[0]!.groups.map((g) => [g.key, g.label, g.rows.map((r) => r.orderId)])).toEqual([
      ['NEW_LEAD', 'New', ['o3']],
      ['FOLLOW_UP', 'Following up', ['o5', 'o2', 'o4']],
    ]);
    expect(board[2]!.groups).toEqual([]);
    expect(board[4]!.groups.map((g) => [g.key, g.rows.map((r) => r.orderId)])).toEqual([['ON_HOLD', ['o7']]]);
    // Every order is on the board once.
    expect(board.flatMap((c) => c.groups.flatMap((g) => g.rows.map((r) => r.orderId))).sort()).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7']);
  });

  it('says in every column how many orders are past a day that was set', () => {
    n = 0;
    const rows = [
      row('IN_PROGRESS', { facts: { job: job({ supply: 'ORDERED', goodsExpectedOn: day('2026-11-05'), goodsFirstExpectedOn: day('2026-11-05') }) } }),
      row('IN_PROGRESS', { facts: { job: job({ supply: 'ORDERED', goodsExpectedOn: day('2026-11-25'), goodsFirstExpectedOn: day('2026-11-25') }) } }),
      row('PROPOSAL_SENT'),
    ];
    // A proposal that is sent works towards the deposit. The goods that should have come by now are late.
    expect(boardOf(workbenchOf(rows), ['DEPOSIT', 'GOODS']).map((c) => [c.milestone, c.count, c.late])).toEqual([
      ['DEPOSIT', 1, 0],
      ['GOODS', 2, 1],
    ]);
  });

  it('counts the orders of finance by the kind of work, and a balance for as long as it is out', () => {
    n = 0;
    const money = (keys: string[], urgent = false): WorkAction[] => keys.map((key) => ({ key, urgent, title: 'Something', detail: '' }));
    const due = (on: string) => ({ job: job({ balanceDueOn: day(on) }) });
    const rows = [
      row('INSTALLED', { facts: due('2026-11-05') }),
      row('INSTALLED', { facts: due('2026-11-20'), actions: money(['balance'], true) }),
      row('COMPLETED', { actions: money(['invoice', 'cost']) }),
      row('COMPLETED', { actions: money(['cost']) }),
      row('INSTALLED', { facts: due('2026-11-20'), actions: money(['invoice']) }),
    ];
    const bench = workbenchOf(rows);
    // A job whose balance is out is counted with the balances, whatever else is to do on it.
    expect(rows.map((r) => financeKindsOf(r))).toEqual([['balance'], ['balance'], ['invoice', 'cost'], ['cost'], ['balance', 'invoice']]);
    // The four kinds are always there, in the same order. To do under a kind is what is to do of that kind, and only a balance can be past its day.
    expect(financeCounts(bench)).toEqual([
      { key: 'refund', label: 'Refunds', count: 0, todo: 0, late: 0 },
      { key: 'balance', label: 'Balances', count: 3, todo: 1, late: 1 },
      { key: 'invoice', label: 'Invoices', count: 2, todo: 2, late: 0 },
      { key: 'cost', label: 'Costs', count: 2, todo: 2, late: 0 },
    ]);
    // Narrowed to a kind, to do is what is to do of that kind, and the row says it first. A job that is only counted
    // with the balances waits there, the one past its day first, although its invoice is still to be made.
    const balances = financeListsOf(bench, 'balance');
    expect(balances.todo.map((r) => r.orderId)).toEqual(['o2']);
    expect(balances.waiting.map((r) => r.orderId)).toEqual(['o1', 'o5']);
    const costs = financeListsOf(bench, 'cost');
    expect(costs.todo.map((r) => [r.orderId, r.actions.map((a) => a.key)])).toEqual([
      ['o3', ['cost', 'invoice']],
      ['o4', ['cost']],
    ]);
    expect(costs.waiting).toEqual([]);
    expect(financeListsOf(bench, 'refund')).toEqual({ todo: [], waiting: [] });
  });

  it('keeps the columns asked for on an empty board, and adds none', () => {
    expect(boardOf(workbenchOf([]), ['HANDOVER', 'GOODS']).map((c) => [c.milestone, c.count])).toEqual([['HANDOVER', 0], ['GOODS', 0]]);
    expect(boardOf(workbenchOf([]), [])).toEqual([]);
  });
});

describe('the words of the workbench in Chinese', () => {
  const { retell } = recordsTranslator('zh');

  it('are there for everything a salesperson is told to do', () => {
    const told = [
      ...work('NEW'),
      ...work('FOLLOW_UP'),
      ...work('DESIGN'),
      ...work('PROPOSAL_SENT', { idle: idle(8, 2) }),
      ...work('DEPOSIT_PAID'),
      ...work('RETURNED', { heardFrom: true }),
      ...work('FOLLOW_UP', { tasks: [task('Follow up: the hold period has ended', '2026-11-09', 'HOLD_ENDED')] }),
      ...work('FOLLOW_UP', { tasks: [task('Follow up: the hold period has ended', '2026-11-10', 'HOLD_ENDED')] }),
      ...work('INSTALLED', { facts: { job: job({ balanceDueOn: day('2026-11-10'), balanceWithSalesAt: day('2026-11-08') }) }, idle: null }),
    ];
    const words = told.flatMap((a) => [a.title, a.detail]).filter(Boolean);
    expect(words.length).toBeGreaterThan(14);
    // Nothing is left in English but the word the business itself uses for a job.
    expect(words.map((x) => retell(x)).filter((zh) => /[A-Za-z]{2}/.test(zh.replace(/\bjob\b/g, '')))).toEqual([]);
    expect(retell('Was due 9 Nov 2026')).toBe('原定 2026年11月9日办');
    expect(retell('Nothing done for 8 days')).toBe('已有 8 天没人动');
    expect(retell('Complete the handover and push the order to operations')).toBe('补齐交接资料，把订单推送给运营');
  });

  it('are there for everything finance is told to do', () => {
    const told = financeWork({ status: status('INSTALLED', { job: job({ balancePaidSaidAt: day('2026-11-10') }) }), refundSince: day('2026-11-09'), paidSaid: true, nothingDue: false, invoiceNotDelivered: null, invoiceToMake: 'Not made yet.', installationCostMissing: true });
    const closing = financeWork({ status: status('INSTALLED', { job: job({ balanceNothingDue: true }) }), refundSince: null, paidSaid: false, nothingDue: true, invoiceNotDelivered: 'Not made yet.', invoiceToMake: null, installationCostMissing: false });
    const words = [...told, ...closing].flatMap((a) => [a.title, a.detail]).filter(Boolean);
    expect(words.length).toBe(12);
    expect(words.map((x) => retell(x)).filter((zh) => /[A-Za-z]{2}/.test(zh))).toEqual([]);
    expect(retell('Cancelled on 9 Nov 2026')).toBe('2026年11月9日取消');
  });
});
