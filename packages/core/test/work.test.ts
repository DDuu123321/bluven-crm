// The rules of the workbench: what is a salesperson's to do on an order and what waits, how a
// job's own list is told there, what finance has to do about the money of an order, and how the
// rows are put in order and counted.
import { describe, expect, it } from 'vitest';
import { boardOf, designWork, financeCounts, financeKindsOf, financeListsOf, financeWork, followUpOf, isFollowUpStep, nextStep, opsWork, orderStatus, plannedNext, plannedTask, salesWork, workbenchOf, type FinanceWorkFacts, type FollowUp, type FollowUpEvent, type FollowUpStep, type Idle, type JobStatusFacts, type OpsTodo, type OrderStage, type PlannedTask, type SalesWorkFacts, type StatusFacts, type WorkAction, type WorkRow } from '../src/domain';
import { recordsTranslator } from '../src/i18n/records';

const day = (s: string) => new Date(`${s}T00:00:00Z`);
// A Tuesday.
const today = day('2026-11-10');
/** How the follow-ups stand of a job that was opened, or of a proposal that went out, on this day, and of what happened since. */
const since = (step: FollowUpStep, startedOn: string, events: [FollowUpEvent['kind'], string, string?][] = []): FollowUp =>
  followUpOf({ step, from: day(startedOn), startedOn: day(startedOn), ownerSince: null, accepted: false, events: events.map(([kind, on, nextOn]) => ({ kind, at: new Date(`${on}T10:00:00Z`), day: day(on), nextOn: nextOn ? day(nextOn) : null })), today, limits: { firstDays: 2, everyDays: 3, decideAfter: 3 } });
