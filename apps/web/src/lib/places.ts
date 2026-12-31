// Where on an order each thing to do is done. One table for each side, so that the list on an
// order's own page and the workbench lead to the same place.
import type { OpsTodoKey, SalesWorkKey } from '@bluven/core';

/** On the job's page: further down on the first section, or on another one. Null: at the top of the page itself. */
export const OPS_PLACE: Record<OpsTodoKey, string | null> = {
  notice: '?tab=email#notices',
  list: '?tab=goods#equipment',
  purchase: '?tab=goods#equipment',
  ca: '#job-item-ca',
  stc: '#job-item-stc',
  delivery: '#job-item-delivery',
  installer: '#job-item-installer',
  installDate: '#job-item-date',
  confirmDate: '#job-dates',
  tellDates: '#job-dates',
  jobDone: null,
  rebate: '#after',
  certificate: '?tab=documents#folder-compliance_certificate',
  balance: '#after',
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
