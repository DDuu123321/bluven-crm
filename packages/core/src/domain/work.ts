// What somebody has in hand, order by order: what is theirs to do on it now, or whom they wait
// for. A row of the workbench is one order. The salesperson's side is worked out here, from the
// status of the order, its next task and how long nothing has been done. Operations' side comes
// from the job's own list of things to do (opsTodo), so that the workbench and the job's page
// never say different things. Finance's side is worked out here as well, from the money of an
// order: its balance, its refund, its invoice and what its installation cost. What customers
// ask after the sale is not an order: those requests are rows of their own.
// The same rows can be laid out as a board, one column for each milestone of the line.
// Pure functions, safe for browser code.

import type { OpsTodo } from './operations';
import { MILESTONES, MILESTONE_LABEL, ORDER_STATUSES, type Milestone, type OrderStatus, type OrderStatusKey } from './status';
import type { RequestLine, RequestState } from './support';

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

export const FINANCE_WORK_KEYS = ['refund', 'balance', 'invoice', 'cost'] as const;
export type FinanceWorkKey = (typeof FINANCE_WORK_KEYS)[number];

/** The kinds of finance's work, as the numbers above its lists name them. */
export const FINANCE_WORK_LABEL: Record<FinanceWorkKey, string> = {
  refund: 'Refunds',
  balance: 'Balances',
  invoice: 'Invoices',
  cost: 'Costs',
};

export interface FinanceWorkFacts {
  status: OrderStatus;
  /** The order is cancelled and its deposit is still to be paid back: the day it was cancelled. Null: nothing is to be paid back. */
  refundSince: Date | null;
  /** The salesperson says the customer has paid the balance: the account is to be looked at. */
  paidSaid: boolean;
  /** The job is done and nothing is left to pay: it only has to be closed. */
  nothingDue: boolean;
  /** An invoice that is made did not reach the customer: why. Null: none is held up. */
  invoiceNotDelivered: string | null;
  /** The job is done, has no invoice, and the CRM does not make one by itself: why. Null: none is to be made by hand. */
  invoiceToMake: string | null;
  /** The job is done and nobody has entered what the installation cost. */
  installationCostMissing: boolean;
}

/**
 * What finance has to do on an order now, what is pressing first. Nothing: finance waits for the
 * money, and the status says from whom. A balance that is said to be paid is looked for at once,
 * and so is a deposit that is owed back; an invoice and a cost wait for nobody, and are done when
 * there is time.
 */
