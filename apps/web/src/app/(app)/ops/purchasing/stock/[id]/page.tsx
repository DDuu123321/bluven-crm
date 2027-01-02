import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NotFoundError, can, getWarehouse, listWarehouses, sizeWords, type WarehouseView } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { ModelFilters, modelFacts } from '@/components/model-filters';
import { Badge, Card, CardHeader, Checkbox, EmptyState, Input, Label, PageHeader, Pagination, Stat, Table, Tabs, Td } from '@/components/ui';
import { fmtDate } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { updateWarehouseAction } from '../../../actions';
import { BringOver } from '../../../transfers';
import { CountForm } from '../count-form';
import { LedgerTable } from '../ledger';
import { TransferList } from '../on-the-way';
import { AddressField, ServesField, servesWords } from '../serves';

export const generateMetadata = pageTitle('Warehouse');

/** A warehouse: its shelves, which are counted here, what is held there for jobs, and what came and went. */
export default async function WarehousePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const values = { q: (one(sp.q) ?? '').trim(), kind: one(sp.kind) ?? '', brand: one(sp.brand) ?? '', only: one(sp.only) === '1' };
  const tab = one(sp.tab) === 'held' || one(sp.tab) === 'history' ? (one(sp.tab) as 'held' | 'history') : 'stock';
  const page = Number(one(sp.page) ?? '1') || 1;
  let view: WarehouseView;
  try {
    view = await getWarehouse(ctx, id, { q: values.q, category: values.kind, brand: values.brand, inStock: values.only, ...(tab === 'history' ? { ledgerPage: page } : { page }) });
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { warehouse, stock, spare, totals, held, lastCount } = view;
  const path = `/ops/purchasing/stock/${warehouse.id}`;
  const others = spare.length > 0 ? (await listWarehouses(ctx.db)).filter((w) => w.id !== warehouse.id) : [];

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing/stock', label: t('Stock') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {warehouse.name}
            {warehouse.states.length > 0 && <Badge tone="blue">{servesWords(warehouse.states)}</Badge>}
            {!warehouse.isActive && <Badge>{t('Switched off')}</Badge>}
          </span>
        }
        description={warehouse.address || t('What is on the shelves here, what of it is kept for jobs, and how it got there.')}
        actions={
          <>
            {others.length > 0 && (
              <BringOver
                id="bring-stock"
                trigger={t('Bring goods to another warehouse')}
                title={t('From {warehouse} to another warehouse', { warehouse: warehouse.name })}
                items={spare.map((i) => ({ id: i.equipmentId, name: i.equipment, free: i.free }))}
                from={[{ warehouseId: warehouse.id, warehouse: warehouse.name, free: 0 }]}
                to={others}
                toFirst={others[0]!.id}
                quantity={null}
              />
            )}
            <Modal trigger={t('Edit the warehouse')} title={t('Edit {name}', { name: warehouse.name })} size="sm">
              <ActionForm action={updateWarehouseAction.bind(null, warehouse.id)} keepValues className="space-y-4">
                <div>
                  <Label htmlFor="warehouse-name">{t('Name')}</Label>
                  <Input id="warehouse-name" name="name" defaultValue={warehouse.name} required maxLength={80} />
                  <FieldError name="name" />
                </div>
                <AddressField id="warehouse-address" address={warehouse.address} />
                <ServesField states={warehouse.states} />
                <Checkbox name="isActive" defaultChecked={warehouse.isActive} label={t('In use: goods come in here and jobs take from here. A warehouse can be switched off once nothing is on record on its shelves.')} />
                <FormMessage />
                <div className="flex justify-end gap-2">
                  <CancelButton />
                  <SubmitButton>{t('Save')}</SubmitButton>
                </div>
              </ActionForm>
            </Modal>
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('On the shelf')} value={totals.onShelf.toLocaleString('en-AU')} hint={totals.models === 1 ? t('1 model') : t('{n} models', { n: totals.models })} />
        <Stat label={t('Kept for jobs')} value={totals.held.toLocaleString('en-AU')} hint={t('Leaves with the delivery, or when the installation is done.')} href={held.length > 0 ? withParams(path, { tab: 'held' }) : undefined} />
        <Stat label={t('Free')} value={totals.free.toLocaleString('en-AU')} tone={totals.free < 0 ? 'bad' : undefined} hint={t('Kept by itself for the jobs that wait for it.')} />
        <Stat label={t('Last count')} value={<LastCount at={lastCount} />} hint={warehouse.isActive ? (lastCount ? t('The record follows every count.') : t('The first count is the opening stock.')) : t('This warehouse is switched off: nothing comes in here and nothing is taken from here.')} />
      </div>
      <Tabs
        current={tab}
        tabs={[
          { key: 'stock', label: warehouse.isActive ? t('Stock and count') : t('Stock'), href: path },
          { key: 'held', label: t('Kept for jobs'), href: withParams(path, { tab: 'held' }), count: held.length },
          { key: 'history', label: t('What came and went'), href: withParams(path, { tab: 'history' }) },
        ]}
      />
      {tab === 'stock' && (
        <Card>
          <ModelFilters path={path} values={values} onlyLabel={t('Only what is in stock')} kinds={stock.kinds} brands={stock.brands} />
          {stock.items.length === 0 ? (
            <NothingFound filtered={!!(values.q || values.brand || values.kind || values.only)} />
          ) : (
            <>
              {warehouse.isActive && <p className="border-b border-slate-100 px-5 py-2.5 text-xs text-slate-500">{t('Count everything on the shelf, goods kept for jobs included, and leave empty what you did not count. Enter goes on to the next one. What you typed stays while you search or turn the page.')}</p>}
              <CountForm
                warehouseId={warehouse.id}
                counting={warehouse.isActive}
                counted={!!lastCount}
                rows={stock.items.map((i) => ({
                  id: i.equipmentId,
                  name: i.equipment,
                  facts: modelFacts(i, i.equipment),
                  size: sizeWords(i),
                  isActive: i.isActive,
                  onShelf: i.onShelf,
                  held: i.held,
                  free: i.free,
                  group: i.onShelf !== 0 || i.held !== 0 ? t('On record here') : i.inUse ? t('Models we use, none here') : t('All other approved models'),
                }))}
              />
            </>
          )}
          <div className="border-t border-slate-100">
            <Pagination page={stock.page} pageCount={stock.pageCount} total={stock.total} hrefFor={(p) => withParams(path, { q: values.q, kind: values.kind, brand: values.brand, only: values.only ? '1' : undefined, page: p > 1 ? String(p) : undefined })} />
          </div>
        </Card>
      )}
      {tab === 'held' && <Held held={held} />}
      {tab === 'history' && <History view={view} hrefFor={(p) => withParams(path, { tab: 'history', page: p > 1 ? String(p) : undefined })} />}
    </>
  );
}

