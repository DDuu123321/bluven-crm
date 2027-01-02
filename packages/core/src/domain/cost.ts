// What a job costs us: its goods at their purchase price, its share of the freight that brought
// them in, and the costs finance enters by hand. Pure functions, safe for browser code. All
// amounts are without GST. Nothing is guessed: a figure that is missing is named in a warning
// and left out of the total.
import type { EquipmentCategory } from './purchasing';

/** Costs finance enters by hand on a job. */
export const JOB_COST_KINDS = ['DELIVERY', 'INSTALLATION', 'OTHER'] as const;
export type JobCostKind = (typeof JOB_COST_KINDS)[number];
export const JOB_COST_KIND_LABEL: Record<JobCostKind, string> = {
  DELIVERY: 'Delivery from our warehouse to the customer',
  INSTALLATION: 'Installation',
  OTHER: 'Other',
};
/** The same in a word, for the head of a column. */
export const JOB_COST_KIND_SHORT: Record<JobCostKind, string> = {
  DELIVERY: 'Delivery|cost',
  INSTALLATION: 'Installation',
  OTHER: 'Other',
};

/** A purchase order as the freight is shared out over it. */
export interface FreightOrder {
  poNumber: string;
  orderedOn: Date;
  /** What it cost to bring the goods in. Null: not entered yet. */
  freightCents: number | null;
  /** Every line on the order: for this job, for other jobs and for stock. */
  lines: readonly { orderId: string | null; equipmentId: string; equipment: string; quantity: number; weightGrams: number | null }[];
}

export type FreightSplit = { ok: true; shares: number[] } | { ok: false; reason: 'NO_FREIGHT' } | { ok: false; reason: 'NO_WEIGHT'; unweighed: string[] };

/**
 * Shares a purchase order's freight out over its lines by weight: each line carries the freight
 * times its weight over the weight of the whole order. Only possible once the freight is entered
 * and every item on the order has a weight. The shares are whole cents that add up to the freight
 * exactly: each line gets its share rounded down, and the cents left over go one each to the lines
 * that lost the most to the rounding, the earlier line first where two lost the same.
 */
export function splitFreight(po: Pick<FreightOrder, 'freightCents' | 'lines'>): FreightSplit {
  if (po.freightCents === null) return { ok: false, reason: 'NO_FREIGHT' };
  const unweighed = [...new Set(po.lines.filter((l) => !l.weightGrams || l.weightGrams <= 0).map((l) => l.equipment))];
  if (unweighed.length > 0) return { ok: false, reason: 'NO_WEIGHT', unweighed };
  // Whole numbers throughout, so that no share is off by a fraction of a cent, however large the order.
  const weights = po.lines.map((l) => BigInt(l.quantity) * BigInt(l.weightGrams!));
  const total = weights.reduce((sum, w) => sum + w, 0n);
  if (total <= 0n) return { ok: true, shares: po.lines.map(() => 0) };
  const freight = BigInt(po.freightCents);
  const exact = weights.map((w) => freight * w);
  const shares = exact.map((e) => e / total);
  let left = freight - shares.reduce((sum, s) => sum + s, 0n);
  const byRemainder = exact.map((e, i) => ({ i, rest: e % total })).sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
  for (const { i } of byRemainder) {
    if (left <= 0n) break;
    shares[i] = shares[i]! + 1n;
    left -= 1n;
  }
  return { ok: true, shares: shares.map(Number) };
}

/** A goods line of the job, as its cost goes. */
export interface CostLine {
  /** The catalogue name, or the line's own wording when it is not in the catalogue. */
  name: string;
  /** Null: not in the catalogue yet. */
  equipmentId: string | null;
  /** What it is in the catalogue. OTHER while it is not in there. */
  category: EquipmentCategory;
  quantity: number;
  fromStock: number;
  otherSupply: number;
  /** Units on purchase order lines for the job, arrived or not, wherever they arrived. */
  ordered: number;
  /** Units written off for the job at a warehouse, damaged or lost. They were bought for it all the same. */
  writtenOff: number;
  /** Units that came in on the job's site. */
  onSite: number;
  /** Units that left a warehouse for the job, other than written off: sent to its site, or used when it was done. */
  sentOrUsed: number;
  /** The price of one: fixed at the final payment, else the catalogue's. Null: not known. */
  priceCents: number | null;
  /** Whether the price was fixed at the final payment. */
  priceFixed: boolean;
  /**
   * The job's own purchase order lines for it, those that arrived first: how many units, and what one
   * of them costs on that order. Null there: the order does not say, and it costs what the catalogue
   * says. Left out: none of them says.
   */
  orderLines?: readonly { units: number; priceCents: number | null }[];
}

