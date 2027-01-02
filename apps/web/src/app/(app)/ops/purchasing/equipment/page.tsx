import { Fragment, type ReactNode } from 'react';
import { notFound } from 'next/navigation';
import {
  EQUIPMENT_CATEGORY_LABEL,
  LISTED_KINDS,
  LIST_FILES,
  LIST_SOURCE,
  can,
  equipmentBrands,
  formatCents,
  getConfig,
  libraryState,
  listEquipmentFiles,
  searchEquipment,
  sizeWords,
  todayDateOnly,
  unitsToKiloInput,
  type EquipmentRow,
  type LibraryState,
} from '@bluven/core';
import { retell, rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { GroupRow, ModelFilters, modelFacts } from '@/components/model-filters';
import { Alert, Badge, Card, EmptyState, Label, PageHeader, Pagination, Table, Td } from '@/components/ui';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pylonApi } from '@/lib/pylon';
import { pageTitle, requireSession } from '@/lib/session';
import { createEquipmentAction, readListsAction, takeInEquipmentAction } from '../../actions';
import { NewEntryFields } from '../../catalogue';
import { EditEntry, Papers, UseStar } from './entry';

export const generateMetadata = pageTitle('Equipment');

const PATH = '/ops/purchasing/equipment';

/** Every model there is: those the company works with first, and what is kept of each. */
export default async function EquipmentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const sp = await searchParams;
  const values = { q: (one(sp.q) ?? '').trim(), kind: one(sp.kind) ?? '', brand: one(sp.brand) ?? '', only: one(sp.only) === '1' };
  const query = { q: values.q, category: values.kind, inUse: values.only, all: true };
  const [found, brands, papers, library] = await Promise.all([
    searchEquipment(ctx, { ...query, brand: values.brand, page: Number(one(sp.page) ?? '1') || 1 }),
    equipmentBrands(ctx, query),
    listEquipmentFiles(ctx.db),
    libraryState(ctx.db),
  ]);
  const pylon = pylonApi() !== null;
  const today = todayDateOnly(new Date(), getConfig().timeZone);
  const groupOf = (e: EquipmentRow): string => (e.inUse || e.used ? t('Models we use') : t('All other approved models'));

  return (
    <>
      <PageHeader
        title={t('Equipment')}
        description={t('Every approved panel, inverter and battery is here, to be put on a job, ordered and counted. Those with a star are the ones we use and come first everywhere. The price goes into what a job costs, and the weight shares out the freight of a purchase order.')}
        actions={
          <>
            {pylon && (
              <ActionButton action={takeInEquipmentAction} saysOnPage>
                {t('Read from Pylon now')}
              </ActionButton>
            )}
            <Modal trigger={t('Add equipment')} title={t('Add equipment')} variant="primary" size="md" description={t('For what is not on the official lists, such as rails, isolators and cable. Search the list first for a panel, an inverter or a battery.')}>
              <ActionForm action={createEquipmentAction} className="space-y-4">
                <NewEntryFields id="new-equipment" />
                <FormMessage />
                <div className="flex justify-end gap-2">
                  <CancelButton />
                  <SubmitButton>{t('Add')}</SubmitButton>
                </div>
              </ActionForm>
            </Modal>
          </>
        }
      />
      <Source library={library} />
      <Card>
        <ModelFilters path={PATH} values={values} onlyLabel={t('Only the models we use')} kinds={found.kinds} brands={brands} />
        {found.rows.length === 0 ? (
          values.q || values.brand || values.kind || values.only ? (
            <EmptyState title={t('No model matches your search')}>{t('Try fewer letters, or only the number of the model. What is not on the official lists can be added above.')}</EmptyState>
          ) : (
            <EmptyState title={t('The catalogue is empty')}>{t('The approved panels, inverters and batteries come in by themselves. Other goods are added under “Equipment”.')}</EmptyState>
          )
        ) : (
          <Table head={['', t('Model|equipment'), t('Size|equipment'), t('Price, without GST'), t('Weight'), t('Warranty'), t('Papers'), t('Jobs'), '']} widths={['5%', '31%', '12%', '13%', '9%', '9%', '8%', '5%', '8%']} minWidth="60rem">
            {found.rows.map((e, i) => {
              const ours = e.inUse || e.used;
              const group = groupOf(e);
              const missing = ours ? <span className="text-amber-700">{t('Not entered')}</span> : <span className="text-slate-300">—</span>;
              return (
                <Fragment key={e.id}>
                  {(i === 0 || groupOf(found.rows[i - 1]!) !== group) && <GroupRow columns={9}>{group}</GroupRow>}
                  <tr className={e.isActive ? '' : 'opacity-60'}>
                    <Td className="py-2! pr-0!">
                      <UseStar id={e.id} name={e.name} inUse={e.inUse} used={e.used} />
                    </Td>
                    <Td className="py-2.5!">
                      <span className="font-medium break-words text-slate-900">{e.name}</span>
                      {!e.isActive && (
                        <span className="ml-1.5">
                          <Badge>{t('Switched off')}</Badge>
                        </span>
                      )}
                      <span className="block text-xs break-words text-slate-500">
                        {modelFacts(e, e.name)}
                        {e.fromPylon && <span className="text-violet-700">{` ${t('from Pylon')}`}</span>}
                      </span>
                      {ours && e.approvedUntil && e.approvedUntil < today && (
                        <span className="block text-xs text-amber-700">{t('No longer approved since {date}: a new installation with it gets no certificates.', { date: formatDateOnly(e.approvedUntil) })}</span>
                      )}
                    </Td>
                    <Td className="py-2.5! text-slate-700">{sizeWords(e) ?? (e.category === 'PANEL' || e.category === 'BATTERY' ? missing : <span className="text-slate-300">—</span>)}</Td>
                    <Td className="py-2.5! text-slate-700 tabular-nums">{e.priceCents === null ? missing : formatCents(e.priceCents)}</Td>
                    <Td className="py-2.5! text-slate-700 tabular-nums">{e.weightGrams === null ? missing : `${unitsToKiloInput(e.weightGrams)} kg`}</Td>
                    <Td className="py-2.5! text-slate-700 tabular-nums">
                      <Years entry={e} missing={e.category === 'OTHER' ? <span className="text-slate-300">—</span> : missing} />
                    </Td>
                    <Td className="py-2.5! whitespace-nowrap">
                      <Papers id={e.id} name={e.name} files={(papers.get(e.id) ?? []).map(({ id, kind, fileName }) => ({ id, kind, fileName }))} quiet={!ours} />
                    </Td>
                    <Td className="py-2.5! text-slate-600 tabular-nums">{e.jobs || <span className="text-slate-300">0</span>}</Td>
                    <Td className="py-2! text-right">
                      <EditEntry
                        entry={{
                          id: e.id,
                          category: e.category,
                          name: e.name,
                          brand: e.brand,
                          model: e.model,
                          isActive: e.isActive,
                          priceCents: e.priceCents,
                          weightGrams: e.weightGrams,
                          watts: e.watts,
                          usableWh: e.usableWh,
                          nominalWh: e.nominalWh,
                          warrantyYears: e.warrantyYears,
                          outputWarrantyYears: e.outputWarrantyYears,
                        }}
                      />
                    </Td>
                  </tr>
                </Fragment>
              );
            })}
          </Table>
        )}
        <div className="border-t border-slate-100">
          <Pagination page={found.page} pageCount={found.pageCount} total={found.total} hrefFor={(p) => withParams(PATH, { q: values.q, kind: values.kind, brand: values.brand, only: values.only ? '1' : undefined, page: p > 1 ? String(p) : undefined })} />
        </div>
      </Card>
    </>
  );
}

