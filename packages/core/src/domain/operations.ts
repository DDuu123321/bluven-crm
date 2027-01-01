// What operations keeps track of between accepting an order and closing the job, and the
// working-day arithmetic for the reminders after the installation. Pure functions, safe for
// browser code.
import { supplyDetail, supplyState, type JobSupply } from './purchasing';
import { waitOver, type Wait } from './waits';

export const CA_STATUSES = ['TODO', 'APPLIED', 'APPROVED', 'NOT_REQUIRED'] as const;
export type CaStatus = (typeof CA_STATUSES)[number];
export const CA_STATUS_LABEL: Record<CaStatus, string> = {
  TODO: 'Not applied for yet',
  APPLIED: 'Applied for',
  APPROVED: 'Approved',
  NOT_REQUIRED: 'Not needed for this job',
};

/** Where a job is assigned for its certificates. */
export const STC_PLATFORMS = ['formbay', 'greendeal', 'bridgeselect', 'other'] as const;
export type StcPlatform = (typeof STC_PLATFORMS)[number];
export const STC_PLATFORM_LABEL: Record<StcPlatform, string> = {
  formbay: 'Formbay',
  greendeal: 'GreenDeal',
  bridgeselect: 'Bridge Select',
  other: 'Another platform',
};

export const DELIVERY_MODES = ['DELIVERY', 'PICKUP'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];
export const DELIVERY_MODE_LABEL: Record<DeliveryMode, string> = {
  DELIVERY: 'Delivered to the site',
  PICKUP: 'The installer picks it up',
};

/** What was noted about the stock before equipment was listed on the job. Only read for jobs from that time. */
export const PURCHASE_STATUSES = ['UNDECIDED', 'IN_STOCK', 'TO_ORDER', 'ORDERED'] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];
export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  UNDECIDED: 'Not checked yet',
  IN_STOCK: 'In stock, nothing to buy',
  TO_ORDER: 'Has to be ordered',
  ORDERED: 'Ordered',
};

/** The part of the operations record the list of items is worked out from. */
export interface OpsJobFacts {
  caStatus: string;
  caReference: string;
  stcPlatform: string | null;
  stcReference: string;
  /** The electrician chosen from the list, by name. Empty: nobody chosen yet. */
  installerName: string;
  installDate: Date | null;
  /** Whether the customer has agreed to the installation date as it stands. */
  installDateConfirmed: boolean;
  deliveryMode: string | null;
  deliveryEta: Date | null;
  /**
   * The job's list, with what is ordered and what has arrived. Null for a job from before the
   * list was kept here: that one goes by `purchaseStatus`.
   */
  supply: JobSupply | null;
  purchaseStatus: string;
  /**
   * The job is done, or its order was cancelled: what it still needed then is not needed any
   * more, so its goods are not open. Left out or null for a job that is being arranged.
   */
  closed?: JobOver | null;
}

/** Why a job no longer needs goods. */
export type JobOver = 'DONE' | 'CANCELLED';

export const OPS_ITEM_KEYS = ['ca', 'stc', 'installer', 'installDate', 'delivery', 'purchase'] as const;
export type OpsItemKey = (typeof OPS_ITEM_KEYS)[number];

export interface OpsItem {
  key: OpsItemKey;
  label: string;
  done: boolean;
  /** What is on record, or what is still open. */
  detail: string;
}

const isOneOf = <T extends string>(list: readonly T[], value: string | null): value is T => value !== null && (list as readonly string[]).includes(value);

const dateOnly = (d: Date): string =>
  new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);

/**
 * The things operations arranges for a job, each with whether it is settled. They are worked on
 * side by side: none of them waits for another.
 */
