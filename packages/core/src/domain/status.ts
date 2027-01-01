// Where an order stands, said once and in the same words for everybody. The stage is the rough
// line of a sale; the status says what is happening now, whose move it is, and which milestone
// it leads to. Nothing here is stored: it is worked out from the facts of the order and its job.
// Pure functions, safe for browser code.

import { designWords, followUpWords, type DesignWork, type FollowUp } from './followups';
import type { DeliveryState } from './operations';
import type { SupplyState } from './purchasing';
import { STAGE_LABEL, type OrderStage, type SideState } from './stages';
import { waitOver, type Wait } from './waits';

export const ORDER_STATUSES = [
  // with sales
  'NEW_LEAD',
  'FOLLOW_UP',
  'DESIGN',
  'PROPOSAL_SENT',
  'DEPOSIT_DUE',
  'TO_HAND_OVER',
  'WAITING_FOR_OPERATIONS',
  'RETURNED',
  // with operations, before the installation: where the goods are, then the installation itself
  'TO_ORDER',
  'TO_WAREHOUSE',
  'TO_CUSTOMER',
  'TO_BOOK',
  'BOOKED',
  'INSTALLING',
  // after the installation
  'BALANCE_DUE',
  'BALANCE_WITH_SALES',
  'BALANCE_TO_CHECK',
  'COMPLETED',
  // off the line
  'ON_HOLD',
  'LOST',
  'CANCELLED',
] as const;
export type OrderStatusKey = (typeof ORDER_STATUSES)[number];

/**
 * A few words, for a chip in a list. While the order is with sales a status is its stage, and is
 * called what the stage is called: one name for one thing. Once operations has it, the stage is
 * told apart further.
 */
export const STATUS_LABEL: Record<OrderStatusKey, string> = {
  NEW_LEAD: STAGE_LABEL.NEW,
  FOLLOW_UP: STAGE_LABEL.FOLLOW_UP,
  DESIGN: STAGE_LABEL.DESIGN,
  PROPOSAL_SENT: STAGE_LABEL.PROPOSAL_SENT,
  DEPOSIT_DUE: 'Accepted, deposit due',
  TO_HAND_OVER: 'Deposit paid, to push',
  WAITING_FOR_OPERATIONS: STAGE_LABEL.PUSHED,
  RETURNED: STAGE_LABEL.RETURNED,
  TO_ORDER: 'Not ordered yet',
  TO_WAREHOUSE: 'On the way to the warehouse',
  TO_CUSTOMER: 'On the way to the customer',
  TO_BOOK: 'To install, no electrician booked',
  BOOKED: 'To install, electrician booked',
  INSTALLING: 'Being installed',
  BALANCE_DUE: 'Installed, balance due',
  BALANCE_WITH_SALES: 'Balance with sales',
  BALANCE_TO_CHECK: 'Balance to check',
  COMPLETED: STAGE_LABEL.COMPLETED,
  ON_HOLD: 'On hold',
  LOST: 'Lost',
  CANCELLED: 'Cancelled',
};

/** Whose move it is. Somebody outside the company, or nobody, means the order is being waited for. */
export const STATUS_HOLDERS = ['SALES', 'OPERATIONS', 'ACCOUNTS', 'CUSTOMER', 'SUPPLIER', 'NOBODY'] as const;
export type StatusHolder = (typeof STATUS_HOLDERS)[number];
export const HOLDER_LABEL: Record<StatusHolder, string> = {
  SALES: 'Sales',
  OPERATIONS: 'Operations',
  ACCOUNTS: 'Operations or finance',
  CUSTOMER: 'The customer',
  SUPPLIER: 'The supplier',
  NOBODY: 'Nobody',
};

/** The points every sale passes, in order. Each is reached on a day, and the status leads to the next one. */
export const MILESTONES = ['LEAD', 'PROPOSAL', 'DEPOSIT', 'HANDOVER', 'GOODS', 'INSTALLATION', 'BALANCE'] as const;
export type Milestone = (typeof MILESTONES)[number];
export const MILESTONE_LABEL: Record<Milestone, string> = {
  LEAD: 'Lead',
  PROPOSAL: 'Proposal',
  DEPOSIT: 'Deposit',
  HANDOVER: 'Handover',
  GOODS: 'Goods',
  INSTALLATION: 'Installation',
  BALANCE: 'Balance',
};

