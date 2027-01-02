import { describe, expect, it } from 'vitest';
import {
  DEFAULT_IDLE_THRESHOLDS,
  DEFAULT_WAIT_LIMITS,
  DELIVERY_STATES,
  NO_WAITS,
  OPS_TODO_KEYS,
  ORDER_STAGES,
  STAGE_HINT,
  STAGE_LABEL,
  TRACK_OF_TODO,
  addWorkingDays,
  canCancel,
  canHold,
  canMarkLost,
  deliveryArranged,
  deliveryDone,
  deliveryState,
  deliveryWords,
  deriveStage,
  evaluateIdle,
  idleTier,
  isActiveOrder,
  isOpenOrder,
  isSalesEditableStage,
  jobTracks,
  opsItems,
  opsTodo,
  stageStepIndex,
  lineKey,
  needAwaited,
  needMissing,
  payByFor,
  supplyDetail,
  supplyLabel,
  supplyState,
  waitFrom,
  waitOver,
  workingDaysBetween,
  WAIT_DAYS_MAX,
  WAIT_DAYS_MIN,
  WAIT_KEYS,
  WAIT_LABEL,
  WAIT_THEN,
  type IdleInput,
  type JobSupply,
  type OpsJobFacts,
  type OpsTodoFacts,
  type StageFacts,
  type SupplyNeed,
} from '../src/domain';

const base: StageFacts = { opened: false, designing: false, proposalSent: false, proposalReworked: false, deposit: 'NONE', handoff: 'NONE', jobDone: false, completed: false };
const open: StageFacts = { ...base, opened: true };

describe('deriveStage', () => {
  it('walks the main line as facts accumulate', () => {
    expect(deriveStage(base)).toBe('NEW');
    expect(deriveStage(open)).toBe('FOLLOW_UP');
    expect(deriveStage({ ...open, designing: true })).toBe('DESIGN');
    expect(deriveStage({ ...open, designing: true, proposalSent: true })).toBe('PROPOSAL_SENT');
    expect(deriveStage({ ...open, proposalSent: true, deposit: 'PENDING' })).toBe('DEPOSIT_PAID');
    expect(deriveStage({ ...open, proposalSent: true, deposit: 'PENDING', handoff: 'PENDING' })).toBe('PUSHED');
    expect(deriveStage({ ...open, proposalSent: true, deposit: 'PENDING', handoff: 'RETURNED' })).toBe('RETURNED');
    expect(deriveStage({ ...open, proposalSent: true, deposit: 'CONFIRMED', handoff: 'ACCEPTED' })).toBe('IN_PROGRESS');
    expect(deriveStage({ ...open, proposalSent: true, deposit: 'CONFIRMED', handoff: 'ACCEPTED', jobDone: true })).toBe('INSTALLED');
    expect(deriveStage({ ...open, proposalSent: true, deposit: 'CONFIRMED', handoff: 'ACCEPTED', jobDone: true, completed: true })).toBe('COMPLETED');
  });

  it('skips stages that never happened', () => {
    // A proposal sent without anyone saying that the design had started.
    expect(deriveStage({ ...open, proposalSent: true })).toBe('PROPOSAL_SENT');
    // A deposit without a proposal on record: the money counts.
    expect(deriveStage({ ...open, deposit: 'PENDING' })).toBe('DEPOSIT_PAID');
    // It does not matter whether operations has confirmed the deposit yet.
    expect(deriveStage({ ...open, deposit: 'CONFIRMED' })).toBe('DEPOSIT_PAID');
  });

  it('goes back to the design while what the customer was sent is being worked on again', () => {
    const reworked: StageFacts = { ...open, designing: true, proposalSent: true, proposalReworked: true };
    expect(deriveStage(reworked)).toBe('DESIGN');
    // The next version goes out.
    expect(deriveStage({ ...reworked, proposalReworked: false })).toBe('PROPOSAL_SENT');
    // Once the deposit is paid it does not matter what was still to be changed.
    expect(deriveStage({ ...reworked, deposit: 'PENDING' })).toBe('DEPOSIT_PAID');
    expect(deriveStage({ ...base, proposalSent: true, proposalReworked: true })).toBe('NEW');
  });

  it('counts nothing before the job has been opened', () => {
    // Pylon knows an order by its number: a design or a payment can reach it before anyone takes the job up.
    expect(deriveStage({ ...base, designing: true })).toBe('NEW');
    expect(deriveStage({ ...base, designing: true, proposalSent: true })).toBe('NEW');
    expect(deriveStage({ ...base, deposit: 'PENDING' })).toBe('NEW');
    // Opening it puts the order where its facts say.
    expect(deriveStage({ ...open, designing: true, deposit: 'PENDING' })).toBe('DEPOSIT_PAID');
  });

  it('falls back when a fact is withdrawn', () => {
    // The deposit record is withdrawn: back to the proposal.
    expect(deriveStage({ ...open, designing: true, proposalSent: true, deposit: 'NONE' })).toBe('PROPOSAL_SENT');
    // The salesperson says the customer is not ready for a design after all.
    expect(deriveStage({ ...open, designing: false })).toBe('FOLLOW_UP');
  });

  it('follows operations: back with sales when returned, also after it had been accepted', () => {
    expect(deriveStage({ ...open, deposit: 'CONFIRMED', handoff: 'RETURNED' })).toBe('RETURNED');
    // A job cannot be done or closed while the order is back with sales.
    expect(deriveStage({ ...open, deposit: 'CONFIRMED', handoff: 'RETURNED', jobDone: true })).toBe('RETURNED');
    // Closed needs the job to have been done only in so far as the page asks for it; the facts decide.
    expect(deriveStage({ ...open, deposit: 'CONFIRMED', handoff: 'ACCEPTED', completed: true })).toBe('COMPLETED');
  });
});

describe('stage helpers', () => {
  it('has a label and a sentence for every stage', () => {
    for (const stage of ORDER_STAGES) {
      expect(STAGE_LABEL[stage]).toBeTruthy();
      expect(STAGE_HINT[stage]).toBeTruthy();
    }
  });

  it('places RETURNED on the same tracker step as PUSHED', () => {
    expect(stageStepIndex('RETURNED')).toBe(stageStepIndex('PUSHED'));
    expect(stageStepIndex('NEW')).toBe(0);
    expect(stageStepIndex('COMPLETED')).toBe(8);
  });

  it('knows which orders are still being sold, and which are still being worked on at all', () => {
    expect(isOpenOrder({ stage: 'PROPOSAL_SENT', sideState: 'NONE' })).toBe(true);
    expect(isOpenOrder({ stage: 'PROPOSAL_SENT', sideState: 'ON_HOLD' })).toBe(true);
    expect(isOpenOrder({ stage: 'PROPOSAL_SENT', sideState: 'LOST' })).toBe(false);
    expect(isOpenOrder({ stage: 'DEPOSIT_PAID', sideState: 'CANCELLED' })).toBe(false);
    expect(isOpenOrder({ stage: 'PUSHED', sideState: 'NONE' })).toBe(true);
    // Once operations has accepted it, the sale is made.
    expect(isOpenOrder({ stage: 'IN_PROGRESS', sideState: 'NONE' })).toBe(false);
    expect(isOpenOrder({ stage: 'INSTALLED', sideState: 'NONE' })).toBe(false);
    expect(isActiveOrder({ stage: 'IN_PROGRESS', sideState: 'NONE' })).toBe(true);
    expect(isActiveOrder({ stage: 'INSTALLED', sideState: 'NONE' })).toBe(true);
    expect(isActiveOrder({ stage: 'COMPLETED', sideState: 'NONE' })).toBe(false);
    expect(isActiveOrder({ stage: 'IN_PROGRESS', sideState: 'CANCELLED' })).toBe(false);
  });

  it('lets sales change an order until operations has it', () => {
    expect(['NEW', 'FOLLOW_UP', 'DESIGN', 'PROPOSAL_SENT', 'DEPOSIT_PAID', 'RETURNED'].every((s) => isSalesEditableStage(s as never))).toBe(true);
    expect(['PUSHED', 'IN_PROGRESS', 'INSTALLED', 'COMPLETED'].some((s) => isSalesEditableStage(s as never))).toBe(false);
  });
});

