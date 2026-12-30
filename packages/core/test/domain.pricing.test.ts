// The pricing calculator's sums and rules: the answers of the calculator it was copied from, one
// price for a whole job, the solar zone of a postcode, what a calculation begins with, the costs
// on record, and the equipment chosen from the catalogue. Every figure in here is made up.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  NO_EQUIPMENT,
  STC_ZONES,
  batteryPriceInDoubt,
  certificatesFor,
  equipmentOf,
  figureSources,
  formatDollars,
  formatPercent,
  jobKindOf,
  priceJob,
  pricingInputsFrom,
  pricingStandardFrom,
  readFigure,
  recordedCosts,
  sameEquipment,
  standardGaps,
  startPricing,
  stcPeriodOf,
  stcZoneOf,
  withEquipment,
  withRecordedCosts,
  writeFigure,
  type JobCostBreakdown,
  type PricedEquipment,
  type PricedOrder,
  type PricingInputs,
  type PricingResult,
  type PricingStandard,
} from '../src/domain';

const STANDARD: PricingStandard = pricingStandardFrom({
  pvWatts: 6000, batteryKwh: 20, pvRetail: 0.9, batteryRetail: 9000, pvStcPrice: 35, batteryStcPrice: 36, zone: 2, policy: 'PROPOSED',
  pvCost: 0.3, batteryCost: 6000, inverterCost: 1000, installationCost: 1800, logisticsCost: 200, otherCost: 400,
  commissionNew: 700, commissionBatteryAdded: 300, leadCost: 100, warrantyCost: 150, overheadCost: 250, targetProfit: 2000, minMargin: 15,
});
const DAY = '2026-12-10';
const usual = (over: Partial<PricingInputs> = {}): PricingInputs => ({ ...startPricing(STANDARD, DAY, null), ...over });
const answer = (i: PricingInputs): PricingResult => {
  const outcome = priceJob(i);
  if (!outcome.ok) throw new Error(outcome.why);
  return outcome.result;
};
const order = (over: Partial<PricedOrder> = {}): PricedOrder => ({ pvWatts: 8000, batteryKwh: 13.5, batteryOnly: false, totalPrice: 12_000, postcode: '3000', rebate: true, ...over });

describe('the calculator it was copied from', () => {
  // Answered by the original page: made-up jobs in both of its price modes, every period, zone,
  // way of counting GST and warning, and figures it refuses.
  const cases = JSON.parse(readFileSync(new URL('./fixtures/pricing-cases.json', import.meta.url), 'utf8')) as { inputs: object; answer?: Record<string, unknown>; why?: string }[];

  it('gives the same answers, to the cent', () => {
    expect(cases.length).toBeGreaterThan(20);
    for (const [n, c] of cases.entries()) {
      const outcome = priceJob(pricingInputsFrom(c.inputs));
      if (!outcome.ok) {
        expect({ n, why: outcome.why }).toEqual({ n, why: c.why });
        continue;
      }
      const written = Object.fromEntries(
        Object.keys(c.answer!).map((key) => {
          const value = outcome.result[key as keyof PricingResult];
          if (key === 'grossMargin' || key === 'contributionMargin') return [key, formatPercent(value as number)];
          return [key, typeof value === 'number' && !['pvCertificates', 'batteryCertificates', 'factor'].includes(key) ? formatDollars(value) : value];
        }),
      );
      expect({ n, ...written }).toEqual({ n, ...c.answer });
    }
  });
});

