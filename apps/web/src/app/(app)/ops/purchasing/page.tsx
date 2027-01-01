import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, formatCents, listEquipment, listOpenNeeds, listPurchaseOrders, listWarehouses, purchasingCounts, warehouseFor, type OpenNeed, type PurchaseOrderRow, type WarehouseRow } from '@bluven/core';
import { rich, t } from '#i18n';
import { formatDateOnly } from '@/lib/fmt';
import { PaymentBadge } from '@/components/operations';
import { RecordCell } from '@/components/record-cells';
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { MatchLine } from '../catalogue';
import { BringOver } from '../transfers';

export const generateMetadata = pageTitle('Purchasing');

const TABS = ['needs', 'orders', 'done'] as const;
type Tab = (typeof TABS)[number];

function Orders({ rows, empty }: { rows: PurchaseOrderRow[]; empty: string }) {
  if (rows.length === 0) return <EmptyState title={empty} />;
  return (
    <Table head={[t('Purchase order'), t('Supplier'), t('Ordered'), t('For'), t('Goods'), t('Payment')]}>
      {rows.map((po) => (
        <tr key={po.id}>
          <RecordCell href={`/ops/purchasing/${po.id}`} name={po.poNumber} code={t('Quote {quoteNumber}', { quoteNumber: po.quoteNumber })} />
          <Td className="text-slate-700">{po.supplier}</Td>
          <Td className="text-slate-700">{formatDateOnly(po.orderedOn)}</Td>
          <Td className="max-w-56 text-slate-600">{[...po.jobs, ...(po.forStock ? [t('Stock')] : [])].join(', ') || <span className="text-slate-400">{t('No lines yet')}</span>}</Td>
          <Td>
            {po.units === 0 ? (
              <span className="text-slate-400">{t('Nothing on it')}</span>
            ) : po.unitsArrived === po.units ? (
              <Badge tone="green">{t('All here')}</Badge>
            ) : (
              <span className="tabular-nums text-slate-700">
                {t('{unitsArrived} of {units} here', { unitsArrived: po.unitsArrived, units: po.units })}
              </span>
            )}
            {po.units > 0 && po.unitsArrived < po.units && (po.expectedOn || po.shipTo) && (
              <div className="text-xs text-slate-500">{[po.expectedOn ? t('Expected {date}', { date: formatDateOnly(po.expectedOn) }) : '', po.shipTo === 'SITE' ? t('to the customer') : po.shipTo ? t('to {warehouse}', { warehouse: po.shipTo }) : ''].filter(Boolean).join(t(', '))}</div>
            )}
            {po.freightCents !== null && <div className="text-xs text-slate-500">{t('Freight {amount} ex GST', { amount: formatCents(po.freightCents) })}</div>}
          </Td>
          <Td>
            <PaymentBadge po={po} />
          </Td>
        </tr>
      ))}
    </Table>
  );
}

/**
 * What is free elsewhere of goods a job still needs. The CRM has kept for the job what it may take
 * by itself, so what is left is at a warehouse that serves other jobs: it can be brought over.
 */
function FreeElsewhere({ need: n, warehouses }: { need: OpenNeed; warehouses: WarehouseRow[] }) {
  if (n.blocked || !n.equipmentId || n.free.length === 0) return null;
  const own = warehouseFor(warehouses, n.state);
  const [first, ...rest] = [...n.free].sort((a, b) => Number(a.warehouseId === own?.id) - Number(b.warehouseId === own?.id) || Number(b.free >= n.missing) - Number(a.free >= n.missing));
  const count = Math.min(n.missing, first!.free);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
      <BringOver
        id={`bring-${n.needId}`}
        trigger={t('Bring {n} over from {warehouse}', { n: count, warehouse: first!.warehouse })}
        title={t('{equipment} from another warehouse', { equipment: n.equipment })}
        equipmentId={n.equipmentId}
        orderId={n.orderId}
        from={[first!, ...rest]}
        to={warehouses}
        toFirst={own && own.id !== first!.warehouseId ? own.id : 'SITE'}
        toCustomer
        quantity={count}
      />
      {t('Free: {places}', { places: n.free.map((f) => t('{free} at {warehouse}', { free: f.free, warehouse: f.warehouse })).join(t(', ')) })}
    </div>
  );
}

