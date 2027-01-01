import { describe, expect, it } from 'vitest';
import { HOLDER_LABEL, MILESTONES, MILESTONE_LABEL, ORDER_STATUSES, STATUS_HOLDERS, STATUS_LABEL, isOurMove, designWork, followUpOf, milestoneSteps, orderStatus, type FollowUp, type FollowUpStep, type JobStatusFacts, type MilestoneDays, type StatusFacts, type Wait } from '../src/domain';
import { createTranslator } from '../src/i18n';
import { records } from '../src/i18n/records';

const day = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
const today = day('2027-01-11');

const job: JobStatusFacts = {
  supply: 'ARRIVED',
  goodsSettled: true,
  goodsExpectedOn: null,
  goodsFirstExpectedOn: null,
  goodsToCustomer: false,
  goodsFromOurs: false,
  goodsDay: null,
  delivery: 'DELIVERED',
  deliveryOn: null,
  installerChosen: false,
  installDate: null,
  installDateConfirmed: false,
  dateAsked: false,
  dateAnswer: null,
  balanceDueOn: null,
  balanceWithSalesAt: null,
  balancePaidSaidAt: null,
  balanceNothingDue: false,
};
/** The follow-ups of a job that was opened, or of a proposal that went out, on this day. Nothing has happened since, or the customer said yes on a day. */
const since = (step: FollowUpStep, startedOn: string, saidYesOn?: string): FollowUp =>
  followUpOf({ step, from: day(startedOn), startedOn: day(startedOn), ownerSince: null, accepted: false, events: saidYesOn ? [{ kind: 'AGREED', at: new Date(`${saidYesOn}T10:00:00Z`), day: day(saidYesOn), nextOn: null }] : [], today, limits: { firstDays: 2, everyDays: 3, decideAfter: 3 } });
const saidYes: StatusFacts['followUp'] = since('PROPOSAL_SENT', '2027-01-05', '2027-01-11');
const sale: StatusFacts = { stage: 'FOLLOW_UP', sideState: 'NONE', assigned: true, onHoldUntil: null, followUp: since('FOLLOW_UP', '2027-01-11'), design: null, acceptance: null, job: null, today };
const withOps = (over: Partial<JobStatusFacts> = {}, stage: StatusFacts['stage'] = 'IN_PROGRESS'): StatusFacts => ({ ...sale, stage, job: { ...job, ...over } });
const key = (facts: StatusFacts) => orderStatus(facts).key;
const wait = (since: string, by: string): Wait => ({ since: day(since), by: day(by) });
/** One delivery is awaited, and its supplier named this day. */
const expected = (on: Date) => ({ supply: 'ORDERED' as const, goodsExpectedOn: on, goodsFirstExpectedOn: on });

