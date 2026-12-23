'use client';

import { useState } from 'react';
import { t } from '#i18n';
import { FieldError } from '@/components/client';
import { Input, Label, Select, Textarea, cx } from '@/components/ui';

const TYPES = [
  { value: 'NOTE', label: 'Note', placeholder: 'Anything worth remembering about this customer' },
  { value: 'CALL', label: 'Call', placeholder: 'What was discussed, and what happens next' },
  { value: 'MEETING', label: 'Meeting / site visit', placeholder: 'What you saw and agreed' },
  { value: 'MESSAGE', label: 'SMS / WhatsApp', placeholder: 'What was said' },
] as const;

/** The fields of the "log activity" form. A call asks for its direction and outcome; the others do not. */
export function ActivityFields({ nowLocal }: { nowLocal: string }) {
  const [type, setType] = useState<(typeof TYPES)[number]['value']>('NOTE');
  const current = TYPES.find((option) => option.value === type)!;
  return (
    <>
      <input type="hidden" name="type" value={type} />
      {/* Lets the server tell "left at the default" (meaning: now) from a time the user chose. */}
      <input type="hidden" name="occurredAtDefault" value={nowLocal} />
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('Kind of entry')}>
        {TYPES.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={type === option.value}
            onClick={() => setType(option.value)}
            className={cx(
              'rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset',
              type === option.value ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-slate-600 ring-slate-200 hover:bg-slate-50',
            )}
          >
            {t(option.label)}
          </button>
        ))}
      </div>
      <FieldError name="type" />
      <div>
        <Label htmlFor="activity-body">{type === 'NOTE' ? t('Note') : t('What happened')}</Label>
        <Textarea id="activity-body" name="body" rows={3} required placeholder={t(current.placeholder)} />
        <FieldError name="body" />
      </div>
      {type !== 'NOTE' && (
        <div className="flex flex-wrap gap-3">
          {type === 'CALL' && (
            <>
              <div>
                <Label htmlFor="activity-direction">{t('Direction')}</Label>
                <Select id="activity-direction" name="direction" defaultValue="outbound">
                  <option value="outbound">{t('I called them')}</option>
                  <option value="inbound">{t('They called me')}</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="activity-outcome">{t('Result')}</Label>
                <Select id="activity-outcome" name="outcome" defaultValue="connected">
                  <option value="connected">{t('Spoke with the customer')}</option>
                  <option value="no_answer">{t('No answer')}</option>
                  <option value="voicemail">{t('Left a voicemail')}</option>
                </Select>
                <FieldError name="outcome" />
              </div>
            </>
          )}
          <div>
            <Label htmlFor="activity-when">{t('When')}</Label>
            <Input id="activity-when" name="occurredAt" type="datetime-local" defaultValue={nowLocal} max={nowLocal} />
            <FieldError name="occurredAt" />
          </div>
        </div>
      )}
    </>
  );
}