/** When the shelves were counted last, in a few words. */
function LastCount({ at }: { at: Date | null }) {
  return at ? <span className="text-base whitespace-nowrap sm:text-lg">{fmtDate(at)}</span> : <span className="text-base text-slate-400 sm:text-lg">{t('Not yet')}</span>;
}

function NothingFound({ filtered }: { filtered: boolean }) {
  return filtered ? (
    <EmptyState title={t('No model matches your search')}>{t('Try fewer letters, or only the number of the model.')}</EmptyState>
  ) : (
    <EmptyState title={t('The catalogue is empty')}>{t('The approved panels, inverters and batteries come in by themselves. Other goods are added under “Equipment”.')}</EmptyState>
  );
}

/** What of the stock here is kept for which job. */
function Held({ held }: { held: WarehouseView['held'] }) {
  return (
    <Card>
      <CardHeader title={t('Kept for jobs')} description={t('What jobs being arranged take from stock here, and what came in here for them. It leaves when it is delivered, or when the installation is done.')} />
      {held.length === 0 ? (
        <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing is kept here for a job.')}</p>
      ) : (
        // The customer stands under the job, so that all of it fits on a telephone.
        <Table head={[t('Goods'), t('Units'), t('Job')]} widths={['48%', '16%', '36%']} minWidth="20rem">
          {held.map((h) => (
            <tr key={`${h.equipmentId}|${h.orderId}`}>
              <Td className="break-words">
                <Link href={`/ops/purchasing/stock/models/${h.equipmentId}`} className="text-slate-900 hover:text-brand-700 hover:underline">
                  {h.equipment}
                </Link>
              </Td>
              <Td className="font-medium text-slate-900 tabular-nums">{h.quantity}</Td>
              <Td className="break-words">
                <Link href={`/ops/orders/${h.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                  {h.orderNo}
                </Link>
                <span className="mt-0.5 block text-xs text-slate-500">{h.customerName}</span>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/** Every time something came or went here, and below it the goods brought over from here and to here. */
function History({ view: { ledger, transfers }, hrefFor }: { view: WarehouseView; hrefFor: (page: number) => string }) {
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title={t('What came and went')} description={t('A row each time: what it was, who did it, and how many there were after it. A mistake is taken back by a row of its own, and the first one stays.')} />
        <LedgerTable ledger={ledger} of="WAREHOUSE" />
        {ledger.pageCount > 1 && (
          <div className="border-t border-slate-100">
            <Pagination page={ledger.page} pageCount={ledger.pageCount} total={ledger.total} hrefFor={hrefFor} />
          </div>
        )}
      </Card>
      {transfers.length > 0 && (
        <Card>
          <CardHeader title={t('Brought over')} description={t('From here to another place, and from elsewhere to here.')} />
          <TransferList rows={transfers} />
        </Card>
      )}
    </div>
  );
}
