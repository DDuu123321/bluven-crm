import { describe, expect, it } from 'vitest';
import { HOLDER_LABEL, MILESTONES, MILESTONE_LABEL, ORDER_STATUSES, STATUS_HOLDERS, STATUS_LABEL, isOurMove, milestoneSteps, orderStatus, type JobStatusFacts, type MilestoneDays, type StatusFacts } from '../src/domain';
import { createTranslator } from '../src/i18n';
import { records } from '../src/i18n/records';

const day = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
const today = day('2027-01-11');

const job: JobStatusFacts = {
  supply: 'ARRIVED',
  goodsSettled: true,
  goodsExpectedOn: null,
  installerChosen: false,
  installDate: null,
  installDateConfirmed: false,
  dateAsked: false,
  balanceDueOn: null,
  balanceWithSalesAt: null,
  balancePaidSaidAt: null,
  balanceNothingDue: false,
};
const sale: StatusFacts = { stage: 'FOLLOW_UP', sideState: 'NONE', assigned: true, onHoldUntil: null, job: null, today };
const withOps = (over: Partial<JobStatusFacts> = {}, stage: StatusFacts['stage'] = 'IN_PROGRESS'): StatusFacts => ({ ...sale, stage, job: { ...job, ...over } });
const key = (facts: StatusFacts) => orderStatus(facts).key;

