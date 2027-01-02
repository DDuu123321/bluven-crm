// Where on an order each thing to do is done. One table for each side, so that the list on an
// order's own page and the workbench lead to the same place.
import type { FinanceWorkKey, OpsTodoKey, SalesWorkKey } from '@bluven/core';

/** On the job's page: the line of the job a thing is done on, or another section. Null: at the top of the page itself. */
export const OPS_PLACE: Record<OpsTodoKey, string | null> = {
  notice: '?tab=email#notices',
  list: '?tab=goods#equipment',
  purchase: '?tab=goods#equipment',
  ca: '#job-item-ca',
  stc: '#job-item-stc',
  delivery: '#job-item-delivery',
  installer: '#job-item-install',
  installDate: '#job-item-install',
  confirmDate: '#job-item-install',
  chaseDate: '#job-item-install',
  tellDates: '#job-item-install',
  otherDay: '#job-item-install',
  rebatePeriod: '#job-item-install',
  jobDone: null,
  visit: '#job-item-visits',
  formality: '?tab=formalities',
  variation: '?tab=goods#variations',
  rebate: '#job-item-rebate',
  certificate: '?tab=documents#folder-compliance_certificate',
  balance: '#job-item-balance',
};

/** Operations' page of an order, at the place where a thing is done. An order still to be accepted is decided at the top of it. */
export function opsPlace(orderId: string, key: string | null): string {
  const base = `/ops/orders/${orderId}`;
  if (key === 'answer') return `${base}?tab=email`;
  const place = key === null ? null : (OPS_PLACE as Record<string, string | null | undefined>)[key];
  return place ? `${base}${place}` : base;
}

/** On the salesperson's page of an order: the section a thing is done on. Empty: the first one. */
const SALES_PLACE: Record<SalesWorkKey, string> = {
  returned: '?tab=handoff',
  answer: '?tab=email',
  open: '',
  task: '',
  push: '?tab=handoff',
  balance: '',
  design: '?tab=deal',
  followUp: '',
};

/** The salesperson's page of an order, at the place where a thing is done. */
export function salesPlace(orderId: string, key: string | null): string {
  const base = `/orders/${orderId}`;
  return `${base}${key === null ? '' : ((SALES_PLACE as Record<string, string | undefined>)[key] ?? '')}`;
}

/**
 * Where finance does a thing: refunds and balances on the Payments page, where they are paid
 * and confirmed, at the row of the order; the invoice and the cost on finance's own page of
 * the order.
 */
const FINANCE_PLACE: Record<FinanceWorkKey, (orderId: string) => string> = {
  refund: (orderId) => `/finance?tab=refunds#${orderId}`,
  balance: (orderId) => `/finance?tab=final#${orderId}`,
  invoice: (orderId) => `/finance/orders/${orderId}`,
  cost: (orderId) => `/finance/orders/${orderId}?tab=cost`,
};

/** Finance's place for a thing to do on an order. An order that waits for its balance leads to its row among the balances. */
export function financePlace(orderId: string, key: string | null): string {
  const place = key === null ? undefined : (FINANCE_PLACE as Record<string, ((orderId: string) => string) | undefined>)[key];
  return (place ?? FINANCE_PLACE.balance)(orderId);
}