export function financeWork(f: FinanceWorkFacts): WorkAction[] {
  const out: WorkAction[] = [];
  const add = (key: FinanceWorkKey, words: { title: string; detail?: string }, urgent = false) => out.push({ key, urgent, title: words.title, detail: words.detail ?? '' });
  if (f.refundSince) add('refund', { title: 'Pay the deposit back', detail: `Cancelled on ${dateOnly(f.refundSince)}` }, true);
  if (f.status.key === 'BALANCE_TO_CHECK') {
    if (f.paidSaid) add('balance', { title: 'Check whether the balance has arrived', detail: 'The salesperson says the customer has paid.' }, true);
    else if (f.nothingDue) add('balance', { title: 'Close the job', detail: 'Nothing is left to pay.' });
  }
  if (f.invoiceNotDelivered) add('invoice', { title: 'Get the invoice to the customer', detail: f.invoiceNotDelivered }, true);
  if (f.invoiceToMake) add('invoice', { title: 'Make the invoice', detail: f.invoiceToMake });
  if (f.installationCostMissing) add('cost', { title: 'Enter what the installation cost', detail: 'The job is done.' });
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

/** What a customer asked after the sale, as a row of a workbench. */
export interface RequestWork {
  id: string;
  requestNo: string;
  subject: string;
  /** Who got in touch. */
  who: string;
  orderNo: string | null;
  /** The team it is with. */
  line: RequestLine;
  state: RequestState;
  /** The salesperson it was passed on to. */
  assignee: string | null;
}

/** The requests on one side of the business: the ones that wait for it, and the ones it follows. */
export interface RequestLists {
  /** Waiting for this side, the customer who has waited longest first. */
  todo: RequestWork[];
  /** With colleagues, or waiting for the customer to answer. */
  waiting: RequestWork[];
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
  /** What customers asked after the sale, as far as it is this side's. */
  requests: RequestLists;
}

const statusRank = (row: WorkRow): number => ORDER_STATUSES.indexOf(row.status.key);

/**
 * Sorts rows into a workbench. To do: what is urgent first, then by how far along the line the
 * order is, the earliest step first, then the one that has waited longest. Waiting: what is late
 * first, then along the line.
 */
export function workbenchOf(rows: readonly WorkRow[], requests: RequestLists = { todo: [], waiting: [] }): Workbench {
  const byLine = (a: WorkRow, b: WorkRow) => statusRank(a) - statusRank(b) || a.since.getTime() - b.since.getTime() || a.orderNo.localeCompare(b.orderNo);
  const urgent = (row: WorkRow) => Number(row.actions.some((a) => a.urgent));
  const todo = rows.filter((r) => r.actions.length > 0).sort((a, b) => urgent(b) - urgent(a) || byLine(a, b));
  const waiting = rows.filter((r) => r.actions.length === 0).sort((a, b) => Number(b.status.late) - Number(a.status.late) || byLine(a, b));
  const counts = ORDER_STATUSES.map((key) => {
    const at = rows.filter((r) => r.status.key === key);
    return { key, label: at[0]?.status.label ?? '', count: at.length, late: at.filter((r) => r.status.late).length };
  }).filter((c) => c.count > 0);
  return { todo, waiting, counts, requests };
}

/** One column of a board: the orders that work towards one milestone. */
export interface BoardColumn {
  /** Null: the orders that are off the line, such as the ones put on hold. */
  milestone: Milestone | null;
  label: string;
  /** How many orders stand in the column, and how many of them have something for this side to do. */
  count: number;
  todo: number;
  /** How many of them are past a day that was set. */
  late: number;
  /** The orders by status, in the order of the line. What is to do comes before what waits. */
  groups: { key: OrderStatusKey; label: string; rows: WorkRow[] }[];
}

/**
 * The orders of a workbench laid out as a board. A column is a milestone of the line, and holds
 * the orders that work towards it: the same point that is lit on the line at the top of an order.
 * Within a column the orders stand by status. The columns named in `always` are there also when
 * they are empty, so that the board keeps its shape from day to day; any other milestone gets a
 * column once an order works towards it. Orders off the line come last, in a column of their own.
 */
export function boardOf(bench: Pick<Workbench, 'todo' | 'waiting'>, always: readonly Milestone[]): BoardColumn[] {
  const rows = [...bench.todo, ...bench.waiting];
  const column = (milestone: Milestone | null, label: string): BoardColumn => {
    const here = rows.filter((r) => r.status.leadsTo === milestone);
    const groups = ORDER_STATUSES.map((key) => ({ key, rows: here.filter((r) => r.status.key === key) }))
      .filter((g) => g.rows.length > 0)
      .map((g) => ({ key: g.key, label: g.rows[0]!.status.label, rows: g.rows }));
    return { milestone, label, count: here.length, todo: here.filter((r) => r.actions.length > 0).length, late: here.filter((r) => r.status.late).length, groups };
  };
  const onLine = MILESTONES.map((m) => column(m, MILESTONE_LABEL[m])).filter((c) => c.count > 0 || always.includes(c.milestone!));
  const off = column(null, 'Other');
  return off.count > 0 ? [...onLine, off] : onLine;
}

/** Some of the orders of a workbench, counted: one of the numbers above its lists. */
export interface WorkCount {
  key: string;
  label: string;
  /** How many orders there are, and how many of them have something for this side to do. */
  count: number;
  todo: number;
  /** How many of them are past a day that was set. */
  late: number;
}

/**
 * The kinds of finance's work an order is counted under: every kind there is something to do
 * of, and the balance for as long as it is out, also while finance only waits for it.
 */
export function financeKindsOf(row: Pick<WorkRow, 'actions' | 'status'>): FinanceWorkKey[] {
  return FINANCE_WORK_KEYS.filter((key) => row.actions.some((a) => a.key === key) || (key === 'balance' && row.status.leadsTo === 'BALANCE'));
}

/**
 * Finance's orders counted by the kind of work, always the four kinds in the same order. What
 * finance works on is not at a point of the line, so its numbers are not the milestones: they
 * are the refunds, the balances, the invoices and the costs. An order with two kinds of work is
 * counted under both. Only a balance has a day it can be past.
 */
export function financeCounts(bench: Pick<Workbench, 'todo' | 'waiting'>): WorkCount[] {
  const rows = [...bench.todo, ...bench.waiting];
  return FINANCE_WORK_KEYS.map((key) => {
    const here = rows.filter((r) => financeKindsOf(r).includes(key));
    return { key, label: FINANCE_WORK_LABEL[key], count: here.length, todo: here.filter((r) => r.actions.some((a) => a.key === key)).length, late: key === 'balance' ? here.filter((r) => r.status.late).length : 0 };
  });
}

/**
 * Finance's two lists narrowed to one kind of work. To do is what is to do of that kind, and the
 * row says that thing first. An order that is only counted under the kind waits: a job whose
 * balance is out while its invoice is still to be made waits as far as the balance goes.
 */
export function financeListsOf(bench: Pick<Workbench, 'todo' | 'waiting'>, kind: FinanceWorkKey): Pick<Workbench, 'todo' | 'waiting'> {
  const rows = [...bench.todo, ...bench.waiting].filter((r) => financeKindsOf(r).includes(kind));
  const ofKind = (r: WorkRow) => r.actions.some((a) => a.key === kind);
  return {
    todo: rows.filter(ofKind).map((r) => ({ ...r, actions: [...r.actions.filter((a) => a.key === kind), ...r.actions.filter((a) => a.key !== kind)] })),
    waiting: rows.filter((r) => !ofKind(r)).sort((a, b) => Number(b.status.late) - Number(a.status.late)),
  };
}
