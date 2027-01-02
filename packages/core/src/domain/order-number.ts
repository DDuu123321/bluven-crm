// The number an order goes by: the state the system is installed in, and a number that counts up
// within that state, with at least four digits: "WA-0043". Pure functions, safe for browser code.
import { stateCode } from './address';
import { AU_STATES } from './lead';

/** What stands in front while nobody knows yet which state an order is for. */
export const STATE_UNKNOWN = 'AU';

export const ORDER_NO_PREFIXES = [...AU_STATES, STATE_UNKNOWN] as const;
export type OrderNoPrefix = (typeof ORDER_NO_PREFIXES)[number];

/** How far the numbers of a state can go. More digits than that are a slip of the hand. */
export const MAX_ORDER_COUNT = 999_999;

/** What the numbers from before this rule begin with: "BLV-2026-00123". */
export const OLD_ORDER_NO = 'BLV-';

export const formatOrderNo = (prefix: OrderNoPrefix, count: number): string => `${prefix}-${String(count).padStart(4, '0')}`;

const isPrefix = (text: string): text is OrderNoPrefix => (ORDER_NO_PREFIXES as readonly string[]).includes(text);

/** A number as somebody types it: "WA-0043" is also "wa43", "WA 0043" and "wa-43". Null for anything that is not one. */
export function parseOrderNo(text: string): { prefix: OrderNoPrefix; count: number } | null {
  const m = /^([A-Z]{2,3})[\s.‐-―-]*0*([1-9]\d*)$/.exec(text.trim().toUpperCase());
  return m && isPrefix(m[1]!) && Number(m[2]) <= MAX_ORDER_COUNT ? { prefix: m[1], count: Number(m[2]) } : null;
}

/** The state an order's number begins with. Null for a number from before this rule. */
export const prefixOfOrderNo = (orderNo: string): OrderNoPrefix | null => parseOrderNo(orderNo)?.prefix ?? null;

/** From and to, both included, and the state most of it is in. */
const POSTCODES: readonly (readonly [number, number, (typeof AU_STATES)[number]])[] = [
  [200, 299, 'ACT'],
  [800, 999, 'NT'],
  [1000, 2599, 'NSW'],
  [2600, 2618, 'ACT'],
  [2619, 2899, 'NSW'],
  [2900, 2920, 'ACT'],
  [2921, 2999, 'NSW'],
  [3000, 3999, 'VIC'],
  [4000, 4999, 'QLD'],
  [5000, 5999, 'SA'],
  [6000, 6999, 'WA'],
  [7000, 7999, 'TAS'],
  [8000, 8999, 'VIC'],
  [9000, 9999, 'QLD'],
];

/** The state a postcode belongs to. A few reach over a border, and count for the state that has most of it. Empty for what is no postcode. */
export function stateOfPostcode(postcode: string): string {
  const code = /^\d{4}$/.test(postcode.trim()) ? Number(postcode) : 0;
  return POSTCODES.find(([from, to]) => code >= from && code <= to)?.[2] ?? '';
}

/** What the number of an order for this address begins with. The state that was written down counts before the postcode. */
export function orderNoPrefixFor(site: { state?: string | null; postcode?: string | null }): OrderNoPrefix {
  const state = stateCode(site.state ?? '') || stateOfPostcode(site.postcode ?? '');
  return isPrefix(state) ? state : STATE_UNKNOWN;
}
