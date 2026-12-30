// What a job is sold for and what is left of it: the company's retail pricing calculator. Pure
// functions, safe for browser code. The sums are those of the calculator the business set up on
// 22 December 2026, to the cent. None of the company's own figures are here, as this repository is
// public: purchase prices, commissions, targets and the like are kept in the settings, see
// services/pricing.ts. Amounts are in dollars, as they are typed.
import type { JobCostBreakdown, JobCostKind } from './cost';
import { likelyWattHours, likelyWatts, type EquipmentCategory } from './purchasing';

/** A new installation, or a battery added to a system that is there already. Sales earn a commission of its own on each. */
export const JOB_KINDS = ['NEW', 'BATTERY_ADDED'] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export const JOB_KIND_LABEL: Record<JobKind, string> = { NEW: 'New installation', BATTERY_ADDED: 'Battery added to an existing system' };

/**
 * How the price comes about. AUTO: what the costs, the target and the least margin ask for.
 * RETAIL: a price per watt and one for the battery. TOTAL: one price for the whole job.
 */
export const PRICE_MODES = ['AUTO', 'RETAIL', 'TOTAL'] as const;
export type PriceMode = (typeof PRICE_MODES)[number];

/** Whether the retail prices are what the customer pays after the rebate, or the price before it. Both with GST. */
export const RETAIL_BASES = ['NET', 'GROSS'] as const;
export type RetailBasis = (typeof RETAIL_BASES)[number];

/** Worked out from the certificates, or typed in as it was paid out. */
export const REBATE_MODES = ['AUTO', 'MANUAL'] as const;
export type RebateMode = (typeof REBATE_MODES)[number];

/** The law as it stands, or with the changes the government has proposed for 2027. */
export const STC_POLICIES = ['PROPOSED', 'CURRENT'] as const;
export type StcPolicy = (typeof STC_POLICIES)[number];

/** Whether GST comes on top of the commission: none, on top of the amount typed in, or within it. */
export const COMMISSION_GST = ['NONE', 'EX', 'INC'] as const;
export type CommissionGst = (typeof COMMISSION_GST)[number];

/** GST on what the customer pays and the rebate together, or on the full price of the system and on the resale of the certificates apart. */
export const GST_MODES = ['COMBINED', 'SEPARATE'] as const;
export type GstMode = (typeof GST_MODES)[number];

/**
 * When a system is installed decides what its certificates are worth: the factor for a battery,
 * and the years a solar system is credited for. The proposed factors are not law yet (as of
 * 22 December 2026).
 */
export const STC_PERIODS = [
  { key: '2026-12', current: 6.8, proposed: 6.8, years: 5 },
  { key: '2027-01', current: 5.7, proposed: 5.7, years: 4 },
  { key: '2027-03', current: 5.7, proposed: 5.7, years: 4 },
  { key: '2027-04', current: 5.7, proposed: 5, years: 4 },
  { key: '2027-07', current: 5.2, proposed: 4.4, years: 4 },
  { key: '2027-10', current: 5.2, proposed: 3.9, years: 4 },
] as const;
export type StcPeriod = (typeof STC_PERIODS)[number]['key'];

/** The period a day falls in, `YYYY-MM-DD` or longer. A day before the first counts as in the first, one after the last as in the last. */
export function stcPeriodOf(day: string): StcPeriod {
  const month = day.slice(0, 7);
  return (STC_PERIODS.findLast((p) => p.key <= month) ?? STC_PERIODS[0]).key;
}

/** What a kilowatt of solar earns in a year, by zone. */
export const STC_ZONES = [1, 2, 3, 4] as const;
export type StcZone = (typeof STC_ZONES)[number];
export const STC_ZONE_RATING: Record<StcZone, number> = { 1: 1.622, 2: 1.536, 3: 1.382, 4: 1.185 };

/**
 * The zone of every postcode, as the last postcode of each range and its zone. From "Postcode zone
 * ratings and zones for solar (photovoltaic) systems", Clean Energy Regulator, as of 1 January 2020
 * (Renewable Energy (Electricity) (Zone Ratings and Zones for Solar (Photovoltaic) Systems)
 * Instrument 2019).
 */