/** Opened today, or sent today, unless the facts say otherwise. */
const status = (stage: OrderStage, more: Partial<StatusFacts> = {}) => orderStatus({ stage, sideState: 'NONE', assigned: true, onHoldUntil: null, followUp: isFollowUpStep(stage) ? since(stage, '2026-11-10') : null, design: stage === 'DESIGN' ? designWork([]) : null, acceptance: null, job: null, today, ...more });
const job = (more: Partial<JobStatusFacts> = {}): JobStatusFacts => ({
  supply: 'ARRIVED',
  goodsSettled: true,
  goodsExpectedOn: null,
  goodsFirstExpectedOn: null,
  goodsToCustomer: false,
  goodsFromOurs: false,
  goodsDay: null,
  delivery: 'DELIVERED',
  deliveryOn: null,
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

  it('is to contact the customer once the job is open, and pressing the day after', () => {
    expect(said(work('FOLLOW_UP'))).toEqual([['followUp', 'Contact the customer', 'Not contacted yet', false]]);
    expect(said(work('FOLLOW_UP', { facts: { followUp: since('FOLLOW_UP', '2026-11-09') } }))).toEqual([['followUp', 'Contact the customer', 'Not contacted yet · was due 9 Nov 2026', true]]);
  });

  it('is to make the proposal, and the next version when the customer wants it changed', () => {
    expect(said(work('DESIGN'))).toEqual([['design', 'Finish the design and send the proposal', 'The customer wants a proposal.', false]]);
    const asked = { version: 1, createdAt: day('2026-11-02'), sentAt: day('2026-11-03'), changesWantedAt: day('2026-11-09'), isAccepted: false };
    expect(said(work('DESIGN', { facts: { design: designWork([asked]) } }))).toEqual([['design', 'Finish version 2 and send it to the customer', 'The customer wants changes: version 2', false]]);
    expect(said(work('DESIGN', { idle: idle(8, 2) }))).toEqual([['design', 'Finish the design and send the proposal', 'Nothing done for 8 days', true]]);
  });

  it('is nothing while the customer has time to answer, and a follow-up from the day it is due', () => {
    // Sent yesterday: two working days to answer.
    const fresh = { followUp: since('PROPOSAL_SENT', '2026-11-09') };
    expect(work('PROPOSAL_SENT', { facts: fresh })).toEqual([]);
    expect(plannedNext(status('PROPOSAL_SENT', fresh), [], null)).toEqual({ title: 'Follow-up 1', kind: 'FOLLOW_UP', dueOn: day('2026-11-11') });
    // Sent on Friday: today is the second working day.
    expect(said(work('PROPOSAL_SENT', { facts: { followUp: since('PROPOSAL_SENT', '2026-11-06') } }))).toEqual([['followUp', 'Follow-up 1', 'No answer for 4 days', false]]);
    // Past its day it is pressing, and says which day it was.
    expect(said(work('PROPOSAL_SENT', { facts: { followUp: since('PROPOSAL_SENT', '2026-11-04') } }))).toEqual([['followUp', 'Follow-up 1', 'No answer for 6 days · was due 6 Nov 2026', true]]);
    expect(said(work('PROPOSAL_SENT', { facts: { followUp: since('PROPOSAL_SENT', '2026-10-26', [['NO_ANSWER', '2026-10-28'], ['NO_ANSWER', '2026-11-02'], ['NO_ANSWER', '2026-11-05']]) } }))).toEqual([['followUp', 'Decide how to go on', 'No answer for 15 days · followed up 3 times', false]]);
  });

  it('is to answer a customer who got in touch, whether or not the letter has been looked at', () => {
    const wrote = { followUp: since('PROPOSAL_SENT', '2026-11-06', [['WROTE', '2026-11-10']]) };
    expect(said(work('PROPOSAL_SENT', { facts: wrote, heardFrom: true }))).toEqual([['answer', 'Read what the customer wrote', 'The customer wrote on 10 Nov 2026, not answered yet', false]]);
    expect(said(work('PROPOSAL_SENT', { facts: wrote }))).toEqual([['answer', 'Answer the customer', 'The customer wrote on 10 Nov 2026, not answered yet', false]]);
    // Waiting since yesterday: pressing.
    const waited = { followUp: since('FOLLOW_UP', '2026-11-05', [['RANG', '2026-11-09']]) };
    expect(said(work('FOLLOW_UP', { facts: waited }))).toEqual([['answer', 'Call the customer back', 'The customer rang on 9 Nov 2026, not called back yet', true]]);
  });

  it('is the reminder they wrote, on its day and after it, beside the follow-up that is due', () => {
    const quiet = { facts: { followUp: since('PROPOSAL_SENT', '2026-11-09') } };
    expect(work('PROPOSAL_SENT', { ...quiet, tasks: [task('Call back about the roof', '2026-11-10')] })).toEqual([{ key: 'task', urgent: false, title: 'Call back about the roof', detail: 'Due today', written: true }]);
    expect(work('PROPOSAL_SENT', { ...quiet, tasks: [task('Call back about the roof', '2026-11-09')] })).toEqual([{ key: 'task', urgent: true, title: 'Call back about the roof', detail: 'Was due 9 Nov 2026', written: true }]);
    expect(said(work('FOLLOW_UP', { tasks: [task('Ask for the switchboard photo', '2026-11-10')] })).map((a) => a[0])).toEqual(['task', 'followUp']);
    // One for a later day does not put the follow-up off, and is what comes next when it is the earlier of the two.
    expect(said(work('FOLLOW_UP', { tasks: [task('Call back about the roof', '2026-11-12')] })).map((a) => a[0])).toEqual(['followUp']);
    expect(plannedNext(status('PROPOSAL_SENT', quiet.facts), [task('Call back about the roof', '2026-11-11')], null)).toEqual(task('Call back about the roof', '2026-11-11'));
    expect(plannedNext(status('PROPOSAL_SENT', quiet.facts), [task('Call back about the roof', '2026-11-12')], null)?.kind).toBe('FOLLOW_UP');
    // At the design it takes the order off the list until its day.
    expect(work('DESIGN', { tasks: [task('The roof plan comes on Thursday', '2026-11-12')] })).toEqual([]);
  });

  it('says once what the CRM raised a task about', () => {
    const lain = [task('No activity for 6 days: follow up with the customer, or record what happened', '2026-11-10', 'IDLE')];
    const ended = [task('Follow up: the hold period has ended', '2026-11-10', 'HOLD_ENDED')];
    expect(said(work('FOLLOW_UP', { idle: idle(6, 1), tasks: lain })).map((a) => a[0])).toEqual(['followUp']);
    expect(said(work('FOLLOW_UP', { tasks: ended })).map((a) => a[0])).toEqual(['followUp']);
    expect(plannedTask(status('FOLLOW_UP'), [...ended, ...lain, task('Call back', '2026-11-12')], idle(0, 0))?.title).toBe('Call back');
    expect(said(work('NEW', { idle: idle(9, 2), tasks: lain }))).toEqual([['open', 'Open the job', 'Nothing done for 9 days', true]]);
    // Where the customer is not followed up, the end of the hold is what there is to do. It is told in the language of the page, so it is not marked as somebody's own words.
    expect(work('DEPOSIT_PAID', { tasks: ended })[0]).toEqual({ key: 'task', urgent: false, title: 'Follow up: the hold period has ended', detail: 'Due today' });
  });

  it('is to push the order once the deposit is on record', () => {
    expect(said(work('DEPOSIT_PAID'))).toEqual([['push', 'Complete the handover and push the order', 'The deposit is on record.', false]]);
    expect(said(work('DEPOSIT_PAID', { idle: idle(5, 1) }))).toEqual([['push', 'Complete the handover and push the order', 'Nothing done for 5 days', false]]);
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
    const everything = { heardFrom: true, tasks: [task('No activity', '2026-11-01', 'IDLE')], idle: idle(20, 3) };
    expect(work('COMPLETED', everything)).toEqual([]);
    expect(work('FOLLOW_UP', { ...everything, facts: { sideState: 'LOST' } })).toEqual([]);
    expect(work('DEPOSIT_PAID', { ...everything, facts: { sideState: 'CANCELLED' } })).toEqual([]);
    expect(work('FOLLOW_UP', { facts: { sideState: 'ON_HOLD', onHoldUntil: day('2026-12-01') }, idle: null })).toEqual([]);
  });

  it('is the reminder they wrote for an order that is over, from its day on', () => {
    const everything = { heardFrom: true, tasks: [task('The balance', '2026-11-01', 'BALANCE'), task('Send the warranty card', '2026-11-10')], idle: idle(20, 3) };
    expect(said(work('COMPLETED', everything))).toEqual([['task', 'Send the warranty card', 'Due today', false]]);
    expect(said(work('FOLLOW_UP', { ...everything, facts: { sideState: 'LOST' } }))).toEqual([['task', 'Send the warranty card', 'Due today', false]]);
    expect(work('COMPLETED', { tasks: [task('Send the warranty card', '2026-11-11')] })).toEqual([]);
  });

  it('puts what is pressing first', () => {
    const actions = work('FOLLOW_UP', { heardFrom: true, tasks: [task('Call back', '2026-11-03')] });
    expect(actions.map((a) => [a.key, a.urgent])).toEqual([['task', true], ['answer', false], ['followUp', false]]);
  });
});

