// Customers and their requests: how the list of customers is divided, and what becomes of a
// customer getting in touch. Pure functions, safe for browser code.
import { can, hasRole, type Principal } from './permissions';
import { isWithOperations, type OrderStage, type SideState } from './stages';

// ---------------------------------------------------------------------------
// The list of customers
// ---------------------------------------------------------------------------

export const CUSTOMER_VIEWS = ['jobs', 'underway', 'done', 'sales', 'all'] as const;
export type CustomerView = (typeof CUSTOMER_VIEWS)[number];

export const CUSTOMER_VIEW_LABEL: Record<CustomerView, string> = {
  jobs: 'Done and under way',
  underway: 'Under way|customers',
  done: 'Done|customers',
  sales: 'Still with sales|customers',
  all: 'Everyone|customers',
};

/** Where an order stands for the list of customers: a job under way, a job done, or still being sold. Null for one that came to nothing. */
export function customerOrderGroup(o: { stage: OrderStage; sideState: SideState }): 'underway' | 'done' | 'sales' | null {
  if (o.sideState === 'LOST' || o.sideState === 'CANCELLED') return null;
  if (o.stage === 'COMPLETED') return 'done';
  return o.stage === 'PUSHED' || isWithOperations(o.stage) ? 'underway' : 'sales';
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** The team a request is with. The same three lines a telephone call can come in on. */
export const REQUEST_LINES = ['SUPPORT', 'OPERATIONS', 'SALES'] as const;
export type RequestLine = (typeof REQUEST_LINES)[number];

export const REQUEST_LINE_LABEL: Record<RequestLine, string> = {
  SUPPORT: 'After-sales',
  OPERATIONS: 'Operations',
  SALES: 'Sales',
};

export const REQUEST_CHANNELS = ['PHONE', 'EMAIL', 'WEBSITE', 'PAGE', 'OTHER'] as const;
export type RequestChannel = (typeof REQUEST_CHANNELS)[number];
/** Those somebody takes down by hand. What a customer writes on their own page comes in by itself. */
export const TAKEN_DOWN_CHANNELS = REQUEST_CHANNELS.filter((c) => c !== 'PAGE');

export const REQUEST_CHANNEL_LABEL: Record<RequestChannel, string> = {
  PHONE: 'By telephone',
  EMAIL: 'By e-mail',
  WEBSITE: 'On the website',
  PAGE: 'On their own page',
  OTHER: 'Another way',
};

export const REQUEST_STATES = ['OPEN', 'WAITING', 'CLOSED'] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

export const REQUEST_STATE_LABEL: Record<RequestState, string> = {
  OPEN: 'To do',
  WAITING: 'Waiting for the customer',
  CLOSED: 'Closed',
};

/** The lists requests are shown in. */
export const REQUEST_LISTS = ['todo', 'passed', 'waiting', 'closed'] as const;
export type RequestList = (typeof REQUEST_LISTS)[number];

export const REQUEST_LIST_LABEL: Record<RequestList, string> = {
  todo: 'To do',
  passed: 'With colleagues',
  waiting: 'Waiting for the customer',
  closed: 'Closed',
};

/**
 * What a message does to the state of the request it belongs to. Mail is read in some time after
 * it was written and not always in order, so only what is newer than whatever the state comes
 * from counts. Hearing from the customer makes it something to do, also when it was closed; what
 * we write leaves the next step to them, and does not open a closed request again.
 */
export function stateAfterMessage(r: { state: RequestState; stateAt: Date }, m: { direction: 'IN' | 'OUT'; at: Date }): { state: RequestState; stateAt: Date } {
  if (m.at.getTime() <= r.stateAt.getTime()) return { state: r.state, stateAt: r.stateAt };
  if (m.direction === 'IN') return { state: 'OPEN', stateAt: m.at };
  return r.state === 'CLOSED' ? { state: r.state, stateAt: r.stateAt } : { state: 'WAITING', stateAt: m.at };
}

export interface RequestFacts {
  line: RequestLine;
  /** The salesperson it was passed on to. */
  assigneeId: string | null;
  /** Who entered it. Null for one that mail opened. */
  createdById: string | null;
  /** The order it is about has been with operations. */
  orderPushed: boolean;
}

/**
 * Who works on a request: after-sales and the managers on every one; operations and the
 * salesperson while it is with them.
 */
export function handlesRequest(u: Principal, r: Pick<RequestFacts, 'line' | 'assigneeId'>): boolean {
  if (can(u, 'support.work')) return true;
  if (r.line === 'OPERATIONS') return hasRole(u, 'OPS');
  return r.line === 'SALES' && hasRole(u, 'SALES') && r.assigneeId === u.id;
}

/** Who reads a request: whoever works on it, operations when it is about an order they have or had, and whoever entered it. */
export function seesRequest(u: Principal, r: RequestFacts): boolean {
  if (handlesRequest(u, r)) return true;
  if (!can(u, 'customers.view')) return false;
  return (hasRole(u, 'OPS') && r.orderPushed) || r.createdById === u.id;
}
