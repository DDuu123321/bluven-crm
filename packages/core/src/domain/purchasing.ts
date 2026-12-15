// What a job needs, what has been ordered for it and what has arrived. Pure functions, safe for
// browser code. Nothing here is stored as a status: how a job stands is worked out from the
// equipment listed on it and the lines of the purchase orders.

export const EQUIPMENT_CATEGORIES = ['PANEL', 'INVERTER', 'BATTERY', 'OTHER'] as const;
export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number];
export const EQUIPMENT_CATEGORY_LABEL: Record<EquipmentCategory, string> = {
  PANEL: 'Panels',
  INVERTER: 'Inverters',
  BATTERY: 'Batteries',
  OTHER: 'Other equipment',
};

/** One piece of equipment a job needs, with how much of it is accounted for. */
export interface SupplyNeed {
  /** How many the job needs. */
  quantity: number;
  /** How many of them are taken from stock. */
  fromStock: number;
  /** How many are on purchase orders for this job. */
  ordered: number;
  /** How many of those have arrived. */
  arrived: number;
}

/** How many still have to be ordered: neither taken from stock nor on a purchase order. */
export function needMissing(need: SupplyNeed): number {
  return Math.max(0, need.quantity - need.fromStock - need.ordered);
}

/** How many are ordered and have not come in yet. Units ordered beyond what the job needs do not hold it up. */
export function needAwaited(need: SupplyNeed): number {
  const wanted = Math.max(0, need.quantity - need.fromStock);
  return Math.max(0, Math.min(wanted, need.ordered) - need.arrived);
}

/**
 * How a job stands for its equipment:
 * - UNLISTED: nothing is listed yet, so nobody knows what to order.
 * - TO_ORDER: something on the list is neither in stock nor ordered.
 * - ORDERED: everything is accounted for, and some of it has not arrived.
 * - ARRIVED: everything is here. Only now can the electrician and the customer be booked.
 */
export const SUPPLY_STATES = ['UNLISTED', 'TO_ORDER', 'ORDERED', 'ARRIVED'] as const;
export type SupplyState = (typeof SUPPLY_STATES)[number];
export const SUPPLY_STATE_LABEL: Record<SupplyState, string> = {
  UNLISTED: 'Equipment not listed yet',
  TO_ORDER: 'To order',
  ORDERED: 'Ordered',
  ARRIVED: 'Goods arrived',
};

export function supplyState(needs: readonly SupplyNeed[]): SupplyState {
  if (needs.length === 0) return 'UNLISTED';
  if (needs.some((n) => needMissing(n) > 0)) return 'TO_ORDER';
  if (needs.some((n) => needAwaited(n) > 0)) return 'ORDERED';
  return 'ARRIVED';
}

/** What the page says next to the state. */
export function supplyDetail(needs: readonly SupplyNeed[]): string {
  const state = supplyState(needs);
  if (state === 'UNLISTED') return 'Not listed yet';
  if (state === 'TO_ORDER') {
    const open = needs.filter((n) => needMissing(n) > 0).length;
    return open === needs.length ? 'Still to order' : `${open} of ${needs.length} still to order`;
  }
  if (state === 'ORDERED') return 'Ordered, not all here yet';
  return needs.every((n) => n.fromStock >= n.quantity) ? 'In stock' : 'Arrived';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The day by which a supplier is to be paid: so many days after the day of the order. Calendar
 * days, as suppliers count them. Both are dates without a time, written as midnight UTC.
 */
export function payByFor(orderedOn: Date, termsDays: number): Date {
  return new Date(orderedOn.getTime() + Math.max(0, Math.floor(termsDays)) * DAY_MS);
}