describe('what comes next on an order, in the list of orders', () => {
  const next = (stage: OrderStage, more: Partial<SalesWorkFacts> & { facts?: Partial<StatusFacts> } = {}) => {
    const { facts, ...rest } = more;
    const step = nextStep({ status: status(stage, facts), tasks: [], today, idle: { days: 0, tier: 0 }, ...rest });
    return step && [step.title, step.on?.toISOString().slice(0, 10) ?? null, step.waits ? 'waits' : step.past ? 'past' : step.due ? 'due' : ''];
  };

  it('is the next follow-up with its day, whether or not it has come', () => {
    expect(next('FOLLOW_UP')).toEqual(['Contact the customer', '2026-11-10', 'due']);
    expect(next('PROPOSAL_SENT', { facts: { followUp: since('PROPOSAL_SENT', '2026-11-09') } })).toEqual(['Follow-up 1', '2026-11-11', '']);
    expect(next('PROPOSAL_SENT', { facts: { followUp: since('PROPOSAL_SENT', '2026-11-04') } })).toEqual(['Follow-up 1', '2026-11-06', 'past']);
  });

  it('is the reminder somebody wrote, when that comes first', () => {
    const facts = { followUp: since('PROPOSAL_SENT', '2026-11-09') };
    expect(next('PROPOSAL_SENT', { facts, tasks: [task('Call back about the roof', '2026-11-10')] })).toEqual(['Call back about the roof', '2026-11-10', 'due']);
    expect(nextStep({ status: status('PROPOSAL_SENT', facts), tasks: [task('Call back', '2026-11-10')], today, idle: null })?.written).toBe(true);
    expect(nextStep({ status: status('PROPOSAL_SENT', facts), tasks: [], today, idle: null })?.written).toBe(false);
    // Where the customer is not followed up, a reminder is said once its day has come. Before that the step is what comes next.
    expect(next('DEPOSIT_PAID', { tasks: [task('Ask for the photos', '2026-11-12')] })).toEqual(['Complete the handover and push the order', null, '']);
    expect(next('DEPOSIT_PAID', { tasks: [task('Ask for the photos', '2026-11-10')] })).toEqual(['Ask for the photos', '2026-11-10', 'due']);
    expect(next('DESIGN', { tasks: [task('The roof plan comes', '2026-11-12')] })).toEqual(['The roof plan comes', '2026-11-12', '']);
  });

  it('is never empty while the order is open: the step that is theirs, or what is waited for', () => {
    expect(next('NEW')).toEqual(['Open the job', null, '']);
    expect(next('DESIGN')).toEqual(['Finish the design and send the proposal', null, '']);
    expect(next('DEPOSIT_PAID')).toEqual(['Complete the handover and push the order', null, '']);
    expect(next('RETURNED')).toEqual(['Sort out what operations sent back', null, '']);
    expect(next('PUSHED', { idle: null })).toEqual(['Waiting for operations to accept', null, 'waits']);
    expect(next('IN_PROGRESS', { facts: { job: job({ supply: 'TO_ORDER' }) }, idle: null })).toEqual(['Waiting for operations', null, 'waits']);
    expect(next('IN_PROGRESS', { facts: { job: job({ supply: 'ORDERED' }) }, idle: null })).toEqual(['Waiting for the goods', null, 'waits']);
    expect(next('IN_PROGRESS', { facts: { job: job({ installDate: day('2026-11-20'), dateAsked: true }) }, idle: null })).toEqual(['Waiting for the customer to agree to the date', null, 'waits']);
    expect(next('IN_PROGRESS', { facts: { job: job({ installDate: day('2026-11-20'), installDateConfirmed: true }) }, idle: null })).toEqual(['Waiting for the installation day', null, 'waits']);
    expect(next('INSTALLED', { facts: { job: job({ balanceDueOn: day('2026-11-20') }) }, idle: null })).toEqual(['Waiting for the balance', null, 'waits']);
    expect(next('INSTALLED', { facts: { job: job({ balanceDueOn: day('2026-11-20'), balanceWithSalesAt: day('2026-11-09') }) }, idle: null })).toEqual(['Collect the balance from the customer', null, '']);
    expect(next('INSTALLED', { facts: { job: job({ balancePaidSaidAt: day('2026-11-09') }) }, idle: null })).toEqual(['Waiting for the balance to be checked', null, 'waits']);
    expect(next('FOLLOW_UP', { facts: { sideState: 'ON_HOLD', onHoldUntil: day('2026-12-01') }, idle: null })).toEqual(['Comes back by itself on that day', null, 'waits']);
  });

  it('is nothing once the order is closed, unless somebody wrote a reminder on it', () => {
    expect(next('COMPLETED')).toBeNull();
    expect(next('FOLLOW_UP', { facts: { sideState: 'LOST' } })).toBeNull();
    expect(next('DEPOSIT_PAID', { facts: { sideState: 'CANCELLED' } })).toBeNull();
    expect(next('COMPLETED', { tasks: [task('Send the warranty card', '2026-11-20')] })).toEqual(['Send the warranty card', '2026-11-20', '']);
    expect(next('FOLLOW_UP', { facts: { sideState: 'LOST' }, tasks: [task('No activity', '2026-11-01', 'IDLE')] })).toBeNull();
  });
});