describe('orderStatus', () => {
  it('has a label for every status', () => {
    for (const status of ORDER_STATUSES) expect(STATUS_LABEL[status]).toBeTruthy();
  });

  it('follows the sale while it is with sales, and says whose move it is', () => {
    expect(orderStatus({ ...sale, stage: 'NEW', assigned: false })).toMatchObject({ key: 'NEW_LEAD', holder: 'SALES', detail: 'Nobody has it yet', leadsTo: 'PROPOSAL' });
    expect(orderStatus({ ...sale, stage: 'NEW' })).toMatchObject({ key: 'NEW_LEAD', detail: 'Not opened yet' });
    expect(orderStatus(sale)).toMatchObject({ key: 'FOLLOW_UP', label: 'Qualifying', holder: 'SALES', detail: 'Not contacted yet', leadsTo: 'PROPOSAL' });
    expect(orderStatus({ ...sale, stage: 'DESIGN', followUp: null, design: designWork([]) })).toMatchObject({ key: 'DESIGN', holder: 'SALES', detail: '', leadsTo: 'PROPOSAL' });
    // The customer has the proposal and has time to answer, until the day of the next follow-up comes. The status stays what it is.
    expect(orderStatus({ ...sale, stage: 'PROPOSAL_SENT', followUp: since('PROPOSAL_SENT', '2027-01-08') })).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'CUSTOMER', detail: 'Just sent, waiting for an answer', leadsTo: 'DEPOSIT' });
    expect(orderStatus({ ...sale, stage: 'PROPOSAL_SENT', followUp: since('PROPOSAL_SENT', '2027-01-06') })).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'SALES', detail: 'No answer for 5 days', late: false });
    // A customer who said yes owes the deposit, and nothing else is waited for.
    expect(orderStatus({ ...sale, stage: 'PROPOSAL_SENT', followUp: saidYes })).toMatchObject({ key: 'DEPOSIT_DUE', label: 'Accepted, deposit due', holder: 'CUSTOMER', detail: 'Said yes on 11 Jan 2027', leadsTo: 'DEPOSIT' });
    expect(orderStatus({ ...sale, stage: 'DEPOSIT_PAID' })).toMatchObject({ key: 'TO_HAND_OVER', label: 'Deposit paid, to push', detail: '', holder: 'SALES', leadsTo: 'HANDOVER' });
    expect(orderStatus({ ...sale, stage: 'PUSHED' })).toMatchObject({ key: 'WAITING_FOR_OPERATIONS', holder: 'OPERATIONS', leadsTo: 'HANDOVER' });
    expect(orderStatus({ ...sale, stage: 'RETURNED' })).toMatchObject({ key: 'RETURNED', holder: 'SALES', leadsTo: 'HANDOVER' });
  });

  it('says which version is being made when the customer wants the proposal changed', () => {
    const asked = { version: 1, createdAt: day('2027-01-04'), sentAt: day('2027-01-05'), changesWantedAt: day('2027-01-08'), isAccepted: false };
    const status = orderStatus({ ...sale, stage: 'DESIGN', followUp: null, design: designWork([asked]) });
    expect(status).toMatchObject({ key: 'DESIGN', label: 'Design', holder: 'SALES', detail: 'The customer wants changes: version 2', followUp: null });
    expect(status.design).toMatchObject({ version: 2, again: true, onRecord: false });
  });

  it('carries how the follow-ups stand only at the steps that have them', () => {
    expect(orderStatus(sale).followUp).toMatchObject({ next: 'CONTACT', due: true });
    for (const facts of [{ ...sale, stage: 'DEPOSIT_PAID' }, { ...sale, sideState: 'LOST' }, { ...sale, sideState: 'ON_HOLD' }] satisfies StatusFacts[]) expect(orderStatus(facts).followUp).toBeNull();
  });

  it('puts a side state before everything else', () => {
    expect(orderStatus({ ...withOps(), sideState: 'CANCELLED' })).toMatchObject({ key: 'CANCELLED', holder: 'NOBODY', leadsTo: null });
    expect(orderStatus({ ...sale, sideState: 'LOST' })).toMatchObject({ key: 'LOST', holder: 'NOBODY' });
    expect(orderStatus({ ...sale, sideState: 'ON_HOLD', onHoldUntil: day('2027-02-01') })).toMatchObject({ key: 'ON_HOLD', detail: 'Until 1 Feb 2027' });
    expect(orderStatus({ ...sale, sideState: 'ON_HOLD' }).detail).toBe('');
  });

  it('goes by the goods first once operations has the job', () => {
    expect(orderStatus(withOps({ supply: 'UNLISTED' }))).toMatchObject({ key: 'TO_ORDER', holder: 'OPERATIONS', detail: 'Nothing is listed yet', leadsTo: 'GOODS' });
    expect(orderStatus(withOps({ supply: 'TO_CHECK' }))).toMatchObject({ key: 'TO_ORDER', detail: 'The list is to be checked against the quote' });
    expect(orderStatus(withOps({ supply: 'TO_ORDER' }))).toMatchObject({ key: 'TO_ORDER', label: 'Not ordered yet', holder: 'OPERATIONS', detail: '', leadsTo: 'GOODS' });
    expect(orderStatus(withOps({ supply: 'ORDERED' }))).toMatchObject({ key: 'TO_WAREHOUSE', holder: 'SUPPLIER', detail: 'No day from the supplier yet', late: false });
    expect(orderStatus(withOps(expected(day('2027-01-15'))))).toMatchObject({ key: 'TO_WAREHOUSE', label: 'On the way to the warehouse', detail: 'Expected 15 Jan 2027', late: false, overdue: '' });
    // Straight to the customer, or brought over from another warehouse of ours: then no supplier is waited for.
    expect(orderStatus(withOps({ ...expected(day('2027-01-15')), goodsToCustomer: true }))).toMatchObject({ key: 'TO_CUSTOMER', label: 'On the way to the customer', holder: 'SUPPLIER', leadsTo: 'GOODS' });
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsFromOurs: true }))).toMatchObject({ key: 'TO_WAREHOUSE', holder: 'NOBODY', detail: 'Brought over from another warehouse' });
    // Expected today is not late yet; the day after, it is.
    expect(orderStatus(withOps(expected(today))).late).toBe(false);
    // Goods that are late are operations' to ask after: the move is theirs again.
    expect(orderStatus(withOps(expected(day('2027-01-08'))))).toMatchObject({ holder: 'OPERATIONS', late: true, overdue: 'The goods are past the day they were expected' });
    // Two deliveries: the one that is past its day is the one to ask about, although the last one is not due yet.
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsFirstExpectedOn: day('2027-01-08'), goodsExpectedOn: day('2027-01-20') }))).toMatchObject({ detail: 'Expected 8 Jan 2027', late: true });
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsFirstExpectedOn: day('2027-01-12'), goodsExpectedOn: day('2027-01-20') }))).toMatchObject({ detail: 'Expected 20 Jan 2027', late: false });
    // A date that was set earlier does not count while goods are missing again.
    expect(key(withOps({ supply: 'TO_ORDER', installDate: day('2027-01-20'), installDateConfirmed: true }))).toBe('TO_ORDER');
  });

  it('goes by what was noted for a job from before its goods were listed', () => {
    expect(key(withOps({ supply: null, goodsSettled: false }))).toBe('TO_ORDER');
    expect(key(withOps({ supply: null, goodsSettled: true }))).toBe('TO_BOOK');
    // Without a job record at all there is nothing to go by yet.
    expect(key({ ...sale, stage: 'IN_PROGRESS' })).toBe('TO_ORDER');
  });

  it('does not take goods at a warehouse for goods at the customer’s', () => {
    expect(orderStatus(withOps({ delivery: 'OPEN' }))).toMatchObject({ key: 'TO_CUSTOMER', holder: 'OPERATIONS', detail: 'In the warehouse, delivery not arranged yet', leadsTo: 'GOODS' });
    expect(orderStatus(withOps({ delivery: 'NO_DAY' }))).toMatchObject({ key: 'TO_CUSTOMER', holder: 'OPERATIONS', detail: 'In the warehouse, day of the delivery not known yet' });
    const planned = (on: Date) => orderStatus(withOps({ delivery: 'PLANNED', deliveryOn: on }));
    expect(planned(day('2027-01-12'))).toMatchObject({ key: 'TO_CUSTOMER', holder: 'NOBODY', detail: 'To be delivered on 12 Jan 2027', late: false });
    // On the day somebody has to say that they are there; the day after, that is late.
    expect(planned(today)).toMatchObject({ holder: 'OPERATIONS', late: false });
    expect(planned(day('2027-01-08'))).toMatchObject({ key: 'TO_CUSTOMER', holder: 'OPERATIONS', late: true, overdue: 'The day of the delivery has passed, and nobody has said that the goods are with the customer' });
    // Goods the electrician picks up, and a job without goods, wait for nothing but the booking.
    expect(key(withOps({ delivery: 'PICKUP' }))).toBe('TO_BOOK');
    expect(key(withOps({ delivery: 'NOTHING' }))).toBe('TO_BOOK');
    // On the day of the installation the job is being done, whatever was not said about the delivery.
    expect(key(withOps({ delivery: 'OPEN', installerChosen: true, installDate: today }))).toBe('INSTALLING');
  });

  it('then by the electrician, the date and the customer’s answer', () => {
    expect(orderStatus(withOps())).toMatchObject({ key: 'TO_BOOK', holder: 'OPERATIONS', detail: 'Electrician and date to book', leadsTo: 'INSTALLATION' });
    // One without the other is not a booking.
    expect(orderStatus(withOps({ installerChosen: true }))).toMatchObject({ key: 'TO_BOOK', detail: 'The date is still to be set' });
    expect(orderStatus(withOps({ installDate: day('2027-01-20') }))).toMatchObject({ key: 'TO_BOOK', holder: 'OPERATIONS', detail: 'On 20 Jan 2027, no electrician yet' });
    const dated = { installerChosen: true, installDate: day('2027-01-20') };
    expect(orderStatus(withOps(dated))).toMatchObject({ key: 'BOOKED', holder: 'OPERATIONS', detail: '20 Jan 2027, not confirmed yet' });
    expect(orderStatus(withOps({ ...dated, dateAsked: true }))).toMatchObject({ key: 'BOOKED', holder: 'CUSTOMER', detail: '20 Jan 2027, asked by e-mail' });
    expect(orderStatus(withOps({ ...dated, installDateConfirmed: true }))).toMatchObject({ key: 'BOOKED', label: 'To install, electrician booked', holder: 'NOBODY', detail: 'On 20 Jan 2027', late: false });
    // On the day it is being installed, agreed or not; the day after, nobody has marked it as done and that is late.
    expect(orderStatus(withOps({ ...dated, installDate: today }))).toMatchObject({ key: 'INSTALLING', label: 'Being installed', holder: 'OPERATIONS', detail: 'Booked for 11 Jan 2027', late: false });
    expect(orderStatus(withOps({ ...dated, installDate: day('2027-01-08'), installDateConfirmed: true }))).toMatchObject({ key: 'INSTALLING', late: true });
  });

  it('follows the balance after the installation', () => {
    const done = (over: Partial<JobStatusFacts> = {}) => withOps({ balanceDueOn: day('2027-01-15'), ...over }, 'INSTALLED');
    expect(orderStatus(done())).toMatchObject({ key: 'BALANCE_DUE', holder: 'CUSTOMER', detail: 'Due by 15 Jan 2027', late: false, leadsTo: 'BALANCE' });
    expect(orderStatus(done({ balanceDueOn: today })).late).toBe(true);
    expect(orderStatus(done({ balanceDueOn: null }))).toMatchObject({ key: 'BALANCE_DUE', detail: '', late: false });
    // Passed to the salesperson: by hand before the day, or once the day has come.
    expect(orderStatus(done({ balanceWithSalesAt: day('2027-01-10') }))).toMatchObject({ key: 'BALANCE_WITH_SALES', holder: 'SALES', detail: 'Since 10 Jan 2027', late: false });
    expect(orderStatus(done({ balanceDueOn: day('2027-01-08'), balanceWithSalesAt: day('2027-01-08') })).late).toBe(true);
    // The salesperson says it is paid: whoever sees the account checks.
    expect(orderStatus(done({ balanceWithSalesAt: day('2027-01-08'), balancePaidSaidAt: day('2027-01-10') }))).toMatchObject({ key: 'BALANCE_TO_CHECK', holder: 'ACCOUNTS', late: false });
    expect(orderStatus(withOps({}, 'COMPLETED'))).toMatchObject({ key: 'COMPLETED', holder: 'NOBODY', leadsTo: null });
  });

  it('lets nothing wait without an end: a wait with no day of its own is given one', () => {
    // Pushed: operations has so many working days to decide. On the day itself they still have.
    const pushed: StatusFacts = { ...sale, stage: 'PUSHED' };
    expect(orderStatus(pushed)).toMatchObject({ detail: 'Waiting for operations to accept', late: false });
    expect(orderStatus({ ...pushed, acceptance: wait('2027-01-07', '2027-01-11') })).toMatchObject({ key: 'WAITING_FOR_OPERATIONS', holder: 'OPERATIONS', detail: 'To be accepted by 11 Jan 2027', late: false, overdue: '' });
    expect(orderStatus({ ...pushed, acceptance: wait('2027-01-06', '2027-01-08') })).toMatchObject({ key: 'WAITING_FOR_OPERATIONS', detail: 'To be accepted by 8 Jan 2027', late: true, overdue: 'Operations has not accepted the order in time' });
    // Goods on order, and the supplier has named no day: after a few days somebody asks.
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsDay: wait('2027-01-07', '2027-01-12') }))).toMatchObject({ detail: 'No day from the supplier yet', late: false });
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsDay: wait('2027-01-04', '2027-01-07') }))).toMatchObject({ key: 'TO_WAREHOUSE', holder: 'OPERATIONS', detail: 'Ordered on 4 Jan 2027, no day from the supplier yet', late: true, overdue: 'The supplier has named no day for goods that are on order' });
    // A delivery that is past its day is said before an order without one.
    expect(orderStatus(withOps({ ...expected(day('2027-01-08')), goodsDay: wait('2027-01-04', '2027-01-07') })).overdue).toBe('The goods are past the day they were expected');
    // The customer was asked about the date and says nothing: the move is operations' again.
    const asked = { installerChosen: true, installDate: day('2027-01-20'), dateAsked: true };
    expect(orderStatus(withOps({ ...asked, dateAnswer: wait('2027-01-08', '2027-01-13') }))).toMatchObject({ key: 'BOOKED', holder: 'CUSTOMER', detail: '20 Jan 2027, asked by e-mail', late: false });
    expect(orderStatus(withOps({ ...asked, dateAnswer: wait('2027-01-05', '2027-01-08') }))).toMatchObject({ key: 'BOOKED', holder: 'OPERATIONS', detail: '20 Jan 2027, no answer since 5 Jan 2027', late: true, overdue: 'The customer has not answered about the installation date' });
    // Once they have agreed nothing is waited for, whatever the e-mail's day.
    expect(orderStatus(withOps({ ...asked, installDateConfirmed: true, dateAnswer: wait('2027-01-05', '2027-01-08') }))).toMatchObject({ key: 'BOOKED', late: false });
    // A status is late exactly when it says which day has passed.
    expect(orderStatus(withOps({ installDate: day('2027-01-08'), installDateConfirmed: true })).overdue).toBe('The installation day has passed, and the job is not marked as done');
    expect(orderStatus(withOps({ balanceDueOn: today }, 'INSTALLED')).overdue).toBe('The balance is past its day');
    expect(orderStatus(withOps({ balanceDueOn: today, balanceWithSalesAt: today }, 'INSTALLED')).overdue).toBe('The balance is past its day');
  });

  it('tells the company’s own moves from waiting', () => {
    expect(isOurMove('SALES') && isOurMove('OPERATIONS') && isOurMove('ACCOUNTS')).toBe(true);
    expect(isOurMove('CUSTOMER') || isOurMove('SUPPLIER') || isOurMove('NOBODY')).toBe(false);
  });
});