const ZONE_RANGES =
  '799:3 853:2 854:3 861:2 862:3 869:2 879:1 885:3 1000:2 2355:3 2357:2 2384:3 2389:2 2395:3 2397:2 2399:3 2400:2 2404:3 2407:2 2544:3 2554:4 2627:3 ' +
  '2628:4 2629:3 2639:4 2816:3 2817:2 2820:3 2829:2 2830:3 2841:2 2872:3 2873:2 2877:3 2889:2 2999:3 3035:4 3038:3 3044:4 3045:3 3046:4 3049:3 3058:4 ' +
  '3059:3 3060:4 3064:3 3074:4 3076:3 3098:4 3099:3 3292:4 3302:3 3308:4 3319:3 3333:4 3337:3 3339:4 3758:3 3760:4 3764:3 3999:4 4416:3 4417:2 4427:3 ' +
  '4473:2 4476:1 4478:2 4485:1 4491:2 4492:1 4493:2 4494:3 4497:2 4719:3 4722:2 4723:3 4734:2 4736:1 4822:3 4823:2 4824:3 4827:2 4828:3 4829:1 5431:3 ' +
  '5450:2 5654:3 5669:2 5679:3 5699:2 5709:3 5722:2 5724:1 5730:2 5731:1 5732:2 5799:1 6043:3 6044:2 6256:3 6270:4 6316:3 6349:4 6353:3 6356:4 6394:3 ' +
  '6400:4 6430:3 6431:2 6433:3 6440:2 6441:1 6444:3 6459:4 6467:3 6469:2 6471:3 6472:2 6506:3 6508:2 6509:3 6536:2 6537:1 6555:2 6573:3 6602:2 6607:3 ' +
  '6641:2 6724:1 6750:2 6764:1 6765:2 6797:1 6799:2 6999:3 8999:4 9999:3';
const ZONES = ZONE_RANGES.split(' ').map((range) => range.split(':').map(Number) as [last: number, zone: StcZone]);

/** The zone an address is in. Null for what is not a postcode. */
export function stcZoneOf(postcode: string): StcZone | null {
  if (!/^\d{4}$/.test(postcode.trim())) return null;
  const number = Number(postcode);
  return ZONES.find(([last]) => number <= last)![1];
}

/** The kinds of equipment a calculation takes sizes and purchase prices from, in the order of the page. */
export const PRICED_CATEGORIES = ['PANEL', 'BATTERY', 'INVERTER'] as const satisfies readonly EquipmentCategory[];
export type PricedCategory = (typeof PRICED_CATEGORIES)[number];

/** A model of the catalogue, and how many of it the job has. A count of null: not said yet. */
export interface ChosenModel {
  id: string;
  count: number | null;
}

/** The equipment chosen for a calculation: one model of each kind at most. */
export type EquipmentChoice = Record<PricedCategory, ChosenModel | null>;
export const NO_EQUIPMENT: EquipmentChoice = { PANEL: null, BATTERY: null, INVERTER: null };

/** Everything a calculation is made from. A number that has not been typed in is null. */
export interface PricingInputs {
  kind: JobKind;
  priceMode: PriceMode;
  /**
   * The models that sizes and purchase prices were taken from. They say where figures came from
   * and can be chosen again; the sums go by the figures alone.
   */
  equipment: EquipmentChoice;
  /** The panels together, in watts. */
  pvWatts: number | null;
  /** What the battery can give, in kWh. */
  batteryKwh: number | null;
  /** What stands on the battery's label, in kWh. Null: the same as what it can give. */
  batteryNominalKwh: number | null;
  /** $ per watt, and $ for the battery as a set. */
  pvRetail: number | null;
  batteryRetail: number | null;
  retailBasis: RetailBasis;
  /** What the customer pays for the whole job after the rebate, with GST. */
  totalPrice: number | null;

  period: StcPeriod;
  policy: StcPolicy;
  zone: StcZone;
  pvEligible: boolean;
  batteryEligible: boolean;
  rebateMode: RebateMode;
  /** What a certificate brings in, with GST. */
  pvStcPrice: number | null;
  batteryStcPrice: number | null;
  /** What was paid out for the certificates, with GST. */
  pvRebate: number | null;
  batteryRebate: number | null;

  /** Direct costs without GST. The panels are bought by the watt. */
  pvCost: number | null;
  batteryCost: number | null;
  inverterCost: number | null;
  installationCost: number | null;
  logisticsCost: number | null;
  otherCost: number | null;

  /** What selling the job and running the company cost, without GST. */
  commission: number | null;
  commissionGst: CommissionGst;
  leadCost: number | null;
  warrantyCost: number | null;
  overheadCost: number | null;
  /** What the job is to leave after all of them. */
  targetProfit: number | null;
  /** The least gross margin, in per cent. */
  minMargin: number | null;

  gstMode: GstMode;
  /** How much of the direct costs, and of the lead, the warranty and the overhead, carries GST that can be claimed back, in per cent. */
  directCredit: number | null;
  sellingCredit: number | null;
  /** In per cent. */
  gst: number | null;
}

type NumberKey = { [K in keyof PricingInputs]: PricingInputs[K] extends number | null ? (null extends PricingInputs[K] ? K : never) : never }[keyof PricingInputs];

/** Every number that can be typed in, in the order of the page. */
export const PRICING_NUMBERS = [
  'pvWatts', 'batteryKwh', 'batteryNominalKwh', 'pvRetail', 'batteryRetail', 'totalPrice',
  'pvStcPrice', 'batteryStcPrice', 'pvRebate', 'batteryRebate',
  'pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost',
  'commission', 'leadCost', 'warrantyCost', 'overheadCost', 'targetProfit', 'minMargin', 'directCredit', 'sellingCredit', 'gst',
] as const satisfies readonly NumberKey[];
export type PricingNumber = (typeof PRICING_NUMBERS)[number];

