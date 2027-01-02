// Whose project it is. An order and its project in Pylon find each other by the order number, which
// stands on the project as its reference. A person types that reference, and the company numbered
// projects in Pylon the same way before the CRM did, so one number can stand on two customers'
// projects. Before a project is taken for an order's, its customer is compared with the order's.
import { fullName, normalizeEmail, normalizePhone, sameCustomerProperty } from '@bluven/core';
import type { PylonProject } from './client';

export interface OrderCustomer {
  customer: { firstName: string; lastName: string; phones: { normalized: string }[]; emails: { email: string }[] };
  property: { addressLine1: string; suburb: string; state: string; postcode: string };
}

/** "Mr John & Mary O'Brien" is john, mary, obrien. */
const nameWords = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/[\p{M}'’.]/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !['mr', 'mrs', 'ms', 'miss', 'dr', 'and'].includes(word));

/**
 * Compares what both sides know: the name, the telephone number, the e-mail address and the address
 * of the site. One that agrees is enough, since a project is often made with a partner's name or
 * another number. OTHER: there was something to compare, and nothing agrees. UNKNOWN: there was nothing.
 */
export function customerOfProject(order: OrderCustomer, project: Pick<PylonProject, 'customerName' | 'customerPhone' | 'customerEmail' | 'address'>): 'SAME' | 'OTHER' | 'UNKNOWN' {
  const { customer, property } = order;
  const agrees: boolean[] = [];
  const ours = nameWords(fullName(customer));
  const theirs = nameWords(project.customerName ?? '');
  if (ours.length && theirs.length) agrees.push(ours.every((word) => theirs.includes(word)) || theirs.every((word) => ours.includes(word)));
  const phone = normalizePhone(project.customerPhone ?? '', { state: project.address?.state || property.state });
  if (phone.valid && customer.phones.length) agrees.push(customer.phones.some((p) => p.normalized === phone.normalized));
  const email = normalizeEmail(project.customerEmail ?? '');
  if (email && customer.emails.length) agrees.push(customer.emails.some((e) => e.email === email));
  if (project.address?.line1 && property.addressLine1) agrees.push(sameCustomerProperty({ line1: property.addressLine1, suburb: property.suburb, postcode: property.postcode }, project.address));
  return agrees.includes(true) ? 'SAME' : agrees.length ? 'OTHER' : 'UNKNOWN';
}