describe('side state rules', () => {
  it('lost is only for orders without an open deposit', () => {
    expect(canMarkLost({ stage: 'NEW', sideState: 'NONE', deposit: 'NONE' }).ok).toBe(true);
    expect(canMarkLost({ stage: 'PROPOSAL_SENT', sideState: 'NONE', deposit: 'NONE' }).ok).toBe(true);
    expect(canMarkLost({ stage: 'FOLLOW_UP', sideState: 'ON_HOLD', deposit: 'NONE' }).ok).toBe(true);
    expect(canMarkLost({ stage: 'DEPOSIT_PAID', sideState: 'NONE', deposit: 'PENDING' }).ok).toBe(false);
    expect(canMarkLost({ stage: 'PUSHED', sideState: 'NONE', deposit: 'PENDING' }).ok).toBe(false);
    expect(canMarkLost({ stage: 'IN_PROGRESS', sideState: 'NONE', deposit: 'CONFIRMED' }).ok).toBe(false);
    expect(canMarkLost({ stage: 'PROPOSAL_SENT', sideState: 'LOST', deposit: 'NONE' }).ok).toBe(false);
  });

  it('cancelled is only for orders with an open deposit, until the installation is done', () => {
    expect(canCancel({ stage: 'DEPOSIT_PAID', sideState: 'NONE', deposit: 'PENDING' }).ok).toBe(true);
    expect(canCancel({ stage: 'PUSHED', sideState: 'NONE', deposit: 'PENDING' }).ok).toBe(true);
    expect(canCancel({ stage: 'RETURNED', sideState: 'NONE', deposit: 'CONFIRMED' }).ok).toBe(true);
    expect(canCancel({ stage: 'IN_PROGRESS', sideState: 'NONE', deposit: 'CONFIRMED' }).ok).toBe(true);
    expect(canCancel({ stage: 'PROPOSAL_SENT', sideState: 'NONE', deposit: 'NONE' }).ok).toBe(false);
    expect(canCancel({ stage: 'INSTALLED', sideState: 'NONE', deposit: 'CONFIRMED' }).ok).toBe(false);
    expect(canCancel({ stage: 'COMPLETED', sideState: 'NONE', deposit: 'CONFIRMED' }).ok).toBe(false);
  });

  it('hold is not available once the order is with operations', () => {
    expect(canHold({ stage: 'FOLLOW_UP', sideState: 'NONE', deposit: 'NONE' }).ok).toBe(true);
    expect(canHold({ stage: 'PUSHED', sideState: 'NONE', deposit: 'PENDING' }).ok).toBe(false);
    expect(canHold({ stage: 'IN_PROGRESS', sideState: 'NONE', deposit: 'CONFIRMED' }).ok).toBe(false);
    expect(canHold({ stage: 'RETURNED', sideState: 'NONE', deposit: 'CONFIRMED' }).ok).toBe(false);
    expect(canHold({ stage: 'FOLLOW_UP', sideState: 'ON_HOLD', deposit: 'NONE' }).ok).toBe(false);
  });
});

describe('evaluateIdle', () => {
  const now = new Date('2026-11-20T00:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  const order = (over: Partial<IdleInput>): IdleInput => ({
    stage: 'FOLLOW_UP',
    sideState: 'NONE',
    ownerId: 'usr_1',
    lastStaffActivityAt: daysAgo(0),
    idleLevel: 0,
    ...over,
  });
  const t = DEFAULT_IDLE_THRESHOLDS;

  it('starts from five, eight and ten days', () => {
    expect(t).toEqual({ remindOwnerDays: 5, remindManagerDays: 8, returnToPoolDays: 10 });
  });

  it('does nothing before five days', () => {
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(4.9) }), now, t)).toBe('NONE');
  });

  it('reminds the owner at five days, once', () => {
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(5) }), now, t)).toBe('REMIND_OWNER');
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(7), idleLevel: 1 }), now, t)).toBe('NONE');
  });

  it('tells the managers at eight days, once', () => {
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(8), idleLevel: 1 }), now, t)).toBe('REMIND_MANAGER');
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(9), idleLevel: 2 }), now, t)).toBe('NONE');
    // Worker was down: the owner reminder was never sent, managers are still told.
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(9), idleLevel: 0 }), now, t)).toBe('REMIND_MANAGER');
  });

  it('takes orders without a deposit back into the pool at ten days, whatever point they had reached', () => {
    for (const stage of ['NEW', 'FOLLOW_UP', 'DESIGN', 'PROPOSAL_SENT'] as const) {
      expect(evaluateIdle(order({ stage, lastStaffActivityAt: daysAgo(10), idleLevel: 2 }), now, t)).toBe('RETURN_TO_POOL');
    }
  });

  it('never takes an order with a deposit away, it only reminds', () => {
    expect(evaluateIdle(order({ stage: 'DEPOSIT_PAID', lastStaffActivityAt: daysAgo(30), idleLevel: 2 }), now, t)).toBe('NONE');
    expect(evaluateIdle(order({ stage: 'DEPOSIT_PAID', lastStaffActivityAt: daysAgo(30), idleLevel: 1 }), now, t)).toBe('REMIND_MANAGER');
    expect(evaluateIdle(order({ stage: 'RETURNED', lastStaffActivityAt: daysAgo(6) }), now, t)).toBe('REMIND_OWNER');
  });

  it('ignores orders that are with operations, parked orders and the pool', () => {
    const old = daysAgo(40);
    for (const stage of ['PUSHED', 'IN_PROGRESS', 'INSTALLED', 'COMPLETED'] as const) {
      expect(evaluateIdle(order({ stage, lastStaffActivityAt: old }), now, t)).toBe('NONE');
      expect(idleTier(order({ stage, lastStaffActivityAt: old }), now, t)).toBe(0);
    }
    expect(evaluateIdle(order({ sideState: 'ON_HOLD', lastStaffActivityAt: old }), now, t)).toBe('NONE');
    expect(evaluateIdle(order({ sideState: 'LOST', lastStaffActivityAt: old }), now, t)).toBe('NONE');
    expect(evaluateIdle(order({ ownerId: null, lastStaffActivityAt: old }), now, t)).toBe('NONE');
  });

  it('honours custom thresholds', () => {
    const custom = { remindOwnerDays: 2, remindManagerDays: 4, returnToPoolDays: 6 };
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(2) }), now, custom)).toBe('REMIND_OWNER');
    expect(evaluateIdle(order({ lastStaffActivityAt: daysAgo(6) }), now, custom)).toBe('RETURN_TO_POOL');
  });
});

