// Stock per warehouse, worked out from what is on record. Pure functions, safe for browser code.
//
// Four things put goods on a warehouse's shelf or take them off: purchase order lines that
// arrived there, goods brought over from one warehouse to another, counts, and goods that left
// for a job (sent to the site, used when the job was marked done, or found damaged or lost). Of
// what is on the shelf, part is held for jobs: what a job takes from stock there, and what arrived
// there for it, less what has left for it. A job holds goods only while it is open: once it is
// done or cancelled, what it still had there is free.
//
// What is free is kept for the jobs that wait for it by the CRM itself: the rules for that are at
// the end of this file.

/** Why goods were booked against a warehouse, beside arrivals. */
export const STOCK_REASONS = ['COUNT', 'SENT', 'USED', 'LOST'] as const;
export type StockReason = (typeof STOCK_REASONS)[number];
export const STOCK_REASON_LABEL: Record<StockReason, string> = {
  COUNT: 'Counted',
  SENT: 'Delivered to the customer',
  USED: 'Used by the job',
  LOST: 'Damaged or lost',
};

/** Units of one item at one warehouse, for a job or not. */
export interface StockFact {
  equipmentId: string;
  warehouseId: string;
  /** The job they are for. Null: stock, or a count. */
  orderId: string | null;
  quantity: number;
}

export interface StockFacts {
  /** Purchase order lines that arrived at a warehouse, and goods that were brought over to it. */
  arrivals: readonly StockFact[];
  /** Units jobs take from stock, as their lists say. */
  taken: readonly StockFact[];
  /** Counts (any sign), goods that left for a job, and goods that were brought over to another warehouse (negative). */
  movements: readonly StockFact[];
  /** The jobs that hold goods: accepted, not done and not cancelled. */
  openJobs: ReadonlySet<string>;
}

export interface StockBalance {
  equipmentId: string;
  warehouseId: string;
  /** What should be on the shelf. */
  onShelf: number;
  /** What of it is held for jobs. */
  held: number;
  /** What can still be taken: on the shelf and not held. */
  free: number;
  /** What each open job holds here. */
  heldBy: Map<string, number>;
}

export const stockKey = (equipmentId: string, warehouseId: string): string => `${equipmentId}|${warehouseId}`;

/** Works out every item and warehouse that has anything on record. */
export function stockBalances(facts: StockFacts): Map<string, StockBalance> {
  const out = new Map<string, StockBalance>();
  const at = (f: StockFact): StockBalance => {
    const key = stockKey(f.equipmentId, f.warehouseId);
    let b = out.get(key);
    if (!b) {
      b = { equipmentId: f.equipmentId, warehouseId: f.warehouseId, onShelf: 0, held: 0, free: 0, heldBy: new Map() };
      out.set(key, b);
    }
    return b;
  };
  const hold = (b: StockBalance, orderId: string | null, quantity: number) => {
    if (!orderId || !facts.openJobs.has(orderId)) return;
    b.heldBy.set(orderId, (b.heldBy.get(orderId) ?? 0) + quantity);
  };
  for (const f of facts.arrivals) {
    const b = at(f);
    b.onShelf += f.quantity;
    hold(b, f.orderId, f.quantity);
  }
  // Units taken from stock were on the shelf already: they only become held.
  for (const f of facts.taken) hold(at(f), f.orderId, f.quantity);
  for (const f of facts.movements) {
    const b = at(f);
    b.onShelf += f.quantity;
    hold(b, f.orderId, f.quantity);
  }
  for (const b of out.values()) {
    for (const [orderId, quantity] of b.heldBy) if (quantity === 0) b.heldBy.delete(orderId);
    b.held = [...b.heldBy.values()].reduce((sum, q) => sum + q, 0);
    b.free = b.onShelf - b.held;
  }
  return out;
}

/** What a job still holds of one item, warehouse by warehouse, in the order they are used. */
export interface HeldGoods {
  warehouseId: string;
  quantity: number;
}

/**
 * What a job uses from its held goods when it is marked done. Of what it needs, goods that
 * arrived on site, came another way or were sent to the site count first. Held goods then cover
 * the rest, in the order given. Whatever is held beyond that is not used: it becomes free stock.
 */
export function usedAtJobDone(need: { quantity: number; otherSupply: number; onSite: number; sent: number }, held: readonly HeldGoods[]): HeldGoods[] {
  let rest = Math.max(0, need.quantity - need.otherSupply - need.onSite - need.sent);
  const used: HeldGoods[] = [];
  for (const h of held) {
    if (rest <= 0) break;
    const take = Math.min(Math.max(0, h.quantity), rest);
    if (take > 0) used.push({ warehouseId: h.warehouseId, quantity: take });
    rest -= take;
  }
  return used;
}