export interface ManualCost {
  id: string;
  kind: JobCostKind;
  amountCents: number;
  note: string;
}

export interface JobCostInput {
  orderId: string;
  goods: readonly CostLine[];
  /** The purchase orders that have lines for this job. */
  purchaseOrders: readonly FreightOrder[];
  /**
   * For each item: the freight carried by its stock orders that arrived, and their units. For a job
   * that is done or cancelled, as the stock stood when it was closed (`stockFreightOf`).
   */
  stockFreight: ReadonlyMap<string, { cents: number; units: number }>;
  manual: readonly ManualCost[];
  /** The installation is done: by then it has a cost. */
  done: boolean;
  /** The order was cancelled: only what stayed with the job is costed. */
  cancelled: boolean;
}

export interface JobCostBreakdown {
  /**
   * `writtenOff`: how many of the units were written off. `extra`: how many of them are beyond
   * what the job needs (what its list asks for, less what comes another way), because more than
   * that went to the site. `priceCents`: what one costs, where they all cost the same. Otherwise
   * `prices` says how many cost how much. `priceFixed`: the catalogue's price counts for some of
   * them, and it was fixed at the final payment.
   */
  goods: {
    name: string;
    category: EquipmentCategory;
    units: number;
    writtenOff: number;
    extra: number;
    priceCents: number | null;
    amountCents: number | null;
    priceFixed: boolean;
    prices?: { units: number; priceCents: number | null }[];
  }[];
  /** The freight the job carries: per purchase order, and for units from stock. */
  freight: { label: string; amountCents: number }[];
  manual: ManualCost[];
  totalCents: number;
  /** Figures that are missing, and so not in the total. */
  warnings: string[];
  /** Things worth knowing that are not missing figures. */
  notes: string[];
}

const times = (quantity: number, name: string): string => `${quantity} × ${name}`;

/**
 * How many units of a goods line the job costs, how many of them are beyond what it needs, and how
 * many of them carry the stock's freight.
 */
function unitsOf(g: CostLine, cancelled: boolean): { units: number; extra: number; fromStock: number } {
  // A cancelled order keeps what reached its site and what was written off for it. What of that
  // left a warehouse for it carries the stock's freight: it came off a shelf, and what had come in
  // for the order there went to stock with its freight as it was cancelled. The order's stock
  // freight counts the lines it sent to stock then: the units that left a warehouse for it were its
  // goods.
  if (cancelled) return { units: g.onSite + g.sentOrUsed + g.writtenOff, extra: 0, fromStock: g.sentOrUsed + g.writtenOff };
  // What came another way did not cost us the catalogue price. What went to the site is the job's
  // whatever the list says, because it does not come back; what the job holds at a warehouse beyond
  // what it needs goes back to free stock when it is done. What was written off was bought for it
  // all the same. Before the job is done, this is what it is expected to cost.
  const need = Math.max(0, g.quantity - g.otherSupply);
  const units = Math.max(need, g.onSite + g.sentOrUsed) + g.writtenOff;
  // The job's own orders cover what they can, units from stock the rest, up to what the line takes
  // from stock. What it took and did not need goes back to free stock when it is done, and the job
  // that takes it from there carries its freight.
  return { units, extra: units - need - g.writtenOff, fromStock: Math.min(g.fromStock, Math.max(0, units - g.ordered)) };
}

/**
 * What the units of a goods line cost, as many together as cost the same: those that came on the
 * job's own purchase orders what the order says, the rest what the catalogue says.
 */