/** The milestone a status works towards. Null: all are behind it, or the order is off the line. */
const LEADS_TO: Record<OrderStatusKey, Milestone | null> = {
  NEW_LEAD: 'PROPOSAL',
  FOLLOW_UP: 'PROPOSAL',
  DESIGN: 'PROPOSAL',
  PROPOSAL_SENT: 'DEPOSIT',
  DEPOSIT_DUE: 'DEPOSIT',
  TO_HAND_OVER: 'HANDOVER',
  WAITING_FOR_OPERATIONS: 'HANDOVER',
  RETURNED: 'HANDOVER',
  TO_ORDER: 'GOODS',
  TO_WAREHOUSE: 'GOODS',
  TO_CUSTOMER: 'GOODS',
  TO_BOOK: 'INSTALLATION',
  BOOKED: 'INSTALLATION',
  INSTALLING: 'INSTALLATION',
  BALANCE_DUE: 'BALANCE',
  BALANCE_WITH_SALES: 'BALANCE',
  BALANCE_TO_CHECK: 'BALANCE',
  COMPLETED: null,
  ON_HOLD: null,
  LOST: null,
  CANCELLED: null,
};

/**
 * The statuses of a job that is being arranged, in the order it passes them: what "being
 * arranged" is told apart into wherever operations' jobs are listed.
 */
export const ARRANGING_STATUSES = ['TO_ORDER', 'TO_WAREHOUSE', 'TO_CUSTOMER', 'TO_BOOK', 'BOOKED', 'INSTALLING'] as const satisfies readonly OrderStatusKey[];

/** What is known of a job once operations has accepted the order. */
export interface JobStatusFacts {
  /** How the job stands for its goods. Null for a job from before its goods were listed here. */
  supply: SupplyState | null;
  /** For such a job: whether its stock was noted as settled. */
  goodsSettled: boolean;
  /** The latest day on which goods that are on order are expected. Null: not known, or nothing is awaited. */
  goodsExpectedOn: Date | null;
  /** The earliest such day: the first delivery that can be late. */
  goodsFirstExpectedOn: Date | null;
  /** What is on its way goes straight to the customer. False: some of it, or all of it, comes to a warehouse first. */
  goodsToCustomer: boolean;
  /** All of what is on its way comes from a warehouse of ours: no supplier is waited for. */
  goodsFromOurs: boolean;
  /**
   * Goods are on order and the supplier has named no day for them: since the day of the order,
   * and by when the day should be known. Null: every delivery that is awaited has a day.
   */
  goodsDay: Wait | null;
  /** How the goods get from the warehouse to the customer, and the day set for it. */
  delivery: DeliveryState;
  deliveryOn: Date | null;
  installerChosen: boolean;
  installDate: Date | null;
  /** The customer has agreed to the date as it stands. */
  installDateConfirmed: boolean;
  /** The customer has been sent the date as it stands, and their answer is awaited. */
  dateAsked: boolean;
  /** Since when they have been asked, and by when they should have answered. Null: not asked, or no limit runs. */
  dateAnswer: Wait | null;
  /** The day by which the customer is asked to pay the balance. Null before the job is done. */
  balanceDueOn: Date | null;
  /** When the balance went to the salesperson to chase. Null: it has not. */
  balanceWithSalesAt: Date | null;
  /** When the salesperson said that the customer has paid. Null: they have not. */
  balancePaidSaidAt: Date | null;
  /** The customer was told that nothing is left to pay: the job only has to be closed. */
  balanceNothingDue: boolean;
}

export interface StatusFacts {
  stage: OrderStage;
  sideState: SideState;
  /** Somebody has the lead. */
  assigned: boolean;
  onHoldUntil: Date | null;
  /** How the follow-ups stand, while the order is at one of the two steps that have them. Null otherwise. */
  followUp: FollowUp | null;
  /** Which version of the proposal is being made, while the order is at the design. Null otherwise. */
  design: DesignWork | null;
  /** The order is pushed and operations has not decided: since when, and by when they should have. Null otherwise. */
  acceptance: Wait | null;
  /** The job. Null before operations has accepted the order. */
  job: JobStatusFacts | null;
  /** Today where the business is, as a date without a time. */
  today: Date;
}

export interface OrderStatus {
  key: OrderStatusKey;
  label: string;
  /** A few words more: by when, since when, or what is open. */
  detail: string;
  holder: StatusHolder;
  /** The milestone it works towards. Null once all are behind it, and for an order off the line. */
  leadsTo: Milestone | null;
  /** A day that was set for it has passed. */
  late: boolean;
  /** Which day that was, in a sentence, for somebody who looks at what is stuck. Empty while it is not late. */
  overdue: string;
  /** How the follow-ups stand. Null: the order is not at a step that has them. */
  followUp: FollowUp | null;
  /** Which version of the proposal is being made. Null: none is. */
  design: DesignWork | null;
}