// ---------------------------------------------------------------------------
// Stock the CRM keeps for jobs by itself
// ---------------------------------------------------------------------------

/** A goods line of a job being arranged that still has units to order, as far as keeping stock for it goes. */
export interface WaitingLine {
  lineId: string;
  orderId: string;
  equipmentId: string;
  /** How many it still wants: neither from stock, nor another way, nor on a purchase order. */
  missing: number;
  /** The warehouse it takes from already: a line takes from one warehouse. Null: from none yet. */
  warehouseId: string | null;
  /** The state the job's address is in, such as "NSW". Empty: not known. */
  state: string;
}

/** What is free of one item at one warehouse. */
export interface FreeUnits {
  equipmentId: string;
  warehouseId: string;
  /** The states the warehouse serves. None: jobs anywhere. */
  states: readonly string[];
  free: number;
}

/** Whether a warehouse serves the jobs of a state: it is on its list, or the list is empty, which is jobs anywhere. */
export const servesState = (states: readonly string[], state: string): boolean => states.length === 0 || states.includes(state);

/**
 * The warehouse the goods of a job are brought to unless somebody says otherwise: one that names
 * the job's state before one that serves jobs anywhere. Null: none of them serves the job.
 */
export function warehouseFor<W extends { states: readonly string[] }>(warehouses: readonly W[], state: string): W | null {
  return warehouses.find((w) => state !== '' && w.states.includes(state)) ?? warehouses.find((w) => w.states.length === 0) ?? null;
}

/** Units of a warehouse that go to a line. */
export interface KeptUnits {
  lineId: string;
  orderId: string;
  equipmentId: string;
  warehouseId: string;
  quantity: number;
}

/**
 * Gives free stock to the lines that wait for it, in the order they are given: the job accepted
 * first comes first. A line takes from one warehouse. One it takes from already stays its
 * warehouse. Otherwise the warehouse has to serve the job's state, or jobs anywhere; of those, one
 * that covers the line comes before one that does not, among those that cover it the state's own
 * before one for jobs anywhere, and then the one with more free units. Of two alike, the one given
 * first. Where no warehouse covers the line it takes what is there, and the rest stays to order.
 */
export function keepFreeStock(waiting: readonly WaitingLine[], free: readonly FreeUnits[]): KeptUnits[] {
  const left = free.map((f) => ({ ...f, free: Math.max(0, Math.floor(f.free)) }));
  const kept: KeptUnits[] = [];
  for (const line of waiting) {
    const want = Math.floor(line.missing);
    if (!(want > 0)) continue;
    const places = left.filter((f) => f.equipmentId === line.equipmentId && f.free > 0 && (line.warehouseId !== null ? f.warehouseId === line.warehouseId : servesState(f.states, line.state)));
    let from: (typeof left)[number] | undefined;
    for (const place of places) {
      if (!from) from = place;
      else if (place.free >= want !== from.free >= want) from = place.free >= want ? place : from;
      else if (place.free >= want && place.states.length > 0 !== from.states.length > 0) from = place.states.length > 0 ? place : from;
      else if (place.free > from.free) from = place;
    }
    if (!from) continue;
    const quantity = Math.min(want, from.free);
    from.free -= quantity;
    kept.push({ lineId: line.lineId, orderId: line.orderId, equipmentId: line.equipmentId, warehouseId: from.warehouseId, quantity });
  }
  return kept;
}

/**
 * Takes kept units back, for when a shelf turns out to hold fewer than were kept for jobs. The
 * lines are given in the order they give up: the job accepted last first. `canGiveBack`: what the
 * CRM keeps for the line there that has not left the shelf. Returns what each line gives back:
 * `short` units together, or fewer where the lines do not have that many.
 */
export function giveBackKept(lines: readonly { lineId: string; canGiveBack: number }[], short: number): { lineId: string; quantity: number }[] {
  let rest = Math.max(0, Math.floor(short));
  const back: { lineId: string; quantity: number }[] = [];
  for (const line of lines) {
    if (rest <= 0) break;
    const quantity = Math.min(Math.max(0, Math.floor(line.canGiveBack)), rest);
    if (quantity > 0) back.push({ lineId: line.lineId, quantity });
    rest -= quantity;
  }
  return back;
}

/**
 * What a line the CRM keeps stock for takes from stock once its numbers change: never more than it
 * needs, with what was written off for it. So lowering how many a job needs, or saying that more
 * come another way, frees what the line no longer wants by itself.
 */
export function keptWithin(need: { quantity: number; fromStock: number; otherSupply: number }, writtenOff: number): number {
  return Math.max(0, Math.min(need.fromStock, need.quantity + writtenOff - need.otherSupply));
}