/** Where the models come from, as the licence of the lists asks for, when they were read, and how to read them again. */
function Source({ library }: { library: LibraryState }) {
  const links = {
    a: (text: string) => (
      <a href={LIST_SOURCE.page} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
        {text}
      </a>
    ),
    b: (text: string) => (
      <a href={LIST_SOURCE.licence} target="_blank" rel="noreferrer" className="underline underline-offset-2">
        {text}
      </a>
    ),
  };
  const buttons = (
    <span className="flex flex-wrap items-center gap-2">
      <ActionButton action={readListsAction} size="sm" workName="official-lists" saysOnPage>
        {library.readAt ? t('Read them again now') : t('Read them now')}
      </ActionButton>
      <ByHand />
    </span>
  );
  if (library.failedAt || !library.readAt) {
    return (
      <div className="mb-4">
        <Alert tone={library.failedAt ? 'amber' : 'blue'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-80">
              <p>
                {library.failedAt
                  ? t('The official lists of approved models could not be read on {date}: {problem}.', { date: fmtDateTime(library.failedAt), problem: retell(library.problem) })
                  : t('The official lists of approved models have not been read yet. That happens by itself within minutes.')}{' '}
                {library.failedAt && (library.readAt ? t('What is here is from {date} and stays. It is tried again by itself.', { date: fmtDateTime(library.readAt) }) : t('It is tried again by itself.'))}
              </p>
              <p className="mt-1 text-xs opacity-80">{rich(t('They are published by the <a>Clean Energy Regulator</a>, licensed under <b>CC BY 4.0</b>.'), links)}</p>
            </div>
            {buttons}
          </div>
        </Alert>
      </div>
    );
  }
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-500">
      <p className="min-w-0 flex-1 basis-80">
        {rich(t('Based on <a>Clean Energy Regulator</a> material licensed under a <b>Creative Commons Attribution 4.0</b> licence: the lists of approved products. They are read every day, last on {date}.', { date: fmtDateTime(library.readAt) }), links)}
      </p>
      {buttons}
    </div>
  );
}

/** For when the server cannot reach the regulator's site: somebody saves the files and hands them over. */
function ByHand() {
  return (
    <Modal trigger={t('Take the files in by hand')} title={t('Take the official lists in by hand')} size="sm" description={t('For when they cannot be read from here. Open each list, save it as it is, and choose the saved files below: one of them, or all three.')}>
      <ActionForm endpoint="/api/equipment/lists" className="space-y-4">
        <ul className="space-y-1 text-sm">
          {LISTED_KINDS.map((kind) => (
            <li key={kind}>
              <a href={LIST_FILES[kind]} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                {t('List of {kind}', { kind: t(EQUIPMENT_CATEGORY_LABEL[kind]) })}
              </a>
            </li>
          ))}
        </ul>
        <div>
          <Label htmlFor="list-files">{t('The saved files')}</Label>
          <input id="list-files" type="file" name="files" multiple required accept=".csv,text/csv" className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700" />
          <FieldError name="files" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Taking them in…')}>{t('Take them in')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** How long the maker stands for it. */
function Years({ entry: e, missing }: { entry: EquipmentRow; missing: ReactNode }) {
  if (e.warrantyYears === null) return missing;
  return (
    <>
      {e.warrantyYears === 1 ? t('1 year') : t('{n} years', { n: e.warrantyYears })}
      {e.outputWarrantyYears !== null && <span className="block text-xs text-slate-500">{t('output: {n} years', { n: e.outputWarrantyYears })}</span>}
    </>
  );
}
