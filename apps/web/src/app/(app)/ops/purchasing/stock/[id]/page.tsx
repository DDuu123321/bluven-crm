import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NotFoundError, can, dateOnlyString, getWarehouse, listWarehouses, sizeWords, type WarehouseView } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { ModelFilters, modelFacts } from '@/components/model-filters';
import { Badge, Card, CardBody, CardHeader, Checkbox, EmptyState, Input, Label, PageHeader, Pagination, Stat, Table, Tabs, Td } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { updateWarehouseAction } from '../../../actions';
import { BringOver } from '../../../transfers';
import { CountForm } from '../count-form';
import { TransferList } from '../on-the-way';
import { AddressField, ServesField, servesWords } from '../serves';

export const generateMetadata = pageTitle('Warehouse');

/** A change of stock, with its sign. */
const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

type Arrival = WarehouseView['arrivals'][number];

/** What came in from one purchase order on one day is one delivery. Newest first, as the arrivals are. */
function deliveriesOf(arrivals: Arrival[]): Arrival[][] {
  const deliveries = new Map<string, Arrival[]>();
  for (const a of arrivals) {
    const key = `${a.purchaseOrderId}|${dateOnlyString(a.arrivedOn)}`;
    deliveries.set(key, [...(deliveries.get(key) ?? []), a]);
  }
  return [...deliveries.values()];
}

/** The ones before these are folded away. */
const DELIVERIES_SHOWN = 4;