describe('what operations arranges', () => {
  const nothing: OpsJobFacts = { caStatus: 'TODO', caReference: '', stcPlatform: null, stcReference: '', installerName: '', installDate: null, installDateConfirmed: false, deliveryMode: null, deliveryEta: null, deliveredOn: null, supply: null, purchaseStatus: 'UNDECIDED' };
  const done = (job: OpsJobFacts) => Object.fromEntries(opsItems(job).map((i) => [i.key, i.done]));

  it('starts with six open items', () => {
    expect(opsItems(nothing).map((i) => i.key)).toEqual(['ca', 'stc', 'installer', 'installDate', 'delivery', 'purchase']);
    expect(Object.values(done(nothing))).toEqual([false, false, false, false, false, false]);
  });

  it('settles each item by its own rule, in any order', () => {
    // An approval that is not needed is as settled as one that was granted; one applied for is not.
    expect(done({ ...nothing, caStatus: 'NOT_REQUIRED' }).ca).toBe(true);
    expect(done({ ...nothing, caStatus: 'APPROVED' }).ca).toBe(true);
    expect(done({ ...nothing, caStatus: 'APPLIED' }).ca).toBe(false);
    expect(done({ ...nothing, stcPlatform: 'greendeal' }).stc).toBe(true);
    // An electrician chosen from the list is all the installer needs.
    expect(done({ ...nothing, installerName: ' ' }).installer).toBe(false);
    expect(done({ ...nothing, installerName: 'Joe Volt' }).installer).toBe(true);
    // A date is settled once the customer has agreed to it.
    expect(done({ ...nothing, installDate: new Date('2026-12-12T00:00:00Z') }).installDate).toBe(false);
    expect(done({ ...nothing, installDate: new Date('2026-12-12T00:00:00Z'), installDateConfirmed: true }).installDate).toBe(true);
    expect(done({ ...nothing, installDateConfirmed: true }).installDate).toBe(false);
    // A delivery is settled once the goods are there: the day that is set for it is not the delivery. A pickup by the electrician leaves nothing to deliver.
    expect(done({ ...nothing, deliveryMode: 'DELIVERY' }).delivery).toBe(false);
    expect(done({ ...nothing, deliveryMode: 'DELIVERY', deliveryEta: new Date('2026-12-10T00:00:00Z') }).delivery).toBe(false);
    expect(done({ ...nothing, deliveryMode: 'DELIVERY', deliveredOn: new Date('2026-12-10T00:00:00Z') }).delivery).toBe(true);
    expect(done({ ...nothing, deliveryMode: 'PICKUP' }).delivery).toBe(true);
    // A job that is done asks for no delivery any more.
    expect(opsItems({ ...nothing, closed: 'DONE' }).find((i) => i.key === 'delivery')!.done).toBe(true);
    // A job from before equipment was listed goes by what was noted about its stock.
    expect(done({ ...nothing, purchaseStatus: 'IN_STOCK' }).purchase).toBe(true);
    expect(done({ ...nothing, purchaseStatus: 'TO_ORDER' }).purchase).toBe(false);
    expect(done({ ...nothing, purchaseStatus: 'ORDERED' }).purchase).toBe(true);
  });

  const supplyOf = (needs: Partial<SupplyNeed>[], checkDue = false, lines = needs.length): JobSupply => ({ lines, checkDue, needs: needs.map((n) => ({ quantity: 10, fromStock: 0, otherSupply: 0, ordered: 0, arrived: 0, lost: 0, onSite: 0, ...n })) });

  it('settles the goods of a job with a list only when all of it is here and the list is checked', () => {
    const goods = (needs: Partial<SupplyNeed>[], checkDue = false, lines = needs.length) => opsItems({ ...nothing, supply: supplyOf(needs, checkDue, lines), purchaseStatus: 'IN_STOCK' }).find((i) => i.key === 'purchase')!;
    // What was noted about stock before no longer counts once the job has a list.
    expect(goods([])).toEqual({ key: 'purchase', label: 'Goods', done: false, detail: 'Not listed yet' });
    expect(goods([{}])).toMatchObject({ done: false, detail: 'Still missing' });
    expect(goods([{ ordered: 10 }])).toMatchObject({ done: false, detail: 'On the way, not all here yet' });
    // Here means at a warehouse, until somebody says that they are with the customer.
    expect(goods([{ ordered: 10, arrived: 10 }])).toMatchObject({ done: true, detail: 'In the warehouse, kept for this job' });
    expect(goods([{ fromStock: 10 }])).toMatchObject({ done: true, detail: 'In the warehouse, kept for this job' });
    expect(goods([{ ordered: 10, arrived: 10, onSite: 10 }])).toMatchObject({ done: true, detail: 'At the customer’s' });
    // Everything here, but the list was written from the quote and nobody has been through it.
    expect(goods([{ fromStock: 10 }], true)).toMatchObject({ done: false, detail: 'The list is to be checked against the quote' });
    // Work and fees only: nothing has to come.
    expect(goods([], false, 2)).toMatchObject({ done: true, detail: 'Nothing to order' });
  });

  it('does not take goods at a warehouse for goods at the customer’s', () => {
    const day = new Date('2026-12-10T00:00:00Z');
    const state = (over: Partial<OpsJobFacts>) => deliveryState({ ...nothing, ...over });
    const held = supplyOf([{ fromStock: 10 }]);
    expect(state({ supply: held })).toBe('OPEN');
    expect(state({ supply: held, deliveryMode: 'DELIVERY' })).toBe('NO_DAY');
    expect(state({ supply: held, deliveryMode: 'DELIVERY', deliveryEta: day })).toBe('PLANNED');
    expect(state({ supply: held, deliveryMode: 'PICKUP' })).toBe('PICKUP');
    // The list decides once the job has one: a day on record is no delivery while the goods have not left.
    expect(state({ supply: held, deliveryMode: 'DELIVERY', deliveredOn: day })).toBe('NO_DAY');
    // What comes another way is not brought by us, and some at the customer's is not all of it.
    expect(state({ supply: supplyOf([{ fromStock: 8, otherSupply: 2, onSite: 8 }]) })).toBe('DELIVERED');
    expect(state({ supply: supplyOf([{ fromStock: 10, onSite: 10 }, { fromStock: 10, onSite: 4 }]) })).toBe('OPEN');
    expect(state({ supply: supplyOf([{ otherSupply: 10 }]) })).toBe('NOTHING');
    expect(state({ supply: supplyOf([], false, 2) })).toBe('NOTHING');
    // A job from before the list goes by what was said of it.
    expect(state({ deliveredOn: day })).toBe('DELIVERED');
    expect(DELIVERY_STATES.filter(deliveryDone)).toEqual(['NOTHING', 'DELIVERED', 'PICKUP']);
    expect(DELIVERY_STATES.filter(deliveryArranged)).toEqual(['NOTHING', 'DELIVERED', 'PICKUP', 'PLANNED']);
    expect(DELIVERY_STATES.map((s) => deliveryWords(s, { deliveryMode: 'DELIVERY', deliveryEta: day, deliveredOn: null }))).toEqual(['Nothing to deliver', 'Delivered to the customer', 'The electrician picks it up', 'To be delivered on 10 Dec 2026', 'To be delivered, day not known yet', 'Not arranged yet']);
    expect(deliveryWords('DELIVERED', { deliveryMode: 'DELIVERY', deliveryEta: null, deliveredOn: day })).toBe('Delivered on 10 Dec 2026');
    // Whoever fetched them has them: nobody delivered anything.
    expect(deliveryWords('DELIVERED', { deliveryMode: 'PICKUP', deliveryEta: null, deliveredOn: day })).toBe('Picked up on 10 Dec 2026');
  });

  it('says what is on record in words', () => {
    const items = opsItems({ ...nothing, caStatus: 'APPLIED', caReference: 'AUS-991', stcPlatform: 'formbay', installerName: 'Joe Volt', installDate: new Date('2026-12-12T00:00:00Z'), deliveryMode: 'DELIVERY', deliveryEta: new Date('2026-12-10T00:00:00Z'), purchaseStatus: 'ORDERED' });
    expect(items.map((i) => i.detail)).toEqual(['Applied for (AUS-991)', 'Formbay', 'Joe Volt', '12 Dec 2026, not confirmed with the customer yet', 'To be delivered on 10 Dec 2026', 'Ordered']);
    expect(opsItems({ ...nothing, installDate: new Date('2026-12-12T00:00:00Z'), installDateConfirmed: true })[3]!.detail).toBe('12 Dec 2026, confirmed with the customer');
    // A value nobody recognises is shown as not done rather than believed.
    expect(opsItems({ ...nothing, caStatus: 'DONE', stcPlatform: 'somewhere', purchaseStatus: 'YES' }).every((i) => !i.done)).toBe(true);
  });
});