describe('the price of a job', () => {
  it('asks for what the target needs, or for what the least margin needs when that is more', () => {
    const byTarget = answer(usual());
    expect(byTarget).toMatchObject({ floorFrom: 'TARGET', price: byTarget.priceForTarget, aboveFloor: 0, warnings: [] });
    expect(byTarget.contribution).toBeCloseTo(2000, 1);
    const byMargin = answer(usual({ targetProfit: 0, minMargin: 40 }));
    expect(byMargin).toMatchObject({ floorFrom: 'MARGIN', price: byMargin.priceForMargin });
    expect(byMargin.grossMargin).toBeCloseTo(0.4, 4);
  });

  it('takes one price for the whole job, and shares it out by what the panels and the battery were bought for', () => {
    const auto = answer(usual());
    // Told the price the costs ask for, it finds the same as when it worked that price out.
    expect(answer(usual({ priceMode: 'TOTAL', totalPrice: auto.price }))).toEqual(auto);
    const cheaper = answer(usual({ priceMode: 'TOTAL', totalPrice: auto.price - 500 }));
    expect(cheaper.warnings).toEqual(['BELOW_FLOOR']);
    expect(cheaper.aboveFloor).toBeCloseTo(-500, 6);
    // 500 less with GST in it takes 454.55 off what is left.
    expect(auto.contribution - cheaper.contribution).toBeCloseTo(500 / 1.1, 6);
    // The panels cost 1,800 and the battery 6,000.
    expect(cheaper.pvPrice).toBeCloseTo((cheaper.price * 1800) / 7800, 1);
    expect(cheaper.pvPrice + cheaper.batteryPrice).toBeCloseTo(cheaper.price, 6);
  });

  it('charges a job without panels nothing for them, and one without a battery nothing for that', () => {
    const batteryOnly = answer(usual({ kind: 'BATTERY_ADDED', pvWatts: 0 }));
    expect(batteryOnly).toMatchObject({ pvPrice: 0, pvCertificates: 0, pvRebate: 0, direct: 6000 + 1000 + 1800 + 200 + 400 });
    const panelsOnly = answer(usual({ batteryKwh: 0 }));
    expect(panelsOnly).toMatchObject({ batteryPrice: 0, batteryCertificates: 0, batteryRebate: 0, direct: 6000 * 0.3 + 1000 + 1800 + 200 + 400 });
  });

  it('needs every figure it goes by, and no other', () => {
    expect(priceJob(usual({ installationCost: null }))).toEqual({ ok: false, why: 'INVALID' });
    expect(priceJob(usual({ priceMode: 'TOTAL', totalPrice: null }))).toEqual({ ok: false, why: 'INVALID' });
    expect(priceJob(usual({ priceMode: 'RETAIL', pvRetail: null }))).toEqual({ ok: false, why: 'INVALID' });
    expect(priceJob(usual({ pvWatts: 0, batteryKwh: 0 }))).toEqual({ ok: false, why: 'INVALID' });
    expect(priceJob(usual({ minMargin: 100 }))).toEqual({ ok: false, why: 'INVALID' });
    expect(priceJob(usual({ inverterCost: 1_000_001 }))).toEqual({ ok: false, why: 'INVALID' });
    expect(priceJob(usual({ leadCost: -1 }))).toEqual({ ok: false, why: 'INVALID' });
    // The label may not promise less than the battery gives.
    expect(priceJob(usual({ batteryNominalKwh: 19 }))).toEqual({ ok: false, why: 'LABEL' });
    // Prices that are not used, and a rebate typed in although it is worked out, may be missing.
    expect(priceJob(usual({ pvRetail: null, batteryRetail: null, totalPrice: null, pvRebate: null, batteryRebate: null, batteryNominalKwh: null })).ok).toBe(true);
    expect(priceJob(usual({ rebateMode: 'MANUAL', pvStcPrice: null, batteryStcPrice: null })).ok).toBe(true);
  });
});

