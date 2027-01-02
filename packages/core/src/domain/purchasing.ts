// What a job's customer bought, what has been ordered for it and what has arrived. Pure functions,
// safe for browser code. Nothing here is stored as a status: how a job stands is worked out from
// the lines of its list and the lines of the purchase orders.

export const EQUIPMENT_CATEGORIES = ['PANEL', 'INVERTER', 'BATTERY', 'OTHER'] as const;
export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number];
export const EQUIPMENT_CATEGORY_LABEL: Record<EquipmentCategory, string> = {
  PANEL: 'Panels',
  INVERTER: 'Inverters',
  BATTERY: 'Batteries',
  OTHER: 'Other equipment',
};

/** The kind of equipment a quote's words sound like, as a first choice for whoever adds it to the catalogue. */
export function likelyCategory(words: string): EquipmentCategory {
  if (/\binverters?\b/i.test(words)) return 'INVERTER';
  if (/\bbatter(y|ies)\b/i.test(words)) return 'BATTERY';
  if (/\b(panels?|modules?)\b/i.test(words)) return 'PANEL';
  return 'OTHER';
}

/** A panel is rated at up to 2,000 W, and a battery holds 0.1 to 1,000 kWh. Anything else is a slip of the keyboard. */
export const MAX_PANEL_WATTS = 2000;
export const MIN_BATTERY_WH = 100;
export const MAX_BATTERY_WH = 1_000_000;

/**
 * The rated power a panel's name seems to state, in W: "440W", "440 W", "440Wp". A suggestion for
 * as long as nobody has entered it. Null: the name states none.
 */
export function likelyWatts(name: string): number | null {
  const watts = Number(/(?<![\d.,])(\d{2,4}) ?(?:w|wp|watts?)\b/i.exec(name)?.[1] ?? Number.NaN);
  return watts >= 1 && watts <= MAX_PANEL_WATTS ? watts : null;
}

/** The size a battery's name seems to state, in Wh: "13.5kWh", "13.5 kWh". Null: the name states none. */
export function likelyWattHours(name: string): number | null {
  const wattHours = Math.round(Number(/(?<![\d.,])(\d{1,4}(?:\.\d{1,3})?) ?kwh\b/i.exec(name)?.[1] ?? Number.NaN) * 1000);
  return wattHours >= MIN_BATTERY_WH && wattHours <= MAX_BATTERY_WH ? wattHours : null;
}

/**
 * What a line of a job's list is:
 * - GOODS: something that is delivered: ordered, taken from stock or supplied another way. The job waits for it.
 * - WORK: done on site, such as wiring a backup circuit. Nothing to order.
 * - FEE: a fee on the quote, such as freight or a permit. Nothing to order.
 */
export const LINE_KINDS = ['GOODS', 'WORK', 'FEE'] as const;
export type LineKind = (typeof LINE_KINDS)[number];
export const LINE_KIND_LABEL: Record<LineKind, string> = {
  GOODS: 'Goods',
  WORK: 'Work on site',
  FEE: 'Fee on the quote',
};

/** Where a line of the list came from: the reading of the accepted quote, or operations. */
export const LINE_SOURCES = ['QUOTE', 'MANUAL'] as const;
export type LineSource = (typeof LINE_SOURCES)[number];

/** One goods line of a job, with how much of it is accounted for. */
export interface SupplyNeed {
  /** How many the job needs. */
  quantity: number;
  /** How many of them are taken from stock. */
  fromStock: number;
  /** How many come another way: the electrician brings them, the customer has them, or they come with another item. */
  otherSupply: number;
  /** How many are on their way for this job or were: on purchase orders, or brought over from another warehouse. */
  ordered: number;
  /** How many of those have arrived, at a warehouse or at the customer's. */
  arrived: number;
  /** How many of what was held for the job at a warehouse were found damaged or lost. They have to be replaced. */
  lost: number;
  /** How many are at the customer's: they came in there, or were brought there from a warehouse. */
  onSite: number;
}

/** How many still have to be ordered: neither taken from stock, nor supplied another way, nor on a purchase order. */
export function needMissing(need: SupplyNeed): number {
  return Math.max(0, need.quantity - need.fromStock - need.otherSupply - need.ordered + need.lost);
}

/** How many are ordered and have not come in yet. Units ordered beyond what the job needs do not hold it up. */
export function needAwaited(need: SupplyNeed): number {
  const wanted = Math.max(0, need.quantity - need.fromStock - need.otherSupply + need.lost);
  return Math.max(0, Math.min(wanted, need.ordered) - need.arrived);
}

/** How many have to be brought to the customer: what comes another way is not brought by us. */
export const needOnSite = (need: Pick<SupplyNeed, 'quantity' | 'otherSupply'>): number => Math.max(0, need.quantity - need.otherSupply);

/** A job's list, as far as its goods go. */
export interface JobSupply {
  /** How many lines the list has, of every kind. */
  lines: number;
  /** The list was written or changed from the quote, or the quote reads differently from it, and nobody has been through it yet. */
  checkDue: boolean;
  /** The goods lines. */
  needs: readonly SupplyNeed[];
}

/**
 * How a job stands for what it needs:
 * - UNLISTED: nothing is listed yet, so nobody knows what to order.
 * - TO_CHECK: the list came from the quote, or differs from it, and operations has not been through it yet.
 * - TO_ORDER: some goods are neither from stock, nor supplied another way, nor ordered.
 * - ORDERED: everything is accounted for, and some of it has not arrived.
 * - ARRIVED: everything is at a warehouse of ours or at the customer's, or nothing has to come. Only
 *   now can the electrician and the customer be booked. Which of the two it is, is said by goodsPlace.
 */
