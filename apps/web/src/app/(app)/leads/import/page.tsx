import { notFound } from 'next/navigation';
import { CSV_MAX_ROWS, can } from '@bluven/core';
import { rich, t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { FileInput } from '@/components/file-input';
import { Card, CardBody, CardHeader, Checkbox, Label, PageHeader, Select } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { importCsvAction } from './actions';
import { ImportResult } from './result';

export const generateMetadata = pageTitle('Import leads');

export default async function ImportPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'leads.import')) notFound();
  const sources = await ctx.db.leadSource.findMany({ where: { isActive: true, kind: { not: 'MANUAL' } }, orderBy: [{ kind: 'desc' }, { name: 'asc' }] });

  return (
    <>
      <PageHeader title={t('Import leads')} description={t('Upload a CSV of leads from an outside source. Preview first: nothing is saved until you choose Import.')} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardBody>
            <ActionForm action={importCsvAction} keepValues stayOpen className="space-y-4">
              <div>
                <Label htmlFor="file">{t('CSV file')}</Label>
                <FileInput id="file" name="file" accept=".csv,text/csv" required />
                <FieldError name="file" />
              </div>
              <div className="max-w-sm">
                <Label htmlFor="sourceId">{t('Where did these leads come from?')}</Label>
                <Select id="sourceId" name="sourceId" required defaultValue={sources.find((s) => s.kind === 'CSV')?.id ?? ''}>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {t(s.name)}
                    </option>
                  ))}
                </Select>
                <FieldError name="sourceId" />
              </div>
              <Checkbox name="backfill" label={t('These are old leads, for the record only. Do not put them in the pool and do not notify anyone.')} />
              <FormMessage />
              <ImportResult />
              <div className="flex gap-2">
                <SubmitButton name="mode" value="preview" variant="secondary" pendingLabel={t('Checking…')}>
                  {t('Preview')}
                </SubmitButton>
                <SubmitButton name="mode" value="import" pendingLabel={t('Importing…')}>
                  {t('Import')}
                </SubmitButton>
              </div>
            </ActionForm>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('File format')} />
          <CardBody className="space-y-3 text-sm text-slate-600">
            <p>
              {rich(t('The first row holds the column names. <column>firstName</column> and <column>phone</column> are required; everything else is optional.'), {
                column: (name) => <strong className="font-medium text-slate-800">{name}</strong>,
              })}
            </p>
            <p>
              {t('Recognised columns: externalId, createdAt, firstName, lastName, phone, email, address, suburb, state, postcode, propertyType, components, systemKw, batteryKwh, monthlyBill, timeline, bestTime, notes.')}
            </p>
            <p>{t('Several products go in one cell separated by semicolons, for example “Solar; Battery”. Up to {CSV_MAX_ROWS} rows per file.', { CSV_MAX_ROWS })}</p>
            <p>{t('A lead for someone who already has an order in progress at the same address joins that order as a note instead of creating a second one.')}</p>
            <a href="/api/leads/template" className="inline-block font-medium text-brand-700 hover:underline">
              {t('Download a template')}
            </a>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