describe('what operations has to do for a job, on the workbench', () => {
  const todo: OpsTodo[] = [
    { key: 'jobDone', state: 'URGENT', title: 'Mark the installation as done', detail: 'The installation day has passed.' },
    { key: 'ca', state: 'NOW', title: 'Apply for the connection', detail: '' },
    { key: 'purchase', state: 'WAITING', title: 'Goods on order', detail: 'Expected 20 Nov 2026' },
  ];

  it('is the list of its own page: what is theirs as things to do, the rest as what is waited for', () => {
    expect(opsWork(todo, false)).toEqual({
      actions: [
        { key: 'jobDone', urgent: true, title: 'Mark the installation as done', detail: 'The installation day has passed.' },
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
    return financeWork({ status: status(stage, facts), refundSince: null, paidSaid: false, nothingDue: false, invoiceNotDelivered: null, invoiceToMake: null, invoiceStuckInXero: null, installationCostMissing: false, ...rest });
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
    return { orderId: `o${n}`, orderNo: `NSW-${String(n).padStart(4, '0')}`, customer: `Customer ${n}`, place: 'Parramatta NSW', salesperson: 'Sam Sales', status: status(stage, more.facts), actions: more.actions ?? [], waitingFor: [], heardFrom: false, next: null, since: day(more.since ?? '2026-11-01') };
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
      { key: 'FOLLOW_UP', label: 'Qualifying', count: 1, late: 0 },
      { key: 'PROPOSAL_SENT', label: 'Proposal sent', count: 1, late: 0 },
      { key: 'TO_WAREHOUSE', label: 'On the way to the warehouse', count: 2, late: 1 },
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
      ['FOLLOW_UP', 'Qualifying', ['o5', 'o2', 'o4']],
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
      ...work('DESIGN', { idle: idle(8, 2) }),
      ...work('PROPOSAL_SENT', { facts: { followUp: since('PROPOSAL_SENT', '2026-11-04') } }),
      ...work('PROPOSAL_SENT', { facts: { followUp: since('PROPOSAL_SENT', '2026-11-04', [['WROTE', '2026-11-09']]) } }),
      ...work('DEPOSIT_PAID'),
      ...work('RETURNED', { heardFrom: true }),
      ...work('DEPOSIT_PAID', { tasks: [task('Follow up: the hold period has ended', '2026-11-09', 'HOLD_ENDED')] }),
      ...work('DEPOSIT_PAID', { tasks: [task('Follow up: the hold period has ended', '2026-11-10', 'HOLD_ENDED')] }),
      ...work('INSTALLED', { facts: { job: job({ balanceDueOn: day('2026-11-10'), balanceWithSalesAt: day('2026-11-08') }) }, idle: null }),
    ];
    const words = told.flatMap((a) => [a.title, a.detail]).filter(Boolean);
    expect(words.length).toBeGreaterThan(14);
    // Nothing is left in English but the word the business itself uses for a job.
    expect(words.map((x) => retell(x)).filter((zh) => /[A-Za-z]{2}/.test(zh.replace(/\bjob\b/g, '')))).toEqual([]);
    expect(retell('No answer for 6 days · was due 6 Nov 2026')).toBe('6 天没回复 · 原定 2026年11月6日办');
    expect(retell('Was due 9 Nov 2026')).toBe('原定 2026年11月9日办');
    expect(retell('Nothing done for 8 days')).toBe('已有 8 天没人动');
    expect(retell('Complete the handover and push the order')).toBe('补齐资料，推送给运营');
  });

  it('are there for everything the list of orders says comes next', () => {
    const jobs: Partial<JobStatusFacts>[] = [{ supply: 'TO_ORDER' }, { supply: 'ORDERED' }, { installDate: day('2026-11-20'), dateAsked: true }, { installDate: day('2026-11-20'), installDateConfirmed: true }];
    const balances: Partial<JobStatusFacts>[] = [{ balanceDueOn: day('2026-11-20') }, { balanceWithSalesAt: day('2026-11-09') }, { balancePaidSaidAt: day('2026-11-09') }];
    const statuses = [...(['NEW', 'FOLLOW_UP', 'DESIGN', 'PROPOSAL_SENT', 'DEPOSIT_PAID', 'PUSHED', 'RETURNED'] as const).map((stage) => status(stage)), ...jobs.map((j) => status('IN_PROGRESS', { job: job(j) })), ...balances.map((j) => status('INSTALLED', { job: job(j) })), status('FOLLOW_UP', { sideState: 'ON_HOLD' })];
    const titles = statuses.map((s) => nextStep({ status: s, tasks: [], today, idle: null })!.title);
    expect(new Set(titles).size).toBe(15);
    expect(titles.map((x) => retell(x)).filter((zh) => /[A-Za-z]{2}/.test(zh.replace(/\bjob\b/g, '')))).toEqual([]);
  });

  it('are there for everything finance is told to do', () => {
    const told = financeWork({ status: status('INSTALLED', { job: job({ balancePaidSaidAt: day('2026-11-10') }) }), refundSince: day('2026-11-09'), paidSaid: true, nothingDue: false, invoiceNotDelivered: null, invoiceToMake: 'Not made yet.', invoiceStuckInXero: null, installationCostMissing: true });
    const closing = financeWork({ status: status('INSTALLED', { job: job({ balanceNothingDue: true }) }), refundSince: null, paidSaid: false, nothingDue: true, invoiceNotDelivered: 'Not made yet.', invoiceToMake: null, invoiceStuckInXero: null, installationCostMissing: false });
    const words = [...told, ...closing].flatMap((a) => [a.title, a.detail]).filter(Boolean);
    expect(words.length).toBe(12);
    expect(words.map((x) => retell(x)).filter((zh) => /[A-Za-z]{2}/.test(zh))).toEqual([]);
    expect(retell('Cancelled on 9 Nov 2026')).toBe('2026年11月9日取消');
  });
});
