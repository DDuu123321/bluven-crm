// Stock per warehouse, worked out from what is on record. Pure functions, safe for browser code.
//
// What is on a warehouse's shelf is what the ledger adds up to: every row is so many units of an
// item that came onto the shelf or left it. Of what is there, part is held for jobs: what came in
// there for a job, and what is kept for its lines from stock, less what has left for it. A job holds
// goods only while it is open: once it is done or cancelled, what it still had there is free.
//
// What is free is kept for the jobs that wait for it by the CRM itself: first what is on a shelf,
// then what is on its way to one. The rules for that are at the end of this file.

/** Why goods were booked at a warehouse. */
export const STOCK_REASONS = ['COUNT', 'RECEIVED', 'PASSED', 'MOVED_OUT', 'MOVED_IN', 'SENT', 'USED', 'LOST'] as const;
export type StockReason = (typeof STOCK_REASONS)[number];
/** What a row of the ledger says it was. */
export const STOCK_REASON_LABEL: Record<StockReason, string> = {
  COUNT: 'Stock count',
  RECEIVED: 'Came in',
  PASSED: 'Passed between jobs',
  MOVED_OUT: 'Moved out',
  MOVED_IN: 'Moved in',
  SENT: 'Delivered to the customer',
  USED: 'Used by the job',
  LOST: 'Damaged or lost',
};
/** What the row that takes such a step back says. A count is never taken back. */
export const STOCK_UNDONE_LABEL: Record<Exclude<StockReason, 'COUNT'>, string> = {
  RECEIVED: 'Not arrived after all',
  PASSED: 'Not arrived after all',
  MOVED_OUT: 'Not moved after all',
  MOVED_IN: 'Not arrived after all',
  SENT: 'Not delivered after all',
  USED: 'Job not done after all',
  LOST: 'Not damaged or lost after all',
};
/** What a row of the ledger says: the step, or for a row that takes an earlier one back, that it did not happen. */
export const stockRowLabel = (row: { reason: StockReason; takesBack: boolean }): string => (row.takesBack && row.reason !== 'COUNT' ? STOCK_UNDONE_LABEL[row.reason] : (STOCK_REASON_LABEL[row.reason] ?? row.reason));

/** Units of one item at one warehouse, for a job or not. */
export interface StockFact {
  equipmentId: string;
  warehouseId: string;
  /** The job they are for. Null: stock. */
  orderId: string | null;
  quantity: number;
}

