// What somebody has in hand, order by order: what is theirs to do on it now, or whom they wait
// for. A row of the workbench is one order. The salesperson's side is worked out here, from the
// status of the order, its next task and how long nothing has been done. Operations' side comes
// from the job's own list of things to do (opsTodo), so that the workbench and the job's page
// never say different things. Pure functions, safe for browser code.

import type { OpsTodo } from './operations';
import { ORDER_STATUSES, type OrderStatus, type OrderStatusKey } from './status';

/** One thing to do on an order. */
export interface WorkAction {
  /** What it is about: the page turns it into the place on the order where it is done. */
  key: string;
  /** To be done before the others. */
  urgent: boolean;
  title: string;
  /** A few words more: by when, or why. */
  detail: string;
  /** The title is somebody's own words, a task they wrote: it is shown as written. */
  written?: boolean;
}

export const SALES_WORK_KEYS = ['returned', 'answer', 'open', 'task', 'push', 'balance', 'design', 'followUp'] as const;
export type SalesWorkKey = (typeof SALES_WORK_KEYS)[number];

/** A task on an order, with its day where the business is. */
export interface PlannedTask {
  title: string;
  /** MANUAL: somebody wrote it. Anything else: the CRM raised it. */
  kind: string;
  dueOn: Date;
}

/** How long nothing has been done on an order, and how far the reminders about it have gone. */
export interface Idle {
  /** Whole days since anybody did anything on the order. */
  days: number;
  /** 0: no reminder is due. 1: the salesperson is reminded. 2: the manager too. 3: the order is about to go back to the pool. */
  tier: 0 | 1 | 2 | 3;
}

export interface SalesWorkFacts {
  status: OrderStatus;
  /** The open tasks on the order, the earliest first. */
  tasks: readonly PlannedTask[];
  /** Today where the business is, as a date without a time. */
  today: Date;
  /** The customer has written, and this person has not looked yet. */
  heardFrom: boolean;
  /** Null where idle days are not counted: an order with operations, on hold, or closed. */
  idle: Idle | null;
}

const dateOnly = (d: Date): string => new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);

/**
 * The first open task of an order that says something the workbench does not say by itself. The
 * CRM raises a task when operations send an order back, when a balance passes to sales and when
 * nothing has been done for long: the status and the idle days say the same, and once is enough.
 */
export function plannedTask(status: OrderStatus, tasks: readonly PlannedTask[], idle: Idle | null): PlannedTask | null {
  const saidAlready = (kind: string) => (kind === 'RETURNED' && status.key === 'RETURNED') || (kind === 'BALANCE' && status.key === 'BALANCE_WITH_SALES') || (kind === 'IDLE' && !!idle && idle.tier >= 1);
  return tasks.find((task) => !saidAlready(task.kind)) ?? null;
}

/**
 * What a salesperson has to do on one of their orders now, what is urgent first. Nothing: the
 * order waits, and its status says for whom.
 *
 * The rule: an order is theirs to work on while the next move is theirs and nothing is planned
 * for a later day. A task that has come due, a letter from the customer and an order nothing has
 * been done on for long are theirs to do whoever has the next move. Planning the next step for a
 * later day is how an order leaves the list until that day.
 */
