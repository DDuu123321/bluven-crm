'use client';

// The pricing calculator. Every answer follows the figures as they are typed.
import { useState, type ReactNode } from 'react';
import {
  JOB_KINDS,
  JOB_KIND_LABEL,
  PRICE_MODES,
  PRICING_NUMBERS,
  PRICING_PROBLEM_LABEL,
  REBATE_MODES,
  batteryPriceInDoubt,
  formatDollars,
  formatPercent,
  priceJob,
  pricingLimit,
  readFigure,
  standardCommission,
  unusedNumbers,
  withRecordedCosts,
  writeFigure,
  type JobKind,
  type PriceMode,
  type PricingInputs,
  type PricingNumber,
  type PricingResult,
  type PricingStandard,
  type PricingWarning,
  type RebateMode,
  type RecordedCosts,
} from '@bluven/core/domain';
import { t } from '#i18n';
import type { ActionFn } from '@/lib/action-types';
import { ActionForm, FormMessage, SubmitButton } from './client';
import { ChoiceField, FIGURE_LABEL, Fields, FigureField, Under, basisOptions, commissionGstOptions, gstModeOptions, periodOptions, policyOptions, zoneOptions } from './pricing-fields';
import { Alert, Button, Card, CardBody, CardHeader, Checkbox, Stat, cx } from './ui';

const MODE_LABEL: Record<PriceMode, string> = {
  AUTO: 'From the costs (reaches the contribution and the margin)',
  RETAIL: 'Retail prices typed in (shows what is left)',
  TOTAL: 'One price for the whole job (shows what is left)',
};
const MODE_HINT: Record<PriceMode, string> = {
  AUTO: 'The price follows from the costs, the STCs, the GST, the contribution wanted and the least margin. What the panels and the battery come to is a guide, shared out by their purchase prices.',
  RETAIL: 'You type the prices of the panels and of the battery. Another cost or rebate may then change only what is left, or the lowest advised price.',
  TOTAL: 'You type what the customer pays for the whole job, incl. GST and after the rebate. What the panels and the battery come to is a guide, shared out by their purchase prices.',
};
const REBATE_LABEL: Record<RebateMode, string> = { AUTO: 'Worked out from the STCs', MANUAL: 'Typed in as it was paid out' };
const WARNING: Record<PricingWarning, string> = {
  NO_SYSTEM: 'A system of size zero earns no STCs.',
  BATTERY_SIZE: 'The size on the battery’s label is not between 5 and 100 kWh, so it earns no STCs.',
  BELOW_REBATE: 'The price before the rebate is lower than the STCs, so it does not hold. Raise the price or check the rebate.',
  BELOW_FLOOR: 'The price is below the lowest advised one.',
};

type Figures = Record<PricingNumber, string>;
type Choices = Omit<PricingInputs, PricingNumber>;

const written = (i: PricingInputs): Figures => Object.fromEntries(PRICING_NUMBERS.map((key) => [key, writeFigure(i[key])])) as Figures;
const read = (figures: Figures, choices: Choices): PricingInputs => ({ ...choices, ...(Object.fromEntries(PRICING_NUMBERS.map((key) => [key, readFigure(figures[key])])) as Record<PricingNumber, number | null>) });
const choicesOf = (i: PricingInputs): Choices => Object.fromEntries(Object.entries(i).filter(([key]) => !(PRICING_NUMBERS as readonly string[]).includes(key))) as unknown as Choices;

/** The fields that carry a note on where their figure comes from. */
export type PricingNotes = Partial<Record<'pvWatts' | 'batteryKwh' | 'totalPrice' | 'zone' | 'period' | 'rebate', string>>;

export interface PricedOrderProps {
  /** Begun anew from the standard figures and what is known of the order. */
  fresh: PricingInputs;
  /** Null: nothing can be on record yet. */
  recorded: RecordedCosts | null;
  notes: PricingNotes;
  /** Who saved it and when, or that nobody has. */
  status: string;
  save: ActionFn;
}

