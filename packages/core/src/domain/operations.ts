// What operations keeps track of between accepting an order and closing the job, and the
// working-day arithmetic for the reminders after the installation. Pure functions, safe for
// browser code.
import { formalityOpen, pressingFormality, type FormalityFacts } from './formalities';
import { goodsPlace, supplyDetail, supplyState, type JobSupply } from './purchasing';
import { periodStart, rebateShiftWords, type RebateShift } from './rebate-period';
import { waitOver, type Wait } from './waits';
import { pressingVariation, type VariationFacts } from './variations';
import { wishWords, pressingVisit, type VisitFacts, type VisitWish } from './visits';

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
  DELIVERY: 'We bring it to the customer',
  PICKUP: 'The electrician picks it up',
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
  /** The day operations said that the equipment was delivered to the customer. Null: nobody has said so. */
  deliveredOn: Date | null;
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
 * How the equipment of a job gets to the customer. Goods at a warehouse are not delivered, and a
 * day that is set for the delivery is not the delivery itself.
 * - NOTHING: nothing has to be brought there.
 * - DELIVERED: it is there.
 * - PICKUP: the electrician fetches it, so nothing is delivered.
 * - PLANNED: it is to be delivered on a day.
 * - NO_DAY: it is to be delivered, and the day is not known.
 * - OPEN: nobody has arranged it.
 */