describe('orderStatus', () => {
  it('has a label for every status', () => {
    for (const status of ORDER_STATUSES) expect(STATUS_LABEL[status]).toBeTruthy();
  });

  it('follows the sale while it is with sales, and says whose move it is', () => {
    expect(orderStatus({ ...sale, stage: 'NEW', assigned: false })).toMatchObject({ key: 'NEW_LEAD', holder: 'SALES', detail: 'Nobody has it yet', leadsTo: 'PROPOSAL' });
    expect(orderStatus({ ...sale, stage: 'NEW' })).toMatchObject({ key: 'NEW_LEAD', detail: 'Not opened yet' });
    expect(orderStatus(sale)).toMatchObject({ key: 'FOLLOW_UP', holder: 'SALES', leadsTo: 'PROPOSAL' });
    expect(orderStatus({ ...sale, stage: 'DESIGN' })).toMatchObject({ key: 'DESIGN', holder: 'SALES', leadsTo: 'PROPOSAL' });
    expect(orderStatus({ ...sale, stage: 'PROPOSAL_SENT' })).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'CUSTOMER', leadsTo: 'DEPOSIT' });
    expect(orderStatus({ ...sale, stage: 'DEPOSIT_PAID' })).toMatchObject({ key: 'TO_HAND_OVER', holder: 'SALES', leadsTo: 'HANDOVER' });
    expect(orderStatus({ ...sale, stage: 'PUSHED' })).toMatchObject({ key: 'WAITING_FOR_OPERATIONS', holder: 'OPERATIONS', leadsTo: 'HANDOVER' });
    expect(orderStatus({ ...sale, stage: 'RETURNED' })).toMatchObject({ key: 'RETURNED', holder: 'SALES', leadsTo: 'HANDOVER' });
  });

  it('puts a side state before everything else', () => {
    expect(orderStatus({ ...withOps(), sideState: 'CANCELLED' })).toMatchObject({ key: 'CANCELLED', holder: 'NOBODY', leadsTo: null });
    expect(orderStatus({ ...sale, sideState: 'LOST' })).toMatchObject({ key: 'LOST', holder: 'NOBODY' });
    expect(orderStatus({ ...sale, sideState: 'ON_HOLD', onHoldUntil: day('2027-02-01') })).toMatchObject({ key: 'ON_HOLD', detail: 'Until 1 Feb 2027' });
    expect(orderStatus({ ...sale, sideState: 'ON_HOLD' }).detail).toBe('');
  });

  it('goes by the goods first once operations has the job', () => {
    expect(orderStatus(withOps({ supply: 'UNLISTED' }))).toMatchObject({ key: 'LIST_TO_CHECK', holder: 'OPERATIONS', detail: 'Nothing is listed yet', leadsTo: 'GOODS' });
    expect(orderStatus(withOps({ supply: 'TO_CHECK' }))).toMatchObject({ key: 'LIST_TO_CHECK', detail: 'To be checked against the quote' });
    expect(orderStatus(withOps({ supply: 'TO_ORDER' }))).toMatchObject({ key: 'TO_ORDER', holder: 'OPERATIONS', leadsTo: 'GOODS' });
    expect(orderStatus(withOps({ supply: 'ORDERED' }))).toMatchObject({ key: 'WAITING_FOR_GOODS', holder: 'SUPPLIER', detail: 'No day known yet', late: false });
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsExpectedOn: day('2027-01-15') }))).toMatchObject({ key: 'WAITING_FOR_GOODS', detail: 'Expected 15 Jan 2027', late: false });
    // Expected today is not late yet; the day after, it is.
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsExpectedOn: today })).late).toBe(false);
    expect(orderStatus(withOps({ supply: 'ORDERED', goodsExpectedOn: day('2027-01-08') })).late).toBe(true);
    // A date that was set earlier does not count while goods are missing again.
    expect(key(withOps({ supply: 'TO_ORDER', installDate: day('2027-01-20'), installDateConfirmed: true }))).toBe('TO_ORDER');
  });

  it('goes by what was noted for a job from before its goods were listed', () => {
    expect(key(withOps({ supply: null, goodsSettled: false }))).toBe('TO_ORDER');
    expect(key(withOps({ supply: null, goodsSettled: true }))).toBe('TO_BOOK');
    // Without a job record at all there is nothing to go by yet.
    expect(key({ ...sale, stage: 'IN_PROGRESS' })).toBe('LIST_TO_CHECK');
  });

  it('then by the electrician, the date and the customer’s answer', () => {
    expect(orderStatus(withOps())).toMatchObject({ key: 'TO_BOOK', holder: 'OPERATIONS', detail: 'Electrician and date to book', leadsTo: 'INSTALLATION' });
    expect(orderStatus(withOps({ installerChosen: true })).detail).toBe('Date to book');
    const dated = { installerChosen: true, installDate: day('2027-01-20') };
    expect(orderStatus(withOps(dated))).toMatchObject({ key: 'DATE_TO_CONFIRM', holder: 'OPERATIONS', detail: '20 Jan 2027, not confirmed yet' });
    expect(orderStatus(withOps({ ...dated, dateAsked: true }))).toMatchObject({ key: 'DATE_TO_CONFIRM', holder: 'CUSTOMER', detail: '20 Jan 2027, asked by e-mail' });
    expect(orderStatus(withOps({ ...dated, installDateConfirmed: true }))).toMatchObject({ key: 'BOOKED', holder: 'NOBODY', detail: 'On 20 Jan 2027', late: false });
    // On the day it is to be marked as done, agreed or not; the day after it is late.
    expect(orderStatus(withOps({ ...dated, installDate: today }))).toMatchObject({ key: 'INSTALLATION_DUE', holder: 'OPERATIONS', detail: 'Booked for 11 Jan 2027', late: false });
    expect(orderStatus(withOps({ ...dated, installDate: day('2027-01-08'), installDateConfirmed: true }))).toMatchObject({ key: 'INSTALLATION_DUE', late: true });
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
      { ...sale, sideState: 'ON_HOLD', onHoldUntil: soon },
      { ...sale, sideState: 'LOST' },
      { ...sale, sideState: 'CANCELLED' },
      withOps({ supply: 'UNLISTED' }),
      withOps({ supply: 'TO_CHECK' }),
      withOps({ supply: 'TO_ORDER' }),
      withOps({ supply: 'ORDERED' }),
      withOps({ supply: 'ORDERED', goodsExpectedOn: soon }),
      withOps(),
      withOps({ installerChosen: true }),
      withOps({ installDate: soon }),
      withOps({ installDate: soon, dateAsked: true }),
      withOps({ installDate: soon, installDateConfirmed: true }),
      withOps({ installDate: today }),
      withOps({ balanceDueOn: soon }, 'INSTALLED'),
      withOps({ balanceDueOn: soon, balanceWithSalesAt: today }, 'INSTALLED'),
      withOps({ balanceDueOn: soon, balancePaidSaidAt: today }, 'INSTALLED'),
      withOps({ balanceDueOn: soon, balanceNothingDue: true }, 'INSTALLED'),
    ];
    const statuses = every.map(orderStatus);
    // Every status is among them, so that none can be added without its words.
    expect([...new Set(statuses.map((s) => s.key))].sort()).toEqual([...ORDER_STATUSES].sort());
    const texts = [...statuses.flatMap((s) => [s.label, s.detail]), ...STATUS_HOLDERS.map((h) => HOLDER_LABEL[h]), ...MILESTONES.map((m) => MILESTONE_LABEL[m])].filter(Boolean);
    // Chinese, and no English word left standing in it.
    expect(texts.filter((text) => !/[一-龥]/.test(retell(text)) || /[A-Za-z]{2,}/.test(retell(text).replace(/job/g, '')))).toEqual([]);
    expect(retell('Due by 20 Jan 2027')).toBe('2027年1月20日前付');
    expect(retell('20 Jan 2027, asked by e-mail')).toBe('2027年1月20日，已发邮件询问');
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