/** The most a figure can be. What is above it is a slip of the keyboard, or beyond what earns certificates. */
const LIMITS: Partial<Record<string, number>> = { pvWatts: 100_000, batteryKwh: 100, batteryNominalKwh: 100, minMargin: 99.99, directCredit: 100, sellingCredit: 100, gst: 100 };
export const pricingLimit = (key: PricingNumber | StandardNumber): number => LIMITS[key] ?? 1_000_000;
const usable = (key: PricingNumber | StandardNumber, value: number): boolean => value >= 0 && value <= pricingLimit(key);

/**
 * What to look at although there is an answer. NO_SYSTEM: a rebate typed in for a system of size
 * zero, which earns none. BATTERY_SIZE: the size on the battery's label earns no certificates.
 * BELOW_REBATE: the price before the rebate is lower than the rebate. BELOW_FLOOR: the price is
 * lower than the lowest one advised.
 */
export type PricingWarning = 'NO_SYSTEM' | 'BATTERY_SIZE' | 'BELOW_REBATE' | 'BELOW_FLOOR';

/** Why there is no answer. */
export const PRICING_PROBLEM_LABEL = {
  LABEL: 'The size on the battery’s label cannot be smaller than what it can give.',
  INVALID: 'Fill in every figure: none below zero, a margin under 100%, and a size for the panels or the battery.',
} as const;
export type PricingProblem = keyof typeof PRICING_PROBLEM_LABEL;

export interface PricingResult {
  /** The certificates, whole ones. Counted also while the rebate is typed in, where they say nothing. */
  pvCertificates: number;
  batteryCertificates: number;
  factor: number;
  /** The proposed changes count for this period, and they are not law yet. */
  proposed: boolean;
  /** The rebate with GST, and the GST within it. */
  pvRebate: number;
  batteryRebate: number;
  rebate: number;
  rebateGst: number;
  /** What the customer pays with GST: for the panels, for the battery, together, and before the rebate. */
  pvPrice: number;
  batteryPrice: number;
  price: number;
  priceBeforeRebate: number;
  /** GST in the price, and in the price and the rebate together. */
  priceGst: number;
  gst: number;
  /** What the company takes in, without GST. */
  revenue: number;
  /** The goods and the work without GST, and with the GST that can be claimed back on them. */
  direct: number;
  directWithGst: number;
  grossProfit: number;
  /** As a part of the revenue; null without any. */
  grossMargin: number | null;
  /** The commission: what it costs, what is paid out, and the GST within that. */
  commission: number;
  commissionPaid: number;
  commissionGst: number;
  /** Selling and running, the commission included. */
  selling: number;
  costs: number;
  costsWithGst: number;
  /** GST to claim back, and what is left to pay to the tax office. */
  gstCredits: number;
  gstToPay: number;
  /** What the job leaves after everything, and as a part of the revenue. */
  contribution: number;
  contributionMargin: number | null;
  /** Prices for the customer: nothing left, the target reached, the least margin reached, and the higher of the last two. */
  breakEven: number;
  priceForTarget: number;
  priceForMargin: number;
  floor: number;
  floorBeforeRebate: number;
  /** Which of the two asks for the higher price. */
  floorFrom: 'TARGET' | 'MARGIN';
  /** How far the price lies above the lowest one advised; negative when below. */
  aboveFloor: number;
  warnings: PricingWarning[];
}

export type PricingOutcome = { ok: true; result: PricingResult } | { ok: false; why: PricingProblem };

/** Every number a mode has no use for may stay empty. */
export function unusedNumbers(i: Pick<PricingInputs, 'priceMode' | 'rebateMode'>): Set<PricingNumber> {
  const unused: PricingNumber[] = ['batteryNominalKwh'];
  if (i.priceMode !== 'RETAIL') unused.push('pvRetail', 'batteryRetail');
  if (i.priceMode !== 'TOTAL') unused.push('totalPrice');
  if (i.rebateMode === 'MANUAL') unused.push('pvStcPrice', 'batteryStcPrice');
  else unused.push('pvRebate', 'batteryRebate');
  return new Set(unused);
}

const cents = (x: number): number => Math.round(x * 100) / 100;
/** Up to the next cent, so that a price never falls short of what it has to bring in. */
const centsUp = (x: number): number => Math.max(0, Math.ceil((x - 1e-9) * 100) / 100);

