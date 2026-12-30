import { AU_STATES } from '@bluven/core';
import { t } from '#i18n';
import { FieldError } from '@/components/client';
import { Label, Select } from '@/components/ui';

/**
 * Whose jobs a warehouse serves: those in one state, or jobs anywhere. The CRM keeps what is free
 * on its shelves by itself only for the jobs it serves, so that a job is not given stock that
 * stands at the other end of the country.
 */
export function ServesField({ id, state }: { id: string; state: string }) {
  return (
    <div>
      <Label htmlFor={id}>{t('Its stock is kept for')}</Label>
      <Select id={id} name="state" defaultValue={state}>
        <option value="">{t('Jobs anywhere')}</option>
        {AU_STATES.map((s) => (
          <option key={s} value={s}>
            {t('Jobs in {state}', { state: s })}
          </option>
        ))}
      </Select>
      <p className="mt-1 text-xs text-slate-500">{t('What is free here is kept by the CRM itself for the jobs that wait for it. Choose a state where this warehouse should serve only the jobs there. A person can still take from any warehouse, on the job’s page.')}</p>
      <FieldError name="state" />
    </div>
  );
}