export const SUPPLY_STATES = ['UNLISTED', 'TO_CHECK', 'TO_ORDER', 'ORDERED', 'ARRIVED'] as const;
export type SupplyState = (typeof SUPPLY_STATES)[number];
export const SUPPLY_STATE_LABEL: Record<SupplyState, string> = {
  UNLISTED: 'Nothing listed yet',
  TO_CHECK: 'List to check',
  TO_ORDER: 'To order',
  ORDERED: 'On the way',
  ARRIVED: 'In the warehouse',
};

export function supplyState(supply: JobSupply): SupplyState {
  if (supply.lines === 0) return 'UNLISTED';
  if (supply.checkDue) return 'TO_CHECK';
  if (supply.needs.some((n) => needMissing(n) > 0)) return 'TO_ORDER';
  if (supply.needs.some((n) => needAwaited(n) > 0)) return 'ORDERED';
  return 'ARRIVED';
}

/**
 * Where the goods of a job are once all of them are here. Goods at a warehouse are not with the
 * customer: they still have to be brought there.
 * - NONE: nothing has to be brought, because there are no goods or all of them come another way.
 * - WAREHOUSE: some of them are still at a warehouse, or on the way.
 * - SITE: all of them are at the customer's.
 */
export type GoodsPlace = 'NONE' | 'WAREHOUSE' | 'SITE';
export function goodsPlace(supply: JobSupply): GoodsPlace {
  const needs = supply.needs.filter((n) => needOnSite(n) > 0);
  if (needs.length === 0) return 'NONE';
  return needs.every((n) => n.onSite >= needOnSite(n)) ? 'SITE' : 'WAREHOUSE';
}

/** What the badge says: the state, and for a job whose goods are all here, where they are. */
export function supplyLabel(supply: JobSupply): string {
  const state = supplyState(supply);
  if (state !== 'ARRIVED') return SUPPLY_STATE_LABEL[state];
  return { NONE: 'Nothing to order', WAREHOUSE: SUPPLY_STATE_LABEL.ARRIVED, SITE: 'At the customer’s' }[goodsPlace(supply)];
}

/** What the page says next to the state. */
export function supplyDetail(supply: JobSupply): string {
  const state = supplyState(supply);
  if (state === 'UNLISTED') return 'Not listed yet';
  if (state === 'TO_CHECK') return 'The list is to be checked against the quote';
  if (state === 'TO_ORDER') {
    const open = supply.needs.filter((n) => needMissing(n) > 0).length;
    // Missing, not "to order": another warehouse may have it.
    return open === supply.needs.length ? 'Still missing' : `${open} of ${supply.needs.length} still missing`;
  }
  if (state === 'ORDERED') return 'On the way, not all here yet';
  return { NONE: 'Nothing to order', WAREHOUSE: 'In the warehouse, kept for this job', SITE: 'At the customer’s' }[goodsPlace(supply)];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** When everything a job needs can be here, as far as anybody knows. */
export interface GoodsOutlook {
  /** How many of its items are not complete: some units are missing, or still on their way. */
  open: number;
  /** For how many of those something is still to be found: units that are neither here nor on their way. */
  missing: number;
  /** The day the last of what it waits for is expected on. Null: it waits for nothing that has a day. */
  by: Date | null;
  /** Some of what it waits for has no day yet. */
  undated: boolean;
  /** A day was given, it has passed, and the goods have not come in. */
  late: boolean;
  /** The Monday after the last of them is expected: what a customer who asks can be told. Null: it cannot be told yet. */
  weekOf: Date | null;
}

/**
 * Works out when everything a job needs can be here. `coming`: what is on its way for an item, and
 * the day it is expected. Only what the item still waits for counts, and what comes first is taken
 * first: units beyond what the job needs hold nothing up.
 */
export function goodsOutlook(items: readonly { missing: number; awaited: number; coming: readonly { units: number; expectedOn: Date | null }[] }[], today: Date): GoodsOutlook {
  let by: Date | null = null;
  let undated = false;
  let late = false;
  for (const item of items) {
    let rest = item.awaited;
    for (const c of [...item.coming].sort((a, b) => (a.expectedOn?.getTime() ?? Infinity) - (b.expectedOn?.getTime() ?? Infinity) || 0)) {
      if (rest <= 0) break;
      rest -= c.units;
      if (!c.expectedOn) undated = true;
      else {
        if (c.expectedOn < today) late = true;
        if (!by || c.expectedOn > by) by = c.expectedOn;
      }
    }
  }
  const weekOf = by && !undated && !late ? new Date(by.getTime() + (7 - ((by.getUTCDay() + 6) % 7)) * DAY_MS) : null;
  return { open: items.filter((i) => i.missing > 0 || i.awaited > 0).length, missing: items.filter((i) => i.missing > 0).length, by, undated, late, weekOf };
}

/**
 * The day by which a supplier is to be paid: so many days after the day of the order. Calendar
 * days, as suppliers count them. Both are dates without a time, written as midnight UTC.
 */
export function payByFor(orderedOn: Date, termsDays: number): Date {
  return new Date(orderedOn.getTime() + Math.max(0, Math.floor(termsDays)) * DAY_MS);
}

/**
 * How the wording of a line is compared: case does not count, and a run of spaces and punctuation
 * counts as one space between words. "Rail-kit" and "rail  kit" are the same; "440W" and "440 W"
 * are not.
 */
export function lineKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