/** The certificates a system earns, whole ones. */
export function certificatesFor(i: { pvWatts: number; batteryKwh: number; batteryNominalKwh: number; period: StcPeriod; policy: StcPolicy; zone: StcZone; pvEligible: boolean; batteryEligible: boolean }): { pv: number; battery: number; factor: number; proposed: boolean } {
  const index = STC_PERIODS.findIndex((p) => p.key === i.period);
  const period = STC_PERIODS[index]!;
  // The proposed steps apply from March 2027, the lower limit and factors from April.
  const proposed = i.policy === 'PROPOSED' && index >= 2;
  const lower = proposed && index >= 3;
  const factor = i.policy === 'PROPOSED' ? period.proposed : period.current;
  const [middleTo, topTo, middle] = [lower ? 25 : 28, lower ? 25 : 50, proposed ? 0.3 : 0.6];
  const weighted = Math.min(14, i.batteryKwh) + Math.max(0, Math.min(i.batteryKwh, middleTo) - 14) * middle + Math.max(0, Math.min(i.batteryKwh, topTo) - 28) * 0.15;
  const batteryCounts = i.batteryEligible && i.batteryKwh > 0 && i.batteryNominalKwh >= 5 && i.batteryNominalKwh <= 100 && i.batteryNominalKwh >= i.batteryKwh;
  const pvCounts = i.pvEligible && i.pvWatts > 0 && i.pvWatts <= 100_000;
  return {
    pv: pvCounts ? Math.floor((i.pvWatts / 1000) * STC_ZONE_RATING[i.zone] * period.years + 1e-9) : 0,
    battery: batteryCounts ? Math.floor(weighted * factor + 1e-9) : 0,
    factor,
    proposed,
  };
}

/** Works out the price, the GST and what the job leaves. */
export function priceJob(i: PricingInputs): PricingOutcome {
  const n = (key: PricingNumber): number => i[key] ?? 0;
  const pv = n('pvWatts');
  const battery = n('batteryKwh');
  const nominal = i.batteryNominalKwh ?? battery;
  const unused = unusedNumbers(i);
  // A rebate that was not paid out may stay empty. Every other figure the calculation goes by has to be there.
  const missing = (key: PricingNumber): boolean => i[key] === null && key !== 'pvRebate' && key !== 'batteryRebate';
  if (nominal < battery) return { ok: false, why: 'LABEL' };
  if (!usable('batteryNominalKwh', nominal) || pv + battery <= 0 || PRICING_NUMBERS.some((key) => !unused.has(key) && (missing(key) || !usable(key, n(key))))) return { ok: false, why: 'INVALID' };

  const warnings: PricingWarning[] = [];
  const typed = i.rebateMode === 'MANUAL';
  if (typed && ((pv === 0 && n('pvRebate') > 0) || (battery === 0 && n('batteryRebate') > 0))) warnings.push('NO_SYSTEM');
  if (i.batteryEligible && battery > 0 && (nominal < 5 || nominal > 100)) warnings.push('BATTERY_SIZE');
  const earned = certificatesFor({ ...i, pvWatts: pv, batteryKwh: battery, batteryNominalKwh: nominal });
  const pvRebate = typed ? (pv > 0 && i.pvEligible ? n('pvRebate') : 0) : earned.pv * n('pvStcPrice');
  const batteryRebate = typed ? (battery > 0 && i.batteryEligible && nominal >= 5 && nominal <= 100 ? n('batteryRebate') : 0) : earned.battery * n('batteryStcPrice');
  const rebate = pvRebate + batteryRebate;
  const gst = n('gst') / 100;
  const apart = i.gstMode === 'SEPARATE';
  const rebateGst = (rebate * gst) / (1 + gst);

  const panels = pv * n('pvCost');
  const batterySet = battery > 0 ? n('batteryCost') : 0;
  const direct = panels + batterySet + n('inverterCost') + n('installationCost') + n('logisticsCost') + n('otherCost');
  const typedCommission = n('commission');
  const commissionGst = i.commissionGst === 'EX' ? cents(typedCommission * gst) : i.commissionGst === 'INC' ? cents((typedCommission * gst) / (1 + gst)) : 0;
  const commission = i.commissionGst === 'INC' ? typedCommission - commissionGst : typedCommission;
  const otherSelling = n('leadCost') + n('warrantyCost') + n('overheadCost');
  const selling = commission + otherSelling;
  const costs = direct + selling;

  const forTarget = costs + n('targetProfit');
  const forMargin = direct / (1 - n('minMargin') / 100);
  const priceFrom = (revenue: number): number => centsUp((revenue + (apart ? rebateGst : 0)) * (1 + gst) - rebate);
  const priceForTarget = priceFrom(forTarget);
  const priceForMargin = priceFrom(forMargin);
  const floor = Math.max(priceForTarget, priceForMargin);

  // One price for the job is split between the panels and the battery by what they were bought for.
  const share = pv <= 0 ? 0 : battery <= 0 ? 1 : panels + batterySet > 0 ? panels / (panels + batterySet) : 0.5;
  let pvPrice: number;
  let batteryPrice: number;
  if (i.priceMode === 'RETAIL') {
    const [pvSales, batterySales] = [pv * n('pvRetail'), battery > 0 ? n('batteryRetail') : 0];
    const before = i.retailBasis === 'GROSS';
    pvPrice = before ? pvSales - pvRebate : pvSales;
    batteryPrice = before ? batterySales - batteryRebate : batterySales;
  } else {
    const whole = i.priceMode === 'TOTAL' ? n('totalPrice') : floor;
    pvPrice = cents(whole * share);
    batteryPrice = cents(whole - pvPrice);
  }
  const price = pvPrice + batteryPrice;
  const priceBeforeRebate = price + rebate;
  const priceGst = ((apart ? priceBeforeRebate : price) * gst) / (1 + gst);
  const allGst = priceGst + rebateGst;
  const revenue = priceBeforeRebate - allGst;
  const grossProfit = revenue - direct;
  const contribution = grossProfit - selling;
  const directGst = (direct * gst * n('directCredit')) / 100;
  const sellingGst = (otherSelling * gst * n('sellingCredit')) / 100 + commissionGst;
  const gstCredits = directGst + sellingGst;
  if (pvPrice < 0 || batteryPrice < 0) warnings.push('BELOW_REBATE');
  if (price + 1e-7 < floor) warnings.push('BELOW_FLOOR');
  return {
    ok: true,
    result: {
      pvCertificates: earned.pv,
      batteryCertificates: earned.battery,
      factor: earned.factor,
      proposed: earned.proposed,
      pvRebate,
      batteryRebate,
      rebate,
      rebateGst,
      pvPrice,
      batteryPrice,
      price,
      priceBeforeRebate,
      priceGst,
      gst: allGst,
      revenue,
      direct,
      directWithGst: direct + directGst,
      grossProfit,
      grossMargin: revenue > 0 ? grossProfit / revenue : null,
      commission,
      commissionPaid: commission + commissionGst,
      commissionGst,
      selling,
      costs,
      costsWithGst: costs + gstCredits,
      gstCredits,
      gstToPay: allGst - gstCredits,
      contribution,
      contributionMargin: revenue > 0 ? contribution / revenue : null,
      breakEven: priceFrom(costs),
      priceForTarget,
      priceForMargin,
      floor,
      floorBeforeRebate: floor + rebate,
      floorFrom: forTarget >= forMargin ? 'TARGET' : 'MARGIN',
      aboveFloor: price - floor,
      warnings,
    },
  };
}