describe('what operations has to do now', () => {
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  const goods = (n: Partial<SupplyNeed>) => ({ lines: 1, checkDue: false, needs: [{ quantity: 10, fromStock: 0, otherSupply: 0, ordered: 0, arrived: 0, lost: 0, onSite: 0, ...n }] });
  const job: OpsJobFacts = { caStatus: 'TODO', caReference: '', stcPlatform: null, stcReference: '', installerName: '', installDate: null, installDateConfirmed: false, deliveryMode: null, deliveryEta: null, deliveredOn: null, supply: goods({}), purchaseStatus: 'UNDECIDED' };
  const settled: OpsJobFacts = { ...job, caStatus: 'APPROVED', stcPlatform: 'formbay', installerName: 'Joe Volt', installDate: day('2027-01-12'), installDateConfirmed: true, deliveryMode: 'PICKUP', supply: goods({ ordered: 10, arrived: 10 }) };
  const facts: OpsTodoFacts = {
    stage: 'IN_PROGRESS',
    job,
    today: day('2027-01-04'),
    datesEmail: 'TO_SEND',
    notSent: [],
    rebate: { applies: true, applied: false, received: false, dueOn: null },
    waits: NO_WAITS,
    balance: { certificateOnFile: false, dueOn: null, withSales: false, paidSaid: false, nothingDue: false },
  };
  const says = (f: Partial<OpsTodoFacts>) => opsTodo({ ...facts, ...f }).map((i) => `${i.state} ${i.key}`);

  it('starts with the goods, the approval and the platform; the electrician and the date wait, and there is nothing to deliver yet', () => {
    expect(says({})).toEqual(['NOW purchase', 'NOW ca', 'NOW stc', 'WAITING installer']);
    expect(says({ job: { ...job, supply: { lines: 0, checkDue: false, needs: [] } } })[0]).toBe('NOW list');
    expect(opsTodo({ ...facts, job: { ...job, supply: { ...goods({}), checkDue: true } } })[0]).toMatchObject({ key: 'list', title: 'Check the list against the quote' });
    // What was asked of somebody else, or is on its way, is not for operations to do.
    expect(says({ job: { ...job, caStatus: 'APPLIED', stcPlatform: 'formbay', supply: goods({ ordered: 10 }) } })).toEqual(['WAITING purchase', 'WAITING ca', 'WAITING installer']);
  });

  it('has the goods brought to the customer once they are at a warehouse, and asks on the day whether they are there', () => {
    const here = { ...settled, deliveryMode: null as string | null, supply: goods({ fromStock: 10 }) };
    const todo = (f: Partial<OpsJobFacts>, today = day('2027-01-04')) => opsTodo({ ...facts, job: { ...here, ...f }, today });
    expect(todo({})).toEqual([{ key: 'delivery', state: 'NOW', title: 'Arrange the delivery to the customer', detail: 'In the warehouse, kept for this job' }]);
    expect(todo({ deliveryMode: 'DELIVERY' })).toMatchObject([{ key: 'delivery', state: 'NOW', title: 'Set the day of the delivery' }]);
    const planned = { deliveryMode: 'DELIVERY', deliveryEta: day('2027-01-05') };
    expect(todo(planned)).toEqual([{ key: 'delivery', state: 'WAITING', title: 'The delivery to the customer', detail: 'On 5 Jan 2027' }]);
    expect(todo(planned, day('2027-01-05'))).toEqual([{ key: 'delivery', state: 'NOW', title: 'Say that the equipment was delivered', detail: 'It is to be there today.' }]);
    expect(todo(planned, day('2027-01-06'))).toEqual([{ key: 'delivery', state: 'URGENT', title: 'Say that the equipment was delivered', detail: 'It was to be there on 5 Jan 2027. Mark it as delivered, or enter the new day.' }]);
    // With the customer, or picked up by the electrician: nothing is left to do for it.
    expect(todo({ ...planned, supply: goods({ fromStock: 10, onSite: 10 }) }, day('2027-01-06'))).toEqual([]);
    expect(todo({ deliveryMode: 'PICKUP' })).toEqual([]);
  });

  it('takes back what has been waited for too long: asking after it is the first thing to do', () => {
    const wait = (since: string, by: string) => ({ since: day(since), by: day(by) });
    const todo = (f: Partial<OpsTodoFacts>) => opsTodo({ ...facts, ...f });
    const first = (f: Partial<OpsTodoFacts>) => todo(f)[0]!;
    const ordered = { ...settled, installerName: '', installDate: null, installDateConfirmed: false, supply: goods({ ordered: 10 }) };
    // Goods on order: a delivery past its day, or an order nobody has a day for. On the day itself nothing is late.
    expect(says({ job: ordered, waits: { ...NO_WAITS, goodsExpectedOn: day('2027-01-04') } })).toEqual(['WAITING purchase', 'WAITING installer']);
    expect(first({ job: ordered, waits: { ...NO_WAITS, goodsExpectedOn: day('2027-01-01') } })).toEqual({ key: 'purchase', state: 'URGENT', title: 'Ask the supplier where the goods are', detail: 'Expected 1 Jan 2027. Enter the new day on the purchase order.' });
    expect(says({ job: ordered, waits: { ...NO_WAITS, goodsDay: wait('2026-12-30', '2027-01-04') } })).toEqual(['WAITING purchase', 'WAITING installer']);
    expect(first({ job: ordered, waits: { ...NO_WAITS, goodsDay: wait('2026-12-29', '2027-01-01') } })).toEqual({ key: 'purchase', state: 'URGENT', title: 'Ask the supplier when the goods come', detail: 'Ordered on 29 Dec 2026, and the supplier has named no day. Enter it on the purchase order.' });
    // Once the goods are here neither is asked after, whatever was known of them.
    expect(says({ job: settled, waits: { ...NO_WAITS, goodsExpectedOn: day('2027-01-01'), goodsDay: wait('2026-12-29', '2027-01-01') } })).toEqual([]);

    // The approval: waited for with the day it is expected by, then asked after.
    const applied = { ...settled, caStatus: 'APPLIED' };
    expect(todo({ job: applied, waits: { ...NO_WAITS, approval: wait('2026-12-21', '2027-01-04') } })).toEqual([{ key: 'ca', state: 'WAITING', title: 'The connection approval', detail: 'Expected by 4 Jan 2027' }]);
    expect(todo({ job: applied, waits: { ...NO_WAITS, approval: wait('2026-12-18', '2027-01-01') } })).toEqual([{ key: 'ca', state: 'URGENT', title: 'Ask where the connection approval is', detail: 'Applied for on 18 Dec 2026, expected by 1 Jan 2027' }]);
    // It is asked after just the same once the job is installed, and once it is closed.
    expect(says({ stage: 'COMPLETED', job: applied, rebate: { applies: false, applied: false, received: false, dueOn: null }, balance: { ...facts.balance, certificateOnFile: true }, waits: { ...NO_WAITS, approval: wait('2026-12-18', '2027-01-01') } })).toEqual(['URGENT ca']);
    // An approval that is not applied for is not waited for, whatever day is left on record.
    expect(says({ job: { ...settled, caStatus: 'TODO' }, waits: { ...NO_WAITS, approval: wait('2026-12-18', '2027-01-01') } })).toEqual(['NOW ca']);

    // The customer's answer on the date: the dates e-mail has gone out, and after a few days somebody calls.
    const asked = { ...settled, installDateConfirmed: false };
    expect(says({ job: asked, datesEmail: 'SENT', waits: { ...NO_WAITS, dateAnswer: wait('2026-12-30', '2027-01-04') } })).toEqual(['WAITING confirmDate']);
    expect(todo({ job: asked, datesEmail: 'SENT', waits: { ...NO_WAITS, dateAnswer: wait('2026-12-29', '2027-01-01') } })).toEqual([{ key: 'chaseDate', state: 'URGENT', title: 'Call the customer about the date', detail: 'No answer to the dates e-mail of 29 Dec 2026' }]);
    // Not while the e-mail they got says another date, and not once they have agreed.
    expect(says({ job: asked, datesEmail: 'TO_SEND', waits: { ...NO_WAITS, dateAnswer: wait('2026-12-29', '2027-01-01') } })).toEqual(['NOW confirmDate']);
    expect(says({ job: settled, datesEmail: 'SENT', waits: { ...NO_WAITS, dateAnswer: wait('2026-12-29', '2027-01-01') } })).toEqual([]);

    // The rebate, once it is applied for.
    const after = { stage: 'INSTALLED' as const, job: settled, balance: { ...facts.balance, certificateOnFile: true } };
    const rebate = { applies: true, applied: true, received: false, dueOn: null };
    expect(todo({ ...after, rebate, waits: { ...NO_WAITS, rebate: wait('2026-12-07', '2027-01-04') } })[0]).toEqual({ key: 'rebate', state: 'WAITING', title: 'The rebate', detail: 'Expected by 4 Jan 2027' });
    expect(todo({ ...after, rebate, waits: { ...NO_WAITS, rebate: wait('2026-12-04', '2027-01-01') } })[0]).toEqual({ key: 'rebate', state: 'URGENT', title: 'Ask where the rebate is', detail: 'It was expected by 1 Jan 2027' });
    expect(says({ ...after, rebate: { ...rebate, received: true }, waits: { ...NO_WAITS, rebate: wait('2026-12-04', '2027-01-01') } })).toEqual(['WAITING balance']);

    // A line whose wait is over shows the red light, like anything else that is late.
    const items = opsItems(applied);
    const tracks = jobTracks({ stage: 'IN_PROGRESS', items, todo: todo({ job: applied, waits: { ...NO_WAITS, approval: wait('2026-12-18', '2027-01-01') } }), rebate: { applies: true, received: false }, certificateOnFile: false });
    expect(tracks.find((tr) => tr.key === 'ca')).toMatchObject({ light: 'LATE' });
    // Every new thing to do belongs to a line of the job.
    expect(TRACK_OF_TODO.chaseDate).toBe('install');
  });

  it('counts a wait in working days from the day it began', () => {
    // Monday 4 January 2027: two working days end on Wednesday, and a Friday's two on the Tuesday after.
    expect(waitFrom(day('2027-01-04'), 2)).toEqual({ since: day('2027-01-04'), by: day('2027-01-06') });
    expect(waitFrom(day('2027-01-08'), 2)).toEqual({ since: day('2027-01-08'), by: day('2027-01-12') });
    expect(waitFrom(null, 2)).toBeNull();
    const w = waitFrom(day('2027-01-04'), 2)!;
    expect(waitOver(w, day('2027-01-06'))).toBeNull();
    expect(waitOver(w, day('2027-01-07'))).toBe(w);
    expect(waitOver(null, day('2027-01-07'))).toBeNull();
    // Every limit has a default, words for the rules page, and what follows once it has passed.
    for (const key of WAIT_KEYS) {
      expect(DEFAULT_WAIT_LIMITS[key]).toBeGreaterThanOrEqual(WAIT_DAYS_MIN);
      expect(DEFAULT_WAIT_LIMITS[key]).toBeLessThanOrEqual(WAIT_DAYS_MAX);
      expect(WAIT_LABEL[key]).toMatch(/ within$/);
      expect(WAIT_THEN[key]).toMatch(/^After that /);
    }
    // The message on the rules page names these two bounds.
    expect([WAIT_DAYS_MIN, WAIT_DAYS_MAX]).toEqual([1, 90]);
  });

  it('goes on to the electrician and the date once the goods are here', () => {
    const here = { ...settled, installerName: '', installDate: null, installDateConfirmed: false };
    expect(says({ job: here })).toEqual(['NOW installer', 'NOW installDate']);
    expect(says({ job: { ...settled, installDateConfirmed: false } })).toEqual(['NOW confirmDate']);
    expect(says({ job: settled, datesEmail: 'SENT' })).toEqual([]);
    // A job from before its goods were listed goes by what was noted about its stock, and holds nobody up.
    expect(says({ job: { ...here, supply: null } })).toEqual(['NOW purchase', 'NOW installer', 'NOW installDate']);
  });

  it('asks the customer about the date once, by the dates e-mail or another way', () => {
    const open = { ...settled, installDateConfirmed: false };
    // Not asked yet, as far as the record goes: the e-mail asks, or operations does and marks the answer.
    expect(opsTodo({ ...facts, job: open })).toMatchObject([{ state: 'NOW', key: 'confirmDate', title: 'Confirm the date with the customer', detail: '12 Jan 2027' }]);
    expect(says({ job: open, datesEmail: 'OFF' })).toEqual(['NOW confirmDate']);
    // The e-mail has gone out: the answer is the customer's to give.
    expect(opsTodo({ ...facts, job: open, datesEmail: 'SENT' })).toMatchObject([{ state: 'WAITING', key: 'confirmDate', title: 'The customer’s answer on the date', detail: '12 Jan 2027. The dates e-mail has gone out.' }]);
    // What it said of the delivery has changed since: they are told again, which asks again.
    expect(says({ job: open, datesEmail: 'DELIVERY_MOVED' })).toEqual(['NOW confirmDate']);

    // A customer who has agreed knows the date. Nothing more is to be sent, whether or not the e-mail ever went out.
    for (const datesEmail of ['OFF', 'TO_SEND', 'SENT'] as const) expect(says({ job: settled, datesEmail })).toEqual([]);
    // Except where they were told of a delivery that has changed.
    expect(opsTodo({ ...facts, job: settled, datesEmail: 'DELIVERY_MOVED' })).toMatchObject([{ state: 'NOW', key: 'tellDates', title: 'Tell the customer the delivery has changed' }]);
    // While the delivery is open again there is nothing to tell yet: arranging it comes first.
    expect(says({ job: { ...settled, deliveryMode: null }, datesEmail: 'DELIVERY_MOVED' })).toEqual(['NOW delivery']);
  });

  it('asks for the job to be marked as done from the day of the installation', () => {
    expect(says({ job: settled, today: day('2027-01-11') })).toEqual([]);
    expect(says({ job: settled, today: day('2027-01-12') })).toEqual(['NOW jobDone']);
    // On the day itself a date nobody confirmed comes first; afterwards there is nothing to confirm or to announce.
    expect(says({ job: { ...settled, installDateConfirmed: false }, today: day('2027-01-12') })).toEqual(['URGENT confirmDate', 'NOW jobDone']);
    expect(says({ job: { ...settled, installDateConfirmed: false }, datesEmail: 'SENT', today: day('2027-01-12') })).toEqual(['URGENT confirmDate', 'NOW jobDone']);
    // From the day after, a job nobody has marked as done is overdue.
    expect(says({ job: { ...settled, installDateConfirmed: false }, today: day('2027-01-13') })).toEqual(['URGENT jobDone']);
    expect(says({ job: settled, today: day('2027-01-20') })).toEqual(['URGENT jobDone']);
  });

  it('asks for the rebate, the certificate and the balance after the installation', () => {
    const after = { stage: 'INSTALLED', job: settled, today: day('2027-01-13') } as const;
    const rebate = { ...facts.rebate, dueOn: day('2027-01-14') };
    // The certificate and the balance run side by side: the customer has been asked, whether or not the certificate is on file.
    expect(says({ ...after, rebate })).toEqual(['NOW rebate', 'NOW certificate', 'WAITING balance']);
    expect(opsTodo({ ...facts, ...after, rebate, today: day('2027-01-14') })[0]).toMatchObject({ state: 'URGENT', key: 'rebate', detail: 'By 14 Jan 2027' });
    expect(says({ ...after, rebate: { ...rebate, applies: false } })).toEqual(['NOW certificate', 'WAITING balance']);
    // An approval nobody applied for is not forgotten because the job is done.
    expect(says({ ...after, job: { ...settled, caStatus: 'TODO' }, rebate })[0]).toBe('NOW ca');
    const applied = { ...rebate, applied: true };
    const asked = { ...facts.balance, certificateOnFile: true, dueOn: day('2027-01-20') };
    expect(says({ ...after, rebate: applied, balance: asked })).toEqual(['WAITING rebate', 'WAITING balance']);
    const done = { ...applied, received: true };
    expect(opsTodo({ ...facts, ...after, rebate: done, balance: asked })).toEqual([{ key: 'balance', state: 'WAITING', title: 'The balance', detail: 'The customer was asked to pay by 20 Jan 2027' }]);
    // Once it is with the salesperson, operations still only waits; they are to act when the salesperson says it is paid.
    expect(opsTodo({ ...facts, ...after, rebate: done, balance: { ...asked, withSales: true } })).toEqual([{ key: 'balance', state: 'WAITING', title: 'The balance', detail: 'With the salesperson, to collect it from the customer' }]);
    expect(opsTodo({ ...facts, ...after, rebate: done, balance: { ...asked, withSales: true, paidSaid: true } })).toEqual([{ key: 'balance', state: 'URGENT', title: 'Check whether the balance has arrived', detail: 'The salesperson says the customer has paid.' }]);
    expect(opsTodo({ ...facts, ...after, rebate: done, balance: { ...asked, nothingDue: true } })).toEqual([{ key: 'balance', state: 'NOW', title: 'Close the job', detail: 'Nothing is left to pay.' }]);
    // The balance closes the job, and nothing else: what is still open stays on the list, without the balance.
    expect(says({ ...after, stage: 'COMPLETED', rebate })).toEqual(['NOW rebate', 'NOW certificate']);
    expect(says({ ...after, stage: 'COMPLETED', rebate: applied, balance: asked })).toEqual(['WAITING rebate']);
    expect(says({ ...after, stage: 'COMPLETED', rebate: done, balance: asked })).toEqual([]);
    // An approval that was only applied for, and a job nobody assigned for the certificates or noted an electrician on.
    expect(says({ ...after, stage: 'COMPLETED', job: { ...settled, caStatus: 'APPLIED', stcPlatform: null, installerName: '' }, rebate: done, balance: asked })).toEqual(['NOW stc', 'NOW installer', 'WAITING ca']);
  });

  it('puts an e-mail that did not go out first, while it still matters', () => {
    expect(says({ notSent: ['WELCOME'] })[0]).toBe('URGENT notice');
    const done = { stage: 'INSTALLED', job: settled } as const;
    expect(says({ ...done, notSent: ['WELCOME', 'SCHEDULE'] })).not.toContain('URGENT notice');
    expect(says({ ...done, notSent: ['JOB_DONE'] })[0]).toBe('URGENT notice');
    expect(says({ ...done, stage: 'COMPLETED', notSent: ['JOB_DONE'] })).not.toContain('URGENT notice');
    // The invoice is for finance to send again.
    expect(says({ ...done, notSent: ['INVOICE'] })).not.toContain('URGENT notice');
  });

  describe('the same job as lines with a light each', () => {
    /** The lights in the order of the lines: goods, approval, platform, delivery, installation, visits, formalities, rebate, certificate, balance. */
    const lights = (f: Partial<OpsTodoFacts>) => {
      const all = { ...facts, ...f };
      return jobTracks({ stage: all.stage, items: opsItems({ ...all.job, closed: all.stage === 'IN_PROGRESS' ? null : 'DONE' }), todo: opsTodo(all), rebate: all.rebate, certificateOnFile: all.balance.certificateOnFile }).map((t) => t.light);
    };

    it('has every line of the job whatever the job is at, in the order the things to do are asked in', () => {
      for (const stage of ['IN_PROGRESS', 'INSTALLED', 'COMPLETED'] as const) {
        expect(jobTracks({ stage, items: opsItems(job), todo: opsTodo({ ...facts, stage }), rebate: facts.rebate, certificateOnFile: false }).map((t) => t.key)).toEqual(['goods', 'ca', 'stc', 'delivery', 'install', 'visits', 'formalities', 'rebate', 'certificate', 'balance']);
      }
      // Every thing to do has its line, except the e-mail that did not go out: that one is about the customer.
      expect(OPS_TODO_KEYS.filter((k) => TRACK_OF_TODO[k] === null)).toEqual(['notice']);
      // Read line by line, what is to do now comes in the order of the list. So the first line with something
      // to do is the first thing the workbench names for the job, before the installation and after it.
      const inLines = (f: Partial<OpsTodoFacts>) => {
        const all = { ...facts, ...f };
        const todo = opsTodo(all);
        const lines = jobTracks({ stage: all.stage, items: opsItems(all.job), todo, rebate: all.rebate, certificateOnFile: all.balance.certificateOnFile });
        return { lines: lines.flatMap((t) => t.todo.filter((i) => i.state === 'NOW').map((i) => i.key)), list: todo.filter((i) => i.state === 'NOW').map((i) => i.key) };
      };
      const before = inLines({});
      expect(before.list).toEqual(['purchase', 'ca', 'stc']);
      expect(before.lines).toEqual(before.list);
      const booking = inLines({ job: { ...job, supply: goods({ ordered: 10, arrived: 10 }) } });
      expect(booking.list).toEqual(['ca', 'stc', 'delivery', 'installer', 'installDate']);
      expect(booking.lines).toEqual(booking.list);
      const after = inLines({ stage: 'INSTALLED', job: { ...job, installerName: '' } });
      expect(after.list).toEqual(['ca', 'stc', 'installer', 'rebate', 'certificate']);
      expect(after.lines).toEqual(after.list);
    });

    it('is amber where there is something to do, blue where somebody else is waited for, and grey where it is not the line’s turn', () => {
      // A new job: the goods, the approval and the platform are to do; the installation waits for the goods, and the delivery has its turn once they are here.
      expect(lights({})).toEqual(['NOW', 'NOW', 'NOW', 'LATER', 'WAITING', 'LATER', 'LATER', 'LATER', 'LATER', 'LATER']);
      expect(lights({ job: { ...job, caStatus: 'APPLIED', stcPlatform: 'formbay', deliveryMode: 'PICKUP', supply: goods({ ordered: 10 }) } })).toEqual(['WAITING', 'WAITING', 'DONE', 'DONE', 'WAITING', 'LATER', 'LATER', 'LATER', 'LATER', 'LATER']);
      // Everything is here: the installation is to be booked.
      expect(lights({ job: { ...settled, installerName: '', installDate: null, installDateConfirmed: false } })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'NOW', 'LATER', 'LATER', 'LATER', 'LATER', 'LATER']);
      // Booked, and the customer is being asked by e-mail: their answer is waited for.
      expect(lights({ job: { ...settled, installDateConfirmed: false }, datesEmail: 'SENT' })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'WAITING', 'LATER', 'LATER', 'LATER', 'LATER', 'LATER']);
      // Booked and agreed, before the day: the line is settled for now.
      expect(lights({ job: settled })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'LATER', 'LATER', 'LATER', 'LATER', 'LATER']);
    });

    it('turns red where something is overdue, and shows the most pressing thing of a line', () => {
      // On the day a date nobody confirmed is urgent, and so is the line, though marking the job as done is only due.
      const onTheDay = { job: { ...settled, installDateConfirmed: false }, today: day('2027-01-12') };
      expect(lights(onTheDay)[4]).toBe('LATE');
      expect(jobTracks({ stage: 'IN_PROGRESS', items: opsItems(onTheDay.job), todo: opsTodo({ ...facts, ...onTheDay }), rebate: facts.rebate, certificateOnFile: false })[4]!.todo.map((i) => i.key)).toEqual(['confirmDate', 'jobDone']);
      expect(lights({ job: settled, today: day('2027-01-12') })[4]).toBe('NOW');
      expect(lights({ job: settled, today: day('2027-01-13') })[4]).toBe('LATE');
    });

    it('goes on with the rebate, the certificate and the balance once the job is installed', () => {
      const after = { stage: 'INSTALLED', job: settled, today: day('2027-01-13') } as const;
      const rebate = { ...facts.rebate, dueOn: day('2027-01-14') };
      expect(lights({ ...after, rebate })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'LATER', 'LATER', 'NOW', 'NOW', 'WAITING']);
      expect(lights({ ...after, rebate, today: day('2027-01-14') })[7]).toBe('LATE');
      // A job without a rebate has nothing on that line, and it is not shown as done either.
      expect(lights({ ...after, rebate: { ...rebate, applies: false } })[7]).toBe('LATER');
      const asked = { ...facts.balance, certificateOnFile: true, dueOn: day('2027-01-20') };
      expect(lights({ ...after, rebate: { ...rebate, applied: true }, balance: asked })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'LATER', 'LATER', 'WAITING', 'DONE', 'WAITING']);
      expect(lights({ ...after, rebate: { ...rebate, applied: true, received: true }, balance: { ...asked, paidSaid: true } })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'LATER', 'LATER', 'DONE', 'DONE', 'LATE']);
      // What nobody recorded before the installation: the approval and the platform stay to do, the delivery is history.
      expect(lights({ ...after, job: { ...settled, caStatus: 'TODO', stcPlatform: null, deliveryMode: null }, rebate }).slice(0, 5)).toEqual(['DONE', 'NOW', 'NOW', 'DONE', 'DONE']);
    });

    it('keeps what a closed job still owes alight, and the balance green', () => {
      const closed = { stage: 'COMPLETED', job: settled, today: day('2027-02-01') } as const;
      const paid = { ...facts.balance, certificateOnFile: true };
      expect(lights({ ...closed, rebate: { ...facts.rebate, applied: true, received: true }, balance: paid })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'LATER', 'LATER', 'DONE', 'DONE', 'DONE']);
      expect(lights({ ...closed, rebate: { ...facts.rebate, applied: true }, balance: facts.balance })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'DONE', 'LATER', 'LATER', 'WAITING', 'NOW', 'DONE']);
      // Nobody noted who did the installation: that is still asked for.
      expect(lights({ ...closed, job: { ...settled, installerName: '' }, rebate: { ...facts.rebate, applies: false }, balance: paid })).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'NOW', 'LATER', 'LATER', 'LATER', 'DONE', 'DONE']);
    });
  });
});