describe('what a status says', () => {
  it('is said in Chinese as well: the status, what is known beyond it, whose move it is, and each milestone', () => {
    const { retell } = createTranslator('zh', records);
    const soon = day('2027-01-20');
    const every: StatusFacts[] = [
      { ...sale, stage: 'NEW', assigned: false },
      { ...sale, stage: 'NEW' },
      sale,
      ...(['DESIGN', 'PROPOSAL_SENT', 'DEPOSIT_PAID', 'PUSHED', 'RETURNED', 'COMPLETED'] as const).map((stage) => ({ ...sale, stage })),
      { ...sale, stage: 'PROPOSAL_SENT', followUp: saidYes },
      { ...sale, stage: 'PROPOSAL_SENT', followUp: { ...saidYes!, acceptedOn: null } },
      { ...sale, sideState: 'ON_HOLD', onHoldUntil: soon },
      { ...sale, sideState: 'LOST' },
      { ...sale, sideState: 'CANCELLED' },
      withOps({ supply: 'UNLISTED' }),
      withOps({ supply: 'TO_CHECK' }),
      withOps({ supply: 'TO_ORDER' }),
      withOps({ supply: 'ORDERED' }),
      withOps(expected(soon)),
      withOps(expected(day('2027-01-08'))),
      withOps({ supply: 'ORDERED', goodsDay: wait('2027-01-04', '2027-01-07') }),
      withOps({ supply: 'ORDERED', goodsFromOurs: true }),
      withOps({ ...expected(soon), goodsToCustomer: true }),
      withOps({ delivery: 'OPEN' }),
      withOps({ delivery: 'NO_DAY' }),
      withOps({ delivery: 'PLANNED', deliveryOn: soon }),
      withOps({ delivery: 'PLANNED', deliveryOn: day('2027-01-08') }),
      { ...sale, stage: 'PUSHED', acceptance: wait('2027-01-07', '2027-01-11') },
      { ...sale, stage: 'PUSHED', acceptance: wait('2027-01-06', '2027-01-08') },
      withOps({ installerChosen: true, installDate: soon, dateAsked: true, dateAnswer: wait('2027-01-05', '2027-01-08') }),
      withOps({ installDate: day('2027-01-08') }),
      withOps({ balanceDueOn: today }, 'INSTALLED'),
      withOps(),
      withOps({ installerChosen: true }),
      withOps({ installDate: soon }),
      withOps({ installerChosen: true, installDate: soon }),
      withOps({ installerChosen: true, installDate: soon, dateAsked: true }),
      withOps({ installerChosen: true, installDate: soon, installDateConfirmed: true }),
      withOps({ installDate: today }),
      withOps({ balanceDueOn: soon }, 'INSTALLED'),
      withOps({ balanceDueOn: soon, balanceWithSalesAt: today }, 'INSTALLED'),
      withOps({ balanceDueOn: soon, balancePaidSaidAt: today }, 'INSTALLED'),
      withOps({ balanceDueOn: soon, balanceNothingDue: true }, 'INSTALLED'),
    ];
    const statuses = every.map(orderStatus);
    // Every status is among them, so that none can be added without its words.
    expect([...new Set(statuses.map((s) => s.key))].sort()).toEqual([...ORDER_STATUSES].sort());
    // Every reason a status can be late for is among them too.
    expect(new Set(statuses.map((s) => s.overdue).filter(Boolean)).size).toBe(7);
    expect(statuses.every((s) => s.late === (s.overdue !== ''))).toBe(true);
    const texts = [...statuses.flatMap((s) => [s.label, s.detail, s.overdue]), ...STATUS_HOLDERS.map((h) => HOLDER_LABEL[h]), ...MILESTONES.map((m) => MILESTONE_LABEL[m])].filter(Boolean);
    // Chinese, and no English word left standing in it.
    expect(texts.filter((text) => !/[一-龥]/.test(retell(text)) || /[A-Za-z]{2,}/.test(retell(text).replace(/job/g, '')))).toEqual([]);
    expect(retell('Due by 20 Jan 2027')).toBe('2027年1月20日前付');
    expect(retell('20 Jan 2027, asked by e-mail')).toBe('2027年1月20日，已发邮件询问');
    expect(retell('To be accepted by 8 Jan 2027')).toBe('应在 2027年1月8日前接收');
    expect(retell('Ordered on 4 Jan 2027, no day from the supplier yet')).toBe('2027年1月4日订的货，供应商还没给到货日');
    expect(retell('20 Jan 2027, no answer since 5 Jan 2027')).toBe('2027年1月20日，2027年1月5日发信后没有回音');
  });
});

