// The federal rebate goes by the day a system is switched on, and gets smaller from one period to
// the next. A job whose price was worked out for one period and that is installed in a later one
// brings in less than was counted on: that is said while the day can still be moved.
import { STC_PERIODS, certificatesFor, stcPeriodOf, type PricingInputs, type StcPeriod } from './pricing';
import { formatCents, formatDateOnly } from './format';

/** What the rebate of a job is worked out from: the sizes, the zone, the rules counted on and what a certificate brings in. */
export type RebateBasis = Pick<
  PricingInputs,
  'pvWatts' | 'batteryKwh' | 'batteryNominalKwh' | 'period' | 'policy' | 'zone' | 'pvEligible' | 'batteryEligible' | 'pvStcPrice' | 'batteryStcPrice'
>;

export interface RebateShift {
  /** The period the price was worked out for, and the one the day falls in. */
  from: StcPeriod;
  to: StcPeriod;
  /** How many certificates the job earns in each. */
  before: number;
  after: number;
  /** How much less that brings in, with GST. Null: nobody has said what a certificate brings in. */
  lessCents: number | null;
}

/** The first day of a period. */
export const periodStart = (period: StcPeriod): Date => new Date(`${period}-01T00:00:00.000Z`);

/** What a job loses by being switched on on a day, against what its price was worked out for. Null: nothing. */
export function rebateShift(basis: RebateBasis, day: Date | string): RebateShift | null {
  const to = stcPeriodOf(typeof day === 'string' ? day : day.toISOString().slice(0, 10));
  if (to === basis.period) return null;
  const sizes = { ...basis, pvWatts: basis.pvWatts ?? 0, batteryKwh: basis.batteryKwh ?? 0, batteryNominalKwh: basis.batteryNominalKwh ?? basis.batteryKwh ?? 0 };
  const was = certificatesFor(sizes);
  const is = certificatesFor({ ...sizes, period: to });
  const [pv, battery] = [was.pv - is.pv, was.battery - is.battery];
  const before = was.pv + was.battery;
  const after = is.pv + is.battery;
  if (after >= before) return null;
  const unknown = (pv !== 0 && basis.pvStcPrice === null) || (battery !== 0 && basis.batteryStcPrice === null);
  const lessCents = unknown ? null : Math.round((pv * (basis.pvStcPrice ?? 0) + battery * (basis.batteryStcPrice ?? 0)) * 100);
  return { from: basis.period, to, before, after, lessCents };
}

/** For a date that is being chosen: what the job loses already today, or otherwise from the first period on that brings in less. Null: none that is known does. */
export function rebateShiftAhead(basis: RebateBasis, today: Date): RebateShift | null {
  const now = rebateShift(basis, today);
  if (now) return now;
  const day = today.toISOString().slice(0, 10);
  const next = STC_PERIODS.find(({ key }) => `${key}-01` > day && rebateShift(basis, `${key}-01`));
  return next ? rebateShift(basis, `${next.key}-01`) : null;
}

/** "From 1 Apr 2027 the job earns 52 certificates instead of 60: about $320.00 less." */
export function rebateShiftWords(shift: RebateShift): string {
  const earns = `From ${formatDateOnly(periodStart(shift.to))} the job earns ${shift.after} certificates instead of ${shift.before}`;
  return shift.lessCents === null ? `${earns}.` : `${earns}: about ${formatCents(shift.lessCents)} less.`;
}
