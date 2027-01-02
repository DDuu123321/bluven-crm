import { describe, expect, it } from 'vitest';
import {
  compareWithList,
  differenceWords,
  entryFor,
  giveBackKept,
  goodsOutlook,
  jobCost,
  keepFreeStock,
  keptWithin,
  likelyCategory,
  likelyWattHours,
  likelyWatts,
  lineKey,
  matchQuoteItems,
  mostToPass,
  onShelves,
  onTheWay,
  partsWords,
  quantityOf,
  quoteItemsOf,
  readingKey,
  sameItems,
  sameReadings,
  servesState,
  sourceKey,
  sourceOf,
  splitFreight,
  stockBalances,
  stockFreightOf,
  stockKey,
  stockRowLabel,
  stockSteps,
  trimKept,
  usedAtJobDone,
  warehouseFor,
  type ArrivedFreightOrder,
  type CatalogueEntry,
  type ComparedLine,
  type CostLine,
  type FreightOrder,
  type JobClosed,
  type JobCostBreakdown,
  type JobCostInput,
  type KeptUnits,
  type LineKind,
  type ManualCost,
  type MatchedItem,
  type QuoteItem,
  type StockBalance,
  type StockFact,
  type StockFacts,
  type StockSource,
  type WaitingLine,
} from '../src/domain';

const day = (s: string) => new Date(`${s}T00:00:00Z`);

const PANEL = 'eq_panel';
const BATTERY = 'eq_battery';
const INVERTER = 'eq_inverter';
const RAIL = 'eq_rail';
const NORTH = 'wh_north';
const SOUTH = 'wh_south';
const JOB = 'ord_1';
const OTHER_JOB = 'ord_2';

type PoLine = FreightOrder['lines'][number];
/** A purchase order line, for a job or (null) for stock. Weights are in grams. */
const poLine = (orderId: string | null, equipmentId: string, equipment: string, quantity: number, weightGrams: number | null): PoLine => ({ orderId, equipmentId, equipment, quantity, weightGrams });
const panels = (orderId: string | null, quantity: number) => poLine(orderId, PANEL, 'Panel 440 W', quantity, 20_000);
const battery = (orderId: string | null, quantity = 1) => poLine(orderId, BATTERY, 'Battery 13.5 kWh', quantity, 100_000);
const inverter = (orderId: string | null, quantity = 1) => poLine(orderId, INVERTER, 'Hybrid inverter 8 kW', quantity, 20_000);
const railKits = (orderId: string | null, quantity: number, weightGrams: number | null = 5_000) => poLine(orderId, RAIL, 'Rail kit', quantity, weightGrams);

describe('stock per warehouse', () => {
  /** Units of an item at a warehouse, for a job or (null) for stock. */
  const fact = (equipmentId: string, warehouseId: string, orderId: string | null, quantity: number): StockFact => ({ equipmentId, warehouseId, orderId, quantity });
  /** A count: the difference it made to what is on record. */
  const count = (quantity: number, equipmentId = PANEL, warehouseId = NORTH) => fact(equipmentId, warehouseId, null, quantity);
  /** What came in on a purchase order or from another warehouse. Whose it is, if a job's, is said by a claim. */
  const cameIn = (quantity: number, equipmentId = PANEL, warehouseId = NORTH) => fact(equipmentId, warehouseId, null, quantity);
  const balances = (facts: Partial<StockFacts>) => stockBalances({ claims: [], movements: [], openJobs: new Set(), ...facts });
  /** One item at one warehouse, with what each job holds as a plain object. */
  const at = (all: Map<string, StockBalance>, equipmentId: string, warehouseId: string) => {
    const b = all.get(stockKey(equipmentId, warehouseId));
    return b && { onShelf: b.onShelf, held: b.held, free: b.free, heldBy: Object.fromEntries(b.heldBy) };
  };

  it('keys an item at a warehouse by both ids', () => {
    expect(stockKey(PANEL, NORTH)).toBe('eq_panel|wh_north');
  });

  it('puts an opening count and what arrives for stock on the shelf, all of it free', () => {
    const all = balances({ movements: [count(10), cameIn(5)] });
    expect(at(all, PANEL, NORTH)).toEqual({ onShelf: 15, held: 0, free: 15, heldBy: {} });
    expect(all.get(stockKey(PANEL, NORTH))).toMatchObject({ equipmentId: PANEL, warehouseId: NORTH });
  });

  it('holds what a job takes from stock without taking it off the shelf', () => {
    // Taking from stock earmarks goods: they stay on the shelf until they leave for the site.
    const all = balances({ movements: [count(10)], claims: [fact(PANEL, NORTH, JOB, 4)], openJobs: new Set([JOB]) });
    expect(at(all, PANEL, NORTH)).toEqual({ onShelf: 10, held: 4, free: 6, heldBy: { [JOB]: 4 } });
  });

  it('holds goods that arrive for an open job, so they never show as free', () => {
    const all = balances({ movements: [count(10), cameIn(6)], claims: [fact(PANEL, NORTH, JOB, 6)], openJobs: new Set([JOB]) });
    expect(at(all, PANEL, NORTH)).toEqual({ onShelf: 16, held: 6, free: 10, heldBy: { [JOB]: 6 } });
  });

  it('takes goods sent to the site off the shelf and out of what the job holds', () => {
    const facts = { claims: [fact(PANEL, NORTH, JOB, 4), fact(PANEL, NORTH, JOB, 6)], openJobs: new Set([JOB]) };
    expect(at(balances({ ...facts, movements: [count(10), cameIn(6), fact(PANEL, NORTH, JOB, -7)] }), PANEL, NORTH)).toEqual({ onShelf: 9, held: 3, free: 6, heldBy: { [JOB]: 3 } });
    // Once all ten have gone the job holds nothing here, and is no longer listed.
    expect(at(balances({ ...facts, movements: [count(10), cameIn(6), fact(PANEL, NORTH, JOB, -10)] }), PANEL, NORTH)).toEqual({ onShelf: 6, held: 0, free: 6, heldBy: {} });
  });

  it('frees what a done or cancelled job still had, which stays on the shelf', () => {
    const facts = { movements: [count(10), cameIn(6), fact(PANEL, NORTH, JOB, -7)], claims: [fact(PANEL, NORTH, JOB, 4), fact(PANEL, NORTH, JOB, 6)] };
    expect(at(balances({ ...facts, openJobs: new Set([JOB]) }), PANEL, NORTH)).toEqual({ onShelf: 9, held: 3, free: 6, heldBy: { [JOB]: 3 } });
    // The same record once the job is no longer open: the three it had left are anyone's.
    expect(at(balances({ ...facts, openJobs: new Set() }), PANEL, NORTH)).toEqual({ onShelf: 9, held: 0, free: 9, heldBy: {} });
  });

  it('takes a count lower than the record off the shelf and out of what is free', () => {
    // Two panels were found missing at the stocktake: what the job holds is still held.
    const all = balances({ movements: [count(10), count(-2)], claims: [fact(PANEL, NORTH, JOB, 4)], openJobs: new Set([JOB]) });
    expect(at(all, PANEL, NORTH)).toEqual({ onShelf: 8, held: 4, free: 4, heldBy: { [JOB]: 4 } });
  });

  it('comes to the same whether movements come one by one or summed per item, warehouse and job', () => {
    const rest = { claims: [fact(PANEL, NORTH, JOB, 6)], openJobs: new Set([JOB]) };
    const oneByOne = balances({ ...rest, movements: [count(10), count(-2), fact(PANEL, NORTH, JOB, -3), fact(PANEL, NORTH, JOB, -1)] });
    const summed = balances({ ...rest, movements: [count(8), fact(PANEL, NORTH, JOB, -4)] });
    expect(at(oneByOne, PANEL, NORTH)).toEqual({ onShelf: 4, held: 2, free: 2, heldBy: { [JOB]: 2 } });
    expect(summed).toEqual(oneByOne);
  });

  it('keeps warehouses, and items, apart', () => {
    const all = balances({
      movements: [count(10, PANEL, NORTH), count(3, PANEL, SOUTH), count(2, BATTERY, NORTH), cameIn(5)],
      claims: [fact(PANEL, SOUTH, JOB, 2), fact(PANEL, NORTH, JOB, 5)],
      openJobs: new Set([JOB]),
    });
    expect(at(all, PANEL, NORTH)).toEqual({ onShelf: 15, held: 5, free: 10, heldBy: { [JOB]: 5 } });
    expect(at(all, PANEL, SOUTH)).toEqual({ onShelf: 3, held: 2, free: 1, heldBy: { [JOB]: 2 } });
    expect(at(all, BATTERY, NORTH)).toEqual({ onShelf: 2, held: 0, free: 2, heldBy: {} });
    expect(all.size).toBe(3);
  });

  it('counts what each job holds at one warehouse', () => {
    const facts = {
      movements: [count(20), cameIn(3), fact(PANEL, NORTH, JOB, -2)],
      claims: [fact(PANEL, NORTH, JOB, 6), fact(PANEL, NORTH, OTHER_JOB, 4), fact(PANEL, NORTH, OTHER_JOB, 3)],
    };
    expect(at(balances({ ...facts, openJobs: new Set([JOB, OTHER_JOB]) }), PANEL, NORTH)).toEqual({ onShelf: 21, held: 11, free: 10, heldBy: { [JOB]: 4, [OTHER_JOB]: 7 } });
    // The other job is cancelled: what it held is free, what the first job holds is not.
    expect(at(balances({ ...facts, openJobs: new Set([JOB]) }), PANEL, NORTH)).toEqual({ onShelf: 21, held: 4, free: 17, heldBy: { [JOB]: 4 } });
  });

  it('lists every item and warehouse with anything on record, and shows a shortfall as it is', () => {
    const all = balances({
      // Counted in, then counted out again.
      movements: [count(3, PANEL, SOUTH), count(-3, PANEL, SOUTH)],
      // A job that is no longer open was to take a battery; an open one takes two inverters that are not there.
      claims: [fact(BATTERY, NORTH, OTHER_JOB, 1), fact(INVERTER, SOUTH, JOB, 2)],
      openJobs: new Set([JOB]),
    });
    expect(new Set(all.keys())).toEqual(new Set([stockKey(PANEL, SOUTH), stockKey(BATTERY, NORTH), stockKey(INVERTER, SOUTH)]));
    expect(at(all, PANEL, SOUTH)).toEqual({ onShelf: 0, held: 0, free: 0, heldBy: {} });
    expect(at(all, BATTERY, NORTH)).toEqual({ onShelf: 0, held: 0, free: 0, heldBy: {} });
    // Taking more than is there shows as negative free stock rather than being hidden.
    expect(at(all, INVERTER, SOUTH)).toEqual({ onShelf: 0, held: 2, free: -2, heldBy: { [JOB]: 2 } });
  });

  it('has no entries when nothing is on record', () => {
    expect(balances({}).size).toBe(0);
  });

  it('says of a row what it was, and of one that takes a step back that it did not happen', () => {
    expect(stockRowLabel({ reason: 'RECEIVED', takesBack: false })).toBe('Came in');
    expect(stockRowLabel({ reason: 'RECEIVED', takesBack: true })).toBe('Not arrived after all');
    expect(stockRowLabel({ reason: 'LOST', takesBack: true })).toBe('Not damaged or lost after all');
    // The other half of goods passed on is no step that was taken back.
    expect(stockRowLabel({ reason: 'PASSED', takesBack: false })).toBe('Passed between jobs');
  });
});

describe('what a job uses of its held goods when it is done', () => {
  const need = (quantity: number, more: Partial<{ otherSupply: number; onSite: number; sent: number }> = {}) => ({ quantity, otherSupply: 0, onSite: 0, sent: 0, ...more });
  const held = (...pairs: [string, number][]) => pairs.map(([warehouseId, quantity]) => ({ warehouseId, quantity }));

  it('uses held goods for whatever did not reach the job another way', () => {
    expect(usedAtJobDone(need(10), held([NORTH, 10]))).toEqual(held([NORTH, 10]));
    // Two came with the electrician, three were delivered to the site and one was sent from the warehouse.
    expect(usedAtJobDone(need(10, { otherSupply: 2, onSite: 3, sent: 1 }), held([NORTH, 10]))).toEqual(held([NORTH, 4]));
  });

  it('leaves what is held beyond the need, to become free stock', () => {
    expect(usedAtJobDone(need(6), held([NORTH, 10]))).toEqual(held([NORTH, 6]));
  });

  it('takes the warehouses in the order given, each up to what it holds', () => {
    expect(usedAtJobDone(need(7), held([SOUTH, 4], [NORTH, 10]))).toEqual(held([SOUTH, 4], [NORTH, 3]));
    // The first covers the need: the second is not mentioned at all.
    expect(usedAtJobDone(need(4), held([SOUTH, 4], [NORTH, 10]))).toEqual(held([SOUTH, 4]));
  });

  it('uses all that is held when that is not enough', () => {
    expect(usedAtJobDone(need(10), held([NORTH, 3], [SOUTH, 2]))).toEqual(held([NORTH, 3], [SOUTH, 2]));
    expect(usedAtJobDone(need(5), [])).toEqual([]);
  });

  it('uses nothing when everything reached the job another way', () => {
    expect(usedAtJobDone(need(10, { onSite: 10 }), held([NORTH, 10]))).toEqual([]);
    // More came than was needed: that never turns into a negative use.
    expect(usedAtJobDone(need(10, { otherSupply: 4, onSite: 4, sent: 4 }), held([NORTH, 10]))).toEqual([]);
    expect(usedAtJobDone(need(0), held([NORTH, 10]))).toEqual([]);
  });

  it('skips warehouses that hold nothing, or less than nothing', () => {
    // A negative hold must not raise what is still needed.
    expect(usedAtJobDone(need(4), held([NORTH, 0], [SOUTH, -3], ['wh_east', 5]))).toEqual(held(['wh_east', 4]));
  });
});