describe('the certificates of a system', () => {
  const system = { pvWatts: 6000, batteryKwh: 20, batteryNominalKwh: 20, period: '2026-12', policy: 'PROPOSED', zone: 3, pvEligible: true, batteryEligible: true } as const;

  it('counts whole ones, for the years and the factor of the period', () => {
    // 6 kW x 1.382 x 5 years, and (14 + 6 x 0.6) kWh x 6.8.
    expect(certificatesFor(system)).toEqual({ pv: 41, battery: 119, factor: 6.8, proposed: false });
    // From April 2027 the proposal has a lower factor, and gives less for what lies above 14 kWh.
    expect(certificatesFor({ ...system, period: '2027-04' })).toEqual({ pv: 33, battery: Math.floor((14 + 6 * 0.3) * 5), factor: 5, proposed: true });
    expect(certificatesFor({ ...system, period: '2027-04', policy: 'CURRENT' })).toEqual({ pv: 33, battery: Math.floor((14 + 6 * 0.6) * 5.7), factor: 5.7, proposed: false });
  });

  it('gives none for what does not qualify', () => {
    expect(certificatesFor({ ...system, pvEligible: false, batteryEligible: false })).toMatchObject({ pv: 0, battery: 0 });
    expect(certificatesFor({ ...system, batteryKwh: 4, batteryNominalKwh: 4 })).toMatchObject({ battery: 0 });
    expect(certificatesFor({ ...system, batteryKwh: 4, batteryNominalKwh: 5 })).toMatchObject({ battery: 27 });
  });

  it('finds the period a day falls in', () => {
    expect(['2026-11-30', '2026-12-31', '2027-01-01', '2027-02-28', '2027-03-01', '2027-06-30', '2027-07-01', '2027-10-01', '2029-05-05'].map(stcPeriodOf)).toEqual([
      '2026-12', '2026-12', '2027-01', '2027-01', '2027-03', '2027-04', '2027-07', '2027-10', '2027-10',
    ]);
  });
});

describe('the zone of a postcode', () => {
  it('is the one in the table of the regulator', () => {
    const places = { '2000': 3, '2150': 3, '2600': 3, '2627': 3, '2628': 4, '2880': 2, '3000': 4, '3036': 3, '4000': 3, '4825': 2, '5000': 3, '5723': 1, '6000': 3, '7000': 4, '0800': 2, '0870': 1 };
    expect(Object.fromEntries(Object.keys(places).map((p) => [p, stcZoneOf(p)]))).toEqual(places);
  });

  it('is known for every postcode, and for nothing else', () => {
    for (let n = 0; n < 10_000; n++) expect(STC_ZONES).toContain(stcZoneOf(String(n).padStart(4, '0')));
    expect(['', '200', '20000', 'NSW', '2 00', '-200'].map(stcZoneOf)).toEqual([null, null, null, null, null, null]);
    expect(stcZoneOf(' 2000 ')).toBe(3);
  });
});

describe('what a calculation begins with', () => {
  it('is a system of the usual size at the price the costs ask for, without an order', () => {
    expect(startPricing(STANDARD, '2027-02-03', null)).toMatchObject({ kind: 'NEW', priceMode: 'AUTO', pvWatts: 6000, batteryKwh: 20, totalPrice: null, period: '2027-01', zone: 2, commission: 700, pvEligible: true, batteryEligible: true });
  });

  it('is what is known of an order: its size, its price, its zone and its day', () => {
    expect(startPricing(STANDARD, '2027-04-01', order())).toMatchObject({ kind: 'NEW', priceMode: 'TOTAL', pvWatts: 8000, batteryKwh: 13.5, totalPrice: 12_000, period: '2027-04', zone: 4, commission: 700 });
    // No price yet: what the costs ask for. An address without a usable postcode: the usual zone.
    expect(startPricing(STANDARD, DAY, order({ totalPrice: null, postcode: '' }))).toMatchObject({ priceMode: 'AUTO', totalPrice: null, zone: 2 });
    // Nobody knows the size yet. It is left open, not taken for a usual one.
    expect(startPricing(STANDARD, DAY, order({ pvWatts: null, batteryKwh: null }))).toMatchObject({ kind: 'NEW', pvWatts: null, batteryKwh: null });
    expect(startPricing(STANDARD, DAY, order({ batteryKwh: null }))).toMatchObject({ pvWatts: 8000, batteryKwh: 0 });
    expect(startPricing(STANDARD, DAY, order({ rebate: false }))).toMatchObject({ pvEligible: false, batteryEligible: false });
  });

  it('has a commission of its own for a battery that is added to a system', () => {
    expect(jobKindOf({ pvWatts: 6600, batteryKwh: 10, batteryOnly: false })).toBe('NEW');
    expect(jobKindOf({ pvWatts: 6600, batteryKwh: null, batteryOnly: false })).toBe('NEW');
    expect(jobKindOf({ pvWatts: null, batteryKwh: 10, batteryOnly: false })).toBe('BATTERY_ADDED');
    expect(jobKindOf({ pvWatts: null, batteryKwh: null, batteryOnly: true })).toBe('BATTERY_ADDED');
    expect(jobKindOf({ pvWatts: null, batteryKwh: null, batteryOnly: false })).toBe('NEW');
    expect(startPricing(STANDARD, DAY, order({ pvWatts: null }))).toMatchObject({ kind: 'BATTERY_ADDED', pvWatts: 0, batteryKwh: 13.5, commission: 300 });
  });
});