/** Why a status is late, said by what its day was for. */
const OVERDUE = {
  acceptance: 'Operations has not accepted the order in time',
  goods: 'The goods are past the day they were expected',
  goodsDay: 'The supplier has named no day for goods that are on order',
  delivery: 'The day of the delivery has passed, and nobody has said that the goods are with the customer',
  dateAnswer: 'The customer has not answered about the installation date',
  installation: 'The installation day has passed, and the job is not marked as done',
  balance: 'The balance is past its day',
} as const;

const dateOnly = (d: Date): string => new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);

/** The one status of an order. */
export function orderStatus(facts: StatusFacts): OrderStatus {
  const { stage, sideState, job, today } = facts;
  const is = (key: OrderStatusKey, holder: StatusHolder, detail = '', overdue: string | false = false): OrderStatus => ({ key, label: STATUS_LABEL[key], detail, holder, leadsTo: LEADS_TO[key], late: !!overdue, overdue: overdue || '', followUp: null, design: null });
  const passed = (day: Date | null): boolean => !!day && today > day;
  const reached = (day: Date | null): boolean => !!day && today >= day;

  if (sideState === 'LOST') return is('LOST', 'NOBODY');
  if (sideState === 'CANCELLED') return is('CANCELLED', 'NOBODY');
  if (sideState === 'ON_HOLD') return is('ON_HOLD', 'NOBODY', facts.onHoldUntil ? `Until ${dateOnly(facts.onHoldUntil)}` : '');

  switch (stage) {
    case 'NEW':
      return is('NEW_LEAD', 'SALES', facts.assigned ? 'Not opened yet' : 'Nobody has it yet');
    case 'FOLLOW_UP':
    case 'PROPOSAL_SENT': {
      // Until the day of the next follow-up the customer has time to answer. From that day on the move is ours again.
      const { followUp } = facts;
      if (!followUp) return is(stage, 'SALES');
      // A customer who said yes is not followed up about the proposal any more: their deposit is waited for.
      return { ...is(followUp.accepted ? 'DEPOSIT_DUE' : stage, followUp.due ? 'SALES' : 'CUSTOMER', followUpWords(followUp)), followUp };
    }
    case 'DESIGN':
      return { ...is('DESIGN', 'SALES', facts.design ? designWords(facts.design) : ''), design: facts.design };
    case 'DEPOSIT_PAID':
      return is('TO_HAND_OVER', 'SALES');
    case 'PUSHED':
      return is('WAITING_FOR_OPERATIONS', 'OPERATIONS', facts.acceptance ? `To be accepted by ${dateOnly(facts.acceptance.by)}` : 'Waiting for operations to accept', !!waitOver(facts.acceptance, today) && OVERDUE.acceptance);
    case 'RETURNED':
      return is('RETURNED', 'SALES', 'To sort out and push again');
    case 'COMPLETED':
      return is('COMPLETED', 'NOBODY');
    case 'INSTALLED': {
      if (job?.balancePaidSaidAt) return is('BALANCE_TO_CHECK', 'ACCOUNTS', 'The salesperson says it is paid');
      if (job?.balanceNothingDue) return is('BALANCE_TO_CHECK', 'ACCOUNTS', 'Nothing is left to pay');
      const dueOn = job?.balanceDueOn ?? null;
      if (job?.balanceWithSalesAt) return is('BALANCE_WITH_SALES', 'SALES', `Since ${dateOnly(job.balanceWithSalesAt)}`, reached(dueOn) && OVERDUE.balance);
      return is('BALANCE_DUE', 'CUSTOMER', dueOn ? `Due by ${dateOnly(dueOn)}` : '', reached(dueOn) && OVERDUE.balance);
    }
    case 'IN_PROGRESS':
      return job ? arranging(job) : is('TO_ORDER', 'OPERATIONS', 'Nothing is listed yet');
  }

  /** A job that is being arranged: first where its goods are, then how the installation stands. */
  function arranging(job: JobStatusFacts): OrderStatus {
    const { supply, installDate: date } = job;
    if (supply === 'UNLISTED') return is('TO_ORDER', 'OPERATIONS', 'Nothing is listed yet');
    if (supply === 'TO_CHECK') return is('TO_ORDER', 'OPERATIONS', 'The list is to be checked against the quote');
    if (supply === 'TO_ORDER' || (supply === null && !job.goodsSettled)) return is('TO_ORDER', 'OPERATIONS');
    if (supply === 'ORDERED') {
      const key = job.goodsToCustomer ? 'TO_CUSTOMER' : 'TO_WAREHOUSE';
      // A delivery past its day is said first: it is the one to ask about. Then goods nobody has a day for. Either
      // way the one who sends them is asked by operations: the move is theirs again.
      if (job.goodsFirstExpectedOn && passed(job.goodsFirstExpectedOn)) return is(key, 'OPERATIONS', `Expected ${dateOnly(job.goodsFirstExpectedOn)}`, OVERDUE.goods);
      const undated = waitOver(job.goodsDay, today);
      if (undated) return is(key, 'OPERATIONS', `Ordered on ${dateOnly(undated.since)}, no day from the supplier yet`, OVERDUE.goodsDay);
      return is(key, job.goodsFromOurs ? 'NOBODY' : 'SUPPLIER', job.goodsExpectedOn ? `Expected ${dateOnly(job.goodsExpectedOn)}` : job.goodsFromOurs ? 'Brought over from another warehouse' : 'No day from the supplier yet');
    }
    // The goods are here, or nothing has to come. On the day itself the job is being done, whatever else is on record.
    if (date && reached(date)) return is('INSTALLING', 'OPERATIONS', `Booked for ${dateOnly(date)}`, passed(date) && OVERDUE.installation);
    // Goods at a warehouse are not with the customer yet.
    if (job.delivery === 'OPEN') return is('TO_CUSTOMER', 'OPERATIONS', 'In the warehouse, delivery not arranged yet');
    if (job.delivery === 'NO_DAY') return is('TO_CUSTOMER', 'OPERATIONS', 'In the warehouse, day of the delivery not known yet');
    if (job.delivery === 'PLANNED' && job.deliveryOn) return is('TO_CUSTOMER', reached(job.deliveryOn) ? 'OPERATIONS' : 'NOBODY', `To be delivered on ${dateOnly(job.deliveryOn)}`, passed(job.deliveryOn) && OVERDUE.delivery);
    // The electrician and the day are booked together: one without the other is not a booking.
    if (!date) return is('TO_BOOK', 'OPERATIONS', job.installerChosen ? 'The date is still to be set' : 'Electrician and date to book');
    if (!job.installerChosen) return is('TO_BOOK', 'OPERATIONS', `On ${dateOnly(date)}, no electrician yet`);
    if (job.installDateConfirmed) return is('BOOKED', 'NOBODY', `On ${dateOnly(date)}`);
    if (!job.dateAsked) return is('BOOKED', 'OPERATIONS', `${dateOnly(date)}, not confirmed yet`);
    // An answer that does not come is operations' to fetch: the move is theirs again.
    const silent = waitOver(job.dateAnswer, today);
    if (silent) return is('BOOKED', 'OPERATIONS', `${dateOnly(date)}, no answer since ${dateOnly(silent.since)}`, OVERDUE.dateAnswer);
    return is('BOOKED', 'CUSTOMER', `${dateOnly(date)}, asked by e-mail`);
  }
}