// ---- what a calculation starts from

/** The numbers among the company's standard figures. */
export const STANDARD_NUMBERS = [
  'pvWatts', 'batteryKwh', 'pvRetail', 'batteryRetail', 'pvStcPrice', 'batteryStcPrice',
  'pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost',
  'commissionNew', 'commissionBatteryAdded', 'leadCost', 'warrantyCost', 'overheadCost', 'targetProfit', 'minMargin', 'directCredit', 'sellingCredit', 'gst',
] as const;
export type StandardNumber = (typeof STANDARD_NUMBERS)[number];

/**
 * The company's standard figures, which every calculation starts from until something else is known
 * of the job: the size of a usual system, what the certificates bring in, the costs, a commission
 * for each kind of job, the target and the least margin.
 */
export type PricingStandard = Record<StandardNumber, number | null> & Pick<PricingInputs, 'retailBasis' | 'policy' | 'zone' | 'commissionGst' | 'gstMode'>;

/** What sales earn on a job of this kind, as the standard figures have it. */
export const standardCommission = (s: PricingStandard, kind: JobKind): number | null => (kind === 'NEW' ? s.commissionNew : s.commissionBatteryAdded);

/** Figures a calculation cannot go without. The retail prices are only needed by whoever types prices in, and an order brings its own size. */
export const standardGaps = (s: PricingStandard): StandardNumber[] => STANDARD_NUMBERS.filter((key) => s[key] === null && !['pvWatts', 'batteryKwh', 'pvRetail', 'batteryRetail'].includes(key));

/** The standard purchase price of a battery is for one of the usual size. True while a battery of another size is still priced with it. */
export const batteryPriceInDoubt = (i: Pick<PricingInputs, 'batteryKwh' | 'batteryCost'>, s: PricingStandard): boolean => !!i.batteryKwh && s.batteryKwh !== null && i.batteryKwh !== s.batteryKwh && s.batteryCost !== null && i.batteryCost === s.batteryCost;

const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const oneOf = <T>(value: unknown, allowed: readonly T[], otherwise: T): T => (allowed.includes(value as T) ? (value as T) : otherwise);
const numbersOf = <K extends string>(keys: readonly K[], from: Record<string, unknown>): Record<K, number | null> => Object.fromEntries(keys.map((key) => [key, typeof from[key] === 'number' && Number.isFinite(from[key]) ? from[key] : null])) as Record<K, number | null>;

/** The standard figures out of what was stored or sent. Until somebody has entered them, only what the law says is there. */
export function pricingStandardFrom(value: unknown): PricingStandard {
  const v = { gst: 10, directCredit: 100, sellingCredit: 100, ...fieldsOf(value) } as Record<string, unknown>;
  return {
    ...numbersOf(STANDARD_NUMBERS, v),
    retailBasis: oneOf(v.retailBasis, RETAIL_BASES, 'NET'),
    policy: oneOf(v.policy, STC_POLICIES, 'PROPOSED'),
    zone: oneOf(v.zone, STC_ZONES, 3),
    commissionGst: oneOf(v.commissionGst, COMMISSION_GST, 'NONE'),
    gstMode: oneOf(v.gstMode, GST_MODES, 'COMBINED'),
  };
}