export default async function PurchasingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const sp = await searchParams;
  const requested = one(sp.tab) as Tab | undefined;
  const tab: Tab = requested && TABS.includes(requested) ? requested : 'needs';
  const [needs, open, counts] = await Promise.all([listOpenNeeds(ctx), listPurchaseOrders(ctx, 'OPEN'), purchasingCounts(ctx)]);
  const catalogue = tab === 'needs' && needs.some((n) => n.blocked === 'UNLINKED') ? await listEquipment(ctx.db) : [];
  const canTick = needs.some((n) => !n.blocked);
  const warehouses = tab === 'needs' && needs.some((n) => n.free.length > 0) ? await listWarehouses(ctx.db) : [];
  const done = tab === 'done' ? await listPurchaseOrders(ctx, 'DONE') : [];

  return (
    <>
      <PageHeader
        title={t('Purchasing')}
        description={t('What the jobs still need ordered, and the orders placed with suppliers. A purchase order is entered once it has been placed; goods are marked here when they arrive. A job’s electrician and installation date can be booked once everything it needs is here.')}
        actions={
          <LinkButton href="/ops/purchasing/new" variant="primary">
            {t('Enter a purchase order')}
          </LinkButton>
        }
      />
      <Tabs
        current={tab}
        tabs={[
          { key: 'needs', label: t('To order'), href: '/ops/purchasing', count: counts.jobsToOrder },
          { key: 'orders', label: t('Purchase orders'), href: '/ops/purchasing?tab=orders', count: open.length },
          { key: 'done', label: t('Finished'), href: '/ops/purchasing?tab=done' },
        ]}
      />

      {tab === 'needs' && (
        <Card>
          {needs.length === 0 ? (
            <EmptyState title={t('Nothing is waiting to be ordered')}>{t('Goods appear here when they are on the list of a job that is being arranged, and are neither covered by stock, nor supplied another way, nor on a purchase order.')}</EmptyState>
          ) : (
            <>
              <Table head={['', t('Order'), t('Goods'), t('To order')]}>
                {needs.map((n) => (
                  <tr key={n.needId} className={n.blocked ? 'bg-slate-50/60' : 'hover:bg-slate-50/60'}>
                    <Td className="w-8">
                      <input
                        type="checkbox"
                        form="lines-to-order"
                        name="need"
                        value={n.needId}
                        disabled={n.blocked !== null}
                        aria-label={`${n.orderNo}: ${n.missing} × ${n.equipment}`}
                        className="size-4 rounded border-slate-300 accent-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                    </Td>
                    <RecordCell href={`/ops/orders/${n.orderId}?tab=goods#equipment`} name={n.customerName} code={n.orderNo} />
                    <Td>
                      <div className={n.blocked ? 'text-slate-500' : 'text-slate-900'}>{n.equipment}</div>
                      <FreeElsewhere need={n} warehouses={warehouses} />
                      {n.blocked === 'CHECK' && (
                        <div className="text-xs text-amber-700">
                          {rich(t('To tick it, first <a>check the job’s list against the quote</a>.'), {
                            a: (text) => (
                              <Link href={`/ops/orders/${n.orderId}?tab=goods#equipment`} className="font-medium underline">
                                {text}
                              </Link>
                            ),
                          })}
                        </div>
                      )}
                      {n.blocked === 'UNLINKED' && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-amber-700">
                          <MatchLine orderId={n.orderId} lineId={n.needId} text={n.equipment} entries={catalogue.filter((e) => !n.onList.includes(e.id))} variant="secondary" />
                          {t('To tick it, first say which entry of the catalogue it is.')}
                        </div>
                      )}
                    </Td>
                    <Td className="tabular-nums text-slate-900">{n.missing}</Td>
                  </tr>
                ))}
              </Table>
              {/* A plain form: the ticked lines travel in the address of the next page. */}
              <form id="lines-to-order" action="/ops/purchasing/new" method="get" className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-3">
                <button type="submit" disabled={!canTick} className={buttonClass('primary', 'sm')}>
                  {t('Enter a purchase order for the ticked lines')}
                </button>
                <span className="text-xs text-slate-500">{t('Tick the lines of one job for an order for one customer, or of several jobs for a batch.')}</span>
              </form>
            </>
          )}
        </Card>
      )}

      {tab === 'orders' && (
        <Card>
          <Orders rows={open} empty={t('No purchase order is open')} />
        </Card>
      )}

      {tab === 'done' && (
        <Card>
          <Orders rows={done} empty={t('No purchase order is finished yet')} />
        </Card>
      )}
    </>
  );
}