/** `start`: the figures it opens with. With `order` it can be saved for that order, and begun anew for it. */
export function PricingCalculator({ start, standard, order }: { start: PricingInputs; standard: PricingStandard; order?: PricedOrderProps }) {
  const [figures, setFigures] = useState(() => written(start));
  const [choices, setChoices] = useState(() => choicesOf(start));
  const [said, setSaid] = useState<string | null>(null);

  const inputs = read(figures, choices);
  const outcome = priceJob(inputs);
  const r = outcome.ok ? outcome.result : null;
  const unused = unusedNumbers(inputs);
  // A figure that holds up the answer: not a number, too much, or not there.
  const wrong = (key: PricingNumber): string | true | undefined => {
    const value = inputs[key];
    if (value !== null) return value >= 0 && value <= pricingLimit(key) ? undefined : t('Enter a figure from 0 to {most}.', { most: pricingLimit(key).toLocaleString('en-AU') });
    return unused.has(key) || key === 'pvRebate' || key === 'batteryRebate' ? undefined : true;
  };
  const held = PRICING_NUMBERS.filter((key) => (!unused.has(key) || key === 'batteryNominalKwh') && wrong(key));

  const type = (key: PricingNumber) => (text: string) => {
    setSaid(null);
    setFigures((f) => ({ ...f, [key]: text }));
  };
  const choose = (over: Partial<Choices>) => {
    setSaid(null);
    setChoices((c) => ({ ...c, ...over }));
  };
  const fill = (next: PricingInputs) => {
    setFigures(written(next));
    setChoices(choicesOf(next));
  };
  const chooseKind = (kind: JobKind) => {
    choose({ kind });
    // Each kind has its own commission. Without an order, a battery that is added comes without panels.
    setFigures((f) => ({ ...f, commission: writeFigure(standardCommission(standard, kind)), ...(order ? {} : { pvWatts: kind === 'NEW' ? writeFigure(standard.pvWatts) : '0' }) }));
  };
  /** A price for something the job does not have changes nothing. */
  const idle = (key: PricingNumber): string | undefined =>
    (key === 'pvCost' || key === 'pvStcPrice') && inputs.pvWatts === 0 ? t('Not counted: this job has no panels.') : (key === 'batteryCost' || key === 'batteryStcPrice') && inputs.batteryKwh === 0 ? t('Not counted: this job has no battery.') : undefined;
  const field = (key: PricingNumber, more: { note?: ReactNode; optional?: boolean; placeholder?: string } = {}) => <FigureField key={key} name={key} value={figures[key]} onType={type(key)} wrong={wrong(key)} note={idle(key)} {...more} />;
  const named = (keys: PricingNumber[]): string => keys.map((key) => t(FIGURE_LABEL[key])).join(' · ');

  const dollars = (amount: number | undefined): string => (amount === undefined ? '–' : formatDollars(amount));
  const percent = (part: number | null | undefined): string => formatPercent(part ?? null);
  const changed = (Object.keys(start) as (keyof PricingInputs)[]).some((key) => inputs[key] !== start[key]);

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-slate-600">{t('Kind of job')}</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {JOB_KINDS.map((kind) => {
            const chosen = inputs.kind === kind;
            const commission = standardCommission(standard, kind);
            return (
              <label
                key={kind}
                className={cx('flex cursor-pointer items-start gap-2.5 rounded-xl border bg-surface px-4 py-3 shadow-card transition-colors has-focus-visible:ring-3 has-focus-visible:ring-brand-500/15', chosen ? 'border-brand-600 ring-1 ring-brand-600' : 'border-slate-200/80 hover:border-slate-300')}
              >
                <input type="radio" name="kind" value={kind} checked={chosen} onChange={() => chooseKind(kind)} className="mt-0.5 size-4 accent-brand-600" />
                <span>
                  <span className="block text-sm font-medium text-slate-900">{t(JOB_KIND_LABEL[kind])}</span>
                  <span className="mt-0.5 block text-xs text-slate-500">{commission === null ? t('No commission entered yet') : t('Commission for sales: {amount} per job', { amount: formatDollars(commission) })}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* The four figures it is about stay in view while the rest is filled in. */}
      <div className="z-[5] -mx-1 grid grid-cols-2 gap-3 bg-canvas/90 px-1 py-2 backdrop-blur-md md:sticky md:top-14 lg:grid-cols-4">
        <Stat label={t('Gross profit, ex GST')} value={dollars(r?.grossProfit)} hint={t('Revenue {amount} ex GST', { amount: dollars(r?.revenue) })} tone={r && r.grossProfit < 0 ? 'bad' : undefined} />
        <Stat label={t('Gross margin')} value={percent(r?.grossMargin)} hint={t('Of the revenue without its GST')} tone={r && r.grossMargin !== null && r.grossMargin < 0 ? 'bad' : undefined} />
        <Stat label={t('Contribution')} value={dollars(r?.contribution)} hint={t('After the commission and the running costs')} tone={r && r.contribution < 0 ? 'bad' : undefined} />
        <Stat label={t('Price for the customer')} value={dollars(r?.price)} hint={t('Lowest advised price {amount}', { amount: dollars(r?.floor) })} tone={r?.warnings.includes('BELOW_FLOOR') ? 'warn' : undefined} />
      </div>

      {!outcome.ok && (
        <Alert tone="red" title={t(PRICING_PROBLEM_LABEL[outcome.why])}>
          {outcome.why === 'INVALID' && held.length > 0 && t('Still to put right: {figures}', { figures: named(held) })}
        </Alert>
      )}
      {r?.warnings.map((w) => (
        <Alert key={w} tone="amber">
          {t(WARNING[w])}
        </Alert>
      ))}
      {batteryPriceInDoubt(inputs, standard) && (
        <Alert tone="amber">{t('The purchase price of the battery is the standard one, for a set of {standard} kWh. This battery has {size} kWh: enter what it costs.', { standard: standard.batteryKwh!, size: inputs.batteryKwh! })}</Alert>
      )}

      {order && (
        <Card>
          <CardBody className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-slate-600">
              <p>{changed ? t('Changed and not saved yet.') : order.status}</p>
              {said && (
                <p role="status" className="mt-0.5 text-xs text-slate-500">
                  {said}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {order.recorded && (
                <Button
                  onClick={() => {
                    const { inputs: next, missing } = withRecordedCosts(inputs, order.recorded!);
                    fill(next);
                    setSaid(missing.length === 0 ? t('The costs on record are filled in.') : t('Filled in. Not on record yet, so left as they were: {figures}', { figures: named(missing) }));
                  }}
                >
                  {t('Use the costs on record')}
                </Button>
              )}
              <Button
                onClick={() => {
                  fill(order.fresh);
                  setSaid(t('Back to the standard figures.'));
                }}
              >
                {t('Start again from the standard figures')}
              </Button>
              <ActionForm action={order.save} keepValues className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="inputs" value={JSON.stringify(inputs)} />
                <SubmitButton disabled={!outcome.ok}>{t('Save for this order')}</SubmitButton>
                <FormMessage />
              </ActionForm>
            </div>
          </CardBody>
        </Card>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader title={t('System and price')} actions={!order && <Button size="sm" onClick={() => fill(start)}>{t('Back to the standard figures')}</Button>} />
            <CardBody className="space-y-3.5">
              <ChoiceField name="priceMode" label={t('How the price comes about')} value={choices.priceMode} options={PRICE_MODES.map((mode) => [mode, t(MODE_LABEL[mode])] as const)} onChoose={(priceMode) => choose({ priceMode })} note={t(MODE_HINT[choices.priceMode])} />
              <Fields>
                {choices.priceMode === 'TOTAL' && field('totalPrice', { note: order?.notes.totalPrice ?? t('Incl. GST, after the rebate') })}
                {choices.priceMode === 'RETAIL' && (
                  <>
                    <ChoiceField name="retailBasis" label={t('The retail prices are')} value={choices.retailBasis} options={basisOptions()} onChoose={(retailBasis) => choose({ retailBasis })} />
                    <span className="hidden sm:block" />
                    {field('pvRetail')}
                    {field('batteryRetail')}
                  </>
                )}
              </Fields>
              <Fields>
                {field('pvWatts', { note: order?.notes.pvWatts })}
                {field('batteryKwh', { note: order?.notes.batteryKwh })}
                {field('batteryNominalKwh', { optional: true, placeholder: t('Empty: the usable size') })}
              </Fields>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('Federal rebate (STCs)')} />
            <CardBody className="space-y-3.5">
              <Fields>
                <ChoiceField name="period" label={t('When it is installed')} value={choices.period} options={periodOptions()} onChoose={(period) => choose({ period })} note={order?.notes.period} />
                <ChoiceField name="policy" label={t('Which rules')} value={choices.policy} options={policyOptions()} onChoose={(policy) => choose({ policy })} />
                <ChoiceField name="zone" label={t('STC zone of the panels')} value={choices.zone} options={zoneOptions()} onChoose={(zone) => choose({ zone })} note={order?.notes.zone} />
                <ChoiceField name="rebateMode" label={t('How the rebate is found')} value={choices.rebateMode} options={REBATE_MODES.map((mode) => [mode, t(REBATE_LABEL[mode])] as const)} onChoose={(rebateMode) => choose({ rebateMode })} note={order?.notes.rebate} />
                {choices.rebateMode === 'AUTO' ? [field('pvStcPrice'), field('batteryStcPrice')] : [field('pvRebate'), field('batteryRebate')]}
                <Checkbox label={t('The panels qualify for the rebate')} checked={choices.pvEligible} onChange={(e) => choose({ pvEligible: e.target.checked })} />
                <Checkbox label={t('The battery qualifies for the rebate')} checked={choices.batteryEligible} onChange={(e) => choose({ batteryEligible: e.target.checked })} />
              </Fields>
              <Rows
                rows={[
                  [choices.rebateMode === 'MANUAL' ? t('STCs for the panels (typed in)') : t('STCs for the panels ({n})', { n: r?.pvCertificates ?? '–' }), dollars(r?.pvRebate)],
                  [choices.rebateMode === 'MANUAL' ? t('STCs for the battery (typed in)') : t('STCs for the battery ({n}, factor {factor})', { n: r?.batteryCertificates ?? '–', factor: r?.factor ?? '–' }), dollars(r?.batteryRebate)],
                  [t('STCs together, incl. GST'), dollars(r?.rebate), true],
                  [t('GST within them'), dollars(r?.rebateGst)],
                  [t('STCs together, ex GST'), dollars(r ? r.rebate - r.rebateGst : undefined)],
                ]}
              />
              {r && (
                <Under>
                  {[r.proposed ? t('Proposed rules, not law yet (as of 22 December 2026)') : t('The rules in force'), choices.rebateMode === 'MANUAL' ? t('typed in: neither the period nor the price of an STC changes it') : t('counted in whole STCs')].join(' · ')}
                </Under>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('Direct costs, ex GST')} />
            <CardBody>
              <Fields>{(['pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost'] as const).map((key) => field(key))}</Fields>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('Selling and running costs, ex GST')} />
            <CardBody>
              <Fields>
                {field('commission')}
                <ChoiceField name="commissionGst" label={t('GST on the commission')} value={choices.commissionGst} options={commissionGstOptions()} onChoose={(commissionGst) => choose({ commissionGst })} />
                {(['leadCost', 'warrantyCost', 'overheadCost'] as const).map((key) => field(key))}
              </Fields>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('What it has to bring in, and the GST')} />
            <CardBody>
              <Fields>
                {field('targetProfit')}
                {field('minMargin')}
                <ChoiceField name="gstMode" label={t('How the GST is counted')} value={choices.gstMode} options={gstModeOptions()} onChoose={(gstMode) => choose({ gstMode })} />
                {field('gst')}
                {field('directCredit')}
                {field('sellingCredit')}
              </Fields>
            </CardBody>
          </Card>
        </div>

        <Card>
          <CardHeader title={t('Price and profit in detail')} />
          <CardBody>
            <Details r={r} shared={choices.priceMode !== 'RETAIL'} />
          </CardBody>
        </Card>
      </div>

      <Notes />
    </div>
  );
}

type Row = [label: string, value: string, strong?: boolean];

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="divide-y divide-slate-100 text-sm">
      {rows.map(([label, value, strong], i) => (
        <div key={i} className="flex items-baseline justify-between gap-4 py-1.5">
          <dt className={strong ? 'font-medium text-slate-900' : 'text-slate-600'}>{label}</dt>
          <dd className={cx('shrink-0 text-right tabular-nums text-slate-900', strong && 'font-semibold')}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Details({ r, shared }: { r: PricingResult | null; shared: boolean }) {
  const amount = (of: (r: PricingResult) => number): string => (r ? formatDollars(of(r)) : '–');
  const group = (title: string, rows: Row[], after?: ReactNode) => (
    <section>
      <h3 className="mb-1 text-xs font-medium text-slate-500">{title}</h3>
      <Rows rows={rows} />
      {after}
    </section>
  );
  return (
    <div className="space-y-5">
      {group(t('The price'), [
        [shared ? t('Panels, what the customer pays (shared out as a guide)') : t('Panels, what the customer pays'), amount((x) => x.pvPrice)],
        [shared ? t('Battery, what the customer pays (shared out as a guide)') : t('Battery, what the customer pays'), amount((x) => x.batteryPrice)],
        [t('Price for the customer, incl. GST'), amount((x) => x.price), true],
        [t('Full price before the rebate, incl. GST'), amount((x) => x.priceBeforeRebate)],
        [t('GST in the system or in what the customer pays'), amount((x) => x.priceGst)],
        [t('GST in the STCs'), amount((x) => x.rebateGst)],
        [t('GST on the revenue together'), amount((x) => x.gst)],
        [t('Revenue, ex GST'), amount((x) => x.revenue), true],
      ])}
      {group(t('Costs and what is left'), [
        [t('Direct costs, ex GST'), amount((x) => x.direct)],
        [t('Direct costs, incl. GST (budget)'), amount((x) => x.directWithGst)],
        [t('Gross profit / margin'), r ? `${formatDollars(r.grossProfit)} / ${formatPercent(r.grossMargin)}` : '–', true],
        [t('Commission for sales, ex GST'), amount((x) => x.commission)],
        [t('Commission paid out, with any GST'), amount((x) => x.commissionPaid)],
        [t('GST credit on the commission'), amount((x) => x.commissionGst)],
        [t('Selling and running costs, ex GST (with the commission)'), amount((x) => x.selling)],
        [t('All costs, ex GST'), amount((x) => x.costs)],
        [t('All costs, incl. GST (budget)'), amount((x) => x.costsWithGst)],
        [t('GST credits on purchases and expenses (estimate)'), amount((x) => x.gstCredits)],
        [t('GST to pay / (to get back)'), amount((x) => x.gstToPay)],
        [t('Contribution, ex GST / part of the revenue'), r ? `${formatDollars(r.contribution)} / ${formatPercent(r.contributionMargin)}` : '–', true],
      ])}
      {group(
        t('The lowest price'),
        [
          [t('Break-even price (customer pays)'), amount((x) => x.breakEven)],
          [t('Price for the contribution wanted (customer pays)'), amount((x) => x.priceForTarget)],
          [t('Price for the least margin (customer pays)'), amount((x) => x.priceForMargin)],
          [t('Lowest advised price (customer pays)'), amount((x) => x.floor), true],
          [t('The same before the rebate, incl. GST'), amount((x) => x.floorBeforeRebate)],
          [t('Price above the lowest advised one'), amount((x) => x.aboveFloor)],
        ],
        r && <Under>{r.floorFrom === 'TARGET' ? t('The contribution wanted decides the lowest price. The higher of the two counts.') : t('The least margin decides the lowest price. The higher of the two counts.')}</Under>,
      )}
    </div>
  );
}

const SOURCES: [string, string][] = [
  ['CER, STCs for batteries', 'https://cer.gov.au/schemes/renewable-energy-target/small-scale-renewable-energy-scheme/small-scale-renewable-energy-systems/solar-batteries/solar-battery-stc-calculator'],
  ['CER, STCs for panels', 'https://cer.gov.au/schemes/renewable-energy-target/small-scale-renewable-energy-scheme/small-scale-technology-certificates/calculate-small-scale-technology-certificate-entitlements'],
  ['ATO, GST and the STCs', 'https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/in-detail/your-industry/gst-and-the-electricity-industry/gst-and-the-small-scale-renewable-energy-scheme'],
];

function Notes() {
  return (
    <div className="space-y-2 text-xs leading-relaxed text-slate-500">
      <p>{t('Costs are typed in ex GST, the commission either way; retail prices and STCs include GST. Unless chosen otherwise, what the customer pays and the STCs are taxed as one revenue, that is on the full price before the rebate. Choose to count the GST apart if the company issues a tax invoice of its own for the resale of the STCs.')}</p>
      <p>{t('The commission carries no GST. Choose otherwise only when the sales service carries it and the company may claim it back. For an employee, PAYG, super and other duties of an employer are not in it and have to be counted elsewhere.')}</p>
      <p>{t('Costs with GST and GST credits are estimates from the parts typed in. Wages, expenses without GST and money that is only set aside call for a smaller part. What goes on the BAS follows the tax invoices and what the accountant has confirmed.')}</p>
      <p className="flex flex-wrap gap-x-3">
        <span>{t('Rules as of 22 December 2026.')}</span>
        {SOURCES.map(([label, href]) => (
          <a key={href} href={href} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
            {t(label)}
          </a>
        ))}
      </p>
    </div>
  );
}
