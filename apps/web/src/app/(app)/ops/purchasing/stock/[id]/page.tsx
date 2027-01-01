import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NotFoundError, can, dateOnlyString, getWarehouse, listWarehouses, type WarehouseView } from '@bluven/core';
import { rich, t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton, WhenFieldError } from '@/components/client';
import { Badge, Card, CardBody, CardHeader, Checkbox, EmptyState, Input, Label, PageHeader, Table, Td } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { recordStockCountAction, updateWarehouseAction } from '../../../actions';
import { BringOver } from '../../../transfers';
import { TransferList } from '../on-the-way';
import { ServesField, servesWords } from '../serves';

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

export default async function WarehousePage({ params }: { params: Promise<{ id: string }> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const { id } = await params;
  let view: WarehouseView;
  try {
    view = await getWarehouse(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { warehouse, items, movements, transfers, arrivals } = view;
  const held = items.filter((i) => i.heldBy.length > 0);
  const counted = movements.some((m) => m.reason === 'COUNT');
  const deliveries = deliveriesOf(arrivals);
  // What can be brought over to another warehouse: what is free here, for stock there.
  const spare = warehouse.isActive ? items.filter((i) => i.isActive && i.free > 0) : [];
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
        description={t('What is on the shelves here, what of it is held for jobs, and how it got there.')}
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
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader
              title={warehouse.isActive ? t('Count the shelves') : t('On the shelves')}
              description={
                warehouse.isActive
                  ? (counted ? t('Count everything on the shelf, goods held for jobs included. Leave an item empty if you did not count it. Where the count differs from the record, the record is put right in free stock.') : t('Count everything on the shelf, goods held for jobs included. Leave an item empty if you did not count it. Where the count differs from the record, the record is put right in free stock. This first count is the opening stock.'))
                  : t('This warehouse is switched off: nothing comes in here and nothing is taken from here.')
              }
            />
            {items.length === 0 ? (
              <EmptyState title={t('The catalogue is empty')}>
                {rich(t('<a>Add what you order and keep in stock</a> first.'), {
              a: (text) => (
                <Link href="/ops/purchasing/equipment" className="font-medium text-brand-700 hover:underline">
                  {text}
                </Link>
              ),
            })}
              </EmptyState>
            ) : (
              <ActionForm action={recordStockCountAction.bind(null, warehouse.id)} className="space-y-0">
                <Table head={warehouse.isActive ? [t('Goods'), t('On record'), t('Held for jobs'), t('Free'), t('Counted')] : [t('Goods'), t('On record'), t('Held for jobs'), t('Free')]}>
                  {items.map((i) => (
                    <tr key={i.equipmentId}>
                      <Td className={i.isActive ? 'text-slate-900' : 'text-slate-500'}>
                        {i.equipment}
                        {!i.isActive && <span className="text-xs">{t('(switched off)')}</span>}
                        {/* Under the name, where there is room for a sentence: the column of the count is narrow. Held to a
                            width, as the table is as wide as its cells ask: a sentence on one line would push the count out of sight. */}
                        {warehouse.isActive && (
                          <div className="max-w-52">
                            <FieldError name={`count-${i.equipmentId}`} />
                          </div>
                        )}
                      </Td>
                      <Td className="tabular-nums text-slate-700">{i.onShelf}</Td>
                      <Td className="tabular-nums text-slate-700">{i.held}</Td>
                      <Td className={i.free < 0 ? 'tabular-nums font-medium text-red-700' : 'tabular-nums font-medium text-slate-900'}>{i.free}</Td>
                      {warehouse.isActive && (
                        <Td className="w-32">
                          <Input name={`count-${i.equipmentId}`} inputMode="numeric" aria-label={t('Counted: {equipment}', { equipment: i.equipment })} className="w-24" />
                        </Td>
                      )}
                    </tr>
                  ))}
                </Table>
                {warehouse.isActive && (
                  <div className="space-y-3 border-t border-slate-100 px-5 py-3">
                    <FieldError name="counts" />
                    {/* Offered when a count is below what is held for jobs: the CRM cannot know whether the goods are on a site. */}
                    <WhenFieldError name="takeBackKept">
                      <div className="rounded-lg bg-amber-50 px-3.5 py-3 ring-1 ring-inset ring-amber-600/25">
                        <Checkbox name="takeBackKept" label={t('None of them went to a customer: they are not there. Take the difference back from what the CRM kept for jobs, the job accepted last first. Those jobs are told, and what they miss is to order again.')} />
                        <FieldError name="takeBackKept" />
                      </div>
                    </WhenFieldError>
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="min-w-64 flex-1">
                        <Label htmlFor="count-note" optional>
                          {t('Note')}
                        </Label>
                        <Input id="count-note" name="note" maxLength={500} placeholder={counted ? t('For example: end of month count') : t('Opening stock')} />
                        <FieldError name="note" />
                      </div>
                      <SubmitButton pendingLabel={t('Saving…')}>{t('Save the count')}</SubmitButton>
                    </div>
                    <FormMessage />
                  </div>
                )}
              </ActionForm>
            )}
          </Card>
          <Card>
            <CardHeader title={t('Counts and goods gone out')} description={t('The latest hundred.')} />
            {movements.length === 0 ? (
              <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing yet.')}</p>
            ) : (
              <Table head={[t('When'), t('What'), t('Goods'), t('Change')]}>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <Td className="whitespace-nowrap text-slate-600">
                      <time dateTime={m.at.toISOString()} title={fmtDateTime(m.at)}>
                        {fmtDate(m.at)}
                      </time>
                    </Td>
                    <Td className="text-slate-700">
                      {t(m.label)}
                      {m.counted !== null && <span className="text-slate-500">{t(': {counted} on the shelf', { counted: m.counted })}</span>}
                      {m.note && <div className="text-xs text-slate-500">{t(m.note)}</div>}
                      {m.by && <div className="text-xs text-slate-400">{m.by}</div>}
                    </Td>
                    <Td className="text-slate-900">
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
                    <Td className="tabular-nums text-slate-700">{signed(m.quantity)}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          {transfers.length > 0 && (
            <Card>
              <CardHeader title={t('Brought over')} description={t('From here to another place, and from elsewhere to here.')} />
              <TransferList rows={transfers} />
            </Card>
          )}
          <Card>
            <CardHeader title={t('Held for jobs')} description={t('What jobs being arranged take from stock here, and what came in here for them. It leaves when it is delivered, or when the installation is done.')} />
            {held.length === 0 ? (
              <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing is held here.')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {held.flatMap((i) =>
                  i.heldBy.map((h) => (
                    <li key={`${i.equipmentId}|${h.orderId}`} className="px-5 py-2.5 text-sm">
                      <span className="text-slate-900">
                        {h.quantity} × {i.equipment}
                      </span>{' '}
                      <span className="text-slate-500">{t('for')}</span>{' '}
                      <Link href={`/ops/orders/${h.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                        {h.orderNo}
                      </Link>
                      <span className="text-slate-500">, {h.customerName}</span>
                    </li>
                  )),
                )}
              </ul>
            )}
          </Card>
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
    </>
  );
}