describe('the figures as they are kept', () => {
  it('knows which standard figures are still missing', () => {
    expect(standardGaps(STANDARD)).toEqual([]);
    const empty = pricingStandardFrom(null);
    expect(empty).toMatchObject({ gst: 10, directCredit: 100, sellingCredit: 100, pvCost: null, commissionNew: null, retailBasis: 'NET', policy: 'PROPOSED', zone: 3, commissionGst: 'NONE', gstMode: 'COMBINED' });
    expect(standardGaps(empty)).toEqual(['pvStcPrice', 'batteryStcPrice', 'pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost', 'commissionNew', 'commissionBatteryAdded', 'leadCost', 'warrantyCost', 'overheadCost', 'targetProfit', 'minMargin']);
    expect(standardGaps(pricingStandardFrom({ ...STANDARD, gst: null }))).toEqual(['gst']);
  });

  it('makes nothing of what it does not understand', () => {
    const odd = pricingInputsFrom({ kind: 'BOAT', priceMode: 7, pvWatts: '6000', gst: Number.NaN, zone: 9, period: '1999-01', pvEligible: 'no', other: 1 });
    expect(odd).toMatchObject({ kind: 'NEW', priceMode: 'AUTO', pvWatts: null, gst: null, zone: 3, period: '2026-12', pvEligible: true });
    expect(odd).not.toHaveProperty('other');
    expect(pricingInputsFrom(['x'])).toEqual(pricingInputsFrom(null));
    // What was stored comes back as it was.
    expect(pricingInputsFrom(JSON.parse(JSON.stringify(usual())))).toEqual(usual());
    expect(pricingStandardFrom(JSON.parse(JSON.stringify(STANDARD)))).toEqual(STANDARD);
  });

  it('doubts the standard price of a battery for one of another size, until a price is typed in for it', () => {
    expect(batteryPriceInDoubt(usual(), STANDARD)).toBe(false);
    expect(batteryPriceInDoubt(usual({ batteryKwh: 13.5 }), STANDARD)).toBe(true);
    expect(batteryPriceInDoubt(usual({ batteryKwh: 13.5, batteryCost: 4300 }), STANDARD)).toBe(false);
    expect(batteryPriceInDoubt(usual({ batteryKwh: 0 }), STANDARD)).toBe(false);
  });

  it('reads a figure as people type it, and an empty field as none', () => {
    expect(['1850', ' 1,850.50 ', '.5', '0', '2.'].map((text) => readFigure(text))).toEqual([1850, 1850.5, 0.5, 0, 2]);
    expect(readFigure('  ')).toBeNull();
    for (const text of ['abc', '-5', '1,85', '1e3', '.', '$20', '1.2.3']) expect(readFigure(text), text).toBeNaN();
    expect([1850.5, 0.35, 0, null, Number.NaN].map(writeFigure)).toEqual(['1850.5', '0.35', '0', '', '']);
  });

  it('writes dollars and per cent, and nothing for a part of nothing', () => {
    expect([1234.5, 0, -0.001, -12.345].map(formatDollars)).toEqual(['$1,234.50', '$0.00', '$0.00', '-$12.35']);
    expect([0.252, 0, -0.05, null].map(formatPercent)).toEqual(['25.20%', '0.00%', '-5.00%', '–']);
  });
});

