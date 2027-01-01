import { AU_STATES } from '@bluven/core';
import { t } from '#i18n';
import { FieldError } from '@/components/client';

/**
 * Whose jobs a warehouse serves: those in the states that are ticked, or jobs anywhere. The CRM
 * keeps what is free on its shelves by itself only for the jobs it serves, so that a job is not
 * given stock that stands at the other end of the country.
 */
export function ServesField({ states }: { states: readonly string[] }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-slate-600">{t('Serves the jobs in')}</legend>
      <div className="grid grid-cols-4 gap-x-3 gap-y-2">
        {AU_STATES.map((s) => (
          <label key={s} className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="states" value={s} defaultChecked={states.includes(s)} className="size-4 rounded border-slate-300 accent-brand-600" />
            {s}
          </label>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">{t('Tick as many as it serves, or none for jobs anywhere. What is free here is kept by itself for the jobs it serves. Jobs elsewhere can have it brought over.')}</p>
      <FieldError name="states" />
    </fieldset>
  );
}

/** Whose jobs a warehouse serves, for its badge. Empty: jobs anywhere. */
export function servesWords(states: readonly string[]): string {
  return states.length === 0 ? '' : t('Serves jobs in {state}', { state: states.join(t(', ')) });
}