export function opsItems(job: OpsJobFacts): OpsItem[] {
  const ca = isOneOf(CA_STATUSES, job.caStatus) ? job.caStatus : 'TODO';
  const platform = isOneOf(STC_PLATFORMS, job.stcPlatform) ? job.stcPlatform : null;
  const delivery = isOneOf(DELIVERY_MODES, job.deliveryMode) ? job.deliveryMode : null;
  const purchase = isOneOf(PURCHASE_STATUSES, job.purchaseStatus) ? job.purchaseStatus : 'UNDECIDED';
  const installer = job.installerName.trim();
  return [
    {
      key: 'ca',
      label: 'Connection approval',
      done: ca === 'APPROVED' || ca === 'NOT_REQUIRED',
      detail: `${CA_STATUS_LABEL[ca]}${job.caReference.trim() ? ` (${job.caReference.trim()})` : ''}`,
    },
    {
      key: 'stc',
      label: 'Job assigned for the certificates',
      done: !!platform,
      detail: platform ? `${STC_PLATFORM_LABEL[platform]}${job.stcReference.trim() ? ` (${job.stcReference.trim()})` : ''}` : 'Not assigned yet',
    },
    {
      key: 'installer',
      label: 'Installer',
      done: !!installer,
      detail: installer || 'Not chosen yet',
    },
    {
      // A date is settled once the customer has agreed to it: until then it may still move.
      key: 'installDate',
      label: 'Installation date',
      done: !!job.installDate && job.installDateConfirmed,
      detail: job.installDate ? `${dateOnly(job.installDate)}, ${job.installDateConfirmed ? 'confirmed with the customer' : 'not confirmed with the customer yet'}` : 'Not booked yet',
    },
    {
      key: 'delivery',
      label: 'Delivery',
      done: delivery === 'PICKUP' || (delivery === 'DELIVERY' && !!job.deliveryEta),
      detail:
        delivery === 'PICKUP'
          ? DELIVERY_MODE_LABEL.PICKUP
          : delivery === 'DELIVERY'
            ? job.deliveryEta
              ? `Expected on site ${dateOnly(job.deliveryEta)}`
              : 'To be delivered, day not known yet'
            : 'Not arranged yet',
    },
    job.supply
      ? job.closed
        ? // What a closed job would still have to order is nothing anybody orders.
          { key: 'purchase', label: 'Goods', done: true, detail: job.closed === 'DONE' ? 'Settled when the job was marked done' : 'Released when the order was cancelled' }
        : {
            // Settled once everything the job needs is here: that is what the electrician and the customer wait for.
            key: 'purchase',
            label: 'Goods',
            done: supplyState(job.supply) === 'ARRIVED',
            detail: supplyDetail(job.supply),
          }
      : {
          key: 'purchase',
          label: 'Stock',
          done: purchase === 'IN_STOCK' || purchase === 'ORDERED',
          detail: PURCHASE_STATUS_LABEL[purchase],
        },
  ];
}

/** How a rebate is applied for: the usual way, or the quicker one that costs more. */
export const REBATE_METHODS = ['STANDARD', 'NEXT_DAY'] as const;
export type RebateMethod = (typeof REBATE_METHODS)[number];
export const REBATE_METHOD_LABEL: Record<RebateMethod, string> = {
  STANDARD: 'Standard',
  NEXT_DAY: 'Next day',
};

/**
 * Whether a job comes with a rebate. Sales says so before the push. An order from before the
 * question was asked says nothing, and is handled as one with a rebate, so that no rebate is
 * forgotten.
 */
export function rebateApplies(hasRebate: boolean | null | undefined): boolean {
  return hasRebate !== false;
}

/**
 * How the e-mail that tells the customer the installation date and the delivery stands. It is one
 * way of asking the customer about the date, so it is not asked for once they have agreed.
 *  - OFF: switched off in the settings.
 *  - TO_SEND: the customer has not been sent the date as it stands now.
 *  - SENT: they have, or it is on its way, and what it says still holds.
 *  - DELIVERY_MOVED: they were sent this date, and the delivery it told them of has changed since.
 */
export const DATES_EMAIL_STATES = ['OFF', 'TO_SEND', 'SENT', 'DELIVERY_MOVED'] as const;
export type DatesEmail = (typeof DATES_EMAIL_STATES)[number];

