import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NotFoundError, can, getWarehouse, type WarehouseView } from '@bluven/core';
import { rich, t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, CardBody, CardHeader, Checkbox, EmptyState, Input, Label, PageHeader, Table, Td } from '@/components/ui';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { recordStockCountAction, updateWarehouseAction } from '../../../actions';

export const generateMetadata = pageTitle('Warehouse');

/** A change of stock, with its sign. */
const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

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
  const { warehouse, items, movements, arrivals } = view;
  const held = items.filter((i) => i.heldBy.length > 0);
  const counted = movements.some((m) => m.reason === 'COUNT');

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing/stock', label: t('Stock') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {warehouse.name}
            {!warehouse.isActive && <Badge>{t('Switched off')}</Badge>}
          </span>
        }
        description={t('What is on the shelves here, what of it is held for jobs, and how it got there.')}
        actions={
          <Modal trigger={t('Rename or switch off')} title={t('Edit {name}', { name: warehouse.name })} size="sm">
            <ActionForm action={updateWarehouseAction.bind(null, warehouse.id)} keepValues className="space-y-4">
              <div>
                <Label htmlFor="warehouse-name">{t('Name')}</Label>
                <Input id="warehouse-name" name="name" defaultValue={warehouse.name} required maxLength={80} />
                <FieldError name="name" />
              </div>
              <Checkbox name="isActive" defaultChecked={warehouse.isActive} label={t('In use: goods come in here and jobs take from here. A warehouse can be switched off once nothing is on record on its shelves.')} />
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>{t('Save')}</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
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
                      </Td>
                      <Td className="tabular-nums text-slate-700">{i.onShelf}</Td>
                      <Td className="tabular-nums text-slate-700">{i.held}</Td>
                      <Td className={i.free < 0 ? 'tabular-nums font-medium text-red-700' : 'tabular-nums font-medium text-slate-900'}>{i.free}</Td>
                      {warehouse.isActive && (
                        <Td className="w-32">
                          <Input name={`count-${i.equipmentId}`} inputMode="numeric" aria-label={t('Counted: {equipment}', { equipment: i.equipment })} className="w-24" />
                          <FieldError name={`count-${i.equipmentId}`} />
                        </Td>
                      )}
                    </tr>
                  ))}
                </Table>
                {warehouse.isActive && (
                  <div className="space-y-3 border-t border-slate-100 px-5 py-3">
                    <FieldError name="counts" />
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
              <Table head={[t('When'), t('What'), t('Goods'), t('Change'), t('Job')]}>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <Td className="whitespace-nowrap text-slate-600">{fmtDateTime(m.at)}</Td>
                    <Td className="text-slate-700">
                      {t(m.label)}
                      {m.counted !== null && <span className="text-slate-500">{t(': {counted} on the shelf', { counted: m.counted })}</span>}
                      {m.note && <div className="text-xs text-slate-500">{t(m.note)}</div>}
                      {m.by && <div className="text-xs text-slate-400">{m.by}</div>}
                    </Td>
                    <Td className="text-slate-900">{m.equipment}</Td>
                    <Td className="tabular-nums text-slate-700">{signed(m.quantity)}</Td>
                    <Td>
                      {m.orderId ? (
                        <Link href={`/ops/orders/${m.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                          {m.orderNo}
                        </Link>
                      ) : (
                        <span className="text-slate-400">{t('Stock')}</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title={t('Held for jobs')} description={t('What jobs being arranged take from stock here, and what came in here for them. It leaves when it is sent to the site, or when the job is done.')} />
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
              <ul className="divide-y divide-slate-100">
                {arrivals.map((a, n) => (
                  <li key={n} className="px-5 py-2.5 text-sm">
                    <span className="text-slate-500">{formatDateOnly(a.arrivedOn)}: </span>
                    <span className="text-slate-900">
                      {a.quantity} × {a.equipment}
                    </span>
                    <span className="text-slate-500">{a.orderNo ? t(' for {orderNo}, ', { orderNo: a.orderNo }) : t(' for stock, ')}</span>
                    <Link href={`/ops/purchasing/${a.purchaseOrderId}`} className="font-medium text-brand-700 hover:underline">
                      {t('PO {poNumber}', { poNumber: a.poNumber })}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
