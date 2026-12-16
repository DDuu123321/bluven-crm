// Stock per warehouse, worked out from what is on record. Pure functions, safe for browser code.
//
// Three things put goods on a warehouse's shelf or take them off: purchase order lines that
// arrived there, counts, and goods that left for a job (sent to the site, used when the job was
// marked done, or found damaged or lost). Of what is on the shelf, part is held for jobs: what a
// job takes from stock there, and what arrived there for it, less what has left for it. A job
// holds goods only while it is open: once it is done or cancelled, what it still had there is free.

/** Why goods were booked against a warehouse, beside arrivals. */
export const STOCK_REASONS = ['COUNT', 'SENT', 'USED', 'LOST'] as const;
export type StockReason = (typeof STOCK_REASONS)[number];
export const STOCK_REASON_LABEL: Record<StockReason, string> = {
  COUNT: 'Counted',
  SENT: 'Sent to the site',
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
  /** Purchase order lines that arrived at a warehouse. */
  arrivals: readonly StockFact[];
  /** Units jobs take from stock, as their lists say. */
  taken: readonly StockFact[];
  /** Counts (any sign) and goods that left for a job (negative). */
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
