'use client';

import { t } from '#i18n';
import { useFormResult } from '@/components/client';

interface ImportData {
  dryRun: boolean;
  fileName: string;
  received: number;
  created: number;
  duplicates: number;
  alreadyReceived: number;
  failed: number;
  ignoredColumns: string[];
  problems: { row: number; error: string }[];
}

/** Shows what a preview found, or what an import did. */
export function ImportResult() {
  const result = useFormResult();
  if (!result?.ok || !result.data) return null;
  const d = result.data as unknown as ImportData;
  return (
    <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
      <p className="font-medium text-slate-900">
        {d.dryRun ? d.received === 1 ? t('Preview of {fileName}: {received} row', { fileName: d.fileName, received: d.received }) : t('Preview of {fileName}: {received} rows', { fileName: d.fileName, received: d.received }) : d.received === 1 ? t('Imported {fileName}: {received} row', { fileName: d.fileName, received: d.received }) : t('Imported {fileName}: {received} rows', { fileName: d.fileName, received: d.received })}
      </p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
        <Figure label={d.dryRun ? t('Would be created') : t('Created')} value={d.created} />
        <Figure label={t('Join an open order')} value={d.duplicates} />
        <Figure label={t('Already received')} value={d.alreadyReceived} />
        <Figure label={t('Rejected')} value={d.failed} bad={d.failed > 0} />
      </dl>
      {d.ignoredColumns.length > 0 && <p className="text-slate-600">{t('Columns that were not recognised and are ignored: {ignoredColumns}.', { ignoredColumns: d.ignoredColumns.join(', ') })}</p>}
      {d.problems.length > 0 && (
        <div>
          <p className="font-medium text-red-700">{d.dryRun ? t('Rows that would be rejected') : t('Rows that were rejected')}</p>
          <ul className="mt-1 max-h-60 overflow-y-auto text-slate-700">
            {d.problems.map((p) => (
              <li key={p.row}>
                {t('Row {row}: {error}', { row: p.row, error: p.error })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.dryRun && d.created + d.duplicates > 0 && <p className="text-slate-600">{t('Nothing has been saved yet. Choose “Import” to go ahead.')}</p>}
    </div>
  );
}

function Figure({ label, value, bad }: { label: string; value: number; bad?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`text-lg font-semibold tabular-nums ${bad ? 'text-red-700' : 'text-slate-900'}`}>{value}</dd>
    </div>
  );
}