describe('milestoneSteps', () => {
  const days: MilestoneDays = { leadAt: day('2026-12-01'), proposalAt: day('2026-12-05'), depositAt: day('2026-12-09'), handoverAt: day('2026-12-10'), installedAt: null, balanceAt: null };
  const states = (facts: StatusFacts, d: MilestoneDays = days) => milestoneSteps(orderStatus(facts), d).map((s) => s.state);

  it('marks what is behind the order, what it works towards and what lies ahead', () => {
    const steps = milestoneSteps(orderStatus(withOps({ supply: 'ORDERED' })), days);
    expect(steps.map((s) => s.key)).toEqual([...MILESTONES]);
    expect(steps.map((s) => s.state)).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'NEXT', 'AHEAD', 'AHEAD']);
    expect(steps[1]!.at).toEqual(day('2026-12-05'));
    // What is not behind the order shows no day, whatever is on record.
    expect(steps[4]!.at).toBeNull();
    expect(states(sale)).toEqual(['DONE', 'NEXT', 'AHEAD', 'AHEAD', 'AHEAD', 'AHEAD', 'AHEAD']);
    expect(states({ ...sale, stage: 'PROPOSAL_SENT' })).toEqual(['DONE', 'DONE', 'NEXT', 'AHEAD', 'AHEAD', 'AHEAD', 'AHEAD']);
    expect(states({ ...sale, stage: 'RETURNED' })).toEqual(['DONE', 'DONE', 'DONE', 'NEXT', 'AHEAD', 'AHEAD', 'AHEAD']);
    expect(states(withOps({ installDate: day('2027-01-20') }))).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'NEXT', 'AHEAD']);
    expect(states(withOps({}, 'INSTALLED'))).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'NEXT']);
    expect(states(withOps({}, 'COMPLETED'))).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'DONE']);
  });

  it('counts a milestone that was passed without a day on record as done', () => {
    // A deposit came in for a proposal nobody marked as sent.
    const steps = milestoneSteps(orderStatus({ ...sale, stage: 'DEPOSIT_PAID' }), { ...days, proposalAt: null, handoverAt: null });
    expect(steps.map((s) => s.state)).toEqual(['DONE', 'DONE', 'DONE', 'NEXT', 'AHEAD', 'AHEAD', 'AHEAD']);
    expect(steps[1]!.at).toBeNull();
  });

  it('keeps what an order off the line had reached, and points to nothing', () => {
    expect(states({ ...sale, stage: 'PROPOSAL_SENT', sideState: 'LOST' }, { ...days, depositAt: null, handoverAt: null })).toEqual(['DONE', 'DONE', 'AHEAD', 'AHEAD', 'AHEAD', 'AHEAD', 'AHEAD']);
    expect(states({ ...withOps(), sideState: 'CANCELLED' })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'AHEAD', 'AHEAD', 'AHEAD']);
  });
});