/** The day each milestone was reached. Null: not reached, or passed without a day on record. */
export interface MilestoneDays {
  leadAt: Date | null;
  proposalAt: Date | null;
  depositAt: Date | null;
  handoverAt: Date | null;
  /** The goods carry no day of their own: the job waits for them or it does not. */
  installedAt: Date | null;
  balanceAt: Date | null;
}

export interface MilestoneStep {
  key: Milestone;
  label: string;
  /** DONE: behind the order. NEXT: what the status works towards. AHEAD: after that. */
  state: 'DONE' | 'NEXT' | 'AHEAD';
  at: Date | null;
}

const MILESTONE_DAY: Record<Milestone, keyof MilestoneDays | null> = {
  LEAD: 'leadAt',
  PROPOSAL: 'proposalAt',
  DEPOSIT: 'depositAt',
  HANDOVER: 'handoverAt',
  GOODS: null,
  INSTALLATION: 'installedAt',
  BALANCE: 'balanceAt',
};

/**
 * The milestones of an order, for the line at the top of its page. What lies before the one the
 * status works towards is done, whether or not its day is on record: a deposit can come in for a
 * proposal nobody marked as sent. An order off the line keeps what it had reached.
 */
export function milestoneSteps(status: Pick<OrderStatus, 'key' | 'leadsTo'>, days: MilestoneDays): MilestoneStep[] {
  const next = status.leadsTo ? MILESTONES.indexOf(status.leadsTo) : -1;
  const off = status.key === 'ON_HOLD' || status.key === 'LOST' || status.key === 'CANCELLED';
  return MILESTONES.map((key, i) => {
    const day = MILESTONE_DAY[key];
    const at = day ? days[day] : null;
    const done = status.key === 'COMPLETED' || (off ? !!at : i < next);
    return { key, label: MILESTONE_LABEL[key], state: done ? 'DONE' : i === next ? 'NEXT' : 'AHEAD', at: done ? at : null };
  });
}

/** The statuses in which the next move is somebody's in the company, for the lists of what there is to do. */
export function isOurMove(holder: StatusHolder): boolean {
  return holder === 'SALES' || holder === 'OPERATIONS' || holder === 'ACCOUNTS';
}