describe('how a job stands for its goods', () => {
  const need = (quantity: number, fromStock = 0, ordered = 0, arrived = 0, more: Partial<SupplyNeed> = {}): SupplyNeed => ({ quantity, fromStock, otherSupply: 0, ordered, arrived, lost: 0, onSite: 0, ...more });
  /** A job's list: its goods lines, and as many lines of work and fees as `others`. */
  const job = (needs: SupplyNeed[], others = 0, checkDue = false): JobSupply => ({ lines: needs.length + others, checkDue, needs });

  it('counts what is still to order and what is still to come', () => {
    expect(needMissing(need(10))).toBe(10);
    expect(needMissing(need(10, 4))).toBe(6);
    expect(needMissing(need(10, 4, 6))).toBe(0);
    // More ordered than needed leaves nothing missing, and the surplus holds nothing up.
    expect(needMissing(need(10, 0, 14))).toBe(0);
    expect(needAwaited(need(10, 0, 14, 10))).toBe(0);
    expect(needAwaited(need(10, 4, 6, 2))).toBe(4);
    expect(needAwaited(need(10, 10))).toBe(0);
  });

  it('counts what comes another way, and replaces what was damaged or lost', () => {
    // The electrician brings two of the ten: eight are to come from stock or an order.
    expect(needMissing(need(10, 0, 0, 0, { otherSupply: 2 }))).toBe(8);
    expect(needMissing(need(10, 8, 0, 0, { otherSupply: 2 }))).toBe(0);
    expect(needAwaited(need(10, 0, 8, 8, { otherSupply: 2 }))).toBe(0);
    // Two of the ten held at the warehouse were found broken: two more have to be ordered, and then arrive.
    expect(needMissing(need(10, 10, 0, 0, { lost: 2 }))).toBe(2);
    expect(needMissing(need(10, 10, 2, 0, { lost: 2 }))).toBe(0);
    expect(needAwaited(need(10, 10, 2, 0, { lost: 2 }))).toBe(2);
    expect(needAwaited(need(10, 10, 2, 2, { lost: 2 }))).toBe(0);
  });

  it('goes from not listed, to order, ordered, to arrived, by the line that is furthest behind', () => {
    expect(supplyState(job([]))).toBe('UNLISTED');
    expect(supplyState(job([need(20, 0, 20, 20), need(1)]))).toBe('TO_ORDER');
    expect(supplyState(job([need(20, 0, 20, 20), need(1, 0, 1)]))).toBe('ORDERED');
    expect(supplyState(job([need(20, 0, 20, 20), need(1, 0, 1, 1)]))).toBe('ARRIVED');
    // Stock and an order together cover a line.
    expect(supplyState(job([need(20, 8, 12, 12)]))).toBe('ARRIVED');
    expect(supplyState(job([need(20, 8, 12, 11)]))).toBe('ORDERED');
    expect(supplyState(job([need(20, 8, 11, 11)]))).toBe('TO_ORDER');
    // Work and fees have nothing to come.
    expect(supplyState(job([], 2))).toBe('ARRIVED');
  });

  it('holds everything while the list is to be checked against the quote', () => {
    expect(supplyState(job([need(20, 20)], 1, true))).toBe('TO_CHECK');
    expect(supplyState(job([need(20)], 0, true))).toBe('TO_CHECK');
    // An empty list has nothing to check.
    expect(supplyState(job([], 0, true))).toBe('UNLISTED');
  });

  it('says it in the words the page uses', () => {
    expect(supplyDetail(job([]))).toBe('Not listed yet');
    expect(supplyDetail(job([need(20), need(1)]))).toBe('Still missing');
    expect(supplyDetail(job([need(20, 0, 20), need(1), need(1, 1)]))).toBe('1 of 3 still missing');
    expect(supplyDetail(job([need(20, 0, 20), need(1, 1)]))).toBe('On the way, not all here yet');
    expect(supplyDetail(job([need(20, 0, 20, 20), need(1, 1)]))).toBe('In the warehouse, kept for this job');
    expect(supplyDetail(job([need(20, 20), need(1, 1)]))).toBe('In the warehouse, kept for this job');
    expect(supplyDetail(job([need(20, 0, 20, 20, { onSite: 20 }), need(1, 1)]))).toBe('In the warehouse, kept for this job');
    expect(supplyDetail(job([need(20, 0, 20, 20, { onSite: 20 }), need(1, 1, 0, 0, { onSite: 1 })]))).toBe('At the customer’s');
    expect(supplyDetail(job([need(2, 0, 0, 0, { otherSupply: 2 })], 1))).toBe('Nothing to order');
    expect(supplyDetail(job([need(20)], 0, true))).toBe('The list is to be checked against the quote');
  });

  it('says on the badge where the goods are, or that nothing has to come', () => {
    expect(supplyLabel(job([need(20)]))).toBe('To order');
    expect(supplyLabel(job([need(20, 0, 20)]))).toBe('On the way');
    // From stock or from an order makes no difference to where they are.
    expect(supplyLabel(job([need(20, 0, 20, 20)]))).toBe('In the warehouse');
    expect(supplyLabel(job([need(20, 20)]))).toBe('In the warehouse');
    expect(supplyLabel(job([need(20, 20, 0, 0, { onSite: 20 })]))).toBe('At the customer’s');
    expect(supplyLabel(job([], 3))).toBe('Nothing to order');
    expect(supplyLabel(job([need(20, 20, 0, 0, { lost: 2 })]))).toBe('To order');
    expect(supplyLabel(job([need(20)], 0, true))).toBe('List to check');
  });

  it('compares the wording of lines without case, spacing or punctuation', () => {
    expect(lineKey('  Helio 440 W  Panel ')).toBe('helio 440 w panel');
    expect(lineKey('Back-up circuit (essential loads)')).toBe('back up circuit essential loads');
    expect(lineKey('—')).toBe('');
  });

  it('works out the day a supplier is to be paid from the day of the order', () => {
    const day = (s: string) => new Date(`${s}T00:00:00Z`);
    expect(payByFor(day('2026-12-01'), 30)).toEqual(day('2026-12-31'));
    expect(payByFor(day('2026-12-15'), 30)).toEqual(day('2027-01-14'));
    expect(payByFor(day('2026-12-15'), 0)).toEqual(day('2026-12-15'));
    expect(payByFor(day('2026-12-15'), -3)).toEqual(day('2026-12-15'));
  });
});

