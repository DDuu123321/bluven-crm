'use client';

import { useState } from 'react';
import { t } from '#i18n';
import { FieldError } from './client';
import { Input, Label, Select, buttonClass, cx } from './ui';

interface Props {
  id: string;
  /** The lead sources in use, by the names they are shown under. */
  origins: { id: string; label: string }[];
  known: { id: string; label: string; note: string; asksWho: boolean } | null;
  /** Side by side with the button, not one below the other. */
  inRow?: boolean;
}

/**
 * Where the customer came from, in the form that opens a job. What is known already only stands
 * there, with a press that turns it into a choice in case it is wrong. What is not known has to be
 * chosen. A partner who entered the customer on the website is known without a name, so that is asked.
 */
export function LeadSourceFields({ id, origins, known, inRow }: Props) {
  const [changing, setChanging] = useState(false);
  const stands = known && !changing;
  const who = (label: string, hint?: string) => (
    <div className={cx(inRow && 'min-w-56 flex-1')}>
      <Label htmlFor={`${id}-note`} optional={!hint}>
        {label}
      </Label>
      <Input id={`${id}-note`} name="leadOriginNote" maxLength={200} defaultValue={known?.note} placeholder={hint ? undefined : t('The partner, or the person who referred them')} />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      <FieldError name="leadOriginNote" />
    </div>
  );
  if (stands) {
    return (
      <>
        <div className={cx(inRow && 'min-w-56', inRow && !known.asksWho && 'flex-1')}>
          <p className="text-xs font-medium text-slate-600">{t('Lead source')}</p>
          <p className="mt-1.5 text-sm text-slate-600">
            <span className="mr-3 font-medium text-slate-900">
              {known.label}
              {known.note && ` (${known.note})`}
            </span>
            <button type="button" aria-label={t('Change the lead source')} className={buttonClass('link')} onClick={() => setChanging(true)}>
              {t('Change')}
            </button>
          </p>
          {!known.asksWho && <p className="mt-1 text-xs text-slate-500">{t('Partners are paid by this. Correct it when it turns out to be wrong.')}</p>}
          <FieldError name="leadOriginId" />
        </div>
        {known.asksWho && who(t('Which partner'), t('The name did not come with the customer. Partners are paid by this, so write it down.'))}
      </>
    );
  }
  return (
    <>
      <div>
        <Label htmlFor={`${id}-origin`}>{t('Lead source')}</Label>
        <Select id={`${id}-origin`} name="leadOriginId" required autoFocus={changing} defaultValue={origins.some((o) => o.id === known?.id) ? known?.id : ''} className={cx(inRow && 'min-w-56')}>
          <option value="" disabled>
            {t('Choose where the customer came from')}
          </option>
          {origins.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
        <FieldError name="leadOriginId" />
      </div>
      {who(t('Who exactly'))}
    </>
  );
}