export function salesWork(f: SalesWorkFacts): WorkAction[] {
  const { status, today, idle } = f;
  const out: WorkAction[] = [];
  const add = (key: SalesWorkKey, words: { title: string; detail?: string }, urgent = false) => out.push({ key, urgent, title: words.title, detail: words.detail ?? '' });
  if (status.key === 'LOST' || status.key === 'CANCELLED' || status.key === 'COMPLETED') return out;

  const task = plannedTask(status, f.tasks, idle);
  // Nothing done for as long as the reminders allow: said on whatever there is to do, and pressing once the manager has been told.
  const lain = idle && idle.tier >= 1 ? { detail: `Nothing done for ${idle.days} days`, urgent: idle.tier >= 2 } : null;

  if (status.key === 'RETURNED') add('returned', { title: 'Sort out what operations sent back', detail: 'Then push the order again.' }, true);
  if (f.heardFrom) add('answer', { title: 'Read what the customer wrote' });
  if (task && today >= task.dueOn) {
    const overdue = today > task.dueOn;
    out.push({ key: 'task', urgent: overdue, title: task.title, detail: overdue ? `Was due ${dateOnly(task.dueOn)}` : 'Due today', ...(task.kind === 'MANUAL' ? { written: true } : {}) });
  }
  switch (status.key) {
    case 'NEW_LEAD':
      add('open', { title: 'Open the job', detail: lain?.detail ?? 'A new lead: nobody has worked on it yet.' }, lain?.urgent);
      break;
    case 'TO_HAND_OVER':
      add('push', { title: 'Complete the handover and push the order to operations', detail: lain?.detail ?? 'The deposit is on record.' }, lain?.urgent);
      break;
    case 'BALANCE_WITH_SALES':
      add('balance', { title: 'Collect the balance from the customer', detail: status.detail }, status.late);
      break;
    case 'FOLLOW_UP':
    case 'DESIGN': {
      const words = status.key === 'DESIGN' ? { key: 'design' as const, title: 'Finish the design and send the proposal' } : { key: 'followUp' as const, title: 'Follow up with the customer' };
      if (lain) add(words.key, { title: words.title, detail: lain.detail }, lain.urgent);
      // The next move is theirs, and no day is set for it.
      else if (!task) add(words.key, { title: words.title, detail: 'No next step is planned.' });
      break;
    }
    case 'PROPOSAL_SENT':
      // The customer has the proposal. Their silence is waited for, but not for ever.
      if (lain) add('followUp', { title: 'Follow up with the customer', detail: lain.detail }, lain.urgent);
      break;
  }
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

/** What operations has to do for a job now, as the workbench says it: the job's own list, without what is waited for. */
export function opsWork(todo: readonly OpsTodo[], heardFrom: boolean): { actions: WorkAction[]; waitingFor: string[] } {
  const actions: WorkAction[] = todo.filter((i) => i.state !== 'WAITING').map((i) => ({ key: i.key, urgent: i.state === 'URGENT', title: i.title, detail: i.detail }));
  // A letter from the customer comes after what is urgent and before the rest.
  if (heardFrom) actions.splice(actions.filter((a) => a.urgent).length, 0, { key: 'answer', urgent: false, title: 'Read what the customer wrote', detail: '' });
  return { actions, waitingFor: todo.filter((i) => i.state === 'WAITING').map((i) => i.title) };
}

/** One order on a workbench. */
export interface WorkRow {
  orderId: string;
  orderNo: string;
  customer: string;
  /** Suburb and state: enough to tell two jobs apart. */
  place: string;
  salesperson: string | null;
  status: OrderStatus;
  /** What is this side's to do on the order now, the first thing first. Empty: this side waits. */
  actions: WorkAction[];
  /** What is waited for, besides what the status says. */
  waitingFor: string[];
  /** The customer has written, and this person has not looked yet. */
  heardFrom: boolean;
  /** The next task that is planned for a later day, for an order that waits. */
  next: PlannedTask | null;
  /** Since when the order has been where it is: for the order of a list, the one that has waited longest first. */
  since: Date;
}

export interface Workbench {
  /** Orders with something for this side to do, what is urgent first. */
  todo: WorkRow[];
  /** Orders this side follows while somebody else has the next move. */
  waiting: WorkRow[];
  /** How many orders stand at each status, in the order of the line. Statuses without any are left out. */
  counts: { key: OrderStatusKey; label: string; count: number; late: number }[];
}

const statusRank = (row: WorkRow): number => ORDER_STATUSES.indexOf(row.status.key);

/**
 * Sorts rows into a workbench. To do: what is urgent first, then by how far along the line the
 * order is, the earliest step first, then the one that has waited longest. Waiting: what is late
 * first, then along the line.
 */
export function workbenchOf(rows: readonly WorkRow[]): Workbench {
  const byLine = (a: WorkRow, b: WorkRow) => statusRank(a) - statusRank(b) || a.since.getTime() - b.since.getTime() || a.orderNo.localeCompare(b.orderNo);
  const urgent = (row: WorkRow) => Number(row.actions.some((a) => a.urgent));
  const todo = rows.filter((r) => r.actions.length > 0).sort((a, b) => urgent(b) - urgent(a) || byLine(a, b));
  const waiting = rows.filter((r) => r.actions.length === 0).sort((a, b) => Number(b.status.late) - Number(a.status.late) || byLine(a, b));
  const counts = ORDER_STATUSES.map((key) => {
    const at = rows.filter((r) => r.status.key === key);
    return { key, label: at[0]?.status.label ?? '', count: at.length, late: at.filter((r) => r.status.late).length };
  }).filter((c) => c.count > 0);
  return { todo, waiting, counts };
}