describe('working days', () => {
  const day = (s: string) => new Date(`${s}T00:00:00Z`);

  it('skips Saturdays and Sundays', () => {
    // 2026-11-20 is a Friday.
    expect(addWorkingDays(day('2026-11-20'), 1)).toEqual(day('2026-11-23'));
    expect(addWorkingDays(day('2026-11-20'), 2)).toEqual(day('2026-11-24'));
    expect(addWorkingDays(day('2026-11-20'), 5)).toEqual(day('2026-11-27'));
    expect(addWorkingDays(day('2026-11-16'), 5)).toEqual(day('2026-11-23'));
    // Counted from a weekend, the first working day is the Monday.
    expect(addWorkingDays(day('2026-11-21'), 1)).toEqual(day('2026-11-23'));
    expect(addWorkingDays(day('2026-11-20'), 0)).toEqual(day('2026-11-20'));
  });

  it('counts the working days that have passed', () => {
    expect(workingDaysBetween(day('2026-11-20'), day('2026-11-20'))).toBe(0);
    expect(workingDaysBetween(day('2026-11-20'), day('2026-11-22'))).toBe(0);
    expect(workingDaysBetween(day('2026-11-20'), day('2026-11-23'))).toBe(1);
    expect(workingDaysBetween(day('2026-11-20'), day('2026-11-27'))).toBe(5);
    expect(workingDaysBetween(day('2026-11-27'), day('2026-11-20'))).toBe(0);
    // The two agree: n working days after a day, n have passed.
    for (const n of [1, 2, 3, 7, 12]) expect(workingDaysBetween(day('2026-11-18'), addWorkingDays(day('2026-11-18'), n))).toBe(n);
  });
});