function Deliveries({ deliveries }: { deliveries: Arrival[][] }) {
  return (
    <ul className="divide-y divide-slate-100">
      {deliveries.map((lines) => {
        const [{ purchaseOrderId, poNumber, arrivedOn }] = lines as [Arrival];
        return (
          <li key={`${purchaseOrderId}|${dateOnlyString(arrivedOn)}`} className="px-5 py-3 text-sm">
            <p className="flex items-baseline justify-between gap-3">
              <Link href={`/ops/purchasing/${purchaseOrderId}`} className="font-medium text-brand-700 hover:underline">
                {t('PO {poNumber}', { poNumber })}
              </Link>
              <span className="shrink-0 text-xs text-slate-500">{formatDateOnly(arrivedOn)}</span>
            </p>
            <ul className="mt-0.5 space-y-0.5 text-slate-700">
              {lines.map((a, n) => (
                <li key={n}>
                  {a.quantity} × {a.equipment} <span className="text-xs text-slate-500">{a.orderNo ? `${t('for')} ${a.orderNo}` : t('for stock')}</span>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

/** A warehouse: its shelves, which are counted here, what is held there for jobs, and what came and went. */
export default async function WarehousePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const values = { q: (one(sp.q) ?? '').trim(), kind: one(sp.kind) ?? '', brand: one(sp.brand) ?? '', only: one(sp.only) === '1' };
  let view: WarehouseView;
  try {
    view = await getWarehouse(ctx, id, { q: values.q, category: values.kind, brand: values.brand, inStock: values.only, page: Number(one(sp.page) ?? '1') || 1 });
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { warehouse, stock, spare, totals, held, counted } = view;
  const tab = one(sp.tab) === 'held' || one(sp.tab) === 'history' ? (one(sp.tab) as 'held' | 'history') : 'stock';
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
        description={warehouse.address || t('What is on the shelves here, what of it is held for jobs, and how it got there.')}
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
        <Stat label={t('Held for jobs')} value={totals.held.toLocaleString('en-AU')} hint={t('Leaves with the delivery, or when the installation is done.')} href={held.length > 0 ? withParams(path, { tab: 'held' }) : undefined} />
        <Stat label={t('Free')} value={totals.free.toLocaleString('en-AU')} tone={totals.free < 0 ? 'bad' : undefined} hint={t('Kept by itself for the jobs that wait for it.')} />
        <Stat label={t('Last count')} value={<LastCount movements={view.movements} />} hint={warehouse.isActive ? (counted ? t('The record follows every count.') : t('The first count is the opening stock.')) : t('This warehouse is switched off: nothing comes in here and nothing is taken from here.')} />
      </div>
      <Tabs
        current={tab}
        tabs={[
          { key: 'stock', label: warehouse.isActive ? t('Stock and count') : t('Stock'), href: path },
          { key: 'held', label: t('Held for jobs'), href: withParams(path, { tab: 'held' }), count: held.length },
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
              {warehouse.isActive && <p className="border-b border-slate-100 px-5 py-2.5 text-xs text-slate-500">{t('Count everything on the shelf, goods held for jobs included, and leave empty what you did not count. Enter goes on to the next one. What you typed stays while you search or turn the page.')}</p>}
              <CountForm
                warehouseId={warehouse.id}
                counting={warehouse.isActive}
                counted={counted}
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
      {tab === 'history' && <History view={view} />}
    </>
  );
}

/** When the shelves were counted last, in a few words. */
function LastCount({ movements }: { movements: WarehouseView['movements'] }) {
  const last = movements.find((m) => m.reason === 'COUNT');
  return last ? <span className="text-base whitespace-nowrap sm:text-lg">{fmtDate(last.at)}</span> : <span className="text-base text-slate-400 sm:text-lg">{t('Not yet')}</span>;
}

function NothingFound({ filtered }: { filtered: boolean }) {
  return filtered ? (
    <EmptyState title={t('No model matches your search')}>{t('Try fewer letters, or only the number of the model.')}</EmptyState>
  ) : (
    <EmptyState title={t('The catalogue is empty')}>{t('The approved panels, inverters and batteries come in by themselves. Other goods are added under “Equipment”.')}</EmptyState>
  );
}

/** What of the stock here is held for which job. */
function Held({ held }: { held: WarehouseView['held'] }) {
  return (
    <Card>
      <CardHeader title={t('Held for jobs')} description={t('What jobs being arranged take from stock here, and what came in here for them. It leaves when it is delivered, or when the installation is done.')} />
      {held.length === 0 ? (
        <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing is held here.')}</p>
      ) : (
        <Table head={[t('Goods'), t('Units'), t('Job'), t('Customer')]} widths={['46%', '10%', '20%', '24%']} minWidth="36rem">
          {held.map((h) => (
            <tr key={`${h.equipmentId}|${h.orderId}`}>
              <Td className="break-words text-slate-900">{h.equipment}</Td>
              <Td className="font-medium text-slate-900 tabular-nums">{h.quantity}</Td>
              <Td>
                <Link href={`/ops/orders/${h.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                  {h.orderNo}
                </Link>
              </Td>
              <Td className="text-slate-600">{h.customerName}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/** Counts and goods gone out, and beside them what came in. */
function History({ view: { movements, transfers, arrivals } }: { view: WarehouseView }) {
  const deliveries = deliveriesOf(arrivals);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card>
        <CardHeader title={t('Counts and goods gone out')} description={t('The latest hundred.')} />
        {movements.length === 0 ? (
          <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing yet.')}</p>
        ) : (
          <Table head={[t('When'), t('What'), t('Goods'), t('Change')]} widths={['24%', '27%', '37%', '12%']} minWidth="36rem">
            {movements.map((m) => (
              <tr key={m.id}>
                <Td className="whitespace-nowrap text-slate-600">
                  <time dateTime={m.at.toISOString()} title={fmtDateTime(m.at)}>
                    {fmtDate(m.at)}
                  </time>
                </Td>
                <Td className="break-words text-slate-700">
                  {t(m.label)}
                  {m.counted !== null && <span className="text-slate-500">{t(': {counted} on the shelf', { counted: m.counted })}</span>}
                  {m.note && <div className="text-xs text-slate-500">{t(m.note)}</div>}
                  {m.by && <div className="text-xs text-slate-400">{m.by}</div>}
                </Td>
                <Td className="break-words text-slate-900">
                  {m.equipment}
                  {m.orderId && (
                    <div className="text-xs text-slate-500">
                      {t('for')}{' '}
                      <Link href={`/ops/orders/${m.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                        {m.orderNo}
                      </Link>
                    </div>
                  )}
                </Td>
                <Td className="text-slate-700 tabular-nums">{signed(m.quantity)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <div className="space-y-4">
        {transfers.length > 0 && (
          <Card>
            <CardHeader title={t('Brought over')} description={t('From here to another place, and from elsewhere to here.')} />
            <TransferList rows={transfers} />
          </Card>
        )}
        <Card>
          <CardHeader title={t('What came in here')} description={t('From purchase orders, the latest fifty.')} />
          {arrivals.length === 0 ? (
            <CardBody className="text-sm text-slate-500">{t('Nothing has come in here yet.')}</CardBody>
          ) : (
            <>
              <Deliveries deliveries={deliveries.slice(0, DELIVERIES_SHOWN)} />
              {deliveries.length > DELIVERIES_SHOWN && (
                <details className="border-t border-slate-100">
                  <summary className="cursor-pointer px-5 py-2.5 text-xs font-medium text-brand-700">{t('{n} earlier', { n: deliveries.length - DELIVERIES_SHOWN })}</summary>
                  <Deliveries deliveries={deliveries.slice(DELIVERIES_SHOWN)} />
                </details>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