/** What the list of things to do is worked out from: the job's record, and what follows the installation. */
export interface OpsTodoFacts {
  stage: 'IN_PROGRESS' | 'INSTALLED' | 'COMPLETED';
  job: OpsJobFacts;
  /** Today where the business is, as a date without a time. */
  today: Date;
  /** How the e-mail with the dates stands. */
  datesEmail: DatesEmail;
  /** The automatic e-mails to the customer whose last attempt did not go out. */
  notSent: readonly NoticeKind[];
  rebate: { applies: boolean; applied: boolean; received: boolean; dueOn: Date | null };
  /**
   * What is waited for, each with the day it should have come by. Once that day has passed the
   * wait is over: operations has the next move again, and it is the first thing to do.
   */
  waits: JobWaits;
  balance: {
    certificateOnFile: boolean;
    /** The day by which the customer was asked to pay. */
    dueOn: Date | null;
    /** It has gone to the salesperson to collect. */
    withSales: boolean;
    /** The salesperson says the customer has paid: the account is to be checked. */
    paidSaid: boolean;
    /** The customer was told that nothing is left to pay. */
    nothingDue: boolean;
  };
}

/** The waits of a job, as far as they are known. Each is null while nothing of its kind is waited for, or no day runs for it. */
export interface JobWaits {
  /** The earliest day a delivery that is still awaited was expected on. */
  goodsExpectedOn: Date | null;
  /** Goods are on order without a day from the supplier: since the day of the order. */
  goodsDay: Wait | null;
  /** The customer's answer to the dates e-mail: since the day it went out. */
  dateAnswer: Wait | null;
  /** The connection approval: since the day it was applied for. */
  approval: Wait | null;
  /** The rebate: since the day it was applied for. */
  rebate: Wait | null;
}

/** No wait with a day: for a job nothing is known of beyond its own record. */
export const NO_WAITS: JobWaits = { goodsExpectedOn: null, goodsDay: null, dateAnswer: null, approval: null, rebate: null };

export const OPS_TODO_KEYS = ['notice', 'list', 'purchase', 'ca', 'stc', 'delivery', 'installer', 'installDate', 'confirmDate', 'chaseDate', 'tellDates', 'jobDone', 'rebate', 'certificate', 'balance'] as const;
export type OpsTodoKey = (typeof OPS_TODO_KEYS)[number];

export interface OpsTodo {
  key: OpsTodoKey;
  /** URGENT and NOW are for operations to do. WAITING is for somebody else to do, or for the goods to come. */
  state: 'URGENT' | 'NOW' | 'WAITING';
  title: string;
  /** A few words more: by when, or what it is about. */
  detail: string;
}

/**
 * What operations has to do for a job now, in the order it is best done, what is urgent first; then
 * what is being waited for. Things that cannot be done yet are left out or shown as waiting: the
 * electrician and the date until the goods are here. After the installation the certificate of
 * compliance and the balance run side by side: neither waits for the other. So a job the balance
 * has closed keeps what is still open on it: the certificate, the rebate, an approval or a
 * platform nobody recorded, and who did the installation.
 *
 * Nothing is waited for without an end. The supplier's day for the goods, the customer's answer
 * on the date, the approval and the rebate each have a day they should have come by; past it,
 * asking after them is operations' to do, before everything else.
 */