describe('the costs on record', () => {
  const goods = (category: JobCostBreakdown['goods'][number]['category'], amountCents: number | null, units = 1) => ({ name: category, category, units, writtenOff: 0, extra: 0, priceCents: amountCents, amountCents, priceFixed: false });
  const job = (over: Partial<Pick<JobCostBreakdown, 'goods' | 'freight' | 'manual'>> = {}) => ({ goods: [], freight: [], manual: [], ...over });

  it('are sorted the way a calculation asks for them', () => {
    const on = recordedCosts(
      job({
        goods: [goods('PANEL', 150_000), goods('PANEL', 30_000), goods('BATTERY', 500_000), goods('INVERTER', 90_000), goods('OTHER', 4_000)],
        freight: [{ label: 'PO-1', amountCents: 12_000 }],
        manual: [{ id: '1', kind: 'DELIVERY', amountCents: 8_000, note: '' }, { id: '2', kind: 'INSTALLATION', amountCents: 160_000, note: '' }, { id: '3', kind: 'OTHER', amountCents: 6_000, note: '' }],
      }),
    );
    expect(on).toEqual({ panels: 1800, battery: 5000, inverter: 900, installation: 1600, logistics: 200, other: 100 });
    expect(withRecordedCosts(usual({ pvWatts: 6000 }), on)).toEqual({ inputs: usual({ pvCost: 0.3, batteryCost: 5000, inverterCost: 900, installationCost: 1600, logisticsCost: 200, otherCost: 100 }), missing: [] });
  });

  it('leave a figure as it was where there is no record, or where a price is missing', () => {
    const on = recordedCosts(job({ goods: [goods('PANEL', 150_000), goods('PANEL', null), goods('INVERTER', null, 0)] }));
    expect(on).toEqual({ panels: null, battery: null, inverter: null, installation: null, logistics: null, other: null });
    const { inputs, missing } = withRecordedCosts(usual(), on);
    expect(inputs).toEqual(usual());
    expect(missing).toEqual(['pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost']);
  });

  it('count goods the calculation has no place for among the other costs', () => {
    // A few panels bought for a job that is calculated as a battery only.
    const on = recordedCosts(job({ goods: [goods('PANEL', 40_000), goods('BATTERY', 500_000)] }));
    const { inputs, missing } = withRecordedCosts(usual({ kind: 'BATTERY_ADDED', pvWatts: 0 }), on);
    expect(inputs).toMatchObject({ pvCost: 0.3, batteryCost: 5000, otherCost: 400 });
    expect(missing).toEqual(['inverterCost', 'installationCost', 'logisticsCost']);
  });
});

