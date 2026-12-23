// The words and the fields the pricing calculator and its standard figures share.
import type { ReactNode } from 'react';
import {
  COMMISSION_GST,
  GST_MODES,
  RETAIL_BASES,
  STC_PERIODS,
  STC_POLICIES,
  STC_ZONES,
  STC_ZONE_RATING,
  type CommissionGst,
  type GstMode,
  type PricingNumber,
  type RetailBasis,
  type StcPeriod,
  type StcPolicy,
} from '@bluven/core/domain';
import { t } from '#i18n';
import { Input, Label, Select, cx } from './ui';

export const FIGURE_LABEL: Record<PricingNumber | 'commissionNew' | 'commissionBatteryAdded', string> = {
  pvWatts: 'Panels (W DC)',
  batteryKwh: 'Battery, usable size (kWh)',
  batteryNominalKwh: 'Battery, size on its label (kWh)',
  pvRetail: 'Retail price of the panels ($/W)',
  batteryRetail: 'Retail price of the battery set ($)',
  totalPrice: 'Price for the whole job ($)',
  pvStcPrice: 'Paid per panel STC, incl. GST ($)',
  batteryStcPrice: 'Paid per battery STC, incl. GST ($)',
  pvRebate: 'STCs paid out for the panels, incl. GST ($)',
  batteryRebate: 'STCs paid out for the battery, incl. GST ($)',
  pvCost: 'Panels, purchase price ($/W)',
  batteryCost: 'Battery set, purchase price ($)',
  inverterCost: 'Inverter, purchase price ($)',
  installationCost: 'Installation, contracted out ($)',
  logisticsCost: 'Freight and grid connection ($)',
  otherCost: 'Materials and other direct costs ($)',
  commission: 'Commission for sales ($ per job)',
  commissionNew: 'Commission, new installation ($ per job)',
  commissionBatteryAdded: 'Commission, battery added ($ per job)',
  leadCost: 'Cost of the lead ($)',
  warrantyCost: 'Set aside for after-sales ($)',
  overheadCost: 'Share of the running costs ($)',
  targetProfit: 'Contribution the job is to leave ($)',
  minMargin: 'Least gross margin (%)',
  directCredit: 'Direct costs with GST to claim back (%)',
  sellingCredit: 'Other selling and running costs with GST, without the commission (%)',
  gst: 'GST (%)',
};

const PERIOD_LABEL: Record<StcPeriod, string> = {
  '2026-12': 'December 2026',
  '2027-01': 'January and February 2027',
  '2027-03': 'March 2027',
  '2027-04': 'April to June 2027',
  '2027-07': 'July to September 2027',
  '2027-10': 'October to December 2027',
};
const BASIS_LABEL: Record<RetailBasis, string> = { NET: 'Incl. GST, after the rebate', GROSS: 'Incl. GST, before the rebate' };
const POLICY_LABEL: Record<StcPolicy, string> = { PROPOSED: 'With the proposed changes', CURRENT: 'Only the law as it stands' };
const COMMISSION_GST_LABEL: Record<CommissionGst, string> = { NONE: 'No GST (the amount paid)', EX: 'With GST, typed in ex GST', INC: 'With GST, typed in incl. GST' };
const GST_MODE_LABEL: Record<GstMode, string> = { COMBINED: 'Together (what the customer pays + the STCs)', SEPARATE: 'Apart (full price of the system, and resale of the STCs)' };

/** Fields next to each other, two in a row where there is room. */
export function Fields({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 items-start gap-x-4 gap-y-3.5 sm:grid-cols-2">{children}</div>;
}

/** What stands under a field. */
export function Under({ children, wrong }: { children: ReactNode; wrong?: boolean }) {
  return <p className={cx('mt-1 text-xs', wrong ? 'text-red-600' : 'text-slate-500')}>{children}</p>;
}

/** A number. With `onType` the page keeps what is typed; without, the form does. */
export function FigureField({
  name,
  value,
  onType,
  wrong,
  note,
  optional,
  placeholder,
  children,
}: {
  name: PricingNumber | 'commissionNew' | 'commissionBatteryAdded';
  value: string;
  onType?: (text: string) => void;
  /** Red, with what is wrong with it if there are words for that. */
  wrong?: string | true;
  note?: ReactNode;
  optional?: boolean;
  placeholder?: string;
  children?: ReactNode;
}) {
  const typed = onType ? { value, onChange: (e: { target: { value: string } }) => onType(e.target.value) } : { name, defaultValue: value };
  return (
    <div>
      <Label htmlFor={name} optional={optional}>
        {t(FIGURE_LABEL[name])}
      </Label>
      <Input id={name} {...typed} inputMode="decimal" autoComplete="off" maxLength={20} placeholder={placeholder} aria-invalid={wrong ? true : undefined} className={cx('tabular-nums', wrong && 'border-red-400')} />
      {typeof wrong === 'string' && <Under wrong>{wrong}</Under>}
      {note && <Under>{note}</Under>}
      {children}
    </div>
  );
}

/** One of a few answers. */
export function ChoiceField<T extends string | number>({ name, label, value, options, onChoose, note }: { name: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChoose?: (value: T) => void; note?: ReactNode }) {
  const chosen = onChoose ? { value, onChange: (e: { target: { value: string } }) => onChoose(options.find(([o]) => String(o) === e.target.value)![0]) } : { name, defaultValue: value };
  return (
    <div>
      <Label htmlFor={name}>{label}</Label>
      <Select id={name} {...chosen}>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </Select>
      {note && <Under>{note}</Under>}
    </div>
  );
}

// The answers to choose from, in the language of the page.
export const basisOptions = () => RETAIL_BASES.map((basis) => [basis, t(BASIS_LABEL[basis])] as const);
export const policyOptions = () => STC_POLICIES.map((policy) => [policy, t(POLICY_LABEL[policy])] as const);
export const periodOptions = () => STC_PERIODS.map(({ key }) => [key, t(PERIOD_LABEL[key])] as const);
export const zoneOptions = () => STC_ZONES.map((zone) => [zone, t('Zone {zone} · {rating}', { zone, rating: STC_ZONE_RATING[zone] })] as const);
export const commissionGstOptions = () => COMMISSION_GST.map((way) => [way, t(COMMISSION_GST_LABEL[way])] as const);
export const gstModeOptions = () => GST_MODES.map((way) => [way, t(GST_MODE_LABEL[way])] as const);
