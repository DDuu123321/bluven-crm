// Roles and access rules. Pure functions, safe for browser code.
import { isSalesEditableStage, type OrderStage, type SideState } from './stages';

export const ROLES = ['SALES', 'MANAGER', 'FINANCE', 'OPS', 'SUPPORT', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  SALES: 'Sales',
  MANAGER: 'Manager',
  FINANCE: 'Finance',
  OPS: 'Operations',
  SUPPORT: 'After-sales',
  ADMIN: 'Admin',
};

export interface Principal {
  id: string;
  roles: readonly Role[];
}

export function hasRole(u: Principal, role: Role): boolean {
  return u.roles.includes(role);
}

/** Managers and admins see and manage every order. */
export function isManager(u: Principal): boolean {
  return hasRole(u, 'MANAGER') || hasRole(u, 'ADMIN');
}

export function isAdmin(u: Principal): boolean {
  return hasRole(u, 'ADMIN');
}

/**
 * Whether the workbench has a side for this person: the page they start from, with what is
 * theirs to do. Every kind of work has one, so this is whoever has a role at all.
 */
export function hasWorkbench(u: Principal): boolean {
  return hasRole(u, 'SALES') || isManager(u) || hasRole(u, 'OPS') || hasRole(u, 'FINANCE') || hasRole(u, 'SUPPORT');
}

export type Capability =
  | 'orders.work' // has a pipeline of their own or manages one
  | 'orders.create'
  | 'orders.assign'
  | 'leads.claim' // takes a lead nobody has yet for themselves
  | 'leads.import'
  | 'dashboard.view'
  | 'audit.view'
  | 'config.manage' // checklist, lost reasons
  | 'finance.deposits'
  | 'finance.costs' // enters what a job costs beyond its goods
  | 'finance.invoices' // makes, sends and voids the invoices
  | 'finance.numbers' // gives an order another number, and says with which number a state goes on
  | 'ops.handoffs'
  | 'customers.view' // the list of customers, as far as their orders are the person's to see
  | 'support.work' // after-sales: every request that comes in, and the customers behind them
  | 'mail.connect' // writes to customers: sales, managers, operations for the orders they have, and after-sales
  | 'admin.users'
  | 'admin.leadSources'
  | 'admin.settings'
  | 'admin.pylon';

export function can(u: Principal, capability: Capability): boolean {
  switch (capability) {
    case 'orders.work':
    case 'orders.create':
      return hasRole(u, 'SALES') || isManager(u);
    case 'leads.claim':
      return hasRole(u, 'SALES');
    case 'orders.assign':
    case 'leads.import':
    case 'dashboard.view':
    case 'audit.view':
    case 'config.manage':
      return isManager(u);
    case 'finance.deposits':
    case 'finance.costs':
    case 'finance.invoices':
    case 'finance.numbers':
      return hasRole(u, 'FINANCE');
    case 'ops.handoffs':
      return hasRole(u, 'OPS');
    case 'support.work':
      return hasRole(u, 'SUPPORT') || isManager(u);
    case 'customers.view':
    case 'mail.connect':
      return hasRole(u, 'SALES') || isManager(u) || hasRole(u, 'OPS') || hasRole(u, 'SUPPORT');
    case 'admin.users':
    case 'admin.leadSources':
    case 'admin.settings':
    case 'admin.pylon':
      return isAdmin(u);
  }
}

/** How much of an order a user may see. */
export type OrderView = 'FULL' | 'OPS' | 'FINANCE';

export interface OrderAccessFacts {
  ownerId: string | null;
  stage: OrderStage;
  sideState: SideState;
  /** Set once the order has been pushed to operations at least once. */
  firstPushedAt: Date | null;
  /** Whether any deposit record exists (any status). */
  hasDepositRecord: boolean;
}

/**
 * The widest view the user is entitled to, or null when the order is invisible to them.
 *  - FULL: the owning salesperson, managers and admins.
 *  - OPS: operations and after-sales, but only once the order has been pushed. After-sales
 *    reads what operations reads, and changes nothing on the job.
 *  - FINANCE: finance, only for orders with a deposit record, and only the deposit-related parts.
 */
export function orderViewFor(u: Principal, o: OrderAccessFacts): OrderView | null {
  if (isManager(u)) return 'FULL';
  if (hasRole(u, 'SALES') && o.ownerId === u.id) return 'FULL';
  if ((hasRole(u, 'OPS') || hasRole(u, 'SUPPORT')) && o.firstPushedAt) return 'OPS';
  if (hasRole(u, 'FINANCE') && o.hasDepositRecord) return 'FINANCE';
  return null;
}

/**
 * Who reads operations' side of an order: what they noted and arranged, the files they added
 * and their correspondence with the customer. Operations themselves, after-sales, managers and
 * admins. A salesperson does not: once the order is pushed they hear what they have to act on
 * (accepted, refused or returned, the certificate of compliance, the balance) and see the stage
 * it is at.
 */
export function seesOperations(u: Principal): boolean {
  return isManager(u) || hasRole(u, 'OPS') || hasRole(u, 'SUPPORT');
}

/**
 * Whether customers who are still being sold to are kept out of somebody's list of customers, unless
 * they are the person's own. That is after-sales: they work for whoever has bought and whoever got in
 * touch with them. Somebody who calls about a quote comes up by what they say to identify
 * themselves: their telephone number, e-mail address or order number, in full.
 */
export function listsBuyersOnly(u: Principal): boolean {
  return hasRole(u, 'SUPPORT') && !isManager(u);
}

/** The owning salesperson or a manager. */
export function isOrderStaff(u: Principal, o: Pick<OrderAccessFacts, 'ownerId'>): boolean {
  return isManager(u) || (hasRole(u, 'SALES') && o.ownerId === u.id);
}

/** Whether the order's content (details, documents, quotes, contract, deposit) may be changed. */
export function canEditOrder(u: Principal, o: OrderAccessFacts): boolean {
  if (!isOrderStaff(u, o)) return false;
  if (o.sideState === 'LOST' || o.sideState === 'CANCELLED') return false;
  return isSalesEditableStage(o.stage);
}

/** Notes and call logs stay possible for the owner and managers in every state. */
export function canLogActivity(u: Principal, o: OrderAccessFacts): boolean {
  return isOrderStaff(u, o);
}

/** Who reads the invoices of an order: finance, who make them, operations, after-sales and the managers. */
export function seesInvoices(u: Principal): boolean {
  return seesOperations(u) || hasRole(u, 'FINANCE');
}

/** Who reads what a job costs: finance, who enter the costs, operations and the managers. Sales and after-sales never do. */
export function seesCosts(u: Principal): boolean {
  return isManager(u) || hasRole(u, 'OPS') || hasRole(u, 'FINANCE');
}

/** Who reads the lists of everybody's invoices. After-sales reads those of the order in front of them. */
export function seesInvoiceLists(u: Principal): boolean {
  return seesCosts(u);
}

/**
 * Who reads how long the parts of a job take and what is still owed to the company: the managers
 * and finance. It lists every open balance and rebate with its amount.
 */
export function seesDeliveryReport(u: Principal): boolean {
  return isManager(u) || hasRole(u, 'FINANCE');
}

/**
 * Who works with the pricing calculator: the managers and finance. It shows purchase prices, the
 * commission and what is left of a job, which neither sales nor operations see.
 */
export function seesPricing(u: Principal): boolean {
  return isManager(u) || hasRole(u, 'FINANCE');
}

/** Document type keys the finance view is limited to. */
export const FINANCE_VISIBLE_DOC_TYPES: readonly string[] = ['deposit_proof', 'signed_contract', 'quote', 'invoice'];