describe('the equipment chosen from the catalogue', () => {
  const entry = (category: PricedEquipment['category'], name: string, over: Partial<PricedEquipment> = {}): PricedEquipment => ({ id: name, category, name, priceCents: null, watts: null, usableWh: null, nominalWh: null, ...over });
  const panel = entry('PANEL', 'Helio panel', { priceCents: 11_000, watts: 440 });
  const battery = entry('BATTERY', 'Stratus battery', { priceCents: 520_000, usableWh: 12_800, nominalWh: 13_500 });
  const inverter = entry('INVERTER', 'Corona inverter', { priceCents: 95_000 });
  const catalogue = [panel, battery, inverter, entry('OTHER', 'Battery bollard', { priceCents: 9_000 })];
  const chosen = { PANEL: { id: panel.id, count: 15 }, BATTERY: { id: battery.id, count: 2 }, INVERTER: { id: inverter.id, count: 1 } };

  it('gives the sizes and the purchase prices: panels by the watt, a battery and an inverter by the piece', () => {
    // 15 panels of 440 W at $110 each, two batteries of 12.8 kWh (13.5 on the label) at $5,200, an inverter at $950.
    expect(withEquipment(usual(), chosen, catalogue)).toEqual({
      inputs: usual({ equipment: chosen, pvWatts: 6600, pvCost: 0.25, batteryKwh: 25.6, batteryNominalKwh: 27, batteryCost: 10_400, inverterCost: 950 }),
      missing: [],
    });
    // A watt is rounded the way a cost on record is: $145 over 440 W.
    const dearer = [entry('PANEL', 'Aurora panel', { priceCents: 14_500, watts: 440 })];
    expect(withEquipment(usual(), { PANEL: { id: 'Aurora panel', count: 10 } }, dearer).inputs).toMatchObject({ pvWatts: 4400, pvCost: 0.329545 });
  });

  it('changes nothing while nothing is chosen, and only the kinds that are named', () => {
    expect(withEquipment(usual(), NO_EQUIPMENT, catalogue)).toEqual({ inputs: usual(), missing: [] });
    expect(withEquipment(usual(), {}, catalogue)).toEqual({ inputs: usual(), missing: [] });
    // Somebody typed another size for the panels and then chose the battery: the panels stay as typed.
    const typed = { ...withEquipment(usual(), chosen, catalogue).inputs, pvWatts: 7000 };
    expect(withEquipment(typed, { BATTERY: { id: battery.id, count: 1 } }, catalogue).inputs).toEqual({ ...typed, equipment: { ...chosen, BATTERY: { id: battery.id, count: 1 } }, batteryKwh: 12.8, batteryNominalKwh: 13.5, batteryCost: 5200 });
    // A kind that is no longer chosen keeps its figures.
    expect(withEquipment(typed, { INVERTER: null }, catalogue).inputs).toEqual({ ...typed, equipment: { ...chosen, INVERTER: null } });
  });

  it('waits for the number where a figure goes by it', () => {
    // What a watt costs does not depend on how many panels there are; everything else does.
    const { inputs, missing } = withEquipment(usual(), { PANEL: { id: panel.id, count: null }, BATTERY: { id: battery.id, count: null }, INVERTER: { id: inverter.id, count: null } }, catalogue);
    expect(inputs).toEqual(usual({ equipment: { PANEL: { id: panel.id, count: null }, BATTERY: { id: battery.id, count: null }, INVERTER: { id: inverter.id, count: null } }, pvCost: 0.25 }));
    expect(missing).toEqual([]);
  });

  it('leaves a figure as it was where the catalogue has no size or no price, and names it', () => {
    const bare = [entry('PANEL', 'Bare panel'), entry('BATTERY', 'Bare battery', { nominalWh: 10_000 }), entry('INVERTER', 'Bare inverter')];
    const all = { PANEL: { id: 'Bare panel', count: 15 }, BATTERY: { id: 'Bare battery', count: 1 }, INVERTER: { id: 'Bare inverter', count: 1 } };
    expect(withEquipment(usual(), all, bare)).toEqual({ inputs: usual({ equipment: all }), missing: ['pvWatts', 'pvCost', 'batteryKwh', 'batteryCost', 'inverterCost'] });
    // A size without a price, and a price without a size.
    expect(withEquipment(usual(), { PANEL: { id: 'Sized', count: 15 } }, [entry('PANEL', 'Sized', { watts: 400 })])).toMatchObject({ inputs: { pvWatts: 6000, pvCost: 0.3 }, missing: ['pvCost'] });
    expect(withEquipment(usual(), { PANEL: { id: 'Priced', count: 15 } }, [entry('PANEL', 'Priced', { priceCents: 12_000 })])).toMatchObject({ inputs: { pvWatts: 6000, pvCost: 0.3 }, missing: ['pvWatts', 'pvCost'] });
    expect(withEquipment(usual(), { BATTERY: { id: 'Sized', count: 1 } }, [entry('BATTERY', 'Sized', { usableWh: 9_500 })])).toMatchObject({ inputs: { batteryKwh: 9.5, batteryCost: 6000 }, missing: ['batteryCost'] });
    // The size on the label is not known: it is left empty, which counts as the usable size.
    expect(withEquipment(usual({ batteryNominalKwh: 22 }), { BATTERY: { id: 'Sized', count: 2 } }, [entry('BATTERY', 'Sized', { usableWh: 9_500 })]).inputs).toMatchObject({ batteryKwh: 19, batteryNominalKwh: null });
  });

  it('reads a size from the name while none is entered', () => {
    const named = [entry('PANEL', 'Helio 440 W panel', { priceCents: 11_000 }), entry('BATTERY', 'Stratus 13.5kWh battery', { priceCents: 520_000 })];
    const both = { PANEL: { id: 'Helio 440 W panel', count: 15 }, BATTERY: { id: 'Stratus 13.5kWh battery', count: 1 }, INVERTER: null };
    const { inputs, missing } = withEquipment(usual(), both, named);
    expect(inputs).toEqual(usual({ equipment: both, pvWatts: 6600, pvCost: 0.25, batteryKwh: 13.5, batteryNominalKwh: null, batteryCost: 5200 }));
    expect(missing).toEqual([]);
    expect(figureSources(inputs, { standard: STANDARD, catalogue: named, recorded: null })).toMatchObject({
      pvWatts: { from: 'CATALOGUE', name: 'Helio 440 W panel', sizeFromName: true },
      pvCost: { from: 'CATALOGUE', sizeFromName: true },
      batteryKwh: { from: 'CATALOGUE', name: 'Stratus 13.5kWh battery', sizeFromName: true },
      batteryCost: { from: 'CATALOGUE', sizeFromName: false },
    });
    // What is entered counts, whatever the name says.
    expect(withEquipment(usual(), { PANEL: { id: 'Helio 440 W panel', count: 10 } }, [entry('PANEL', 'Helio 440 W panel', { watts: 445 })]).inputs.pvWatts).toBe(4450);
  });

  it('takes a model the catalogue does not have, or has as something else, for none', () => {
    const odd = { PANEL: { id: 'gone', count: 15 }, BATTERY: { id: panel.id, count: 1 }, INVERTER: { id: inverter.id, count: 2 } };
    expect(withEquipment(usual(), odd, catalogue)).toEqual({ inputs: usual({ equipment: { PANEL: null, BATTERY: null, INVERTER: { id: inverter.id, count: 2 } }, inverterCost: 1900 }), missing: [] });
  });

  it('is kept with the calculation, and a calculation from before has none', () => {
    const kept = usual({ equipment: { PANEL: { id: 'eqp_panel-1', count: 15 }, BATTERY: { id: 'eqp_battery', count: null }, INVERTER: null } });
    expect(pricingInputsFrom(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    const before = JSON.parse(JSON.stringify(usual()));
    delete before.equipment;
    expect(pricingInputsFrom(before)).toEqual(usual());
    // What is no choice of a model is none, and what is no number of them is no number.
    expect(pricingInputsFrom({ equipment: { PANEL: { id: 'p', count: 15.5 }, BATTERY: { id: 7, count: 1 }, INVERTER: 'i', OTHER: { id: 'o', count: 1 } } }).equipment).toEqual({ PANEL: { id: 'p', count: null }, BATTERY: null, INVERTER: null });
    expect(pricingInputsFrom({ equipment: { PANEL: { id: 'not an id', count: 15 }, BATTERY: { id: 'b', count: 0 }, INVERTER: { id: 'i', count: 10_000 } } }).equipment).toEqual({ PANEL: null, BATTERY: { id: 'b', count: null }, INVERTER: { id: 'i', count: null } });
    const taken = withEquipment(usual(), chosen, catalogue).inputs.equipment;
    expect(sameEquipment(taken, { ...chosen })).toBe(true);
    expect(sameEquipment(taken, { ...chosen, PANEL: { id: panel.id, count: 16 } })).toBe(false);
    expect(sameEquipment(taken, { ...chosen, INVERTER: null })).toBe(false);
    expect(sameEquipment(NO_EQUIPMENT, usual().equipment)).toBe(true);
  });

  it('is one model of each kind for a job: where it lists several, the one it has the most of', () => {
    const more = [...catalogue, entry('PANEL', 'Aurora panel', { watts: 415 }), entry('INVERTER', 'Corona hybrid inverter')];
    const listed = [{ id: panel.id, count: 6 }, { id: 'Aurora panel', count: 10 }, { id: 'Battery bollard', count: 1 }, { id: battery.id, count: 1 }, { id: inverter.id, count: 1 }, { id: 'Corona hybrid inverter', count: 1 }, { id: 'not in the catalogue', count: 3 }];
    expect(equipmentOf(listed, more)).toEqual({ choice: { PANEL: { id: 'Aurora panel', count: 10 }, BATTERY: { id: battery.id, count: 1 }, INVERTER: { id: inverter.id, count: 1 } }, several: ['PANEL', 'INVERTER'] });
    expect(equipmentOf([], more)).toEqual({ choice: NO_EQUIPMENT, several: [] });
  });

  it('says where a figure is from for as long as it is what that source gives', () => {
    const on = { panels: 1320, battery: null, inverter: 950, installation: 1550, logistics: null, other: null };
    const known = { standard: STANDARD, catalogue, recorded: on };
    // A calculation begun for an order: the standard figures, then the catalogue, then the costs on record.
    const listed = withEquipment(usual(), { ...chosen, BATTERY: { id: battery.id, count: 1 } }, catalogue).inputs;
    const fresh = withRecordedCosts(listed, on).inputs;
    expect(fresh).toMatchObject({ pvWatts: 6600, pvCost: 0.2, batteryCost: 5200, inverterCost: 950, installationCost: 1550, logisticsCost: 200, otherCost: 400 });
    expect(figureSources(fresh, known)).toEqual({
      pvWatts: { from: 'CATALOGUE', name: 'Helio panel', sizeFromName: false },
      batteryKwh: { from: 'CATALOGUE', name: 'Stratus battery', sizeFromName: false },
      batteryNominalKwh: { from: 'CATALOGUE', name: 'Stratus battery', sizeFromName: false },
      pvCost: { from: 'RECORD' },
      batteryCost: { from: 'CATALOGUE', name: 'Stratus battery', sizeFromName: false },
      // The catalogue and the record say the same of the inverter: the one that is put in later counts.
      inverterCost: { from: 'RECORD' },
      installationCost: { from: 'RECORD' },
      logisticsCost: { from: 'STANDARD' },
      otherCost: { from: 'STANDARD' },
    });
    // Typed over, a figure is from nowhere; and a cost per watt is no longer the one on record once the size is another.
    const typed = figureSources({ ...fresh, pvWatts: 7000, inverterCost: 1100, installationCost: 1800 }, known);
    expect(typed).toMatchObject({ installationCost: { from: 'STANDARD' }, batteryCost: { from: 'CATALOGUE' } });
    expect([typed.pvWatts, typed.pvCost, typed.inverterCost]).toEqual([undefined, undefined, undefined]);
    // Without an order there is no record, and without a choice no catalogue.
    expect(figureSources(usual(), { standard: STANDARD, catalogue, recorded: null })).toEqual(Object.fromEntries(['pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost'].map((key) => [key, { from: 'STANDARD' }])));
  });
});