export const DELIVERY_STATES = ['NOTHING', 'DELIVERED', 'PICKUP', 'PLANNED', 'NO_DAY', 'OPEN'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export function deliveryState(job: Pick<OpsJobFacts, 'supply' | 'deliveryMode' | 'deliveryEta' | 'deliveredOn'>): DeliveryState {
  // A job that follows its list goes by where its goods are; one from before the list by what was said of it.
  const place = job.supply && job.supply.lines > 0 ? goodsPlace(job.supply) : null;
  if (place === 'NONE') return 'NOTHING';
  if (place === 'SITE' || (place === null && job.deliveredOn)) return 'DELIVERED';
  if (job.deliveryMode === 'PICKUP') return 'PICKUP';
  if (job.deliveryMode === 'DELIVERY') return job.deliveryEta ? 'PLANNED' : 'NO_DAY';
  return 'OPEN';
}

/** Nothing is left to do for the delivery: the goods are with the customer, or nobody has to bring them. */
export const deliveryDone = (state: DeliveryState): boolean => state === 'NOTHING' || state === 'DELIVERED' || state === 'PICKUP';

/** How the equipment gets there is settled, so the customer can be told: done, or on a day that is set. */
export const deliveryArranged = (state: DeliveryState): boolean => deliveryDone(state) || state === 'PLANNED';

/** The delivery in a few words. */
export function deliveryWords(state: DeliveryState, job: Pick<OpsJobFacts, 'deliveryMode' | 'deliveryEta' | 'deliveredOn'>): string {
  switch (state) {
    case 'NOTHING':
      return 'Nothing to deliver';
    case 'DELIVERED':
      // The electrician who fetched it has it with them until the day.
      if (job.deliveryMode === 'PICKUP' && job.deliveredOn) return `Picked up on ${dateOnly(job.deliveredOn)}`;
      return job.deliveredOn ? `Delivered on ${dateOnly(job.deliveredOn)}` : 'Delivered to the customer';
    case 'PICKUP':
      return DELIVERY_MODE_LABEL.PICKUP;
    case 'PLANNED':
      return `To be delivered on ${dateOnly(job.deliveryEta!)}`;
    case 'NO_DAY':
      return 'To be delivered, day not known yet';
    case 'OPEN':
      return 'Not arranged yet';
  }
}

/**
 * The things operations arranges for a job, each with whether it is settled. They are worked on
 * side by side: none of them waits for another.
 */
export function opsItems(job: OpsJobFacts): OpsItem[] {
  const ca = isOneOf(CA_STATUSES, job.caStatus) ? job.caStatus : 'TODO';
  const platform = isOneOf(STC_PLATFORMS, job.stcPlatform) ? job.stcPlatform : null;
  const delivery = deliveryState(job);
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
      // A day that is set is an intention. The delivery is settled once the goods are with the customer.
      key: 'delivery',
      label: 'Delivery',
      done: deliveryDone(delivery) || job.closed === 'DONE',
      detail: deliveryWords(delivery, job),
    },
    job.supply
      ? job.closed
        ? // What a closed job would still have to order is nothing anybody orders.
          { key: 'purchase', label: 'Goods', done: true, detail: job.closed === 'DONE' ? 'Settled when the job was marked done' : 'Released when the order was cancelled' }
        : {
            // Settled once everything the job needs is here, at a warehouse or with the customer: that is what the booking waits for.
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
  /** The day falls in a rebate period that brings in less than the price counts on, and nobody has said that it goes ahead. */
  rebateShift?: RebateShift | null;
  /** What the customer or the electrician said about the installation on their own page. Left out or null: nothing that is still open. */
  outside?: { wish: VisitWish | null; saidDone: { comeBack: boolean } | null } | null;
  /** The visits besides the installation itself: coming back for what it left open. */
  visits?: readonly VisitFacts[];
  /** What is to be settled with somebody outside besides what every job has. */
  formalities?: readonly FormalityFacts[];
  /** What the customer was asked to agree to since they accepted, and what came of it. */
  variations?: readonly VariationFacts[];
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

export const OPS_TODO_KEYS = ['notice', 'list', 'purchase', 'ca', 'stc', 'delivery', 'installer', 'installDate', 'confirmDate', 'chaseDate', 'tellDates', 'otherDay', 'rebatePeriod', 'jobDone', 'visit', 'formality', 'variation', 'rebate', 'certificate', 'balance'] as const;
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
 * electrician and the date until the goods are here, and the delivery to the customer as well. After the installation the certificate of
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
    // Once the day is over, saying that it is done is the first thing: it settles the delivery with it.
    const overSince = job.installDate && today > job.installDate ? job.installDate : null;
    const said = facts.outside?.saidDone ?? null;
    if (said) now('jobDone', { title: 'The electrician says the installation is finished', detail: said.comeBack ? 'They have to come back: book a return visit for that. Press “Installation done” at the top once you have checked it.' : 'Check it, then press “Installation done” at the top.' }, true);
    else if (overSince) now('jobDone', installed(overSince), true);
    const wish = facts.outside?.wish;
    if (wish && !said) now('otherDay', { title: wish.by === 'CUSTOMER' ? 'The customer asks for another day' : 'The electrician asks for another day', detail: wishWords(wish) }, true);
    if (supply === 'UNLISTED') now('list', { title: 'List what the job needs', detail: 'Everything on the quote: goods, work and fees.' });
    if (supply === 'TO_CHECK') now('list', { title: 'Check the list against the quote', detail: 'Until then nothing can be ordered and nobody booked.' });
    if (supply === 'TO_ORDER' || (!job.supply && open('purchase'))) now('purchase', { title: job.supply ? 'Order the goods or bring them over' : 'Order the goods', detail: record('purchase') });
    if (supply === 'ORDERED') {
      const undated = over(waits.goodsDay);
      if (waits.goodsExpectedOn && today > waits.goodsExpectedOn) now('purchase', { title: 'Ask the supplier where the goods are', detail: `Expected ${dateOnly(waits.goodsExpectedOn)}. Enter the new day on the purchase order.` }, true);
      else if (undated) now('purchase', { title: 'Ask the supplier when the goods come', detail: `Ordered on ${dateOnly(undated.since)}, and the supplier has named no day. Enter it on the purchase order.` }, true);
      else waiting('purchase', { title: 'The goods', detail: record('purchase') });
    }
    approvalAndPlatform();
    // While the goods are still to come there is nothing to bring to the customer.
    if (supply === null || supply === 'ARRIVED') delivery();
    if (supply === null || supply === 'ARRIVED') {
      if (open('installer')) now('installer', { title: 'Choose the electrician' });
      if (!job.installDate) now('installDate', { title: 'Book the installation date' });
    } else if (open('installer') || !job.installDate) waiting('installer', { title: 'The electrician and the date', detail: 'Booked once the goods are here' });
    // Somebody who asks for another day has answered: the day is moved, or said to stay, before anybody is asked again.
    if (job.installDate && today <= job.installDate && !wish) {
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
      else if (deliveryArranged(deliveryState(job)) && facts.datesEmail === 'DELIVERY_MOVED') now('tellDates', { title: 'Tell the customer the delivery has changed', detail: 'The dates e-mail they were sent says otherwise.' });
    }
    // While the day can still be moved: the rebate gets smaller with it. Once the later period has begun, no other day brings it back.
    if (facts.rebateShift && job.installDate && today <= job.installDate) {
      const choice = today < periodStart(facts.rebateShift.to) ? 'Move the day, or say that it goes ahead.' : 'Settle the price with the customer as a change, or say that it goes ahead.';
      now('rebatePeriod', { title: 'Look at the rebate: the day falls in another period', detail: `${rebateShiftWords(facts.rebateShift)} ${choice}` });
    }
    // On the day itself the job is being done.
    if (job.installDate && !overSince && !said && due(job.installDate)) now('jobDone', installed(job.installDate));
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
  const visit = pressingVisit(facts.visits ?? [], today);
  if (visit) add(visit.state, 'visit', visit);
  const formality = pressingFormality(facts.formalities ?? [], { installed: stage !== 'IN_PROGRESS', today });
  if (formality) add(formality.state, 'formality', formality);
  const variation = pressingVariation(facts.variations ?? [], today);
  if (variation) add(variation.state, 'variation', variation);
  const rank = { URGENT: 0, NOW: 1, WAITING: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state]);

  function installed(day: Date): Words {
    return { title: 'Mark the installation as done', detail: `Booked for ${dateOnly(day)}. Press “Installation done” at the top once it is finished.` };
  }

  /** The goods are at a warehouse: they are brought to the customer, on a day, and somebody says that they are there. */
  function delivery(): void {
    const state = deliveryState(job);
    if (deliveryDone(state)) return;
    if (state !== 'PLANNED') return void now('delivery', { title: state === 'OPEN' ? 'Arrange the delivery to the customer' : 'Set the day of the delivery', detail: job.supply ? supplyDetail(job.supply) : '' });
    const day = job.deliveryEta!;
    if (today < day) waiting('delivery', { title: 'The delivery to the customer', detail: `On ${dateOnly(day)}` });
    else now('delivery', { title: 'Say that the equipment was delivered', detail: today > day ? `It was to be there on ${dateOnly(day)}. Mark it as delivered, or enter the new day.` : 'It is to be there today.' }, today > day);
  }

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
 * the certificates, the delivery and the installation; then, once it is installed, the visits to
 * come back for something, what else is to be settled outside, the rebate, the certificate of
 * compliance and the balance. They stand in the order the list of things to do asks for them, so
 * that the first line with something to do is the first thing the workbench names.
 */
export const JOB_TRACK_KEYS = ['goods', 'ca', 'stc', 'delivery', 'install', 'visits', 'formalities', 'rebate', 'certificate', 'balance'] as const;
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
  otherDay: 'install',
  rebatePeriod: 'install',
  jobDone: 'install',
  visit: 'visits',
  formality: 'formalities',
  variation: 'goods',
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
  /** The visits besides the installation itself. Left out: there are none. */
  visits?: readonly Pick<VisitFacts, 'state'>[];
  /** What else is to be settled outside. Left out: nothing. */
  formalities?: readonly Pick<FormalityFacts, 'state'>[];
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
    visits: (facts.visits ?? []).some((v) => v.state === 'DONE') && !(facts.visits ?? []).some((v) => v.state === 'BOOKED'),
    formalities: (facts.formalities ?? []).length > 0 && !(facts.formalities ?? []).some(formalityOpen),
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
