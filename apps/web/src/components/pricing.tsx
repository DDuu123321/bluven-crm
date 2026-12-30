'use client';

// The pricing calculator. Every answer follows the figures as they are typed.
import { useState, type ReactNode } from 'react';
import {
  JOB_KINDS,
  JOB_KIND_LABEL,
  MAX_MODEL_COUNT,
  PRICED_CATEGORIES,
  PRICE_MODES,
  PRICING_NUMBERS,
  PRICING_PROBLEM_LABEL,
  REBATE_MODES,
  batteryPriceInDoubt,
  figureSources,
  formatDollars,
  formatPercent,
  priceJob,
  pricingLimit,
  readFigure,
  sameEquipment,
  standardCommission,
  stcZoneOf,
  unusedNumbers,
  withEquipment,
  withRecordedCosts,
  writeFigure,
  type ChosenModel,
  type EquipmentChoice,
  type JobKind,
  type PriceMode,
  type PricedCategory,
  type PricedEquipment,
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
import { Alert, Button, Card, CardBody, CardHeader, Checkbox, Input, Label, Select, Stat, cx } from './ui';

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

const MODEL_LABEL: Record<PricedCategory, string> = { PANEL: 'Panels', BATTERY: 'Battery', INVERTER: 'Inverter' };
/** What a model cannot fill in, by the first figure that goes without. */
const LACKING: Partial<Record<PricingNumber, string>> = {
  pvWatts: 'The catalogue has no rated power for this model, so the size and the price per watt stay as they are.',
  pvCost: 'The catalogue has no purchase price for this model, so the price per watt stays as it is.',
  batteryKwh: 'The catalogue has no usable size for this model, so the size stays as it is.',
  batteryCost: 'The catalogue has no purchase price for this model, so its price stays as it is.',
  inverterCost: 'The catalogue has no purchase price for this model, so its price stays as it is.',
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
  /** The size and the price as the order has them. The notes on these three hold for as long as the figure is that. */
  known: Pick<PricingInputs, 'pvWatts' | 'batteryKwh' | 'totalPrice'>;
  /** The equipment the job is known to have: where that is from, and what to say of a kind it has several models of. */
  equipment: { choice: EquipmentChoice; from?: string; several: Partial<Record<PricedCategory, string>> };
  /** Who saved it and when, or that nobody has. */
  status: string;
  save: ActionFn;
}

/**
 * `start`: the figures it opens with. `catalogue`: the panels, batteries and inverters to choose
 * from. With `order` it can be saved for that order, and begun anew for it.
 */
export function PricingCalculator({ start, standard, catalogue, order }: { start: PricingInputs; standard: PricingStandard; catalogue: PricedEquipment[]; order?: PricedOrderProps }) {
  const [figures, setFigures] = useState(() => written(start));
  const [choices, setChoices] = useState(() => choicesOf(start));
  const [said, setSaid] = useState<string | null>(null);
  const [postcode, setPostcode] = useState('');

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
  /** A model chosen, or how many of it: what the catalogue says of it goes into the figures at once. */
  const pick = (category: PricedCategory, model: ChosenModel | null) => {
    setSaid(null);
    const next = withEquipment(inputs, { [category]: model }, catalogue).inputs;
    // Only the figures the choice changes are written again: one that somebody is still typing stays as it stands.
    setFigures((f) => ({ ...f, ...Object.fromEntries(PRICING_NUMBERS.filter((key) => !Object.is(next[key], inputs[key])).map((key) => [key, writeFigure(next[key])])) }));
    setChoices((c) => ({ ...c, equipment: next.equipment }));
  };
  const typePostcode = (text: string) => {
    setPostcode(text);
    const zone = stcZoneOf(text);
    if (zone) choose({ zone });
  };
  // Under the postcode: that the zone is from it, or that it is none. Nothing while it is being typed, or once another zone is chosen.
  const postcodeZone = stcZoneOf(postcode);
  const postcodeNote = postcodeZone
    ? postcodeZone === choices.zone && t('From postcode {postcode}', { postcode: postcode.trim() })
    : !/^\d{0,3}$/.test(postcode.trim()) && t('No zone is known for this postcode, so the zone stays as it is.');
  const chooseKind = (kind: JobKind) => {
    choose({ kind });
    // Each kind has its own commission. Without an order, a battery that is added comes without panels.
    setFigures((f) => ({ ...f, commission: writeFigure(standardCommission(standard, kind)), ...(order ? {} : { pvWatts: kind === 'NEW' ? writeFigure(standard.pvWatts) : '0' }) }));
  };
  /** A price for something the job does not have changes nothing. */
  const idle = (key: PricingNumber): string | undefined =>
    (key === 'pvCost' || key === 'pvStcPrice') && inputs.pvWatts === 0 ? t('Not counted: this job has no panels.') : (key === 'batteryCost' || key === 'batteryStcPrice') && inputs.batteryKwh === 0 ? t('Not counted: this job has no battery.') : undefined;
  const sources = figureSources(inputs, { standard, catalogue, recorded: order?.recorded ?? null });
  /** Where a figure is from. It says so for as long as it is what that source gives: one that is typed over says nothing. */
  const origin = (key: PricingNumber): string | undefined => {
    const source = sources[key];
    if (source?.from === 'RECORD') return t('From the costs on record');
    if (source?.from === 'CATALOGUE') return source.sizeFromName ? t('From the catalogue: {name}. Its size is read from the name.', { name: source.name }) : t('From the catalogue: {name}', { name: source.name });
    // Without an order, whatever nobody chose or typed is a standard figure, and need not say so.
    if (source?.from === 'STANDARD') return order ? t('Standard figure') : undefined;
    return order && (key === 'pvWatts' || key === 'batteryKwh' || key === 'totalPrice') && inputs[key] === order.known[key] ? order.notes[key] : undefined;
  };
  const field = (key: PricingNumber, { note, ...more }: { note?: ReactNode; optional?: boolean; placeholder?: string } = {}) => (
    <FigureField key={key} name={key} value={figures[key]} onType={type(key)} wrong={wrong(key)} note={idle(key) ?? note ?? origin(key)} {...more} />
  );
  const named = (keys: PricingNumber[]): string => keys.map((key) => t(FIGURE_LABEL[key])).join(' · ');

  const dollars = (amount: number | undefined): string => (amount === undefined ? '–' : formatDollars(amount));
  const percent = (part: number | null | undefined): string => formatPercent(part ?? null);
  const changed = (Object.keys(start) as (keyof PricingInputs)[]).some((key) => (key === 'equipment' ? !sameEquipment(inputs.equipment, start.equipment) : inputs[key] !== start[key]));
  // The job's own equipment says where it is from until somebody chooses otherwise.
  const asKnown = !!order && sameEquipment(choices.equipment, order.equipment.choice);
  /** What stands under a kind of equipment: that the job has more models of it, and what the catalogue lacks for the one chosen. */
  const modelNotes = (category: PricedCategory): string[] => {
    const model = choices.equipment[category];
    if (!model) return [];
    const { missing } = withEquipment(inputs, { [category]: model }, catalogue);
    // Without a rated power there is no price per watt either, which the one sentence says.
    const lacking = missing.filter((key) => key !== 'pvCost' || !missing.includes('pvWatts')).flatMap((key) => (LACKING[key] ? [t(LACKING[key])] : []));
    const several = asKnown ? order.equipment.several[category] : undefined;
    return [...(several ? [several] : []), ...lacking];
  };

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
                  setSaid(t('Begun again with the standard figures and what is known of the order.'));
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
            <CardHeader title={t('Equipment')} description={(asKnown && order.equipment.from) || t('Choose the models and how many: their sizes and purchase prices are filled in from the catalogue.')} />
            <CardBody className="space-y-2.5">
              {catalogue.length === 0 ? (
                <p className="text-sm text-slate-500">{t('The catalogue has no panels, batteries or inverters to choose from yet. Operations keep it under Equipment.')}</p>
              ) : (
                PRICED_CATEGORIES.map((category) => (
                  <ModelRow key={category} category={category} entries={catalogue.filter((e) => e.category === category)} model={choices.equipment[category]} onChoose={(model) => pick(category, model)} notes={modelNotes(category)} />
                ))
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title={t('System and price')}
              actions={
                !order && (
                  <Button
                    size="sm"
                    onClick={() => {
                      fill(start);
                      setPostcode('');
                    }}
                  >
                    {t('Back to the standard figures')}
                  </Button>
                )
              }
            />
            <CardBody className="space-y-3.5">
              <ChoiceField name="priceMode" label={t('How the price comes about')} value={choices.priceMode} options={PRICE_MODES.map((mode) => [mode, t(MODE_LABEL[mode])] as const)} onChoose={(priceMode) => choose({ priceMode })} note={t(MODE_HINT[choices.priceMode])} />
              <Fields>
                {choices.priceMode === 'TOTAL' && field('totalPrice', { note: origin('totalPrice') ?? t('Incl. GST, after the rebate') })}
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
                {field('pvWatts')}
                {field('batteryKwh')}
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
                {order ? (
                  <ChoiceField name="zone" label={t('STC zone of the panels')} value={choices.zone} options={zoneOptions()} onChoose={(zone) => choose({ zone })} note={order.notes.zone} />
                ) : (
                  <div>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <ChoiceField name="zone" label={t('STC zone of the panels')} value={choices.zone} options={zoneOptions()} onChoose={(zone) => choose({ zone })} />
                      </div>
                      <div className="w-24 shrink-0">
                        <Label htmlFor="postcode">{t('Postcode')}</Label>
                        <Input id="postcode" value={postcode} onChange={(e) => typePostcode(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={10} className="tabular-nums" />
                      </div>
                    </div>
                    {postcodeNote && <Under>{postcodeNote}</Under>}
                  </div>
                )}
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

/** One kind of equipment: the model, and how many of it. */
function ModelRow({ category, entries, model, onChoose, notes }: { category: PricedCategory; entries: PricedEquipment[]; model: ChosenModel | null; onChoose: (model: ChosenModel | null) => void; notes: string[] }) {
  const id = `model-${category}`;
  // A model that is no longer in the catalogue counts as none.
  const chosen = model && entries.some((e) => e.id === model.id) ? model : null;
  const count = (text: string): number | null => Math.min(Number(text.replace(/\D/g, '')), MAX_MODEL_COUNT) || null;
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-x-2 sm:grid-cols-[5.5rem_minmax(0,1fr)_5.5rem]">
        <label htmlFor={id} className="col-span-2 mb-1.5 text-xs font-medium text-slate-600 sm:col-span-1 sm:mb-0">
          {t(MODEL_LABEL[category])}
        </label>
        {/* A battery or an inverter is usually one; how many panels there are has to be said. */}
        <Select id={id} value={chosen?.id ?? ''} disabled={entries.length === 0} onChange={(e) => onChoose(e.target.value ? { id: e.target.value, count: chosen?.count ?? (category === 'PANEL' ? null : 1) } : null)}>
          <option value="">{entries.length === 0 ? t('None in the catalogue') : t('Not chosen')}</option>
          {entries.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
        <Input
          aria-label={t('{kind}: how many', { kind: t(MODEL_LABEL[category]) })}
          value={chosen?.count ?? ''}
          onChange={(e) => chosen && onChoose({ id: chosen.id, count: count(e.target.value) })}
          disabled={!chosen}
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('How many')}
          className="tabular-nums"
        />
      </div>
      {notes.map((note) => (
        <Under key={note}>{note}</Under>
      ))}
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