function pricesOf(g: CostLine, units: number): { units: number; priceCents: number | null; byCatalogue: boolean }[] {
  const out: { units: number; priceCents: number | null; byCatalogue: boolean }[] = [];
  const add = (count: number, priceCents: number | null, byCatalogue: boolean) => {
    if (count <= 0) return;
    const same = out.find((p) => p.priceCents === priceCents);
    if (same) {
      same.units += count;
      same.byCatalogue ||= byCatalogue;
    } else out.push({ units: count, priceCents, byCatalogue });
  };
  let left = units;
  for (const line of g.orderLines ?? []) {
    const count = Math.min(left, line.units);
    add(count, line.priceCents ?? g.priceCents, line.priceCents === null);
    left -= count;
  }
  add(left, g.priceCents, true);
  return out;
}

export function jobCost(input: JobCostInput): JobCostBreakdown {
  const warnings: string[] = [];
  const notes: string[] = [];
  // A cancelled order keeps what reached its site and what was written off for it. The rest went
  // back to stock, and the job that takes it from there carries its cost.
  if (input.cancelled) notes.push('The order was cancelled: only the goods that went to the site or were written off are counted. The rest went back to stock.');

  const counts = input.goods.map((g) => unitsOf(g, input.cancelled));
  const goods = input.goods.map((g, i) => {
    const { units, extra } = counts[i]!;
    const base = { name: g.name, category: g.category, units, writtenOff: g.writtenOff, extra };
    if (!g.equipmentId) {
      if (units > 0) warnings.push(`${g.name} is not in the catalogue, so it has no price.`);
      return { ...base, priceCents: null, amountCents: null, priceFixed: g.priceFixed };
    }
    const prices = pricesOf(g, units);
    if (prices.some((p) => p.priceCents === null)) warnings.push(`No price for ${g.name} in the catalogue.`);
    // Nothing of it costs anything yet: the line still says what one costs.
    if (prices.length === 0) return { ...base, priceCents: g.priceCents, amountCents: g.priceCents === null ? null : 0, priceFixed: g.priceFixed };
    const priceFixed = g.priceFixed && prices.some((p) => p.byCatalogue);
    const known = prices.filter((p) => p.priceCents !== null);
    const amountCents = known.length === 0 ? null : known.reduce((sum, p) => sum + p.units * p.priceCents!, 0);
    if (prices.length === 1) return { ...base, priceCents: prices[0]!.priceCents, amountCents, priceFixed };
    return { ...base, priceCents: null, amountCents, priceFixed, prices: prices.map((p) => ({ units: p.units, priceCents: p.priceCents })) };
  });

  // The job carries the whole share of every line ordered for it: spares, and replacements for
  // what was written off, included. Lines for stock carry theirs into the stock's freight.
  const freight: JobCostBreakdown['freight'] = [];
  const orders = [...input.purchaseOrders].sort((a, b) => a.orderedOn.getTime() - b.orderedOn.getTime() || a.poNumber.localeCompare(b.poNumber));
  for (const po of orders) {
    const mine = po.lines.flatMap((l, i) => (l.orderId === input.orderId ? [i] : []));
    if (mine.length === 0) continue;
    const split = splitFreight(po);
    if (!split.ok) {
      if (split.reason === 'NO_FREIGHT') warnings.push(`PO ${po.poNumber}: no freight entered yet.`);
      else warnings.push(`PO ${po.poNumber}: the freight is shared out once every item on it has a weight (${split.unweighed.join(', ')}).`);
      continue;
    }
    freight.push({ label: `PO ${po.poNumber}`, amountCents: mine.reduce((sum, i) => sum + split.shares[i]!, 0) });
  }

  // Units from stock carry what that item's stock orders carried, on average. Where there is no such
  // order, the note says as of when: a job that is done or cancelled goes by the stock as it stood
  // then, and a stock order may have come in since.
  const noStockOrder = input.done ? 'was in stock when the job was done' : input.cancelled ? 'was in stock when the order was cancelled' : 'has come in';
  for (const [i, g] of input.goods.entries()) {
    const units = counts[i]!.fromStock;
    if (!g.equipmentId || units <= 0) continue;
    const avg = input.stockFreight.get(g.equipmentId);
    if (!avg || avg.units <= 0) {
      notes.push(`${times(units, g.name)} from stock carry no freight: no stock order of it with its freight shared out ${noStockOrder}.`);
      continue;
    }
    freight.push({ label: `From stock: ${times(units, g.name)}`, amountCents: Math.round((units * avg.cents) / avg.units) });
  }

  if (input.done && !input.manual.some((m) => m.kind === 'INSTALLATION')) warnings.push('No installation cost entered.');

  const totalCents =
    goods.reduce((sum, g) => sum + (g.amountCents ?? 0), 0) + freight.reduce((sum, f) => sum + f.amountCents, 0) + input.manual.reduce((sum, m) => sum + m.amountCents, 0);
  return { goods, freight, manual: [...input.manual], totalCents, warnings, notes };
}