/** The most units of one model a calculation counts. */
export const MAX_MODEL_COUNT = 9999;

/** The chosen equipment out of what was stored or sent. A calculation from before there was any has none. */
function equipmentChoiceFrom(value: unknown): EquipmentChoice {
  const v = fieldsOf(value);
  const model = (m: unknown): ChosenModel | null => {
    const { id, count } = fieldsOf(m);
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
    return { id, count: typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= MAX_MODEL_COUNT ? count : null };
  };
  return { PANEL: model(v.PANEL), BATTERY: model(v.BATTERY), INVERTER: model(v.INVERTER) };
}

/** A calculation out of what was stored or sent. What is not a number is left empty, and an unknown choice falls back on the usual one. */
export function pricingInputsFrom(value: unknown): PricingInputs {
  const v = fieldsOf(value);
  return {
    ...numbersOf(PRICING_NUMBERS, v),
    kind: oneOf(v.kind, JOB_KINDS, 'NEW'),
    priceMode: oneOf(v.priceMode, PRICE_MODES, 'AUTO'),
    equipment: equipmentChoiceFrom(v.equipment),
    retailBasis: oneOf(v.retailBasis, RETAIL_BASES, 'NET'),
    period: oneOf(v.period, STC_PERIODS.map((p) => p.key), STC_PERIODS[0].key),
    policy: oneOf(v.policy, STC_POLICIES, 'PROPOSED'),
    zone: oneOf(v.zone, STC_ZONES, 3),
    pvEligible: v.pvEligible !== false,
    batteryEligible: v.batteryEligible !== false,
    rebateMode: oneOf(v.rebateMode, REBATE_MODES, 'AUTO'),
    commissionGst: oneOf(v.commissionGst, COMMISSION_GST, 'NONE'),
    gstMode: oneOf(v.gstMode, GST_MODES, 'COMBINED'),
  };
}

/** What is known of an order when its calculation is begun. */
export interface PricedOrder {
  /** The system as quoted, otherwise as the customer asked for it. Null: not known. */
  pvWatts: number | null;
  batteryKwh: number | null;
  /** The customer asked for a battery and not for panels. Counts while no size is known. */
  batteryOnly: boolean;
  /** What the customer pays for the whole job, after the rebate. Null: no price yet. */
  totalPrice: number | null;
  postcode: string;
  /** False: the job comes without a rebate. */
  rebate: boolean;
}

/** Whether a job is a battery for a system that is there already: it has a battery and no panels. */
export function jobKindOf(o: Pick<PricedOrder, 'pvWatts' | 'batteryKwh' | 'batteryOnly'>): JobKind {
  if (!o.pvWatts && !o.batteryKwh) return o.batteryOnly ? 'BATTERY_ADDED' : 'NEW';
  return o.pvWatts ? 'NEW' : 'BATTERY_ADDED';
}

/**
 * Begins a calculation with the standard figures, for a job that is installed on `day`
 * (`YYYY-MM-DD`). With an order: for its size, its price if it has one, and the zone of its
 * address. Without: for a system of the usual size, at the price the costs ask for.
 */
export function startPricing(s: PricingStandard, day: string, order: PricedOrder | null): PricingInputs {
  const kind = order ? jobKindOf(order) : 'NEW';
  const sized = order ? !!(order.pvWatts || order.batteryKwh) : true;
  return {
    ...pricingInputsFrom(s),
    kind,
    priceMode: order && order.totalPrice !== null ? 'TOTAL' : 'AUTO',
    pvWatts: !order ? s.pvWatts : sized ? (order.pvWatts ?? 0) : null,
    batteryKwh: !order ? s.batteryKwh : sized ? (order.batteryKwh ?? 0) : null,
    totalPrice: order?.totalPrice ?? null,
    period: stcPeriodOf(day),
    zone: (order && stcZoneOf(order.postcode)) ?? s.zone,
    pvEligible: order?.rebate ?? true,
    batteryEligible: order?.rebate ?? true,
    commission: standardCommission(s, kind),
  };
}

/** What is on record of a job's costs, in dollars and without GST, sorted the way a calculation asks for them. Null: nothing yet, or a price is missing. */
export interface RecordedCosts {
  panels: number | null;
  battery: number | null;
  inverter: number | null;
  installation: number | null;
  logistics: number | null;
  other: number | null;
}