export interface StockFacts {
  /** The ledger: what came onto a shelf and what left it. What left for a job is no longer held for it either. */
  movements: readonly StockFact[];
  /** What is a job's at a warehouse: what came in there for it, and what is kept there for its lines from stock. */
  claims: readonly StockFact[];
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
  // Goods that are a job's were on the shelf already, or came onto it in the ledger: here they only become held.
  for (const f of facts.claims) hold(at(f), f.orderId, f.quantity);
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

/**
 * Where units that are for stock are kept for a line of a job:
 * - SHELF: on the shelf of a warehouse. The id is the warehouse's.
 * - ORDER: on their way, on a line of a purchase order that is for stock. The id is the line's.
 * - TRANSFER: on their way from another warehouse, for stock. The id is the transfer's.
 */
export const SOURCE_KINDS = ['SHELF', 'ORDER', 'TRANSFER'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export interface SourceRef {
  kind: SourceKind;
  id: string;
}
/** So many units of a place, for a line. A line can have several. */
export interface KeptUnits extends SourceRef {
  quantity: number;
}

export const sourceKey = (s: SourceRef): string => `${s.kind}:${s.id}`;
/** Reads what sourceKey wrote. Null: it is none. */
export function sourceOf(key: string): SourceRef | null {
  const at = key.indexOf(':');
  const kind = key.slice(0, at);
  const id = key.slice(at + 1);
  return at > 0 && id !== '' && (SOURCE_KINDS as readonly string[]).includes(kind) ? { kind: kind as SourceKind, id } : null;
}

const unitsOf = (kept: readonly KeptUnits[]): number => kept.reduce((sum, k) => sum + k.quantity, 0);
/** How many of what is kept are on a shelf. */
export const onShelves = (kept: readonly KeptUnits[]): number => unitsOf(kept.filter((k) => k.kind === 'SHELF'));
/** How many of what is kept are still on their way. */
export const onTheWay = (kept: readonly KeptUnits[]): number => unitsOf(kept.filter((k) => k.kind !== 'SHELF'));

/** A goods line of a job being arranged, as far as keeping stock for it goes. */
export interface WaitingLine {
  lineId: string;
  orderId: string;
  equipmentId: string;
  /** How many it still wants: neither from stock, nor another way, nor on their way for it. */
  missing: number;
  /** What is kept for it already. What of that is on its way makes room for what is on a shelf. */
  kept: readonly KeptUnits[];
  /** The state the job's address is in, such as "NSW". Empty: not known. */
  state: string;
}

/** What is free of one item at one place: on a shelf, or on its way to one. */
export interface StockSource extends SourceRef {
  equipmentId: string;
  /** The states the warehouse serves: the one whose shelf it is, or the one the goods are going to. None: jobs anywhere. */
  states: readonly string[];
  free: number;
  /** For goods on their way: the day they are expected. Null: nobody has said, or they are on a shelf. */
  expectedOn: Date | null;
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

/** So many more units of a place for a line, or so many fewer. */
export interface KeptChange extends KeptUnits {
  lineId: string;
  orderId: string;
  equipmentId: string;
}

/** The later day first. No day at all counts as the latest. */
const laterFirst = (a: { expectedOn: Date | null }, b: { expectedOn: Date | null }): number => (b.expectedOn?.getTime() ?? Infinity) - (a.expectedOn?.getTime() ?? Infinity) || 0;

/**
 * Gives what is free to the lines that wait for it, in the order they are given: the job accepted
 * first comes first. What is on a shelf goes first, what is on its way to one after that; only what
 * neither has is left to order.
 *
 * Of the shelves, those serve a line whose warehouse serves the job's state, or jobs anywhere: what
 * stands at another one is a person's to take, as many as they say. One that covers what the line
 * still wants comes before one that does not, so that its goods lie in as few places as can be; then
 * one it takes from already, then the state's own before one for jobs anywhere, then the one with
 * more free units; of two alike, the one given first. Where none covers the line, the rest comes
 * from the next.
 *
 * A line that waits for goods on their way takes what is on a shelf as well, and lets go of as many
 * that are on their way, those expected last first: the next job gets them. Of what is on its way,
 * what is expected first goes first.
 *
 * Returns what changes for which line. `sources` holds every place the lines have something of, also
 * where nothing is free.
 */
export function keepFreeStock(waiting: readonly WaitingLine[], sources: readonly StockSource[]): KeptChange[] {
  const places = sources.map((s) => ({ ...s, free: Math.max(0, Math.floor(s.free)) }));
  type Place = (typeof places)[number];
  // A shelf has many items, each with what is free of it.
  const at = (equipmentId: string, key: string) => `${equipmentId}|${key}`;
  const placeAt = new Map(places.map((p) => [at(p.equipmentId, sourceKey(p)), p]));
  const lines = waiting.map((w) => ({ ...w, missing: Math.max(0, Math.floor(w.missing)), has: new Map(w.kept.map((k) => [sourceKey(k), k.quantity])), refs: new Map<string, SourceRef>(w.kept.map((k) => [sourceKey(k), k])) }));
  type Line = (typeof lines)[number];
  const changes = new Map<string, KeptChange>();
  const change = (line: Line, ref: SourceRef, by: number) => {
    const key = sourceKey(ref);
    line.has.set(key, (line.has.get(key) ?? 0) + by);
    line.refs.set(key, ref);
    const place = placeAt.get(at(line.equipmentId, key));
    if (place) place.free -= by;
    const which = `${line.lineId}|${key}`;
    const known = changes.get(which);
    if (known) known.quantity += by;
    else changes.set(which, { lineId: line.lineId, orderId: line.orderId, equipmentId: line.equipmentId, kind: ref.kind, id: ref.id, quantity: by });
  };
  /** What is kept for a line on its way, what is expected last first. */
  const comingFor = (line: Line) =>
    [...line.has]
      .filter(([key, quantity]) => quantity > 0 && line.refs.get(key)!.kind !== 'SHELF')
      .map(([key, quantity]) => ({ key, quantity, expectedOn: placeAt.get(at(line.equipmentId, key))?.expectedOn ?? null }))
      .sort(laterFirst);
  const shelfFor = (line: Line, want: number): Place | undefined => {
    let best: Place | undefined;
    for (const p of places) {
      if (p.kind !== 'SHELF' || p.equipmentId !== line.equipmentId || p.free <= 0 || !servesState(p.states, line.state)) continue;
      if (!best) {
        best = p;
        continue;
      }
      const covers = p.free >= want;
      const takesHere = (line.has.get(sourceKey(p)) ?? 0) > 0;
      if (covers !== best.free >= want) best = covers ? p : best;
      else if (takesHere !== (line.has.get(sourceKey(best)) ?? 0) > 0) best = takesHere ? p : best;
      else if (covers && p.states.length > 0 !== best.states.length > 0) best = p.states.length > 0 ? p : best;
      else if (p.free > best.free) best = p;
    }
    return best;
  };
  const coming = places.filter((p) => p.kind !== 'SHELF').sort((a, b) => -laterFirst(a, b));

  // What a line lets go of may be what one before it waits for, so they are gone through again until nobody lets go of anything.
  for (let letGo = true, rounds = 0; letGo && rounds < 20; rounds++) {
    letGo = false;
    for (const line of lines) {
      for (;;) {
        const waitsFor = comingFor(line);
        const want = line.missing + waitsFor.reduce((sum, w) => sum + w.quantity, 0);
        const shelf = want > 0 ? shelfFor(line, want) : undefined;
        if (!shelf) break;
        const quantity = Math.min(want, shelf.free);
        change(line, shelf, quantity);
        let instead = quantity - Math.min(quantity, line.missing);
        line.missing -= quantity - instead;
        for (const w of waitsFor) {
          if (instead <= 0) break;
          const fewer = Math.min(instead, w.quantity);
          change(line, line.refs.get(w.key)!, -fewer);
          instead -= fewer;
          letGo = true;
        }
      }
      for (const p of coming) {
        if (line.missing <= 0) break;
        if (p.equipmentId !== line.equipmentId || p.free <= 0 || !servesState(p.states, line.state)) continue;
        const quantity = Math.min(line.missing, p.free);
        change(line, p, quantity);
        line.missing -= quantity;
      }
    }
  }
  return [...changes.values()].filter((c) => c.quantity !== 0);
}

/**
 * Takes kept units back, for when a shelf turns out to hold fewer than were kept for jobs, or goods
 * that are on their way are fewer than were. The lines are given in the order they give up: the job
 * accepted last first. `canGiveBack`: what is kept for the line there that has not left the shelf.
 * Returns what each line gives back: `short` units together, or fewer where the lines do not have
 * that many.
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
 * How much of what is kept for a line it still wants once its numbers change: never more than it
 * needs, with what was written off for it. So lowering how many a job needs, or saying that more
 * come another way, frees what the line no longer wants by itself.
 */
export function keptWithin(need: { quantity: number; kept: number; otherSupply: number }, writtenOff: number): number {
  return Math.max(0, Math.min(need.kept, need.quantity + writtenOff - need.otherSupply));
}

/**
 * What is left of what is kept for a line that is to keep no more than `upTo`. It lets go of what is
 * on its way first, what is expected last before the rest, and then of what is on shelves, the shelf
 * it has the fewest on first. `gone`: how many of a place have left the shelf already, so that the
 * line cannot let go of them; what is returned is then more than `upTo` where there is no other way.
 */
export function trimKept<K extends KeptUnits & { expectedOn: Date | null }>(kept: readonly K[], upTo: number, gone: (k: K) => number = () => 0): K[] {
  let less = unitsOf(kept) - Math.max(0, upTo);
  if (less <= 0) return [...kept];
  const fewer = new Map<K, number>();
  const inTurn = [...kept].sort((a, b) => Number(a.kind === 'SHELF') - Number(b.kind === 'SHELF') || (a.kind === 'SHELF' ? a.quantity - b.quantity : laterFirst(a, b)));
  for (const k of inTurn) {
    if (less <= 0) break;
    const by = Math.min(less, Math.max(0, k.quantity - gone(k)));
    fewer.set(k, by);
    less -= by;
  }
  return kept.map((k) => ({ ...k, quantity: k.quantity - (fewer.get(k) ?? 0) })).filter((k) => k.quantity > 0);
}

// ---------------------------------------------------------------------------
// Goods passed from one job to another
// ---------------------------------------------------------------------------

/**
 * How many units of a place one job can pass to another at most. As many as the other job misses;
 * and as many again as it waits for already, where the first job gets those in exchange. That only
 * happens where the first job will want them: one that has more than it needs passes what it has too
 * many, and no more than the other misses.
 * - `there`: what the first job has at that place.
 * - `tooMany`: what it has in all beyond what it needs.
 * - `missing`: what the other job still misses.
 * - `coming`: what is on its way for the other job, from somewhere else.
 */
export function mostToPass(n: { there: number; tooMany: number; missing: number; coming: number }): number {
  return Math.max(0, Math.min(n.there, n.tooMany > n.missing ? n.missing : n.missing + n.coming));
}

// ---------------------------------------------------------------------------
// What is to be done about an item
// ---------------------------------------------------------------------------

/** What is still to be done about an item that jobs miss units of. */
export interface StockStep {
  /** BRING: they stand free at a warehouse of ours that serves other jobs. ORDER: nobody has them. */
  kind: 'BRING' | 'ORDER';
  units: number;
  /** The jobs they are for, by order number. */
  jobs: string[];
}

/**
 * What the jobs miss of an item, as what is to be done about it: what is free at our own warehouses
 * is brought over, for the job that comes first before the others, and the rest is ordered. Nothing
 * is missing: no step.
 */
export function stockSteps(needs: readonly { orderNo: string; missing: number }[], freeUnits: number): StockStep[] {
  const bring: StockStep = { kind: 'BRING', units: 0, jobs: [] };
  const order: StockStep = { kind: 'ORDER', units: 0, jobs: [] };
  let left = Math.max(0, freeUnits);
  const add = (step: StockStep, units: number, orderNo: string) => {
    if (units <= 0) return;
    step.units += units;
    if (!step.jobs.includes(orderNo)) step.jobs.push(orderNo);
  };
  for (const n of needs) {
    const over = Math.min(left, Math.max(0, n.missing));
    left -= over;
    add(bring, over, n.orderNo);
    add(order, n.missing - over, n.orderNo);
  }
  return [bring, order].filter((s) => s.units > 0);
}