describe("sharing out a purchase order's freight", () => {
  // Ten panels (200 kg) for this job, a battery (100 kg) for another job and an inverter (20 kg) for stock.
  const mixed = [panels(JOB, 10), battery(OTHER_JOB), inverter(null)];

  it('shares the freight by weight over every line on the order', () => {
    expect(splitFreight({ freightCents: 16_000, lines: mixed })).toEqual({ ok: true, shares: [10_000, 5_000, 1_000] });
  });

  it('rounds the shares to whole cents that add up to the freight exactly', () => {
    // Three lines of 20 kg each: 333.33 cents each. The cent left over goes to the first line.
    const three = [panels(JOB, 1), inverter(JOB), railKits(null, 4)];
    expect(splitFreight({ freightCents: 1_000, lines: three })).toEqual({ ok: true, shares: [334, 333, 333] });
    // 333.67 cents each: two cents are left over, for the first two lines.
    expect(splitFreight({ freightCents: 1_001, lines: three })).toEqual({ ok: true, shares: [334, 334, 333] });
    // The cent left over goes to the line that lost the most to the rounding, wherever it is.
    expect(splitFreight({ freightCents: 1_000, lines: [panels(JOB, 1), panels(null, 2)] })).toEqual({ ok: true, shares: [333, 667] });
    expect(splitFreight({ freightCents: 1_000, lines: [panels(null, 2), panels(JOB, 1)] })).toEqual({ ok: true, shares: [667, 333] });
  });

  it('adds up to the freight on any order, however the weights fall', () => {
    const weights = [1, 7, 13, 20_000, 333, 999_999, 2, 45_000];
    for (const freightCents of [0, 1, 7, 99, 1_000, 16_001, 123_457, 99_999_999]) {
      for (let n = 1; n <= weights.length; n++) {
        const lines = weights.slice(0, n).map((w, i) => poLine(i % 2 ? JOB : null, `eq_${i}`, `Item ${i}`, i + 1, w));
        const split = splitFreight({ freightCents, lines });
        if (!split.ok) throw new Error('the freight could not be shared out');
        expect(split.shares.reduce((sum, x) => sum + x, 0)).toBe(freightCents);
        // No share is more than a cent away from its exact part.
        const total = lines.reduce((sum, l) => sum + l.quantity * l.weightGrams!, 0);
        split.shares.forEach((x, i) => expect(Math.abs(x - (freightCents * lines[i]!.quantity * lines[i]!.weightGrams!) / total)).toBeLessThan(1));
      }
    }
  });

  it('cannot share freight that has not been entered', () => {
    expect(splitFreight({ freightCents: null, lines: mixed })).toEqual({ ok: false, reason: 'NO_FREIGHT' });
    // Without the freight there is nothing to share, whatever the weights.
    expect(splitFreight({ freightCents: null, lines: [railKits(null, 4, null)] })).toEqual({ ok: false, reason: 'NO_FREIGHT' });
  });

  it('shares free delivery as nothing for every line', () => {
    // Zero is freight that has been entered, not freight that is missing.
    expect(splitFreight({ freightCents: 0, lines: mixed })).toEqual({ ok: true, shares: [0, 0, 0] });
  });

  it('needs a weight for every item, and names each item without one once, in order', () => {
    const lines = [panels(JOB, 10), railKits(JOB, 4, null), poLine(null, 'eq_isolator', 'Isolator', 2, 0), railKits(null, 2, null), poLine(null, 'eq_cable', 'Cable 6 mm', 1, -5)];
    expect(splitFreight({ freightCents: 5_000, lines })).toEqual({ ok: false, reason: 'NO_WEIGHT', unweighed: ['Rail kit', 'Isolator', 'Cable 6 mm'] });
  });

  it('has nothing to share on an order without lines', () => {
    expect(splitFreight({ freightCents: 5_000, lines: [] })).toEqual({ ok: true, shares: [] });
  });
});

const goodsLine = (over: Partial<CostLine> = {}): CostLine => ({ name: 'Panel 440 W', equipmentId: PANEL, category: 'PANEL', quantity: 10, fromStock: 0, otherSupply: 0, ordered: 0, writtenOff: 0, onSite: 0, sentOrUsed: 0, priceCents: 15_000, priceFixed: false, ...over });
const batteryLine = (over: Partial<CostLine> = {}) => goodsLine({ name: 'Battery 13.5 kWh', equipmentId: BATTERY, category: 'BATTERY', quantity: 1, priceCents: 900_000, ...over });
const diverterLine = (over: Partial<CostLine> = {}) => goodsLine({ name: 'Surge diverter', equipmentId: null, category: 'OTHER', quantity: 2, priceCents: null, ...over });
const costOf = (input: Partial<JobCostInput>) => jobCost({ orderId: JOB, goods: [], purchaseOrders: [], stockFreight: new Map(), manual: [], done: false, cancelled: false, ...input });
const po = (poNumber: string, orderedOn: string, freightCents: number | null, lines: PoLine[]): FreightOrder => ({ poNumber, orderedOn: day(orderedOn), freightCents, lines });
const cost = (id: string, kind: ManualCost['kind'], amountCents: number, note = ''): ManualCost => ({ id, kind, amountCents, note });
/** The freight entries in label order: the rules do not fix the order they come in. */
const freightOf = (r: JobCostBreakdown) => [...r.freight].sort((a, b) => a.label.localeCompare(b.label));
/** Strings in a fixed order, for lists whose order the rules do not fix. */
const sorted = (xs: readonly string[]) => [...xs].sort();

describe("the cost of a job's goods", () => {
  it('prices each line at what one costs, for every unit', () => {
    const r = costOf({ goods: [goodsLine(), batteryLine({ priceFixed: true })] });
    expect(r.goods).toEqual([
      { name: 'Panel 440 W', category: 'PANEL', units: 10, writtenOff: 0, extra: 0, priceCents: 15_000, amountCents: 150_000, priceFixed: false },
      { name: 'Battery 13.5 kWh', category: 'BATTERY', units: 1, writtenOff: 0, extra: 0, priceCents: 900_000, amountCents: 900_000, priceFixed: true },
    ]);
    expect(r.totalCents).toBe(1_050_000);
    expect(r.warnings).toEqual([]);
    expect(r.notes).toEqual([]);
  });

  it('pays nothing for what came another way', () => {
    // The electrician brought two of the ten panels.
    expect(costOf({ goods: [goodsLine({ otherSupply: 2 })] }).goods[0]).toMatchObject({ units: 8, amountCents: 120_000 });
    // More came another way than the line asks for: nothing to pay, and never less than nothing.
    expect(costOf({ goods: [goodsLine({ otherSupply: 12 })] }).goods[0]).toMatchObject({ units: 0, amountCents: 0 });
  });

  it('still counts the price of units taken from stock', () => {
    // They were bought for stock earlier; the job that takes them carries what they cost.
    expect(costOf({ goods: [goodsLine({ fromStock: 4 })] }).goods[0]).toMatchObject({ units: 10, amountCents: 150_000 });
  });

  it('counts the units written off for the job on top of what it needed: they were bought for it all the same', () => {
    // One of the ten panels was found broken at the warehouse and replaced.
    expect(costOf({ goods: [goodsLine({ writtenOff: 1 })] }).goods[0]).toEqual({ name: 'Panel 440 W', category: 'PANEL', units: 11, writtenOff: 1, extra: 0, priceCents: 15_000, amountCents: 165_000, priceFixed: false });
    // Whether the replacement came from stock or was ordered, and whatever came another way.
    expect(costOf({ goods: [goodsLine({ fromStock: 11, writtenOff: 1 })] }).goods[0]).toMatchObject({ units: 11, amountCents: 165_000 });
    expect(costOf({ goods: [goodsLine({ otherSupply: 2, writtenOff: 3 })] }).goods[0]).toMatchObject({ units: 11, writtenOff: 3, amountCents: 165_000 });
  });

  it('counts what went to the site beyond what the job needs: it does not come back', () => {
    // Twelve were ordered for a list of ten. All of them came in on the site, or were sent there from a warehouse.
    for (const went of [{ onSite: 12 }, { sentOrUsed: 12 }]) {
      const r = costOf({ goods: [goodsLine({ ordered: 12, ...went })], purchaseOrders: [po('1047', '2026-11-04', 12_000, [panels(JOB, 12)])] });
      expect(r.goods).toEqual([{ name: 'Panel 440 W', category: 'PANEL', units: 12, writtenOff: 0, extra: 2, priceCents: 15_000, amountCents: 180_000, priceFixed: false }]);
      expect(r.freight).toEqual([{ label: 'PO 1047', amountCents: 12_000 }]);
    }
    // The line was lowered to eight once ten had gone to the site, and one more was written off at the warehouse.
    expect(costOf({ goods: [goodsLine({ quantity: 8, onSite: 6, sentOrUsed: 4, writtenOff: 1 })] }).goods[0]).toMatchObject({ units: 11, writtenOff: 1, extra: 2 });
    // Two came with the electrician, and ten were delivered all the same.
    expect(costOf({ goods: [goodsLine({ otherSupply: 2, onSite: 10 })] }).goods[0]).toMatchObject({ units: 10, extra: 2 });
  });

  it('does not count what the job holds at a warehouse beyond what it needs: that goes back to free stock', () => {
    // Twelve came in at a warehouse for a list of ten. Before any left it, and once ten were sent or used.
    expect(costOf({ goods: [goodsLine({ ordered: 12 })] }).goods[0]).toMatchObject({ units: 10, extra: 0, amountCents: 150_000 });
    expect(costOf({ goods: [goodsLine({ ordered: 12, sentOrUsed: 10 })] }).goods[0]).toMatchObject({ units: 10, extra: 0, amountCents: 150_000 });
  });

  it('leaves a line without a price out of the total, and says why', () => {
    const r = costOf({ goods: [goodsLine(), batteryLine({ priceCents: null }), diverterLine()] });
    expect(r.goods.map((g) => g.amountCents)).toEqual([150_000, null, null]);
    expect(r.totalCents).toBe(150_000);
    expect(sorted(r.warnings)).toEqual(sorted(['No price for Battery 13.5 kWh in the catalogue.', 'Surge diverter is not in the catalogue, so it has no price.']));
  });

  it('goes by what the job’s own orders say one costs, and by the catalogue for everything else', () => {
    // All ten came on one order with a price of its own.
    expect(costOf({ goods: [goodsLine({ ordered: 10, orderLines: [{ units: 10, priceCents: 14_000 }] })] }).goods[0]).toEqual({ name: 'Panel 440 W', category: 'PANEL', units: 10, writtenOff: 0, extra: 0, priceCents: 14_000, amountCents: 140_000, priceFixed: false });
    // Six on one order, two on another without a price, two from stock: what costs the same stands together.
    const mixed = costOf({ goods: [goodsLine({ ordered: 8, fromStock: 2, priceFixed: true, orderLines: [{ units: 6, priceCents: 14_000 }, { units: 2, priceCents: null }] })] });
    expect(mixed.goods[0]).toEqual({ name: 'Panel 440 W', category: 'PANEL', units: 10, writtenOff: 0, extra: 0, priceCents: null, amountCents: 144_000, priceFixed: true, prices: [{ units: 6, priceCents: 14_000 }, { units: 4, priceCents: 15_000 }] });
    expect(mixed.totalCents).toBe(144_000);
    // More ordered than it needs: only what it needs counts, what arrived first before the rest.
    expect(costOf({ goods: [goodsLine({ ordered: 12, orderLines: [{ units: 8, priceCents: 14_000 }, { units: 4, priceCents: 16_000 }] })] }).goods[0]).toMatchObject({ units: 10, amountCents: 8 * 14_000 + 2 * 16_000 });
    // A price on the order does for a thing the catalogue has none for, and the rest of it is named.
    const partly = costOf({ goods: [batteryLine({ quantity: 2, priceCents: null, ordered: 1, orderLines: [{ units: 1, priceCents: 655_000 }] })] });
    expect(partly.goods[0]).toMatchObject({ amountCents: 655_000, prices: [{ units: 1, priceCents: 655_000 }, { units: 1, priceCents: null }] });
    expect(partly.warnings).toEqual(['No price for Battery 13.5 kWh in the catalogue.']);
    expect(costOf({ goods: [batteryLine({ priceCents: null, ordered: 1, orderLines: [{ units: 1, priceCents: 655_000 }] })] }).warnings).toEqual([]);
  });

  it('knows no price for a line that is not in the catalogue, even when one is given', () => {
    const r = costOf({ goods: [diverterLine({ priceCents: 4_500, priceFixed: true })] });
    expect(r.goods).toEqual([{ name: 'Surge diverter', category: 'OTHER', units: 2, writtenOff: 0, extra: 0, priceCents: null, amountCents: null, priceFixed: true }]);
    expect(r.totalCents).toBe(0);
    expect(r.warnings).toEqual(['Surge diverter is not in the catalogue, so it has no price.']);
  });

  it('does not ask for the price of a line that came wholly another way', () => {
    const r = costOf({ goods: [diverterLine({ otherSupply: 2 })] });
    expect(r.goods).toEqual([{ name: 'Surge diverter', category: 'OTHER', units: 0, writtenOff: 0, extra: 0, priceCents: null, amountCents: null, priceFixed: false }]);
    expect(r.warnings).toEqual([]);
  });
});