export function opsTodo(facts: OpsTodoFacts): OpsTodo[] {
  const { job, stage, today, rebate, balance, waits } = facts;
  const items = new Map(opsItems(job).map((i) => [i.key, i]));
  const open = (key: OpsItemKey): boolean => !items.get(key)!.done;
  const record = (key: OpsItemKey): string => items.get(key)!.detail;
  const due = (day: Date | null): boolean => !!day && today >= day;
  const over = (wait: Wait | null): Wait | null => waitOver(wait, today);
  const out: OpsTodo[] = [];
  type Words = { title: string; detail?: string };
  const add = (state: OpsTodo['state'], key: OpsTodoKey, { title, detail = '' }: Words) => out.push({ key, state, title, detail });
  const now = (key: OpsTodoKey, words: Words, urgent = false) => add(urgent ? 'URGENT' : 'NOW', key, words);
  const waiting = (key: OpsTodoKey, words: Words) => add('WAITING', key, words);

  // The welcome matters while the job is being arranged, the thank-you after it. The invoice is finance's.
  const unsent = facts.notSent.filter((k) => k !== 'INVOICE' && (stage === 'IN_PROGRESS' ? k !== 'JOB_DONE' : stage === 'INSTALLED' && k === 'JOB_DONE'));
  if (unsent.length > 0) now('notice', { title: 'An e-mail to the customer was not sent', detail: 'See why, then send it again.' }, true);

  if (stage === 'IN_PROGRESS') {
    const supply = job.supply ? supplyState(job.supply) : null;
    if (supply === 'UNLISTED') now('list', { title: 'List what the job needs', detail: 'Everything on the quote: goods, work and fees.' });
    if (supply === 'TO_CHECK') now('list', { title: 'Check the list against the quote', detail: 'Until then nothing can be ordered and nobody booked.' });
    if (supply === 'TO_ORDER' || (!job.supply && open('purchase'))) now('purchase', { title: 'Order the goods', detail: record('purchase') });
    if (supply === 'ORDERED') {
      const undated = over(waits.goodsDay);
      if (waits.goodsExpectedOn && today > waits.goodsExpectedOn) now('purchase', { title: 'Ask the supplier where the goods are', detail: `Expected ${dateOnly(waits.goodsExpectedOn)}. Enter the new day on the purchase order.` }, true);
      else if (undated) now('purchase', { title: 'Ask the supplier when the goods come', detail: `Ordered on ${dateOnly(undated.since)}, and the supplier has named no day. Enter it on the purchase order.` }, true);
      else waiting('purchase', { title: 'The goods', detail: record('purchase') });
    }
    approvalAndPlatform();
    if (open('delivery')) now('delivery', { title: 'Arrange how the equipment gets there', detail: record('delivery') });
    if (supply === null || supply === 'ARRIVED') {
      if (open('installer')) now('installer', { title: 'Choose the electrician' });
      if (!job.installDate) now('installDate', { title: 'Book the installation date' });
    } else if (open('installer') || !job.installDate) waiting('installer', { title: 'The electrician and the date', detail: 'Booked once the goods are here' });
    if (job.installDate && today <= job.installDate) {
      if (!job.installDateConfirmed) {
        // The dates e-mail asks the customer. Once it has gone out their answer is waited for, until the day itself.
        if (facts.datesEmail === 'SENT' && !due(job.installDate)) {
          // Their silence is waited for, but not for ever: then somebody calls.
          const silent = over(waits.dateAnswer);
          if (silent) now('chaseDate', { title: 'Call the customer about the date', detail: `No answer to the dates e-mail of ${dateOnly(silent.since)}` }, true);
          else waiting('confirmDate', { title: 'The customer’s answer on the date', detail: `${dateOnly(job.installDate)}. The dates e-mail has gone out.` });
        } else now('confirmDate', { title: 'Confirm the date with the customer', detail: dateOnly(job.installDate) }, due(job.installDate));
      }
      // A customer who has agreed knows the date: nothing more is to be sent, unless they were told of a delivery that has changed.
      else if (!open('delivery') && facts.datesEmail === 'DELIVERY_MOVED') now('tellDates', { title: 'Tell the customer the delivery has changed', detail: 'The dates e-mail they were sent says otherwise.' });
    }
    // On the day itself the job is being done. From the day after, saying so is overdue.
    if (job.installDate && due(job.installDate)) now('jobDone', { title: 'Mark the job as done', detail: `Booked for ${dateOnly(job.installDate)}. Press “Job done” at the top once it is finished.` }, today > job.installDate);
  } else {
    // After the installation. The balance closes the job, and closes nothing else: what is still open then stays on the list.
    approvalAndPlatform();
    if (open('installer')) now('installer', { title: 'Choose the electrician', detail: 'Who did the installation?' });
    if (rebate.applies && !rebate.applied) now('rebate', { title: 'Apply for the rebate', detail: rebate.dueOn ? `By ${dateOnly(rebate.dueOn)}` : '' }, due(rebate.dueOn));
    if (rebate.applies && rebate.applied && !rebate.received) {
      const late = over(waits.rebate);
      if (late) now('rebate', { title: 'Ask where the rebate is', detail: `It was expected by ${dateOnly(late.by)}` }, true);
      else waiting('rebate', { title: 'The rebate', detail: waits.rebate ? `Expected by ${dateOnly(waits.rebate.by)}` : '' });
    }
    if (!balance.certificateOnFile) now('certificate', { title: 'File the certificate of compliance', detail: 'The salesperson is told, to pass it on to the customer.' });
    if (stage === 'INSTALLED') {
      if (balance.paidSaid) now('balance', { title: 'Check whether the balance has arrived', detail: 'The salesperson says the customer has paid.' }, true);
      else if (balance.nothingDue) now('balance', { title: 'Close the job', detail: 'Nothing is left to pay.' });
      else if (balance.withSales) waiting('balance', { title: 'The balance', detail: 'With the salesperson, to collect it from the customer' });
      else waiting('balance', { title: 'The balance', detail: balance.dueOn ? `The customer was asked to pay by ${dateOnly(balance.dueOn)}` : 'The customer was asked to pay' });
    }
  }
  const rank = { URGENT: 0, NOW: 1, WAITING: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state]);

  /** The approval and the certificates' platform stand on their own, before the installation and after it. */
  function approvalAndPlatform(): void {
    if (job.caStatus === 'APPLIED') {
      const late = over(waits.approval);
      if (late) now('ca', { title: 'Ask where the connection approval is', detail: `Applied for on ${dateOnly(late.since)}, expected by ${dateOnly(late.by)}` }, true);
      else waiting('ca', { title: 'The connection approval', detail: waits.approval ? `Expected by ${dateOnly(waits.approval.by)}` : record('ca') });
    } else if (open('ca')) now('ca', { title: 'Apply for the connection approval', detail: record('ca') });
    if (open('stc')) now('stc', { title: 'Assign the job for the certificates', detail: 'On Formbay, GreenDeal or Bridge Select.' });
  }
}

