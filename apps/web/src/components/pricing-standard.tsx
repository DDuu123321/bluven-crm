'use client';

// The standard figures of the pricing calculator: typed in, or filled in from a file.
import { useRef, useState } from 'react';
import { STANDARD_NUMBERS, writeFigure, type PricingStandard, type StandardNumber } from '@bluven/core/domain';
import { t } from '#i18n';
import type { ActionFn } from '@/lib/action-types';
import { ActionForm, FieldError, FormMessage, SubmitButton } from './client';
import { ChoiceField, Fields, FigureField, basisOptions, commissionGstOptions, gstModeOptions, policyOptions, zoneOptions } from './pricing-fields';
import { Button, Card, CardBody, CardHeader } from './ui';

const CHOICES = ['retailBasis', 'policy', 'zone', 'commissionGst', 'gstMode'];

/** Puts the figures of a file into the fields of the form. How many it had. */
async function fillIn(form: HTMLFormElement, file: File): Promise<number> {
  let content: unknown;
  try {
    content = JSON.parse(await file.text());
  } catch {
    return 0;
  }
  if (typeof content !== 'object' || content === null) return 0;
  let filled = 0;
  for (const [key, value] of Object.entries(content)) {
    const field = form.elements.namedItem(key);
    if (field instanceof HTMLSelectElement && CHOICES.includes(key) && Array.from(field.options).some((o) => o.value === String(value))) field.value = String(value);
    else if (field instanceof HTMLInputElement && (STANDARD_NUMBERS as readonly string[]).includes(key) && typeof value === 'number') field.value = String(value);
    else continue;
    filled++;
  }
  return filled;
}

export function StandardFigures({ standard, save }: { standard: PricingStandard; save: ActionFn }) {
  const chooser = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  const field = (key: StandardNumber) => (
    <FigureField key={key} name={key} value={writeFigure(standard[key])}>
      <FieldError name={key} />
    </FigureField>
  );

  return (
    <ActionForm action={save} keepValues className="max-w-3xl space-y-4">
      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-xl text-sm text-slate-600">{said ?? t('Every calculation begins with these figures. One that was saved for an order keeps the figures it was saved with. Type them in, or fill them in from a file that holds them.')}</p>
          <Button onClick={() => chooser.current?.click()}>{t('Fill in from a file')}</Button>
          <input
            ref={chooser}
            type="file"
            accept="application/json,.json"
            aria-label={t('File with the standard figures')}
            className="hidden"
            onChange={async (e) => {
              const [file, form] = [e.target.files?.[0], e.target.form];
              if (!file || !form) return;
              const filled = await fillIn(form, file);
              setSaid(filled === 0 ? t('This file has no standard figures in it.') : t('{n} figures are filled in. Look them over, then save.', { n: filled }));
              e.target.value = '';
            }}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t('The usual system')} description={t('What the calculator opens with. An order brings its own size.')} />
        <CardBody>
          <Fields>
            {(['pvWatts', 'batteryKwh', 'pvRetail', 'batteryRetail'] as const).map(field)}
            <ChoiceField name="retailBasis" label={t('The retail prices are')} value={standard.retailBasis} options={basisOptions()} />
          </Fields>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t('Federal rebate (STCs)')} />
        <CardBody>
          <Fields>
            {(['pvStcPrice', 'batteryStcPrice'] as const).map(field)}
            <ChoiceField name="policy" label={t('Which rules')} value={standard.policy} options={policyOptions()} />
            <ChoiceField name="zone" label={t('STC zone of the panels')} value={standard.zone} options={zoneOptions()} note={t('For an order, the zone follows from the postcode.')} />
          </Fields>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t('Direct costs, ex GST')} description={t('The purchase price of the battery is for a set of the usual size.')} />
        <CardBody>
          <Fields>{(['pvCost', 'batteryCost', 'inverterCost', 'installationCost', 'logisticsCost', 'otherCost'] as const).map(field)}</Fields>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t('Selling and running costs, ex GST')} description={t('Sales earn another commission on a battery that is added to a system than on a new installation.')} />
        <CardBody>
          <Fields>
            {(['commissionNew', 'commissionBatteryAdded'] as const).map(field)}
            <ChoiceField name="commissionGst" label={t('GST on the commission')} value={standard.commissionGst} options={commissionGstOptions()} />
            {(['leadCost', 'warrantyCost', 'overheadCost'] as const).map(field)}
          </Fields>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t('What it has to bring in, and the GST')} />
        <CardBody>
          <Fields>
            {(['targetProfit', 'minMargin'] as const).map(field)}
            <ChoiceField name="gstMode" label={t('How the GST is counted')} value={standard.gstMode} options={gstModeOptions()} />
            {(['gst', 'directCredit', 'sellingCredit'] as const).map(field)}
          </Fields>
        </CardBody>
      </Card>
      <FormMessage />
      <SubmitButton>{t('Save')}</SubmitButton>
    </ActionForm>
  );
}