describe('the freight a job carries', () => {
  it('carries the share of its own lines on an order, by weight', () => {
    // The battery for another job and the inverter for stock share the order's freight, but not with this job.
    const r = costOf({ goods: [goodsLine()], purchaseOrders: [po('1041', '2026-11-02', 16_000, [panels(JOB, 10), battery(OTHER_JOB), inverter(null)])] });
    expect(r.freight).toEqual([{ label: 'PO 1041', amountCents: 10_000 }]);
    expect(r.totalCents).toBe(150_000 + 10_000);
    expect(r.warnings).toEqual([]);
  });

  it('adds up the shares of its lines on an order', () => {
    // Three lines of 20 kg: 333.33 cents each. The cent left over goes to the first line, so the
    // job's two lines carry 667, and the line for stock 333.
    const r = costOf({
      goods: [goodsLine({ quantity: 1 }), goodsLine({ name: 'Hybrid inverter 8 kW', equipmentId: INVERTER, category: 'INVERTER', quantity: 1, priceCents: 200_000 })],
      purchaseOrders: [po('1042', '2026-11-03', 1_000, [panels(JOB, 1), inverter(JOB), railKits(null, 4)])],
    });
    expect(r.freight).toEqual([{ label: 'PO 1042', amountCents: 667 }]);
  });

  it('carries the whole share of every line ordered for it, spares included', () => {
    // Ten on the list, two from stock and one from the electrician: seven to order. Twelve were ordered.
    const r = costOf({
      goods: [goodsLine({ fromStock: 2, otherSupply: 1, ordered: 12 })],
      stockFreight: new Map([[PANEL, { cents: 1_000, units: 10 }]]),
      purchaseOrders: [po('1043', '2026-11-04', 9_000, [panels(JOB, 12), panels(null, 6)])],
    });
    // All twelve came in for the job: their freight is not left to anyone else. The six for stock
    // carry theirs into the stock's freight. Its own order covers all it needs, so the two it takes
    // from stock carry none: they go back to free stock when the job is done.
    expect(r.freight).toEqual([{ label: 'PO 1043', amountCents: 6_000 }]);
    // The goods are what it needed: the spares go back to stock when the job is done.
    expect(r.goods[0]).toMatchObject({ units: 9, extra: 0, amountCents: 135_000 });
  });

  it('carries the freight of what replaced the goods written off for it', () => {
    // Ten panels came in for the job; one was found broken and another was ordered for it.
    const r = costOf({
      goods: [goodsLine({ writtenOff: 1 })],
      purchaseOrders: [po('1044', '2026-11-04', 5_000, [panels(JOB, 10), panels(null, 10)]), po('1045', '2026-11-12', 1_500, [panels(JOB, 1)])],
    });
    expect(freightOf(r)).toEqual([
      { label: 'PO 1044', amountCents: 2_500 },
      { label: 'PO 1045', amountCents: 1_500 },
    ]);
    expect(r.goods[0]).toMatchObject({ units: 11, writtenOff: 1, amountCents: 165_000 });
  });

  it('lists its orders oldest first, and those of the same day by their number', () => {
    const older = po('1047', '2026-11-02', 4_000, [panels(JOB, 6), panels(null, 4)]);
    const newer = po('1052', '2026-11-16', 6_000, [panels(JOB, 6)]);
    const sameDay = po('1049', '2026-11-02', 1_000, [panels(JOB, 1)]);
    // Each order carries the job's whole share, whatever the job needed.
    expect(costOf({ goods: [goodsLine()], purchaseOrders: [newer, sameDay, older] }).freight).toEqual([
      { label: 'PO 1047', amountCents: 2_400 },
      { label: 'PO 1049', amountCents: 1_000 },
      { label: 'PO 1052', amountCents: 6_000 },
    ]);
  });

  it('leaves an order whose freight cannot be shared out yet to its warning, without changing what the others carry', () => {
    const newer = po('1052', '2026-11-16', 6_000, [panels(JOB, 6)]);
    const noFreight = costOf({ goods: [goodsLine()], purchaseOrders: [newer, po('1047', '2026-11-02', null, [panels(JOB, 6)])] });
    expect(noFreight.freight).toEqual([{ label: 'PO 1052', amountCents: 6_000 }]);
    expect(noFreight.warnings).toEqual(['PO 1047: no freight entered yet.']);
    // The same when another item on the older order has no weight yet.
    const noWeight = costOf({
      goods: [goodsLine(), goodsLine({ name: 'Rail kit', equipmentId: RAIL, quantity: 4, priceCents: 9_000 })],
      purchaseOrders: [newer, po('1047', '2026-11-02', 4_000, [panels(JOB, 6), railKits(JOB, 4, null)])],
    });
    expect(noWeight.freight).toEqual([{ label: 'PO 1052', amountCents: 6_000 }]);
    expect(noWeight.warnings).toEqual(['PO 1047: the freight is shared out once every item on it has a weight (Rail kit).']);
  });

  it('carries the share of every line for it on an order, two of the same item included', () => {
    const r = costOf({ goods: [goodsLine()], purchaseOrders: [po('1065', '2026-11-05', 12_000, [panels(JOB, 8), panels(JOB, 8), panels(null, 4)])] });
    expect(r.freight).toEqual([{ label: 'PO 1065', amountCents: 9_600 }]);
  });

  it('carries the freight of goods ordered for the job that are not on its list', () => {
    // The rail kits are not on the job's list, but they came in for it: 20 kg of the 240, on top of the panels' 200.
    const r = costOf({ goods: [goodsLine()], purchaseOrders: [po('1066', '2026-11-06', 3_300, [panels(JOB, 10), railKits(JOB, 4), railKits(null, 4)])] });
    expect(r.freight).toEqual([{ label: 'PO 1066', amountCents: 2_750 + 275 }]);
  });

  it('passes over orders without lines for the job, without a word', () => {
    const r = costOf({
      goods: [goodsLine()],
      purchaseOrders: [
        po('1060', '2026-11-07', null, [battery(OTHER_JOB), inverter(null)]),
        po('1061', '2026-11-08', 5_000, [railKits(null, 4, null)]),
        po('1062', '2026-11-09', 2_000, [panels(OTHER_JOB, 10)]),
      ],
    });
    expect(r.freight).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('names the orders whose freight cannot be shared out yet, and leaves them out', () => {
    const r = costOf({
      goods: [goodsLine(), batteryLine()],
      purchaseOrders: [po('1063', '2026-11-10', null, [panels(JOB, 10)]), po('1064', '2026-11-11', 7_000, [poLine(JOB, BATTERY, 'Battery 13.5 kWh', 1, null), railKits(null, 4, 0)])],
    });
    expect(r.freight).toEqual([]);
    expect(sorted(r.warnings)).toEqual(sorted(['PO 1063: no freight entered yet.', 'PO 1064: the freight is shared out once every item on it has a weight (Battery 13.5 kWh, Rail kit).']));
    expect(r.totalCents).toBe(1_050_000);
  });

  it('charges units taken from stock with what their stock orders carried, per unit', () => {
    // Three panels for stock came in for 10.00 of freight: four of them carry 13.33.
    const r = costOf({ goods: [goodsLine({ fromStock: 4 })], stockFreight: new Map([[PANEL, { cents: 1_000, units: 3 }]]) });
    expect(r.freight).toEqual([{ label: 'From stock: 4 × Panel 440 W', amountCents: 1_333 }]);
    expect(r.notes).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.totalCents).toBe(150_000 + 1_333);
  });

  it("charges the stock's freight for what the job's own orders do not cover, up to what it takes from stock", () => {
    const stockFreight = new Map([[PANEL, { cents: 1_000, units: 10 }]]);
    // Ten on the list, four from stock and eight ordered for it: the eight cover what they can, stock
    // the other two. The same before the job is done and once its ten have left the warehouse.
    for (const sentOrUsed of [0, 10]) {
      const r = costOf({ goods: [goodsLine({ fromStock: 4, ordered: 8, sentOrUsed })], stockFreight });
      expect(r.freight).toEqual([{ label: 'From stock: 2 × Panel 440 W', amountCents: 200 }]);
      expect(r.goods[0]).toMatchObject({ units: 10, extra: 0 });
    }
    // The line was lowered to six once its own six had come in on the site: the four it took from
    // stock go back to free stock when it is done, and carry nothing here, before or after.
    for (const done of [false, true]) {
      const r = costOf({ goods: [goodsLine({ quantity: 6, fromStock: 4, ordered: 6, onSite: 6 })], stockFreight, purchaseOrders: [po('1046', '2026-11-05', 6_000, [panels(JOB, 6)])], done });
      expect(r.freight).toEqual([{ label: 'PO 1046', amountCents: 6_000 }]);
      expect(r.goods[0]).toMatchObject({ units: 6, extra: 0, amountCents: 90_000 });
    }
  });

  it('charges what replaced a unit written off with the freight it came with: from stock, or on its order', () => {
    const stockFreight = new Map([[PANEL, { cents: 1_000, units: 10 }]]);
    // Four on the list, all from stock; one was written off and replaced from stock. Once the job is
    // done, the four it needed were used.
    for (const sentOrUsed of [0, 4]) {
      const r = costOf({ goods: [goodsLine({ quantity: 4, fromStock: 5, writtenOff: 1, sentOrUsed })], stockFreight, done: sentOrUsed > 0 });
      expect(r.goods[0]).toMatchObject({ units: 5, writtenOff: 1, extra: 0 });
      expect(r.freight).toEqual([{ label: 'From stock: 5 × Panel 440 W', amountCents: 500 }]);
    }
    // One on the list, ordered; it was written off and another was ordered: nothing comes from stock.
    for (const sentOrUsed of [0, 1]) {
      const r = costOf({ goods: [goodsLine({ quantity: 1, ordered: 2, writtenOff: 1, sentOrUsed })], stockFreight });
      expect(r.goods[0]).toMatchObject({ units: 2, writtenOff: 1, extra: 0 });
      expect(r.freight).toEqual([]);
    }
  });

  it('charges a job done before its goods were followed with all it took from stock', () => {
    // No purchase order, and nothing on record of what left a warehouse for it.
    const r = costOf({ goods: [goodsLine({ fromStock: 4 })], stockFreight: new Map([[PANEL, { cents: 1_000, units: 10 }]]), done: true });
    expect(r.goods[0]).toMatchObject({ units: 10, extra: 0 });
    expect(r.freight).toEqual([{ label: 'From stock: 4 × Panel 440 W', amountCents: 400 }]);
  });

  it('notes, without warning, units from stock whose freight is not known', () => {
    const r = costOf({
      goods: [goodsLine({ fromStock: 4 }), batteryLine({ fromStock: 1 }), diverterLine({ fromStock: 2 })],
      stockFreight: new Map([[BATTERY, { cents: 5_000, units: 0 }]]),
    });
    expect(r.freight).toEqual([]);
    expect(r.notes).toHaveLength(2);
    expect(r.notes).toEqual(expect.arrayContaining([expect.stringMatching(/^4 × Panel 440 W from stock carry no freight/), expect.stringMatching(/^1 × Battery 13\.5 kWh from stock carry no freight/)]));
    // The line that is not in the catalogue is named for its missing price only.
    expect(r.warnings).toEqual(['Surge diverter is not in the catalogue, so it has no price.']);
  });

  it('gives the reason units from stock carry no freight as of the stock the job goes by: now, when it was done, or when it was cancelled', () => {
    // Four panels from stock, all of them gone to the site, and no stock order of them to go by.
    const goods = [goodsLine({ quantity: 4, fromStock: 4, sentOrUsed: 4 })];
    const open = costOf({ goods });
    expect(open.freight).toEqual([]);
    expect(open.notes).toEqual(['4 × Panel 440 W from stock carry no freight: no stock order of it with its freight shared out has come in.']);
    // A job that is done or cancelled goes by the stock as it stood then: a stock order may have come in since.
    const done = costOf({ goods, done: true });
    expect(done.freight).toEqual([]);
    expect(done.notes).toEqual(['4 × Panel 440 W from stock carry no freight: no stock order of it with its freight shared out was in stock when the job was done.']);
    const cancelled = costOf({ goods, cancelled: true });
    expect(cancelled.freight).toEqual([]);
    expect(cancelled.notes).toEqual([
      'The order was cancelled: only the goods that went to the site or were written off are counted. The rest went back to stock.',
      '4 × Panel 440 W from stock carry no freight: no stock order of it with its freight shared out was in stock when the order was cancelled.',
    ]);
  });
});

describe('the cost of a cancelled order', () => {
  it('counts only the goods that went to its site or were written off, and says so', () => {
    const r = costOf({
      cancelled: true,
      // Ten panels on the list: three came in on its site, two were sent there from a warehouse and
      // one was written off; the rest went back to stock. Nothing of the battery left a warehouse.
      goods: [goodsLine({ onSite: 3, sentOrUsed: 2, writtenOff: 1 }), batteryLine()],
      purchaseOrders: [po('1080', '2026-11-02', 1_000, [panels(JOB, 3), panels(null, 7)])],
      stockFreight: new Map([[PANEL, { cents: 1_000, units: 10 }]]),
      manual: [cost('jc_1', 'DELIVERY', 12_000)],
    });
    expect(r.goods).toEqual([
      { name: 'Panel 440 W', category: 'PANEL', units: 6, writtenOff: 1, extra: 0, priceCents: 15_000, amountCents: 90_000, priceFixed: false },
      { name: 'Battery 13.5 kWh', category: 'BATTERY', units: 0, writtenOff: 0, extra: 0, priceCents: 900_000, amountCents: 0, priceFixed: false },
    ]);
    // The line still with it carries its share; the units that left a warehouse for it carry the stock's freight.
    expect(freightOf(r)).toEqual([
      { label: 'From stock: 3 × Panel 440 W', amountCents: 300 },
      { label: 'PO 1080', amountCents: 300 },
    ]);
    // The costs entered by hand stay.
    expect(r.totalCents).toBe(90_000 + 300 + 300 + 12_000);
    expect(r.notes).toEqual(['The order was cancelled: only the goods that went to the site or were written off are counted. The rest went back to stock.']);
    expect(r.warnings).toEqual([]);
  });

  it('counts nothing of goods that all went back to stock', () => {
    const r = costOf({ cancelled: true, goods: [goodsLine({ fromStock: 4 })], stockFreight: new Map([[PANEL, { cents: 1_000, units: 10 }]]) });
    expect(r.goods[0]).toMatchObject({ units: 0, amountCents: 0 });
    expect(r.freight).toEqual([]);
    expect(r.totalCents).toBe(0);
  });
});

describe('what else a job costs, and its total', () => {
  it('comes to nothing for a job with nothing on record', () => {
    expect(costOf({})).toEqual({ goods: [], freight: [], manual: [], totalCents: 0, warnings: [], notes: [] });
  });

  it('lists the costs entered by hand as they are, and adds them in', () => {
    const manual = [cost('jc_1', 'DELIVERY', 12_000, 'Ute hire to the site'), cost('jc_2', 'INSTALLATION', 85_000)];
    const r = costOf({ goods: [goodsLine()], manual });
    expect(r.manual).toEqual(manual);
    expect(r.totalCents).toBe(150_000 + 12_000 + 85_000);
  });

  it('asks for the installation cost once the job is done', () => {
    expect(costOf({ done: true }).warnings).toEqual(['No installation cost entered.']);
    // A delivery is not the installation.
    expect(costOf({ done: true, manual: [cost('jc_1', 'DELIVERY', 12_000)] }).warnings).toEqual(['No installation cost entered.']);
    expect(costOf({ done: true, manual: [cost('jc_2', 'INSTALLATION', 85_000)] }).warnings).toEqual([]);
    // Before the job is done there is nothing to ask for yet.
    expect(costOf({ done: false }).warnings).toEqual([]);
  });

  it('adds up every figure it has and leaves out, rather than guesses, the ones it does not have', () => {
    const r = costOf({
      // Ten panels, four of them from stock and six ordered; a battery without a price; a part that is not in the catalogue.
      goods: [goodsLine({ fromStock: 4, ordered: 6 }), batteryLine({ priceCents: null, ordered: 1 }), diverterLine()],
      purchaseOrders: [po('1041', '2026-11-02', 16_000, [panels(JOB, 6), battery(OTHER_JOB), inverter(null)]), po('1044', '2026-11-05', null, [battery(JOB)])],
      stockFreight: new Map([[PANEL, { cents: 1_000, units: 3 }]]),
      manual: [cost('jc_1', 'DELIVERY', 12_000), cost('jc_2', 'INSTALLATION', 85_000)],
      done: true,
    });
    expect(freightOf(r)).toEqual([
      { label: 'From stock: 4 × Panel 440 W', amountCents: 1_333 },
      { label: 'PO 1041', amountCents: 8_000 },
    ]);
    // Panels, the freight of the order and of the stock, delivery and installation.
    expect(r.totalCents).toBe(150_000 + 8_000 + 1_333 + 12_000 + 85_000);
    expect(sorted(r.warnings)).toEqual(sorted(['No price for Battery 13.5 kWh in the catalogue.', 'Surge diverter is not in the catalogue, so it has no price.', 'PO 1044: no freight entered yet.']));
    expect(r.notes).toEqual([]);
  });
});

describe('the freight stock orders carried', () => {
  type ArrivedLine = ArrivedFreightOrder['lines'][number];
  /** A moment, as a day and a time: "2026-12-10 18:00". The rules compare moments as they are, so any zone will do. */
  const at = (s: string) => new Date(`${s.replace(' ', 'T')}:00Z`);
  /**
   * A line that arrived on a day, or is on its way (null). `stockSince`: the moment a line ordered
   * for a job became stock; null for a line for stock from the start.
   */
  const arrived = (line: PoLine, on: string | null, stockSince: string | null = null): ArrivedLine => ({ ...line, arrivedOn: on === null ? null : day(on), stockSince: stockSince === null ? null : at(stockSince) });
  /** A job done at a moment: the day, and the moment. */
  const done = (s: string): JobClosed => ({ day: day(s.slice(0, 10)), at: at(s), cancelled: false });
  /** An order cancelled at a moment. */
  const cancelled = (s: string): JobClosed => ({ ...done(s), cancelled: true });
  const stockPo = (poNumber: string, freightCents: number | null, lines: ArrivedLine[]): ArrivedFreightOrder => ({ poNumber, orderedOn: day('2026-11-01'), freightCents, lines });
  /** One battery that came in with 3,000 of freight. */
  const oneBattery = new Map([[BATTERY, { cents: 3_000, units: 1 }]]);

  it("adds up each item's share and units over the stock lines that arrived", () => {
    const orders = [
      // The panels and the inverter are for stock; the battery is for a job and only takes its part of the weight.
      stockPo('1070', 16_000, [arrived(panels(null, 10), '2026-11-10'), arrived(battery(JOB), '2026-11-10'), arrived(inverter(null), '2026-11-10')]),
      stockPo('1071', 2_000, [arrived(panels(null, 5), '2026-11-20')]),
    ];
    expect(stockFreightOf(orders, null)).toEqual(
      new Map([
        [PANEL, { cents: 12_000, units: 15 }],
        [INVERTER, { cents: 1_000, units: 1 }],
      ]),
    );
  });

  it('leaves out stock lines still on their way', () => {
    const orders = [stockPo('1072', 4_000, [arrived(panels(null, 6), '2026-12-01'), arrived(panels(null, 4), null)])];
    expect(stockFreightOf(orders, null)).toEqual(new Map([[PANEL, { cents: 2_400, units: 6 }]]));
  });

  it('counts for a job that is done or cancelled only what arrived on or before the day it was closed, at whatever time', () => {
    // A job keeps the figure it had when it was closed. Of an arrival only the day is known.
    const orders = [stockPo('1073', 3_000, [arrived(battery(null), '2026-12-10')]), stockPo('1074', 2_000, [arrived(battery(null), '2026-12-12')])];
    for (const closed of [done, cancelled]) {
      expect(stockFreightOf(orders, closed('2026-12-09 23:59'))).toEqual(new Map());
      expect(stockFreightOf(orders, closed('2026-12-10 00:01'))).toEqual(oneBattery);
      expect(stockFreightOf(orders, closed('2026-12-11 12:00'))).toEqual(oneBattery);
      expect(stockFreightOf(orders, closed('2026-12-12 08:00'))).toEqual(new Map([[BATTERY, { cents: 5_000, units: 2 }]]));
    }
    expect(stockFreightOf(orders, null)).toEqual(new Map([[BATTERY, { cents: 5_000, units: 2 }]]));
  });

  it('counts a line ordered for a job for a job done strictly after the moment it became stock, and for an order cancelled at that moment or after it', () => {
    // A battery came in for a job on 10 December, and became stock at 18:00 the same day.
    const orders = [stockPo('1077', 3_000, [arrived(battery(null), '2026-12-10', '2026-12-10 18:00')])];
    // A job closed at noon keeps the figure it had, whether it was done or cancelled.
    for (const closed of [done, cancelled]) expect(stockFreightOf(orders, closed('2026-12-10 12:00'))).toEqual(new Map());
    // An order cancelled at that very moment is the one that sent the battery to stock as it was cancelled: what left a
    // warehouse for it was its goods, and it counts the battery. A job done at that very moment sent it to stock as it
    // was done, while it was still on order: not in its figure.
    expect(stockFreightOf(orders, cancelled('2026-12-10 18:00'))).toEqual(oneBattery);
    expect(stockFreightOf(orders, done('2026-12-10 18:00'))).toEqual(new Map());
    for (const closed of [done, cancelled]) {
      expect(stockFreightOf(orders, closed('2026-12-10 18:01'))).toEqual(oneBattery);
      expect(stockFreightOf(orders, closed('2026-12-13 09:00'))).toEqual(oneBattery);
    }
    // Stock since 09:00: a job done at noon the same day counts it.
    expect(stockFreightOf([stockPo('1078', 3_000, [arrived(battery(null), '2026-12-10', '2026-12-10 09:00')])], done('2026-12-10 12:00'))).toEqual(oneBattery);
  });

  it('counts for a cancelled order what it sent to stock still on order, once that is marked as arrived on or before the day it was cancelled', () => {
    // Still on order when the order was cancelled at 18:00 on 10 December: stock from that very moment.
    const arrivedOn = (on: string | null) => [stockPo('1082', 3_000, [arrived(battery(null), on, '2026-12-10 18:00')])];
    expect(stockFreightOf(arrivedOn(null), cancelled('2026-12-10 18:00'))).toEqual(new Map());
    // Marked as arrived later, on the 9th or the 10th, it counts, as any arrival entered later does; on the 11th, the day after, it does not.
    expect(stockFreightOf(arrivedOn('2026-12-09'), cancelled('2026-12-10 18:00'))).toEqual(oneBattery);
    expect(stockFreightOf(arrivedOn('2026-12-10'), cancelled('2026-12-10 18:00'))).toEqual(oneBattery);
    expect(stockFreightOf(arrivedOn('2026-12-11'), cancelled('2026-12-10 18:00'))).toEqual(new Map());
    // A job done at that moment sent it to stock as it was done: whatever day it is marked as arrived on, it is not in its figure.
    for (const on of ['2026-12-09', '2026-12-10']) expect(stockFreightOf(arrivedOn(on), done('2026-12-10 18:00'))).toEqual(new Map());
  });

  it('goes by the moment a line became stock, whatever day it is then marked as arrived on', () => {
    for (const closed of [done, cancelled]) {
      // Stock since its job was cancelled on 13 November, and marked as arrived on the day it came in, the 10th: it was
      // still on order then, or its arrival was undone and marked again. A job closed on the 10th keeps its figure.
      const late = [stockPo('1079', 3_000, [arrived(battery(null), '2026-11-10', '2026-11-13 10:00')])];
      expect(stockFreightOf(late, closed('2026-11-10 12:00'))).toEqual(new Map());
      expect(stockFreightOf(late, closed('2026-11-13 12:00'))).toEqual(oneBattery);
      // Stock while still on order: it counts from the day it arrived.
      const early = [stockPo('1080', 3_000, [arrived(battery(null), '2026-12-10', '2026-12-08 10:00')])];
      expect(stockFreightOf(early, closed('2026-12-09 12:00'))).toEqual(new Map());
      expect(stockFreightOf(early, closed('2026-12-10 12:00'))).toEqual(oneBattery);
    }
  });

  it('counts for a job still open every stock line that arrived, whenever it became stock', () => {
    const orders = [stockPo('1081', 3_000, [arrived(battery(null), '2026-12-10'), arrived(battery(null), '2026-12-10', '2026-12-10 18:00'), arrived(battery(null), '2026-12-12', '2026-12-14 09:00')])];
    expect(stockFreightOf(orders, null)).toEqual(new Map([[BATTERY, { cents: 3_000, units: 3 }]]));
  });

  it('counts nothing from an order whose freight cannot be shared out yet', () => {
    const orders = [
      stockPo('1075', null, [arrived(panels(null, 10), '2026-11-10')]),
      // The panels have a weight, but the rail kits on the same order do not.
      stockPo('1076', 5_000, [arrived(panels(null, 10), '2026-11-10'), arrived(railKits(null, 4, null), '2026-11-10')]),
    ];
    expect(stockFreightOf(orders, null)).toEqual(new Map());
    expect(stockFreightOf([], null)).toEqual(new Map());
  });
});

describe('the wording of a line', () => {
  it('compares wording without case or punctuation, a run of spaces as one', () => {
    expect(lineKey('Panel 440 W')).toBe('panel 440 w');
    // "440W" is not "440 W" here. Matching the quote's words to a catalogue name leaves out the spaces as well.
    expect(lineKey('Panel 440W')).toBe('panel 440w');
    expect(lineKey('  Rail -- kit (4.2 m)  ')).toBe('rail kit 4 2 m');
    expect(lineKey('Isolator,\tDC\n1000V')).toBe('isolator dc 1000v');
    // An underscore is neither a letter nor a digit.
    expect(lineKey('rail_kit')).toBe('rail kit');
  });

  it('keeps letters beyond the plain English ones', () => {
    expect(lineKey('Câble ÉLECTRIQUE')).toBe('câble électrique');
  });

  it('leaves nothing of wording without letters or digits', () => {
    expect(lineKey('—')).toBe('');
    expect(lineKey(' ... ')).toBe('');
    expect(lineKey('')).toBe('');
  });
});

describe('the items read from a quote', () => {
  /** Reads one item: a panel line, with the fields given in place of its own. */
  const read = (raw: Record<string, unknown>) => quoteItemsOf([{ text: 'Panel 440 W', quantity: 20, kind: 'GOODS', catalogueId: PANEL, ...raw }])[0];

  it('reads nothing from a value that is not a list', () => {
    for (const value of [null, undefined, 'Panel 440 W', 42, { text: 'Panel 440 W', quantity: 20 }]) expect(quoteItemsOf(value)).toEqual([]);
  });

  it('reads a well-formed item as it is', () => {
    const items = [
      { text: 'Panel 440 W', quantity: 20, kind: 'GOODS', catalogueId: PANEL },
      { text: 'Installation', quantity: 1, kind: 'WORK', catalogueId: null },
      { text: 'Network connection', quantity: 1, kind: 'FEE', catalogueId: null },
    ];
    expect(quoteItemsOf(items)).toEqual(items);
  });

  it('drops what is not an item, and items without words', () => {
    const items = quoteItemsOf([null, 'Panel 440 W', 7, true, { quantity: 3 }, { text: '' }, { text: ' \n\t ' }, { text: 'Smart meter', quantity: 1 }]);
    expect(items.map((i) => i.text)).toEqual(['Smart meter']);
  });

  it('tidies the words: one space between them, none around them, at most 200 characters', () => {
    expect(read({ text: '  Panel \n 440\t\tW ' })?.text).toBe('Panel 440 W');
    expect(read({ text: 'x'.repeat(250) })?.text).toBe('x'.repeat(200));
    expect(read({ text: 'x'.repeat(200) })?.text).toBe('x'.repeat(200));
  });

  it('leaves out what the database cannot keep, such as a NUL copied from a broken file', () => {
    expect(read({ text: 'Helio 440W\u0000 panel' })?.text).toBe('Helio 440W panel');
    expect(read({ text: 'Panel\u0007 440\u001b W\r' })?.text).toBe('Panel 440 W');
    // Half of a character that takes two goes; a whole one stays.
    expect(read({ text: 'Panel \ud83d 440 W \ude00' })?.text).toBe('Panel 440 W');
    expect(read({ text: 'Panel 440 W ☀️' })?.text).toBe('Panel 440 W ☀️');
    // Cutting at 200 characters does not leave half of one at the end.
    expect(read({ text: `${'x'.repeat(199)}😀` })?.text).toBe('x'.repeat(199));
    // Wording with nothing else in it is no wording.
    expect(quoteItemsOf([{ text: '\u0000\u0001 ', quantity: 1 }])).toEqual([]);
  });

  it('takes a whole number from 1 to 9999, and 1 for anything else', () => {
    const quantity = (q: unknown) => read({ quantity: q })?.quantity;
    expect(quantity(20)).toBe(20);
    expect(quantity(2.4)).toBe(2);
    expect(quantity(2.6)).toBe(3);
    expect(quantity(0)).toBe(1);
    expect(quantity(0.4)).toBe(1);
    expect(quantity(-3)).toBe(1);
    expect(quantity(12_000)).toBe(9999);
    expect(quantity(9999.6)).toBe(9999);
    // Only a finite number counts as a number.
    for (const q of [NaN, Infinity, -Infinity, '4', null, undefined, {}]) expect(quantity(q)).toBe(1);
  });

  it('takes goods for a kind it does not know', () => {
    const kind = (k: unknown) => read({ kind: k })?.kind;
    expect(kind('GOODS')).toBe('GOODS');
    expect(kind('WORK')).toBe('WORK');
    expect(kind('FEE')).toBe('FEE');
    for (const k of ['SERVICE', '', undefined, null, 3]) expect(kind(k)).toBe('GOODS');
  });

  it('keeps the catalogue entry the reading chose only when it names one', () => {
    const catalogueId = (c: unknown) => read({ catalogueId: c })?.catalogueId;
    expect(catalogueId(PANEL)).toBe(PANEL);
    for (const c of ['', undefined, null, 42]) expect(catalogueId(c)).toBeNull();
  });
});

describe('matching what the quote lists to the catalogue', () => {
  const catalogue: CatalogueEntry[] = [
    { id: PANEL, name: 'Panel 440 W', isActive: true },
    { id: INVERTER, name: 'Hybrid inverter 8 kW', isActive: true },
    { id: BATTERY, name: 'Battery 13.5 kWh', isActive: true },
    { id: 'eq_panel_400', name: 'Panel 400 W', isActive: false },
  ];
  const item = (text: string, quantity = 1, kind: LineKind = 'GOODS', catalogueId: string | null = null): QuoteItem => ({ text, quantity, kind, catalogueId });
  const match = (...items: QuoteItem[]) => matchQuoteItems(items, catalogue);

  it('finds the entry by its name, whatever the case, spacing or punctuation', () => {
    expect(match(item('panel - 440 W', 20))).toEqual([{ text: 'panel - 440 W', quantity: 20, kind: 'GOODS', equipmentId: PANEL, name: 'Panel 440 W' }]);
    // Words run together on the quote, or split, are the same name.
    expect(matchQuoteItems([item('Corona 6kW Inverter')], [{ id: 'eq_corona', name: 'Corona 6 kW inverter', isActive: true }])).toEqual([
      { text: 'Corona 6kW Inverter', quantity: 1, kind: 'GOODS', equipmentId: 'eq_corona', name: 'Corona 6 kW inverter' },
    ]);
    expect(match(item('Panel440W', 20))[0]?.equipmentId).toBe(PANEL);
  });

  describe('by what stands in the words, where no entry has exactly that name', () => {
    const entry = (id: string, name: string, model = ''): CatalogueEntry => ({ id, name, model, isActive: true });
    const found = (text: string, ...entries: CatalogueEntry[]) => entryFor(text, entries)?.id ?? null;
    const x10 = entry('x10', 'Corona X 10.0 hybrid inverter');

    it('finds an entry whose name the quote says with something more', () => {
      expect(found('Corona X 10.0 hybrid inverter (10kW)', x10)).toBe('x10');
      expect(found('1 x Corona X 10.0 Hybrid Inverter, supplied and fitted', x10)).toBe('x10');
      // The words of the name in another order.
      expect(found('Hybrid inverter Corona X 10.0', x10)).toBe('x10');
      // A name that says too little is not looked for inside other words: "Battery" stands in many.
      expect(found('Battery isolator and cabling', entry('b', 'Battery'))).toBeNull();
    });

    it('does not take a part of a number for the number', () => {
      expect(found('Corona SG100 inverter', entry('sg10', 'Corona SG10'))).toBeNull();
      expect(found('Corona SG 10 inverter', entry('sg10', 'Corona SG10'))).toBe('sg10');
      expect(found('Panel 440 W black', entry('p44', 'Panel 44'))).toBeNull();
    });

    it('takes the entry that says more where one is part of the other, and none where they only differ', () => {
      const x10s = entry('x10s', 'Corona X 10.0 hybrid inverter S2');
      expect(found('Corona X 10.0 hybrid inverter S2 (10kW)', x10, x10s)).toBe('x10s');
      expect(found('Corona X 10.0 hybrid inverter (10kW)', x10, x10s)).toBe('x10');
      // Two entries that both fit and say different things: a person chooses.
      expect(found('Helio 440 panel black frame', entry('a', 'Helio 440 black'), entry('b', 'Helio 440 frame'))).toBeNull();
    });

    it('goes by a model number, whatever stands between its parts, and not by a size', () => {
      const battery = entry('bat', 'Nimbus battery', 'NB-BAT-13.3P');
      expect(found('Storage NB BAT 13.3P, 13.34kWh usable', battery)).toBeNull();
      expect(found('Storage NB-BAT-13.3P (13.34kWh / 13.34kWh usable)', battery)).toBe('bat');
      expect(found('Something else of 10kW and 440W', entry('k', 'Inverter', '10kW'), entry('w', 'Panel', '440W'))).toBeNull();
    });

    it('leaves out what is switched off', () => {
      expect(entryFor('Corona X 10.0 hybrid inverter (10kW)', [{ ...x10, isActive: false }])).toBeNull();
      expect(entryFor('', [x10])).toBeNull();
    });
  });

  it('prefers the entry the words name over the one the reading chose', () => {
    expect(match(item('Battery 13.5 kWh', 1, 'GOODS', INVERTER))).toEqual([{ text: 'Battery 13.5 kWh', quantity: 1, kind: 'GOODS', equipmentId: BATTERY, name: 'Battery 13.5 kWh' }]);
  });

  it('falls back on the entry the reading chose, if it can still be chosen', () => {
    expect(match(item('8kW hybrid inverter', 1, 'GOODS', INVERTER))).toEqual([{ text: '8kW hybrid inverter', quantity: 1, kind: 'GOODS', equipmentId: INVERTER, name: 'Hybrid inverter 8 kW' }]);
    // An entry that can no longer be chosen, and one that does not exist, match nothing.
    expect(match(item('Panels 400W', 20, 'GOODS', 'eq_panel_400'))).toEqual([{ text: 'Panels 400W', quantity: 20, kind: 'GOODS', equipmentId: null, name: 'Panels 400W' }]);
    expect(match(item('Optimiser', 20, 'GOODS', 'eq_gone'))).toEqual([{ text: 'Optimiser', quantity: 20, kind: 'GOODS', equipmentId: null, name: 'Optimiser' }]);
  });

  it('does not match by name an entry that can no longer be chosen', () => {
    expect(match(item('Panel 400 W', 20))).toEqual([{ text: 'Panel 400 W', quantity: 20, kind: 'GOODS', equipmentId: null, name: 'Panel 400 W' }]);
    // The reading's own choice still counts when the name leads nowhere.
    expect(match(item('Panel 400 W', 20, 'GOODS', PANEL))).toEqual([{ text: 'Panel 400 W', quantity: 20, kind: 'GOODS', equipmentId: PANEL, name: 'Panel 440 W' }]);
  });

  it('never matches work or fees, whatever their words', () => {
    // Fitting the panels is work, even when the quote words it like the panels themselves.
    expect(match(item('Panel 440 W', 20, 'WORK', PANEL), item('Battery 13.5 kWh', 1, 'FEE'))).toEqual([
      { text: 'Panel 440 W', quantity: 20, kind: 'WORK', equipmentId: null, name: 'Panel 440 W' },
      { text: 'Battery 13.5 kWh', quantity: 1, kind: 'FEE', equipmentId: null, name: 'Battery 13.5 kWh' },
    ]);
  });

  it('keeps a thing listed on several lines once, with each line and the wording of the first', () => {
    // The panels on two roofs: lines of their own, added up.
    const [panels, ...rest] = match(item('Panel 440 W, north roof', 10, 'GOODS', PANEL), item('Panel 440 W, west roof', 6, 'GOODS', PANEL));
    expect(rest).toEqual([]);
    expect(panels).toEqual({
      text: 'Panel 440 W, north roof',
      quantity: 16,
      kind: 'GOODS',
      equipmentId: PANEL,
      name: 'Panel 440 W',
      parts: [
        { text: 'Panel 440 W, north roof', quantity: 10 },
        { text: 'Panel 440 W, west roof', quantity: 6 },
      ],
    });
    expect(partsWords(panels!)).toBe('Listed twice on the quote: 10 (Panel 440 W, north roof), 6 (Panel 440 W, west roof)');
    // In the quote's order, among the other things.
    expect(match(item('Panel 440 W', 20), item('Battery 13.5 kWh', 1), item('Solar panels', 18, 'GOODS', PANEL))).toEqual([
      { text: 'Panel 440 W', quantity: 38, kind: 'GOODS', equipmentId: PANEL, name: 'Panel 440 W', parts: [{ text: 'Panel 440 W', quantity: 20 }, { text: 'Solar panels', quantity: 18 }] },
      { text: 'Battery 13.5 kWh', quantity: 1, kind: 'GOODS', equipmentId: BATTERY, name: 'Battery 13.5 kWh' },
    ]);
    // Things that are not in the catalogue are the same when they are of one kind and say the same.
    expect(match(item('Install & commission', 1, 'WORK'), item('install, commission', 2, 'WORK'))).toEqual([
      { text: 'Install & commission', quantity: 3, kind: 'WORK', equipmentId: null, name: 'Install & commission', parts: [{ text: 'Install & commission', quantity: 1 }, { text: 'install, commission', quantity: 2 }] },
    ]);
  });

  it('takes the number of a summary line when the other lines are its detail, in whatever order', () => {
    const summary = item('Solar panels', 16, 'GOODS', PANEL);
    const north = item('Panel 440 W, north roof', 10, 'GOODS', PANEL);
    const west = item('Panel 440 W, west roof', 6, 'GOODS', PANEL);
    for (const lines of [[summary, north, west], [north, west, summary], [north, summary, west]]) {
      const [panels] = match(...lines);
      expect(panels).toMatchObject({ text: lines[0]!.text, quantity: 16, equipmentId: PANEL });
      expect(panels!.parts).toHaveLength(3);
    }
    expect(partsWords(match(summary, north, west)[0]!)).toBe(
      'Listed 3 times on the quote: 16 (Solar panels), 10 (Panel 440 W, north roof), 6 (Panel 440 W, west roof). Taken as 16, as one line seems to cover the others; if they are all separate, it is 32',
    );
    // The same line twice is one line.
    expect(match(item('Panel 440 W', 15), item('Panel 440 W', 15))).toMatchObject([{ quantity: 15, parts: [{ quantity: 15 }, { quantity: 15 }] }]);
  });

  it('says the number it took where one line seems to cover the others, and what they come to if they are all separate', () => {
    // Eight panels on each of two roofs read like one line written twice: taken as 8, which the words say.
    const [roofs] = match(item('Panel 440 W, north roof', 8, 'GOODS', PANEL), item('Panel 440 W, west roof', 8, 'GOODS', PANEL));
    expect(roofs).toMatchObject({ quantity: 8, equipmentId: PANEL });
    expect(partsWords(roofs!)).toBe('Listed twice on the quote: 8 (Panel 440 W, north roof), 8 (Panel 440 W, west roof). Taken as 8, as one line seems to cover the others; if they are all separate, it is 16');
    // Lines that are added up say nothing more, also where the sum is more than a line can hold.
    expect(partsWords(match(item('Panel 440 W, north roof', 10, 'GOODS', PANEL), item('Panel 440 W, west roof', 6, 'GOODS', PANEL))[0]!)).toBe(
      'Listed twice on the quote: 10 (Panel 440 W, north roof), 6 (Panel 440 W, west roof)',
    );
    const [many] = match(item('Panel 440 W', 9000), item('Panel 440 W, spares', 5000, 'GOODS', PANEL));
    expect(many).toMatchObject({ quantity: 9999 });
    expect(partsWords(many!)).toBe('Listed twice on the quote: 9000 (Panel 440 W), 5000 (Panel 440 W, spares)');
  });

  it('takes goods it found no entry for as the entry another line in the same words is', () => {
    // The reading took one of two lines in the same words for the panel, and not the other.
    expect(match(item('Helio 440W mono panel', 15), item('helio 440W mono-panel', 15, 'GOODS', PANEL))).toEqual([
      {
        text: 'Helio 440W mono panel',
        quantity: 15,
        kind: 'GOODS',
        equipmentId: PANEL,
        name: 'Panel 440 W',
        parts: [
          { text: 'Helio 440W mono panel', quantity: 15 },
          { text: 'helio 440W mono-panel', quantity: 15 },
        ],
      },
    ]);
    // Work in the same words, and goods in other words, stay apart.
    expect(match(item('Helio 440W mono panel', 15, 'GOODS', PANEL), item('Helio 440W mono panel', 1, 'WORK'), item('Helio panel', 2)).map((i) => [i.kind, i.equipmentId, i.quantity])).toEqual([
      ['GOODS', PANEL, 15],
      ['WORK', null, 1],
      ['GOODS', null, 2],
    ]);
  });

  it('says nothing more of a thing the quote lists once', () => {
    expect(partsWords(match(item('Panel 440 W', 20))[0]!)).toBe('');
  });

  it('keeps apart the same words of different kinds', () => {
    expect(match(item('Connection', 1, 'WORK'), item('Connection', 1, 'FEE')).map((i) => i.kind)).toEqual(['WORK', 'FEE']);
  });

  it('matches nothing without a catalogue, and lists nothing for nothing', () => {
    expect(matchQuoteItems([item('Panel 440 W', 20, 'GOODS', PANEL)], [])).toEqual([{ text: 'Panel 440 W', quantity: 20, kind: 'GOODS', equipmentId: null, name: 'Panel 440 W' }]);
    expect(match()).toEqual([]);
  });
});

describe("the quote against the job's list", () => {
  const matched = (text: string, quantity: number, equipmentId: string | null = null, kind: LineKind = 'GOODS', name = text): MatchedItem => ({ text, quantity, kind, equipmentId, name });
  const line = (id: string, text: string, quantity: number, equipmentId: string | null = null, kind: LineKind = 'GOODS', name = text): ComparedLine => ({ id, kind, equipmentId, text, name, quantity });
  const panelItem = matched('Panel 440 W', 20, PANEL);

  it('finds nothing to say when the list says what the quote says', () => {
    expect(compareWithList([panelItem, matched('Installation', 1, null, 'WORK')], [line('jl_1', 'Panel 440 W', 20, PANEL), line('jl_2', 'Installation', 1, null, 'WORK')])).toEqual([]);
    expect(compareWithList([], [])).toEqual([]);
  });

  it('sets the number where the two differ', () => {
    expect(compareWithList([matched('Panel 440 W', 22, PANEL)], [line('jl_1', 'Panels', 20, PANEL, 'GOODS', 'Panel 440 W')])).toEqual([
      { type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Panel 440 W', from: 20, to: 22 },
    ]);
  });

  it('adds what only the quote has, keyed by catalogue entry or by kind and words', () => {
    const items = [matched('Battery 13.5 kWh', 1, BATTERY), matched('Smart  Meter', 1), matched('Travel - remote area', 1, null, 'FEE')];
    expect(compareWithList(items, [])).toEqual([
      { type: 'ADD', key: 'add:E:eq_battery', item: items[0] },
      { type: 'ADD', key: 'add:GOODS:smart meter', item: items[1] },
      { type: 'ADD', key: 'add:FEE:travel remote area', item: items[2] },
    ]);
  });

  it('takes off what only the list has', () => {
    expect(compareWithList([], [line('jl_1', 'Panels', 20, PANEL, 'GOODS', 'Panel 440 W'), line('jl_2', 'Bird mesh', 1)])).toEqual([
      { type: 'TAKE_OFF', key: 'off:jl_1', lineId: 'jl_1', name: 'Panel 440 W', quantity: 20 },
      { type: 'TAKE_OFF', key: 'off:jl_2', lineId: 'jl_2', name: 'Bird mesh', quantity: 1 },
    ]);
  });

  it('goes through the quote in its order, then through what is left of the list in its order', () => {
    const items = [matched('Panel 440 W', 22, PANEL), matched('Smart meter', 1), matched('Installation', 1, null, 'WORK'), matched('Battery 13.5 kWh', 1, BATTERY)];
    const lines = [line('jl_1', 'Bird mesh', 1), line('jl_2', 'Panel 440 W', 20, PANEL), line('jl_3', 'Export limiter', 1), line('jl_4', 'Installation', 1, null, 'WORK')];
    expect(compareWithList(items, lines).map((d) => d.key)).toEqual(['set:jl_2', 'add:GOODS:smart meter', 'add:E:eq_battery', 'off:jl_1', 'off:jl_3']);
  });

  it('takes the line of the same catalogue entry before one with the same words', () => {
    // The hand-typed line says the same, but the catalogue line is the item itself.
    const lines = [line('jl_1', 'Panel 440 W', 20), line('jl_2', 'Panels', 18, PANEL, 'GOODS', 'Panel 440 W')];
    expect(compareWithList([panelItem], lines)).toEqual([
      { type: 'SET', key: 'set:jl_2', lineId: 'jl_2', name: 'Panel 440 W', from: 18, to: 20 },
      { type: 'TAKE_OFF', key: 'off:jl_1', lineId: 'jl_1', name: 'Panel 440 W', quantity: 20 },
    ]);
  });

  it('finds a hand-typed line by its words, without case, spacing or punctuation', () => {
    expect(compareWithList([panelItem], [line('jl_1', 'PANEL — 440 W', 20)])).toEqual([]);
    expect(compareWithList([matched('Bird mesh', 1)], [line('jl_2', 'bird-mesh', 2)])).toEqual([{ type: 'SET', key: 'set:jl_2', lineId: 'jl_2', name: 'bird-mesh', from: 2, to: 1 }]);
  });

  it("finds the line of an item no longer in the catalogue by the line's catalogue name", () => {
    // The panel can no longer be chosen, so the quote's item matched nothing; the list still has it from before.
    expect(compareWithList([matched('Panel 400 W', 20)], [line('jl_1', 'Panels', 20, 'eq_panel_400', 'GOODS', 'Panel 400 W')])).toEqual([]);
  });

  it("never takes the line of another catalogue entry for an item by that entry's name", () => {
    const item = matched('Battery 13.5 kWh', 1, BATTERY);
    expect(compareWithList([item], [line('jl_1', 'Old battery', 1, 'eq_battery_old', 'GOODS', 'Battery 13.5 kWh')])).toEqual([
      { type: 'ADD', key: 'add:E:eq_battery', item },
      { type: 'TAKE_OFF', key: 'off:jl_1', lineId: 'jl_1', name: 'Battery 13.5 kWh', quantity: 1 },
    ]);
  });

  it("takes a line that keeps an item's words for the item, whatever entry operations matched it to", () => {
    // The reading took the black panels for the plain ones; operations matched the line to the right entry.
    const item = matched('Helio 440W Mono (black)', 15, PANEL, 'GOODS', 'Panel 440 W');
    const black = (quantity: number) => line('jl_1', 'Helio 440W Mono (black)', quantity, 'eq_panel_black', 'GOODS', 'Panel 440 W, black frame');
    expect(compareWithList([item], [black(15)])).toEqual([]);
    // Its number still counts.
    expect(compareWithList([item], [black(12)])).toEqual([{ type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Panel 440 W, black frame', from: 12, to: 15 }]);
    // A line of the entry itself is still the item's first.
    expect(compareWithList([item], [black(15), line('jl_2', 'Panels', 15, PANEL, 'GOODS', 'Panel 440 W')])).toEqual([
      { type: 'TAKE_OFF', key: 'off:jl_1', lineId: 'jl_1', name: 'Panel 440 W, black frame', quantity: 15 },
    ]);
  });

  it('pairs every item with the line of its catalogue entry before pairing any by words', () => {
    // Goods the reading found no entry for, listed before the same goods it did find: the entry's line is the entry's.
    const loose = matched('Helio 440W mono panel', 15);
    const panels = matched('Helio 440W mono panel', 15, PANEL, 'GOODS', 'Panel 440 W');
    expect(compareWithList([loose, panels], [line('jl_1', 'Helio 440W mono panel', 15, PANEL, 'GOODS', 'Panel 440 W')])).toEqual([{ type: 'ADD', key: 'add:GOODS:helio 440w mono panel', item: loose }]);
  });

  it('takes a number as the quote’s for a thing it lists more than once: the number taken, or all of its lines added up', () => {
    const roofs: MatchedItem = {
      ...matched('Panel 440 W, north roof', 16, PANEL, 'GOODS', 'Panel 440 W'),
      parts: [
        { text: 'Panel 440 W, north roof', quantity: 10 },
        { text: 'Panel 440 W, west roof', quantity: 6 },
      ],
    };
    const panels = (quantity: number) => [line('jl_1', 'Panels', quantity, PANEL, 'GOODS', 'Panel 440 W')];
    const set = (from: number, to: number) => [{ type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Panel 440 W', from, to }];
    // Lines of their own: only all of them. A list with the number of one roof is short by the other.
    expect(compareWithList([roofs], panels(16))).toEqual([]);
    for (const n of [10, 6]) expect(compareWithList([roofs], panels(n))).toEqual(set(n, 16));
    // A summary and its detail: the summary's number, or all the lines added up.
    const summary: MatchedItem = { ...roofs, text: 'Solar panels', parts: [{ text: 'Solar panels', quantity: 16 }, ...roofs.parts!] };
    for (const n of [16, 32]) expect(compareWithList([summary], panels(n))).toEqual([]);
    expect(compareWithList([summary], panels(10))).toEqual(set(10, 16));
    // The same number twice: one line written twice, or two of their own. Either number says what the quote says.
    const twice: MatchedItem = { ...roofs, quantity: 8, parts: roofs.parts!.map((p) => ({ ...p, quantity: 8 })) };
    for (const n of [8, 16]) expect(compareWithList([twice], panels(n))).toEqual([]);
    expect(compareWithList([twice], panels(10))).toEqual(set(10, 8));
    // A hand-typed line is found by the words of any of the lines.
    expect(compareWithList([summary], [line('jl_2', 'panel 440 W - west roof', 16)])).toEqual([]);
  });

  it('takes a line that keeps the item’s words for the item whatever its kind, as operations may have corrected what it is', () => {
    // The reading took the backup circuit for goods; operations made the line work.
    expect(compareWithList([matched('Backup circuit', 1)], [line('jl_1', 'Backup circuit', 1, null, 'WORK')])).toEqual([]);
    expect(compareWithList([matched('Connection', 1, null, 'FEE')], [line('jl_1', 'connection', 1, null, 'WORK')])).toEqual([]);
    // Its number still counts.
    expect(compareWithList([matched('Backup circuit', 2)], [line('jl_1', 'Backup circuit', 1, null, 'WORK')])).toEqual([{ type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Backup circuit', from: 1, to: 2 }]);
  });

  it('takes a line by its catalogue name only within one kind', () => {
    // Fitting the panels is work, even when the quote words it like the panels themselves.
    const item = matched('Panel 440 W', 20, null, 'WORK');
    expect(compareWithList([item], [line('jl_1', 'Panels', 20, PANEL, 'GOODS', 'Panel 440 W')])).toEqual([
      { type: 'ADD', key: 'add:WORK:panel 440 w', item },
      { type: 'TAKE_OFF', key: 'off:jl_1', lineId: 'jl_1', name: 'Panel 440 W', quantity: 20 },
    ]);
  });

  it('gives the same words of two kinds each the line of its own kind, before any item takes a line of another kind', () => {
    const work = matched('Connection', 1, null, 'WORK');
    const fee = matched('Connection', 2, null, 'FEE');
    // Wherever each line is on the list.
    expect(compareWithList([work, fee], [line('jl_1', 'Connection', 2, null, 'FEE'), line('jl_2', 'Connection', 1, null, 'WORK')])).toEqual([]);
    // The work keeps the one line there is, though the goods come first on the quote: the goods are not on the list.
    const goods = matched('Connection', 1);
    expect(compareWithList([goods, work], [line('jl_2', 'Connection', 1, null, 'WORK')])).toEqual([{ type: 'ADD', key: 'add:GOODS:connection', item: goods }]);
    // With no line of its own kind left, an item takes one of another kind in its words.
    expect(compareWithList([goods, work], [line('jl_1', 'Connection', 2, null, 'FEE'), line('jl_2', 'Connection', 1, null, 'WORK')])).toEqual([
      { type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Connection', from: 2, to: 1 },
    ]);
    // Goods and work in the same words, written as two lines, whose goods line operations made work:
    // of the two work lines, each item takes the one of its own number, whichever comes first.
    const circuit = [matched('Backup circuit', 1), matched('Backup circuit', 2, null, 'WORK')];
    const made = [line('jl_1', 'Backup circuit', 1, null, 'WORK'), line('jl_2', 'Backup circuit', 2, null, 'WORK')];
    expect(compareWithList(circuit, made)).toEqual([]);
    expect(compareWithList(circuit, [...made].reverse())).toEqual([]);
  });

  it('uses each line for one item only', () => {
    // The panels are on the list twice: the second line is not on the quote.
    expect(compareWithList([panelItem], [line('jl_1', 'Panel 440 W', 20, PANEL), line('jl_2', 'Panel 440 W', 4, PANEL)])).toEqual([
      { type: 'TAKE_OFF', key: 'off:jl_2', lineId: 'jl_2', name: 'Panel 440 W', quantity: 4 },
    ]);
    // The line with the quote's number is the item's, also when the other comes first.
    expect(compareWithList([panelItem], [line('jl_2', 'Panel 440 W', 4, PANEL), line('jl_1', 'Panel 440 W', 20, PANEL)])).toEqual([
      { type: 'TAKE_OFF', key: 'off:jl_2', lineId: 'jl_2', name: 'Panel 440 W', quantity: 4 },
    ]);
  });

  it('does not match on words when there are none', () => {
    const item = matched('—', 1);
    expect(compareWithList([item], [line('jl_1', '...', 1)])).toEqual([
      { type: 'ADD', key: 'add:GOODS:', item },
      { type: 'TAKE_OFF', key: 'off:jl_1', lineId: 'jl_1', name: '...', quantity: 1 },
    ]);
  });
});

describe("a line of the job's list in doubt", () => {
  const catalogue: CatalogueEntry[] = [{ id: PANEL, name: 'Panel 440 W', isActive: true }];
  /** The panels as the quote lists them: one line for each number, as the assistant reads them. */
  const panels = (...quantities: number[]): MatchedItem =>
    matchQuoteItems(
      quantities.map((quantity, i) => ({ text: `Panel 440 W, roof ${i + 1}`, quantity, kind: 'GOODS', catalogueId: PANEL })),
      catalogue,
    )[0]!;
  const line = (id: string, quantity: number, equipmentId: string | null = PANEL, name = 'Panel 440 W'): ComparedLine => ({ id, kind: 'GOODS', equipmentId, text: name, name, quantity });
  const unsure = (item: MatchedItem, from: number, to: number) => ({ type: 'UNSURE', key: 'unsure:jl_1', lineId: 'jl_1', name: 'Panel 440 W', item, from, to });

  it('is reported only when asked for: a line with the number taken for a thing whose lines may all be separate', () => {
    // Eight panels on each of two roofs read like one line written twice: taken as 8. Separate, they are 16.
    const roofs = panels(8, 8);
    expect(roofs.quantity).toBe(8);
    expect(compareWithList([roofs], [line('jl_1', 8)])).toEqual([]);
    expect(compareWithList([roofs], [line('jl_1', 8)], { unsure: false })).toEqual([]);
    expect(compareWithList([roofs], [line('jl_1', 8)], { unsure: true })).toEqual([unsure(roofs, 8, 16)]);
    // A summary and its detail: taken as the summary's number. All of them added up is twice that.
    const summary = panels(16, 10, 6);
    expect(compareWithList([summary], [line('jl_1', 16)], { unsure: true })).toEqual([unsure(summary, 16, 32)]);
  });

  it('is reported only where one of the lines seems to cover the others', () => {
    // Lines of their own are added up: the number taken is all of them.
    expect(compareWithList([panels(10, 6)], [line('jl_1', 16)], { unsure: true })).toEqual([]);
    expect(compareWithList([panels(5, 5, 5)], [line('jl_1', 15)], { unsure: true })).toEqual([]);
    // A thing the quote lists once.
    expect(compareWithList([panels(20)], [line('jl_1', 20)], { unsure: true })).toEqual([]);
  });

  it('is not reported for a line that has all of the lines added up already', () => {
    expect(compareWithList([panels(8, 8)], [line('jl_1', 16)], { unsure: true })).toEqual([]);
    expect(compareWithList([panels(16, 10, 6)], [line('jl_1', 32)], { unsure: true })).toEqual([]);
  });

  it('leaves a line with neither number a difference in number, as it was', () => {
    const roofs = panels(8, 8);
    const set = [{ type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Panel 440 W', from: 10, to: 8 }];
    expect(compareWithList([roofs], [line('jl_1', 10)], { unsure: true })).toEqual(set);
    expect(compareWithList([roofs], [line('jl_1', 10)])).toEqual(set);
    // Lines of their own: a list with the number of one of them is short by the others.
    expect(compareWithList([panels(10, 6)], [line('jl_1', 10)], { unsure: true })).toEqual([{ type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Panel 440 W', from: 10, to: 16 }]);
  });

  it('asks for no more than a line of the list can hold, and takes that many as all of them', () => {
    const many = panels(5000, 5000);
    expect(many.quantity).toBe(5000);
    expect(compareWithList([many], [line('jl_1', 5000)], { unsure: true })).toEqual([unsure(many, 5000, 9999)]);
    // Set to that, the line says what the quote says, asked about doubt or not.
    expect(compareWithList([many], [line('jl_1', 9999)], { unsure: true })).toEqual([]);
    expect(compareWithList([many], [line('jl_1', 9999)])).toEqual([]);
  });

  it('keeps the quote’s order among the other differences, with what only the list has last', () => {
    const battery: MatchedItem = { text: 'Battery 13.5 kWh', quantity: 1, kind: 'GOODS', equipmentId: BATTERY, name: 'Battery 13.5 kWh' };
    const meter: MatchedItem = { text: 'Smart meter', quantity: 1, kind: 'GOODS', equipmentId: null, name: 'Smart meter' };
    const lines = [line('jl_mesh', 1, null, 'Bird mesh'), line('jl_1', 8), line('jl_battery', 2, BATTERY, 'Battery 13.5 kWh')];
    expect(compareWithList([battery, panels(8, 8), meter], lines, { unsure: true }).map((d) => d.key)).toEqual(['set:jl_battery', 'unsure:jl_1', 'add:GOODS:smart meter', 'off:jl_mesh']);
  });
});

describe('how many of a thing the quote lists on several lines', () => {
  const parts = (...quantities: number[]) => quantities.map((quantity, i) => ({ text: `Line ${i + 1}`, quantity }));

  it('is the number of the line that is all the others added up: a summary and its detail, or one line twice', () => {
    expect(quantityOf(parts(16, 10, 6))).toBe(16);
    expect(quantityOf(parts(10, 6, 16))).toBe(16);
    expect(quantityOf(parts(10, 16, 6))).toBe(16);
    expect(quantityOf(parts(15, 15))).toBe(15);
    expect(quantityOf(parts(2, 1, 1))).toBe(2);
  });

  it('is all of them added up otherwise', () => {
    expect(quantityOf(parts(10, 6))).toBe(16);
    expect(quantityOf(parts(20, 18))).toBe(38);
    expect(quantityOf(parts(5, 5, 5))).toBe(15);
    expect(quantityOf(parts(7))).toBe(7);
  });

  it('is never more than a line of the list can hold', () => {
    expect(quantityOf(parts(9000, 5000))).toBe(9999);
  });
});

describe('two readings of one quote', () => {
  const matched = (text: string, quantity: number, equipmentId: string | null = null, kind: LineKind = 'GOODS'): MatchedItem => ({ text, quantity, kind, equipmentId, name: text });

  it('list the same when they have the same things in the same numbers, in whatever order and words', () => {
    expect(sameItems([matched('Panel 440 W', 20, PANEL), matched('Battery 13.5 kWh', 1, BATTERY)], [matched('Battery', 1, BATTERY), matched('Solar panels', 20, PANEL)])).toBe(true);
    // What is not in the catalogue is the same in the same words of the same kind.
    expect(sameItems([matched('Bird mesh', 1), matched('Freight', 1, null, 'FEE')], [matched('Freight', 1, null, 'FEE'), matched('bird-mesh', 1)])).toBe(true);
    expect(sameItems([], [])).toBe(true);
  });

  it('differ in a number, a thing, its kind or its catalogue entry', () => {
    const panels = [matched('Panel 440 W', 20, PANEL)];
    expect(sameItems(panels, [matched('Panel 440 W', 22, PANEL)])).toBe(false);
    expect(sameItems(panels, [])).toBe(false);
    expect(sameItems(panels, [...panels, matched('Bird mesh', 1)])).toBe(false);
    expect(sameItems(panels, [matched('Panel 440 W', 20)])).toBe(false);
    expect(sameItems(panels, [matched('Panel 440 W', 20, 'eq_panel_black')])).toBe(false);
    expect(sameItems([matched('Connection', 1, null, 'WORK')], [matched('Connection', 1, null, 'FEE')])).toBe(false);
  });

  /** The panels as the quote lists them: one line for each number, in the words given. */
  const panelsOn = (words: string[], ...quantities: number[]) =>
    matchQuoteItems(
      quantities.map((quantity, i) => ({ text: words[i]!, quantity, kind: 'GOODS', catalogueId: PANEL })),
      [{ id: PANEL, name: 'Panel 440 W', isActive: true }],
    );

  it('differ where a thing in doubt is newly split into lines, or split into lines of other numbers, though taken as the same number', () => {
    const once = panelsOn(['Panel 440 W'], 8);
    const twice = panelsOn(['Panel 440 W, north roof', 'Panel 440 W, west roof'], 8, 8);
    expect(twice.map((i) => i.quantity)).toEqual(once.map((i) => i.quantity));
    expect(sameItems(once, twice)).toBe(false);
    // A summary of sixteen with its detail: eight and eight, or ten and six.
    const words = ['Solar panels', 'North roof', 'West roof'];
    expect(sameItems(panelsOn(words, 16, 8, 8), panelsOn(words, 16, 10, 6))).toBe(false);
  });

  it('list the same where a thing is split alike, whatever the words and the order of its lines', () => {
    expect(sameItems(panelsOn(['Panel 440 W, north roof', 'Panel 440 W, west roof'], 10, 6), panelsOn(['Panels on the west roof', 'Panels on the north roof'], 6, 10))).toBe(true);
    expect(sameItems(panelsOn(['Panel 440 W, north roof', 'Panel 440 W, west roof'], 8, 8), panelsOn(['North', 'West'], 8, 8))).toBe(true);
  });

  it('list the same where lines that are added up come to what the other has, on one line or split otherwise', () => {
    // Ten panels on the north roof and six on the west: sixteen, as on one line.
    const roofs = panelsOn(['Panel 440 W, north roof', 'Panel 440 W, west roof'], 10, 6);
    const once = panelsOn(['Panel 440 W'], 16);
    expect(sameItems(roofs, once)).toBe(true);
    expect(sameItems(once, roofs)).toBe(true);
    expect(sameItems(roofs, panelsOn(['North roof', 'West roof', 'Garage'], 5, 5, 6))).toBe(true);
    // Coming to another number, they differ.
    expect(sameItems(roofs, panelsOn(['Panel 440 W'], 15))).toBe(false);
    // Sixteen with eight and eight is taken as 16 as well, but in doubt: it may be 32.
    expect(sameItems(panelsOn(['Solar panels', 'North roof', 'West roof'], 16, 8, 8), roofs)).toBe(false);
  });

  it('are told apart by a key: each thing by its entry, or its kind and words, with its number, and a thing in doubt with the numbers of its lines', () => {
    const key = `E:${PANEL}|20\nFEE:freight|1`;
    expect(readingKey([matched('Solar panels', 20, PANEL), matched('Freight', 1, null, 'FEE')])).toBe(key);
    expect(readingKey([matched('Freight', 1, null, 'FEE'), matched('Panel 440 W', 20, PANEL)])).toBe(key);
    expect(readingKey(panelsOn(['North roof', 'West roof'], 8, 8))).toBe(`E:${PANEL}|8|8+8`);
    expect(readingKey(panelsOn(['Solar panels', 'North roof', 'West roof'], 16, 10, 6))).toBe(`E:${PANEL}|16|6+10+16`);
    // Lines that are added up count by what they come to.
    expect(readingKey(panelsOn(['North roof', 'West roof'], 10, 6))).toBe(`E:${PANEL}|16`);
    expect(readingKey(panelsOn(['Panel 440 W'], 16))).toBe(`E:${PANEL}|16`);
    expect(readingKey([])).toBe('');
  });
});

describe('two readings of one quote, as the reader stored them', () => {
  const BOLLARD = 'eq_bollard';
  const TALL = 'eq_bollard_tall';
  const catalogue: CatalogueEntry[] = [
    { id: BOLLARD, name: 'Traffic bollard 600 mm', isActive: true },
    { id: TALL, name: 'Traffic bollard 900 mm', isActive: true },
    { id: 'eq_bollard_old', name: 'Bollard, old model', isActive: false },
  ];
  const item = (text: string, quantity: number, catalogueId: string | null = null): QuoteItem => ({ text, quantity, kind: 'GOODS', catalogueId });

  it('list the same where the reader took an item for an entry in one and gave it none in the other, whichever is which', () => {
    // Two lines the reader had no entry for, taken in the other reading for an entry under another name.
    const unguessed = [item('Bollard', 2), item('Bollard', 2)];
    const guessed = [item('Bollard', 2, BOLLARD), item('Bollard', 2, BOLLARD)];
    expect(sameItems(matchQuoteItems(unguessed, catalogue), matchQuoteItems(guessed, catalogue))).toBe(false);
    expect(sameReadings(unguessed, guessed, catalogue)).toBe(true);
    expect(sameReadings(guessed, unguessed, catalogue)).toBe(true);
    // The words as lineKey compares them.
    expect(sameReadings([item('bollard.', 2)], [item('Bollard', 2, BOLLARD)], catalogue)).toBe(true);
    // The number still counts.
    expect(sameReadings([item('Bollard', 3)], [item('Bollard', 2, BOLLARD)], catalogue)).toBe(false);
  });

  it('differ where the reader took the item for two different entries', () => {
    expect(sameReadings([item('Bollard', 2, BOLLARD)], [item('Bollard', 2, TALL)], catalogue)).toBe(false);
  });

  it('give an item no entry from other words, nor from words the other reading took for two entries', () => {
    expect(sameReadings([item('Bollard', 2)], [item('Traffic bollard', 2, BOLLARD)], catalogue)).toBe(false);
    expect(sameReadings([item('Bollard', 1), item('Bollard', 1, TALL)], [item('Bollard', 1, BOLLARD), item('Bollard', 1, TALL)], catalogue)).toBe(false);
    // The other way round too: the entry first given to those words is not lent either.
    expect(sameReadings([item('Bollard', 1, BOLLARD), item('Bollard', 1, TALL)], [item('Bollard', 1), item('Bollard', 1, TALL)], catalogue)).toBe(false);
  });

  describe('where the quote lists the item on two lines in the same words', () => {
    /** The bollard twice, in the quote's summary and in its detail: each line taken for the entry given, or for none. */
    const twoLines = (first: string | null, second: string | null) => [item('Bollard', 2, first), item('Bollard', 2, second)];
    /** sameReadings both ways round, with the lines of `b` in the order given and the other way. */
    const bothWays = (a: QuoteItem[], b: QuoteItem[]) => [b, [...b].reverse()].flatMap((lines) => [sameReadings(a, lines, catalogue), sameReadings(lines, a, catalogue)]);

    it('list the same where the reader gave one line an entry and the other none, and in the other reading that entry or none', () => {
      expect(bothWays(twoLines(BOLLARD, null), twoLines(null, BOLLARD))).toEqual([true, true, true, true]);
      expect(bothWays(twoLines(BOLLARD, null), twoLines(null, null))).toEqual([true, true, true, true]);
      // On one line, the same.
      expect(bothWays([item('Bollard', 2, BOLLARD)], [item('Bollard', 2)])).toEqual([true, true, true, true]);
    });

    it('differ where the reader gave one line an entry and the other none, and in the other reading another entry to either line', () => {
      // Together the two readings gave the words two entries: nothing is lent, and the two entries differ.
      expect(bothWays(twoLines(BOLLARD, null), twoLines(TALL, null))).toEqual([false, false, false, false]);
      // On one line, the same.
      expect(bothWays([item('Bollard', 2, BOLLARD)], [item('Bollard', 2, TALL)])).toEqual([false, false, false, false]);
    });
  });

  it('are matched to the catalogue as it stands: an entry switched off since is none', () => {
    expect(sameReadings([item('Bollard', 2, 'eq_bollard_old')], [item('Bollard', 2)], catalogue)).toBe(true);
  });
});

describe('the words for a difference', () => {
  it('names what only the quote has, by its catalogue name', () => {
    const item: MatchedItem = { text: '13.5kWh battery', quantity: 1, kind: 'GOODS', equipmentId: BATTERY, name: 'Battery 13.5 kWh' };
    expect(differenceWords({ type: 'ADD', key: 'add:E:eq_battery', item })).toBe('On the quote, not on the list: 1 × Battery 13.5 kWh');
  });

  it('gives both numbers where they differ', () => {
    expect(differenceWords({ type: 'SET', key: 'set:jl_1', lineId: 'jl_1', name: 'Panel 440 W', from: 20, to: 22 })).toBe('Panel 440 W: 22 on the quote, 20 on the list');
  });

  it('says how the quote lists a thing whose line is in doubt, after the name of the line', () => {
    const [item] = matchQuoteItems(
      [
        { text: 'Helio 440 W panel, north roof', quantity: 8, kind: 'GOODS', catalogueId: PANEL },
        { text: 'Helio 440 W panel, west roof', quantity: 8, kind: 'GOODS', catalogueId: PANEL },
      ],
      [{ id: PANEL, name: 'Helio 440 W panel', isActive: true }],
    );
    expect(differenceWords({ type: 'UNSURE', key: 'unsure:jl_1', lineId: 'jl_1', name: 'Helio 440 W panel', item: item!, from: 8, to: 16 })).toBe(
      'Helio 440 W panel: Listed twice on the quote: 8 (Helio 440 W panel, north roof), 8 (Helio 440 W panel, west roof). Taken as 8, as one line seems to cover the others; if they are all separate, it is 16',
    );
  });

  it('names what only the list has', () => {
    expect(differenceWords({ type: 'TAKE_OFF', key: 'off:jl_2', lineId: 'jl_2', name: 'Bird mesh', quantity: 3 })).toBe('On the list, not on the quote: 3 × Bird mesh');
  });
});

describe('likelyCategory', () => {
  it('guesses the kind of equipment from a quote’s words', () => {
    expect(likelyCategory('Battery Storage Alpha ESS SMILE-BAT-13.3P (13.34kWh / 13.34kWh usable)')).toBe('BATTERY');
    expect(likelyCategory('Mono 440W solar panels')).toBe('PANEL');
    expect(likelyCategory('6 kW hybrid inverter, battery ready')).toBe('INVERTER');
    expect(likelyCategory('Mounting rails')).toBe('OTHER');
  });
});

describe('the size a name states', () => {
  it('is a panel’s rated power in watts', () => {
    expect(['Mono 440W solar panels', 'Helio 440 W panel', 'Aurora 415Wp', 'Vega 430 watt module', 'HELIO 440w'].map(likelyWatts)).toEqual([440, 440, 415, 430, 440]);
    // A system's size, a battery's, a model number and what no panel is rated at are not it.
    expect(['6.6 kW of panels', 'Stratus 13.5 kWh battery', 'Helio HX-440 panel', 'Rail 2400 W', 'Panel 5 W', 'Panel 1.440 W', ''].map(likelyWatts)).toEqual([null, null, null, null, null, null, null]);
  });

  it('is a battery’s size in watt-hours', () => {
    expect(['Stratus 13.5 kWh battery', 'Battery Storage Alpha ESS SMILE-BAT-13.3P (13.34kWh / 13.34kWh usable)', 'Nimbus 5kWh', 'Cumulus 10.24 KWH'].map(likelyWattHours)).toEqual([13_500, 13_340, 5_000, 10_240]);
    expect(['Corona 10 kW hybrid inverter', 'Stratus battery', 'Tank 5000 kWh', 'Cell 0.05 kWh', 'Helio 440 W panel'].map(likelyWattHours)).toEqual([null, null, null, null, null]);
  });
});

describe('free stock kept for the lines that wait', () => {
  const line = (lineId: string, over: Partial<WaitingLine> = {}): WaitingLine => ({ lineId, orderId: `job-${lineId}`, equipmentId: 'panel', missing: 10, kept: [], state: 'NSW', ...over });
  const shelf = (id: string, free: number, over: Partial<StockSource> = {}): StockSource => ({ kind: 'SHELF', id, equipmentId: 'panel', states: [], free, expectedOn: null, ...over });
  const ordered = (id: string, free: number, expectedOn: string | null, over: Partial<StockSource> = {}): StockSource => ({ kind: 'ORDER', id, equipmentId: 'panel', states: [], free, expectedOn: expectedOn ? day(expectedOn) : null, ...over });
  const on = (id: string, quantity: number, kind: KeptUnits['kind'] = 'SHELF'): KeptUnits => ({ kind, id, quantity });
  const kept = (waiting: WaitingLine[], sources: StockSource[]) => keepFreeStock(waiting, sources).map((k) => [k.lineId, k.quantity, k.id]);

  it('goes to the lines in the order they are given, as far as it reaches', () => {
    expect(kept([line('a'), line('b'), line('c')], [shelf('main', 15)])).toEqual([['a', 10, 'main'], ['b', 5, 'main']]);
    expect(keepFreeStock([line('a')], [shelf('main', 3)])).toEqual([{ lineId: 'a', orderId: 'job-a', equipmentId: 'panel', kind: 'SHELF', id: 'main', quantity: 3 }]);
    // Nothing wanted, nothing free, or free of something else.
    expect(kept([line('a', { missing: 0 })], [shelf('main', 5)])).toEqual([]);
    expect(kept([line('a')], [])).toEqual([]);
    expect(kept([line('a')], [shelf('main', 0), shelf('north', -2)])).toEqual([]);
    expect(kept([line('a')], [shelf('main', 5, { equipmentId: 'inverter' })])).toEqual([]);
    // What is given is not changed.
    const free = [shelf('main', 15)];
    keepFreeStock([line('a')], free);
    expect(free[0]!.free).toBe(15);
  });

  it('comes from one warehouse where one covers the line: the state’s own first, then the fuller', () => {
    // One covers the line, the other does not.
    expect(kept([line('a')], [shelf('main', 6), shelf('north', 12)])).toEqual([['a', 10, 'north']]);
    // Both cover it: the warehouse of the job's state before one for jobs anywhere.
    expect(kept([line('a')], [shelf('main', 40), shelf('sydney', 12, { states: ['NSW'] })])).toEqual([['a', 10, 'sydney']]);
    // Both cover it and are alike: the fuller one, and of two equals the one given first.
    expect(kept([line('a')], [shelf('main', 12), shelf('north', 30)])).toEqual([['a', 10, 'north']]);
    expect(kept([line('a')], [shelf('main', 12), shelf('north', 12)])).toEqual([['a', 10, 'main']]);
  });

  it('comes from several where none covers the line by itself', () => {
    // The fuller shelf gives what it has, the rest comes from the next. The state's own has no say here.
    expect(kept([line('a')], [shelf('sydney', 4, { states: ['NSW'] }), shelf('main', 7)])).toEqual([['a', 7, 'main'], ['a', 3, 'sydney']]);
    expect(kept([line('a')], [shelf('sydney', 4), shelf('main', 5)])).toEqual([['a', 5, 'main'], ['a', 4, 'sydney']]);
    // What an earlier line took is gone for the next.
    expect(kept([line('a'), line('b')], [shelf('main', 12), shelf('north', 9)])).toEqual([['a', 10, 'main'], ['b', 9, 'north'], ['b', 1, 'main']]);
  });

  it('is counted for each item by itself, also where they stand on the same shelf', () => {
    const inverter = { equipmentId: 'inverter' };
    expect(kept([line('a', { missing: 8 }), line('b', { missing: 1, ...inverter })], [shelf('main', 10), shelf('main', 1, inverter)])).toEqual([['a', 8, 'main'], ['b', 1, 'main']]);
    expect(kept([line('a', { missing: 1, ...inverter }), line('b')], [shelf('main', 10), shelf('main', 1, inverter)])).toEqual([['a', 1, 'main'], ['b', 10, 'main']]);
  });

  it('leaves a warehouse that serves another state alone', () => {
    expect(kept([line('a')], [shelf('perth', 50, { states: ['WA'] })])).toEqual([]);
    expect(kept([line('a', { state: 'WA' })], [shelf('perth', 50, { states: ['WA'] })])).toEqual([['a', 10, 'perth']]);
    // An address without a state is served by the warehouses for jobs anywhere only.
    expect(kept([line('a', { state: '' })], [shelf('perth', 50, { states: ['WA'] }), shelf('main', 3)])).toEqual([['a', 3, 'main']]);
  });

  it('comes from a warehouse that serves several states for the jobs of each of them', () => {
    const east = shelf('east', 50, { states: ['NSW', 'VIC'] });
    expect(kept([line('a')], [shelf('main', 60), east])).toEqual([['a', 10, 'east']]);
    expect(kept([line('a', { state: 'VIC' })], [east])).toEqual([['a', 10, 'east']]);
    expect(kept([line('a', { state: 'SA' })], [east])).toEqual([]);
    expect([servesState([], 'SA'), servesState([], ''), servesState(['NSW'], 'NSW'), servesState(['NSW'], 'SA'), servesState(['NSW'], '')]).toEqual([true, true, true, false, false]);
  });

  it('has a warehouse an order for a job goes to unless somebody says otherwise', () => {
    const [anywhere, east, west] = [{ id: 'main', states: [] }, { id: 'east', states: ['NSW', 'VIC'] }, { id: 'west', states: ['WA'] }];
    expect(warehouseFor([anywhere, east, west], 'VIC')).toBe(east);
    expect(warehouseFor([anywhere, east, west], 'SA')).toBe(anywhere);
    expect(warehouseFor([anywhere, east, west], '')).toBe(anywhere);
    expect(warehouseFor([east, west], 'SA')).toBeNull();
    expect(warehouseFor([], 'SA')).toBeNull();
  });

  it('comes from the warehouse a line takes from already before another one that is as good', () => {
    const from = (id: string) => line('a', { kept: [on(id, 6)], missing: 4 });
    expect(kept([from('north')], [shelf('main', 50), shelf('north', 5)])).toEqual([['a', 4, 'north']]);
    // It does not cover the line: one that does comes first, so that the goods lie in no more places than they have to.
    expect(kept([from('north')], [shelf('main', 50), shelf('north', 3)])).toEqual([['a', 4, 'main']]);
    // What a person took from a warehouse for another state is what they said: more of it is not the CRM's to take.
    expect(kept([from('perth')], [shelf('perth', 9, { states: ['WA'] })])).toEqual([]);
  });

  it('comes from what is on its way to a warehouse once the shelves have no more, the day it is expected first', () => {
    expect(kept([line('a')], [ordered('later', 20, '2027-01-12'), ordered('soon', 3, '2027-01-06'), shelf('main', 4)])).toEqual([['a', 4, 'main'], ['a', 3, 'soon'], ['a', 3, 'later']]);
    // No day at all comes last.
    expect(kept([line('a')], [ordered('some day', 20, null), ordered('later', 8, '2027-01-12')])).toEqual([['a', 8, 'later'], ['a', 2, 'some day']]);
    // What goes to a warehouse that serves another state is for the jobs there.
    expect(kept([line('a')], [ordered('west', 20, '2027-01-06', { states: ['WA'] })])).toEqual([]);
    // The job accepted first has what comes first.
    expect(kept([line('a', { missing: 3 }), line('b', { missing: 3 })], [ordered('later', 20, '2027-01-12'), ordered('soon', 3, '2027-01-06')])).toEqual([['a', 3, 'soon'], ['b', 3, 'later']]);
  });

  it('lets a line have what comes onto a shelf instead of what is still on its way, and the next one has that', () => {
    const waits = (id: string, ...has: KeptUnits[]) => line(id, { missing: 0, kept: has });
    expect(kept([waits('a', on('soon', 4, 'ORDER'), on('later', 6, 'ORDER'))], [shelf('main', 7), ordered('soon', 0, '2027-01-06'), ordered('later', 0, '2027-01-12')])).toEqual([['a', 7, 'main'], ['a', -6, 'later'], ['a', -1, 'soon']]);
    // What it lets go of is for the one that misses some: here the job accepted before it.
    expect(kept([line('first', { missing: 5, state: 'WA' }), waits('a', on('soon', 5, 'ORDER'))], [shelf('main', 5, { states: ['NSW'] }), ordered('soon', 0, '2027-01-06')])).toEqual([['a', 5, 'main'], ['a', -5, 'soon'], ['first', 5, 'soon']]);
    // Nothing on a shelf: it goes on waiting for the same goods, also where others come sooner.
    expect(kept([waits('a', on('later', 5, 'ORDER'))], [ordered('soon', 9, '2027-01-06'), ordered('later', 0, '2027-01-12')])).toEqual([]);
  });

  it('never gives more than is there or more than is wanted, and leaves nothing free that a line could have', () => {
    // Numbers that are made up the same way each time.
    let seed = 7;
    const upTo = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    const states = [[], ['NSW'], ['WA'], ['NSW', 'WA']];
    const items = ['panel', 'inverter'];
    for (let round = 0; round < 400; round++) {
      // A shelf with both items on it, or an order for one of them.
      const sources = Array.from({ length: 1 + upTo(5) }, (_, i) => {
        const serves = { states: states[upTo(4)]! };
        return upTo(2) === 0 ? items.map((equipmentId) => shelf(`s${i}`, upTo(12), { ...serves, equipmentId })) : [ordered(`o${i}`, upTo(12), upTo(3) === 0 ? null : `2027-01-${10 + upTo(9)}`, { ...serves, equipmentId: items[upTo(2)]! })];
      }).flat();
      const lines = Array.from({ length: 1 + upTo(5) }, (_, i) => {
        const equipmentId = items[upTo(2)]!;
        const has = sources.filter((s) => s.equipmentId === equipmentId && upTo(3) === 0).map((s) => on(s.id, 1 + upTo(6), s.kind));
        return line(`l${i}`, { equipmentId, missing: upTo(9), state: upTo(2) === 0 ? 'NSW' : 'WA', kept: has });
      });
      const changes = keepFreeStock(lines, sources);
      const given = (source: StockSource) => changes.filter((c) => c.id === source.id && c.equipmentId === source.equipmentId).reduce((sum, c) => sum + c.quantity, 0);
      for (const s of sources) expect(s.free - given(s)).toBeGreaterThanOrEqual(0);
      for (const l of lines) {
        const mine = changes.filter((c) => c.lineId === l.lineId);
        // It has as much as before or more, and no more than it wanted.
        const more = mine.reduce((sum, c) => sum + c.quantity, 0);
        expect(more).toBeGreaterThanOrEqual(0);
        expect(more).toBeLessThanOrEqual(l.missing);
        for (const k of l.kept) expect(k.quantity + (mine.find((c) => c.id === k.id)?.quantity ?? 0)).toBeGreaterThanOrEqual(0);
        // Nothing on a shelf that serves it stays free while it misses some or waits for some.
        const has = l.kept.map((k) => ({ ...k, quantity: k.quantity + (mine.find((c) => c.id === k.id)?.quantity ?? 0) })).concat(mine.filter((c) => !l.kept.some((k) => k.id === c.id)));
        const left = (kind: 'SHELF' | 'ORDER') => sources.filter((s) => s.kind === kind && s.equipmentId === l.equipmentId && servesState(s.states, l.state)).reduce((sum, s) => sum + s.free - given(s), 0);
        if (l.missing - more > 0) expect(left('SHELF') + left('ORDER')).toBe(0);
        else if (onTheWay(has) > 0) expect(left('SHELF')).toBe(0);
      }
      // Gone through again, nothing moves any more.
      const after = lines.map((l) => {
        const mine = changes.filter((c) => c.lineId === l.lineId);
        const all = new Map([...l.kept, ...mine].map((k) => [sourceKey(k), { kind: k.kind, id: k.id, quantity: (l.kept.find((x) => x.id === k.id)?.quantity ?? 0) + (mine.find((x) => x.id === k.id)?.quantity ?? 0) }]));
        return { ...l, missing: l.missing - mine.reduce((sum, c) => sum + c.quantity, 0), kept: [...all.values()].filter((k) => k.quantity > 0) };
      });
      expect(keepFreeStock(after, sources.map((s) => ({ ...s, free: s.free - given(s) })))).toEqual([]);
    }
  });

  it('is given back by the lines in the order they are given, up to what is short', () => {
    expect(giveBackKept([{ lineId: 'b', canGiveBack: 5 }, { lineId: 'a', canGiveBack: 5 }], 7)).toEqual([{ lineId: 'b', quantity: 5 }, { lineId: 'a', quantity: 2 }]);
    expect(giveBackKept([{ lineId: 'b', canGiveBack: 5 }, { lineId: 'a', canGiveBack: 5 }], 3)).toEqual([{ lineId: 'b', quantity: 3 }]);
    // A line with nothing left on the shelf is passed over; where the lines do not have enough, they give what they have.
    expect(giveBackKept([{ lineId: 'b', canGiveBack: 0 }, { lineId: 'a', canGiveBack: 2 }], 9)).toEqual([{ lineId: 'a', quantity: 2 }]);
    expect(giveBackKept([{ lineId: 'a', canGiveBack: 2 }], 0)).toEqual([]);
    expect(giveBackKept([], 4)).toEqual([]);
  });

  it('never stays above what the line needs once its numbers change', () => {
    expect(keptWithin({ quantity: 10, kept: 10, otherSupply: 0 }, 0)).toBe(10);
    // Fewer are needed, or more come another way: the line lets go of the rest.
    expect(keptWithin({ quantity: 6, kept: 10, otherSupply: 0 }, 0)).toBe(6);
    expect(keptWithin({ quantity: 6, kept: 10, otherSupply: 4 }, 0)).toBe(2);
    expect(keptWithin({ quantity: 2, kept: 5, otherSupply: 4 }, 0)).toBe(0);
    // Units written off for the job are replaced from stock on top of what it needs.
    expect(keptWithin({ quantity: 6, kept: 10, otherSupply: 0 }, 2)).toBe(8);
    // It never takes more than it took.
    expect(keptWithin({ quantity: 20, kept: 10, otherSupply: 0 }, 0)).toBe(10);
  });

  it('lets go of what is on its way first, the day it is expected last before the rest, then of the shelf with the fewest', () => {
    const has = [
      { ...on('main', 6), expectedOn: null },
      { ...on('north', 2), expectedOn: null },
      { ...on('soon', 3, 'ORDER'), expectedOn: day('2027-01-06') },
      { ...on('later', 4, 'TRANSFER'), expectedOn: day('2027-01-12') },
    ];
    const left = (upTo: number, gone?: (k: KeptUnits) => number) => trimKept(has, upTo, gone).map((k) => [k.id, k.quantity]);
    expect(left(15)).toEqual([['main', 6], ['north', 2], ['soon', 3], ['later', 4]]);
    expect(left(12)).toEqual([['main', 6], ['north', 2], ['soon', 3], ['later', 1]]);
    expect(left(9)).toEqual([['main', 6], ['north', 2], ['soon', 1]]);
    expect(left(7)).toEqual([['main', 6], ['north', 1]]);
    expect(left(0)).toEqual([]);
    // What has left the shelf cannot be let go of.
    expect(left(0, (k) => (k.id === 'main' ? 5 : 0))).toEqual([['main', 5]]);
  });

  it('is named by where it is', () => {
    expect(sourceOf(sourceKey({ kind: 'TRANSFER', id: 'trf_1' }))).toEqual({ kind: 'TRANSFER', id: 'trf_1' });
    expect([sourceOf(''), sourceOf('SHELF:'), sourceOf('ELSEWHERE:1'), sourceOf('SHELF')]).toEqual([null, null, null, null]);
    expect([onShelves([on('main', 6), on('soon', 3, 'ORDER')]), onTheWay([on('main', 6), on('soon', 3, 'ORDER')])]).toEqual([6, 3]);
  });
});

describe('goods passed from one job to another', () => {
  const most = (over: Partial<Parameters<typeof mostToPass>[0]>) => mostToPass({ there: 10, tooMany: 0, missing: 0, coming: 0, ...over });

  it('are as many as the other job misses, and as many again as it waits for, in exchange', () => {
    expect(most({ missing: 4 })).toBe(4);
    expect(most({ missing: 4, coming: 3 })).toBe(7);
    expect(most({ coming: 8 })).toBe(8);
    // Never more than are there, and none where the other job has all it needs.
    expect(most({ missing: 20 })).toBe(10);
    expect(most({})).toBe(0);
  });

  it('are no exchange where the job that passes them on has more than it needs', () => {
    expect(most({ tooMany: 5, missing: 2, coming: 8 })).toBe(2);
    expect(most({ tooMany: 5, coming: 8 })).toBe(0);
    // What it has too many goes first; for the rest it wants what the other waits for.
    expect(most({ tooMany: 2, missing: 2, coming: 8 })).toBe(10);
  });
});

describe('what is to be done about an item jobs miss', () => {
  const need = (orderNo: string, missing: number) => ({ orderNo, missing });

  it('is brought over from where it stands free, for the job that comes first, and ordered for the rest', () => {
    expect(stockSteps([need('WA-0050', 1)], 2)).toEqual([{ kind: 'BRING', units: 1, jobs: ['WA-0050'] }]);
    expect(stockSteps([need('SA-0049', 1)], 0)).toEqual([{ kind: 'ORDER', units: 1, jobs: ['SA-0049'] }]);
    expect(stockSteps([need('WA-0050', 3), need('SA-0049', 4)], 5)).toEqual([{ kind: 'BRING', units: 5, jobs: ['WA-0050', 'SA-0049'] }, { kind: 'ORDER', units: 2, jobs: ['SA-0049'] }]);
    expect(stockSteps([], 5)).toEqual([]);
    expect(stockSteps([need('WA-0050', 0)], 5)).toEqual([]);
  });
});

describe('the day everything a job needs can be here', () => {
  const today = day('2027-01-04'); // a Monday
  const item = (missing: number, awaited: number, ...coming: [units: number, expectedOn: string | null][]) => ({ missing, awaited, coming: coming.map(([units, on]) => ({ units, expectedOn: on === null ? null : day(on) })) });
  const nothing = { by: null, undated: false, late: false, weekOf: null };

  it('is not asked where nothing is open', () => {
    expect(goodsOutlook([], today)).toEqual({ open: 0, missing: 0, ...nothing });
    expect(goodsOutlook([item(0, 0), item(0, 0)], today)).toEqual({ open: 0, missing: 0, ...nothing });
  });

  it('is not known where something is missing and nothing is on its way', () => {
    expect(goodsOutlook([item(1, 0), item(0, 0)], today)).toEqual({ open: 1, missing: 1, ...nothing });
  });

  it('is the last day of what it waits for, and the customer is told the week after', () => {
    // 8 January 2027 is a Friday: the week after begins on the 11th.
    expect(goodsOutlook([item(0, 8, [8, '2027-01-08']), item(0, 1, [1, '2027-01-06'])], today)).toEqual({ open: 2, missing: 0, by: day('2027-01-08'), undated: false, late: false, weekOf: day('2027-01-11') });
    // Also where the goods come on a Monday or a Sunday: never the week they come in themselves.
    expect(goodsOutlook([item(0, 8, [8, '2027-01-11'])], today).weekOf).toEqual(day('2027-01-18'));
    expect(goodsOutlook([item(0, 8, [8, '2027-01-10'])], today).weekOf).toEqual(day('2027-01-11'));
  });

  it('is the earliest there can be while something is missing besides', () => {
    expect(goodsOutlook([item(1, 0), item(2, 8, [8, '2027-01-08'])], today)).toEqual({ open: 2, missing: 2, by: day('2027-01-08'), undated: false, late: false, weekOf: day('2027-01-11') });
  });

  it('cannot be told while some of it has no day, or is late', () => {
    expect(goodsOutlook([item(0, 8, [8, '2027-01-08']), item(0, 1, [1, null])], today)).toEqual({ open: 2, missing: 0, by: day('2027-01-08'), undated: true, late: false, weekOf: null });
    expect(goodsOutlook([item(0, 8, [8, '2027-01-08']), item(0, 1, [1, '2027-01-03'])], today)).toEqual({ open: 2, missing: 0, by: day('2027-01-08'), undated: false, late: true, weekOf: null });
    // Expected today is not late.
    expect(goodsOutlook([item(0, 1, [1, '2027-01-04'])], today)).toMatchObject({ late: false, weekOf: day('2027-01-11') });
  });

  it('does not wait for units beyond what the job needs: what comes first is taken first', () => {
    expect(goodsOutlook([item(0, 4, [10, '2027-01-20'], [4, '2027-01-08'])], today)).toMatchObject({ by: day('2027-01-08'), weekOf: day('2027-01-11') });
    // What has a day comes before what has none.
    expect(goodsOutlook([item(0, 4, [4, null], [4, '2027-01-08'])], today)).toMatchObject({ by: day('2027-01-08'), undated: false });
    expect(goodsOutlook([item(0, 5, [4, null], [4, '2027-01-08'])], today)).toMatchObject({ undated: true, weekOf: null });
    // Nothing is waited for any more: what still comes is no matter of this item.
    expect(goodsOutlook([item(0, 0, [4, '2027-01-20'])], today)).toEqual({ open: 0, missing: 0, ...nothing });
  });
});