/**
 * A job seen as the lines that run side by side on it: the goods, the approval, the platform for
 * the certificates, the delivery and the installation; then, once it is installed, the rebate, the
 * certificate of compliance and the balance. They stand in the order the list of things to do asks
 * for them, so that the first line with something to do is the first thing the workbench names.
 */
export const JOB_TRACK_KEYS = ['goods', 'ca', 'stc', 'delivery', 'install', 'rebate', 'certificate', 'balance'] as const;
export type JobTrackKey = (typeof JOB_TRACK_KEYS)[number];

/**
 * How a line stands, as a light: LATE and NOW are for operations to do, LATE first; WAITING is for
 * somebody else or for the goods; DONE is settled; LATER has nothing to do on it, because it is
 * not its turn yet or because the job does not have it.
 */
export type TrackLight = 'LATE' | 'NOW' | 'WAITING' | 'DONE' | 'LATER';

export interface JobTrack {
  key: JobTrackKey;
  light: TrackLight;
  /** What the list of things to do says about this line, what is urgent first. */
  todo: OpsTodo[];
}

/** The line each thing to do belongs to. An e-mail that did not go out is about the customer, not about a line. */
export const TRACK_OF_TODO: Record<OpsTodoKey, JobTrackKey | null> = {
  notice: null,
  list: 'goods',
  purchase: 'goods',
  ca: 'ca',
  stc: 'stc',
  delivery: 'delivery',
  installer: 'install',
  installDate: 'install',
  confirmDate: 'install',
  chaseDate: 'install',
  tellDates: 'install',
  jobDone: 'install',
  certificate: 'certificate',
  rebate: 'rebate',
  balance: 'balance',
};