export function recordedCosts(job: Pick<JobCostBreakdown, 'goods' | 'freight' | 'manual'>): RecordedCosts {
  const total = (amounts: (number | null)[]): number | null => (amounts.length === 0 || amounts.includes(null) ? null : amounts.reduce<number>((sum, a) => sum + a!, 0) / 100);
  const goods = (category: EquipmentCategory) => job.goods.filter((g) => g.category === category && g.units > 0).map((g) => g.amountCents);
  const manual = (kind: JobCostKind) => job.manual.filter((m) => m.kind === kind).map((m) => m.amountCents);
  return {
    panels: total(goods('PANEL')),
    battery: total(goods('BATTERY')),
    inverter: total(goods('INVERTER')),
    installation: total(manual('INSTALLATION')),
    logistics: total([...job.freight.map((f) => f.amountCents), ...manual('DELIVERY')]),
    other: total([...goods('OTHER'), ...manual('OTHER')]),
  };
}

/** Puts the costs on record into a calculation. `missing`: the costs there is no record of, which stay as they were. */
export function withRecordedCosts(i: PricingInputs, on: RecordedCosts): { inputs: PricingInputs; missing: PricingNumber[] } {
  const inputs = { ...i };
  const missing: PricingNumber[] = [];
  const take = (key: PricingNumber, amount: number | null) => {
    if (amount === null) missing.push(key);
    else inputs[key] = amount;
  };
  const [pv, battery] = [i.pvWatts ?? 0, i.batteryKwh ?? 0];
  // Panels are costed by the watt, and a battery only for a job that has one. Goods the calculation has no place for are other costs.
  const homeless = (pv > 0 ? 0 : (on.panels ?? 0)) + (battery > 0 ? 0 : (on.battery ?? 0));
  if (pv > 0) take('pvCost', on.panels === null ? null : Math.round((on.panels / pv) * 1e6) / 1e6);
  if (battery > 0) take('batteryCost', on.battery);
  take('inverterCost', on.inverter);
  take('installationCost', on.installation);
  take('logisticsCost', on.logistics);
  take('otherCost', on.other === null && homeless === 0 ? null : (on.other ?? 0) + homeless);
  return { inputs, missing };
}

// ---- the equipment of a job

/** A model of the catalogue, as far as a calculation goes by it. */
export interface PricedEquipment {
  id: string;
  category: EquipmentCategory;
  name: string;
  /** What one costs us, in cents and without GST. Null: not entered. */
  priceCents: number | null;
  /** A panel's rated power, in W DC. Null: not entered. */
  watts: number | null;
  /** What a battery can give, and what stands on its label, in Wh. Null: not entered. */
  usableWh: number | null;
  nominalWh: number | null;
}

/**
 * What the catalogue gives for so many units of a model: the figures, those it has nothing for, and
 * those that go by a size read from the model's name because none is entered.
 */
function modelFigures(category: PricedCategory, e: PricedEquipment, count: number | null): { set: [PricingNumber, number | null][]; missing: PricingNumber[]; fromName: PricingNumber[] } {
  const set: [PricingNumber, number | null][] = [];
  const missing: PricingNumber[] = [];
  const entered = category === 'PANEL' ? e.watts : category === 'BATTERY' ? e.usableWh : null;
  const size = entered ?? (category === 'PANEL' ? likelyWatts(e.name) : category === 'BATTERY' ? likelyWattHours(e.name) : null);
  if (category === 'PANEL') {
    // Panels are bought by the piece and costed by the watt, so a watt costs the same however many there are.
    if (size === null) missing.push('pvWatts', 'pvCost');
    else {
      if (count !== null) set.push(['pvWatts', count * size]);
      if (e.priceCents === null) missing.push('pvCost');
      else set.push(['pvCost', Math.round((e.priceCents / 100 / size) * 1e6) / 1e6]);
    }
  } else if (category === 'BATTERY') {
    if (size === null) missing.push('batteryKwh');
    else if (count !== null) set.push(['batteryKwh', (count * size) / 1000], ['batteryNominalKwh', e.nominalWh === null ? null : (count * e.nominalWh) / 1000]);
  }
  if (category !== 'PANEL') {
    const key = category === 'BATTERY' ? 'batteryCost' : 'inverterCost';
    if (e.priceCents === null) missing.push(key);
    else if (count !== null) set.push([key, (count * e.priceCents) / 100]);
  }
  const sized: readonly PricingNumber[] = ['pvWatts', 'pvCost', 'batteryKwh'];
  return { set, missing, fromName: entered === null ? set.map(([key]) => key).filter((key) => sized.includes(key)) : [] };
}

/**
 * Puts equipment chosen from the catalogue into a calculation: the size of the panels and what a
 * watt of them costs, the size of the battery and what it costs, what the inverters cost. Only the
 * kinds named in `chosen` are touched. A kind named as null is no longer chosen, and so is a model
 * the catalogue does not have; their figures stay. A model without a count gives only what does
 * not go by it. `missing`: the figures the catalogue has no size or no price for, which stay as
 * they were.
 */