/** A purchase order as the stock's freight goes: when each line arrived, and since when it is stock. */
export interface ArrivedFreightOrder extends Omit<FreightOrder, 'lines'> {
  /**
   * `stockSince`: the moment a line ordered for a job became stock, whether it was still on order
   * then or had come in at a warehouse; what came in on the job's site never becomes stock. Null
   * for a line that was for stock from the start.
   */
  lines: readonly (FreightOrder['lines'][number] & { arrivedOn: Date | null; stockSince: Date | null })[];
}

/**
 * When a job was done or cancelled: the business day, as a date-only value, the moment, and which
 * of the two it was.
 */
export interface JobClosed {
  day: Date;
  at: Date;
  /** True: the order was cancelled. False: the job was done. */
  cancelled: boolean;
}

/**
 * Whether a stock line counts in the stock's freight for a job that is closed: it arrived on or
 * before the day the job was closed and, if it was ordered for a job, it became stock before the
 * moment the job was closed. The lines a job sends to stock itself as it is closed carry exactly
 * that moment. For a job that is done, strictly before it: the lines it sends to stock as it is
 * done are left out, as they had not come in for it. For a cancelled order, at that moment or
 * before it: the lines it sends to stock as it is cancelled count, as the units that left a
 * warehouse for it were its goods.
 */
function countsWhenClosed(line: { arrivedOn: Date; stockSince: Date | null }, until: JobClosed): boolean {
  if (line.arrivedOn.getTime() > until.day.getTime()) return false;
  if (line.stockSince === null) return true;
  return until.cancelled ? line.stockSince.getTime() <= until.at.getTime() : line.stockSince.getTime() < until.at.getTime();
}

/**
 * What each item's stock orders carried in freight: for every stock line that arrived on an order
 * whose freight can be shared out, its share and its units. For an open job (`until` null) every
 * such line counts. A job that is done or cancelled keeps the figure it had: a line counts for it
 * when it arrived on or before the day the job was closed and, if it was ordered for a job, became
 * stock before the moment the job was closed (strictly before it for a job that is done, at that
 * moment or before it for a cancelled order: see `countsWhenClosed`). Goods that become stock
 * later, even the same day, are left out. A cancelled order counts the lines it sends to stock
 * itself as it is cancelled; a job that is done does not count those it sends to stock as it is
 * done. Three things still change that figure later: an arrival or a freight from on or before
 * that day, entered or corrected later; and, as the freight is shared out by the catalogue's
 * weights whenever the cost is worked out, a change to an item's weight in the catalogue and a
 * line added to or taken off a purchase order.
 */
export function stockFreightOf(orders: readonly ArrivedFreightOrder[], until: JobClosed | null): Map<string, { cents: number; units: number }> {
  const out = new Map<string, { cents: number; units: number }>();
  for (const po of orders) {
    const split = splitFreight(po);
    if (!split.ok) continue;
    po.lines.forEach((l, i) => {
      if (l.orderId !== null || !l.arrivedOn) return;
      if (until && !countsWhenClosed({ arrivedOn: l.arrivedOn, stockSince: l.stockSince }, until)) return;
      const sum = out.get(l.equipmentId) ?? { cents: 0, units: 0 };
      sum.cents += split.shares[i]!;
      sum.units += l.quantity;
      out.set(l.equipmentId, sum);
    });
  }
  return out;
}