export interface JobTrackFacts {
  stage: OpsTodoFacts['stage'];
  /** What is arranged for the job, each with whether it is settled. */
  items: readonly OpsItem[];
  /** What there is to do and what is waited for, as the list of things to do has it. */
  todo: readonly OpsTodo[];
  rebate: { applies: boolean; received: boolean };
  certificateOnFile: boolean;
}

/**
 * The lines of a job, each with its light. Nothing is decided here that the list of things to do
 * has not decided: a line with something on that list shows the most pressing of it, and one
 * without is either settled or not on yet.
 */
export function jobTracks(facts: JobTrackFacts): JobTrack[] {
  const { stage, items, rebate } = facts;
  const done = (key: OpsItemKey): boolean => !!items.find((i) => i.key === key)?.done;
  const installed = stage !== 'IN_PROGRESS';
  const settled: Record<JobTrackKey, boolean> = {
    goods: done('purchase'),
    ca: done('ca'),
    stc: done('stc'),
    delivery: done('delivery'),
    // Before the day: booked, with somebody to do it, and the customer has agreed.
    install: installed || (done('installer') && done('installDate')),
    certificate: installed && facts.certificateOnFile,
    rebate: installed && rebate.applies && rebate.received,
    balance: stage === 'COMPLETED',
  };
  const lightOf = { URGENT: 'LATE', NOW: 'NOW', WAITING: 'WAITING' } as const;
  return JOB_TRACK_KEYS.map((key) => {
    // The list comes with what is urgent first, so the first entry of a line is its most pressing.
    const todo = facts.todo.filter((i) => TRACK_OF_TODO[i.key] === key);
    return { key, light: todo[0] ? lightOf[todo[0].state] : settled[key] ? 'DONE' : 'LATER', todo };
  });
}

/** The automatic e-mails to the customer, in the order they go out. */
export const NOTICE_KINDS = ['WELCOME', 'SCHEDULE', 'JOB_DONE', 'INVOICE'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export const NOTICE_KIND_LABEL: Record<NoticeKind, string> = {
  WELCOME: 'Welcome',
  SCHEDULE: 'Installation and delivery dates',
  JOB_DONE: 'Thank you and balance',
  INVOICE: 'Invoice',
};

// ---------------------------------------------------------------------------
// Working days
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/** Saturday or Sunday, for a date written as midnight UTC. Public holidays are not known here and count as working days. */
function isWeekend(day: Date): boolean {
  const weekday = day.getUTCDay();
  return weekday === 0 || weekday === 6;
}

/** Whether the business works on this day. A date without a time, as all of these take. */
export const isWorkingDay = (day: Date): boolean => !isWeekend(day);

/**
 * The day that lies a number of working days after another. Both are dates without a time,
 * written as midnight UTC. Saturdays and Sundays are skipped; public holidays are not.
 */
export function addWorkingDays(day: Date, workingDays: number): Date {
  let out = new Date(day.getTime());
  for (let left = Math.max(0, Math.floor(workingDays)); left > 0; ) {
    out = new Date(out.getTime() + DAY_MS);
    if (!isWeekend(out)) left--;
  }
  return out;
}

/** A wait that began on a day and may take so many working days. Null for a wait that has not begun. */
export function waitFrom(since: Date | null | undefined, workingDays: number): Wait | null {
  return since ? { since, by: addWorkingDays(since, workingDays) } : null;
}

/** How many working days lie after the first day, up to and including the second. Zero when the second is not later. */
export function workingDaysBetween(from: Date, to: Date): number {
  let count = 0;
  for (let day = new Date(from.getTime() + DAY_MS); day.getTime() <= to.getTime(); day = new Date(day.getTime() + DAY_MS)) {
    if (!isWeekend(day)) count++;
  }
  return count;
}