export function withEquipment(i: PricingInputs, chosen: Partial<EquipmentChoice>, catalogue: readonly PricedEquipment[]): { inputs: PricingInputs; missing: PricingNumber[] } {
  const inputs = { ...i, equipment: { ...i.equipment } };
  const missing: PricingNumber[] = [];
  for (const category of PRICED_CATEGORIES) {
    const model = chosen[category];
    if (model === undefined) continue;
    const entry = model && catalogue.find((e) => e.id === model.id && e.category === category);
    inputs.equipment[category] = entry ? model : null;
    if (!model || !entry) continue;
    const given = modelFigures(category, entry, model.count);
    for (const [key, value] of given.set) inputs[key] = value;
    missing.push(...given.missing);
  }
  return { inputs, missing };
}

const sameModel = (a: ChosenModel | null, b: ChosenModel | null): boolean => (a === null || b === null ? a === b : a.id === b.id && a.count === b.count);

/** Whether two choices are the same models in the same numbers. */
export const sameEquipment = (a: EquipmentChoice, b: EquipmentChoice): boolean => PRICED_CATEGORIES.every((category) => sameModel(a[category], b[category]));

/**
 * The equipment of a job out of the models it lists, in the order it lists them: one of each kind.
 * Where it lists several models of a kind, the one it has the most of is taken, the first of them
 * where two are as many, and `several` names the kind: the others are not in the choice.
 */
export function equipmentOf(listed: readonly { id: string; count: number }[], catalogue: readonly PricedEquipment[]): { choice: EquipmentChoice; several: PricedCategory[] } {
  const choice = { ...NO_EQUIPMENT };
  const several: PricedCategory[] = [];
  for (const category of PRICED_CATEGORIES) {
    const models = listed.filter((l) => catalogue.some((e) => e.id === l.id && e.category === category));
    const most = models.reduce<{ id: string; count: number } | null>((best, l) => (best && best.count >= l.count ? best : l), null);
    choice[category] = most && { id: most.id, count: Math.min(Math.max(1, Math.round(most.count)), MAX_MODEL_COUNT) };
    if (new Set(models.map((l) => l.id)).size > 1) several.push(category);
  }
  return { choice, several };
}

/** Where a figure of a calculation is from: the costs on record, the catalogue through the chosen equipment, or the standard figures. */
export type FigureSource = { from: 'RECORD' } | { from: 'CATALOGUE'; name: string; sizeFromName: boolean } | { from: 'STANDARD' };

const DIRECT_COSTS = ['pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost'] as const satisfies readonly PricingNumber[];

/**
 * Says of the sizes and the direct costs of a calculation where each is from, as far as that can
 * be told: a figure counts as from a source for as long as it is what that source gives. Where two
 * give the same, the one that is put in later counts: the costs on record before the catalogue,
 * the catalogue before the standard figures. A figure that was typed over is from none of them.
 */
export function figureSources(i: PricingInputs, known: { standard: PricingStandard; catalogue: readonly PricedEquipment[]; recorded: RecordedCosts | null }): Partial<Record<PricingNumber, FigureSource>> {
  const sources: Partial<Record<PricingNumber, FigureSource>> = {};
  for (const key of DIRECT_COSTS) if (i[key] !== null && i[key] === known.standard[key]) sources[key] = { from: 'STANDARD' };
  for (const category of PRICED_CATEGORIES) {
    const model = i.equipment[category];
    const entry = model && known.catalogue.find((e) => e.id === model.id && e.category === category);
    if (!model || !entry) continue;
    const given = modelFigures(category, entry, model.count);
    for (const [key, value] of given.set) if (value !== null && i[key] === value) sources[key] = { from: 'CATALOGUE', name: entry.name, sizeFromName: given.fromName.includes(key) };
  }
  if (known.recorded) {
    const { inputs: on, missing } = withRecordedCosts(i, known.recorded);
    // A cost of panels or of a battery is only put in for a job that has them.
    const counted = (key: PricingNumber): boolean => (key === 'pvCost' ? (i.pvWatts ?? 0) > 0 : key === 'batteryCost' ? (i.batteryKwh ?? 0) > 0 : true);
    for (const key of DIRECT_COSTS) if (!missing.includes(key) && counted(key) && i[key] === on[key]) sources[key] = { from: 'RECORD' };
  }
  return sources;
}

// ---- how the figures are read and written

/** What was typed, as a number: "1850", "1,850.50", ".5". Null when empty, NaN for anything else. */
export function readFigure(text: string): number | null {
  const s = text.trim();
  if (!s) return null;
  return /^(\d+|\d{1,3}(,\d{3})+)?(\.\d*)?$/.test(s) && /\d/.test(s) ? Number(s.replaceAll(',', '')) : Number.NaN;
}

/** A figure as it stands in a field. */
export const writeFigure = (value: number | null): string => (value === null || Number.isNaN(value) ? '' : String(value));

const DOLLARS = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

/** "$12,345.00", and never "-$0.00". */
export const formatDollars = (amount: number): string => DOLLARS.format(amount).replace(/^-(\$0\.00)$/, '$1');

/** "25.20%". A dash where there is nothing to take a part of. */
export const formatPercent = (part: number | null): string => (part === null ? '–' : `${(part * 100).toFixed(2)}%`);
