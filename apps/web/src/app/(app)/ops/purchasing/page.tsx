import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, formatCents, listEquipment, listOpenNeeds, listPurchaseOrders, listStock, purchasingCounts, stockToKeep, type PurchaseOrderRow } from '@bluven/core';
import { rich, t } from '#i18n';
import { formatDateOnly } from '@/lib/fmt';
import { ActionButton } from '@/components/client';
import { PaymentBadge } from '@/components/operations';
import { Alert, Badge, Card, EmptyState, LinkButton, PageHeader, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { keepFreeStockAction } from '../actions';
import { MatchLine } from '../catalogue';

export const generateMetadata = pageTitle('Purchasing');

const TABS = ['needs', 'orders', 'done'] as const;
type Tab = (typeof TABS)[number];

function Orders({ rows, empty }: { rows: PurchaseOrderRow[]; empty: string }) {
  if (rows.length === 0) return <EmptyState title={empty} />;
  return (
    <Table head={[t('Purchase order'), t('Supplier'), t('Ordered'), t('For'), t('Goods'), t('Payment'), '']}>
      {rows.map((po) => (
        <tr key={po.id} className="hover:bg-slate-50/60">
          <Td>
            <div className="font-medium text-slate-900">{po.poNumber}</div>
            <div className="text-xs text-slate-500">{t('Quote {quoteNumber}', { quoteNumber: po.quoteNumber })}</div>
          </Td>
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
            {po.units > 0 && po.unitsArrived < po.units && po.expectedOn && <div className="text-xs text-slate-500">{t('Expected {date}', { date: formatDateOnly(po.expectedOn) })}</div>}
            {po.freightCents !== null && <div className="text-xs text-slate-500">{t('Freight {amount} ex GST', { amount: formatCents(po.freightCents) })}</div>}
          </Td>
          <Td>
            <PaymentBadge po={po} />
          </Td>
          <Td className="text-right">
            <LinkButton href={`/ops/purchasing/${po.id}`} size="sm">
              {t('Open')}
            </LinkButton>
          </Td>
        </tr>
      ))}
    </Table>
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
  // What is on the shelves of the goods that wait: nobody should order what is already there. The CRM keeps free stock
  // for the jobs by itself, so what still shows here is what it leaves to a person: stock at a warehouse that serves
  // another state than the job's, or at a second warehouse.
  const onShelf = new Map<string, string[]>();
  if (tab === 'needs' && needs.some((n) => n.equipmentId)) {
    for (const w of await listStock(ctx)) {
      if (!w.warehouse.isActive) continue;
      const place = w.warehouse.state ? t('{warehouse} (serves {state})', { warehouse: w.warehouse.name, state: w.warehouse.state }) : w.warehouse.name;
      for (const item of w.items) if (item.free > 0) onShelf.set(item.equipmentId, [...(onShelf.get(item.equipmentId) ?? []), t('{free} at {warehouse}', { free: item.free, warehouse: place })]);
    }
  }
  // Free stock that jobs wait for and the CRM would keep for them: there after a step that did not get that far, and
  // for stock and jobs from before it kept stock by itself.
  const toKeep = tab === 'needs' && needs.length > 0 ? await stockToKeep(ctx.db) : { jobs: 0, units: 0 };
  const done = tab === 'done' ? await listPurchaseOrders(ctx, 'DONE') : [];

  return (
    <>
      <PageHeader
        title={t('Purchasing')}
        description={t('What the jobs still need ordered, and the orders placed with suppliers. A purchase order is entered once it has been placed; goods are marked here when they arrive. A job’s electrician and installation date can be booked once everything it needs is here.')}
        actions={
          <LinkButton href="/ops/purchasing/new" variant="primary" size="sm">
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

      {tab === 'needs' && toKeep.units > 0 && (
        <div className="mb-4">
          <Alert tone="green" title={t('Stock is free for jobs that wait')}>
            <p>{t('{units} of what is listed below are free in stock and not kept for a job yet. Keep them, and only what stock does not cover is left to order.', { units: toKeep.units })}</p>
            <div className="mt-2">
              <ActionButton action={keepFreeStockAction} variant="primary" size="sm" saysOnPage>
                {t('Keep free stock for the jobs that wait')}
              </ActionButton>
            </div>
          </Alert>
        </div>
      )}

      {tab === 'needs' && (
        <Card>
          {needs.length === 0 ? (
            <EmptyState title={t('Nothing is waiting to be ordered')}>{t('Goods appear here when they are on the list of a job that is being arranged, and are neither covered by stock, nor supplied another way, nor on a purchase order.')}</EmptyState>
          ) : (
            <>
              <Table head={['', t('Order'), t('Customer'), t('Goods'), t('To order')]}>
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
                    <Td>
                      <Link href={`/ops/orders/${n.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                        {n.orderNo}
                      </Link>
                    </Td>
                    <Td className="text-slate-700">{n.customerName}</Td>
                    <Td>
                      <div className={n.blocked ? 'text-slate-500' : 'text-slate-900'}>{n.equipment}</div>
                      {n.equipmentId && onShelf.has(n.equipmentId) && (
                        <div className="text-xs font-medium text-emerald-700">
                          {t('Free in stock: {places}', { places: onShelf.get(n.equipmentId)!.join(t(', ')) })}{' '}
                          <Link href={`/ops/orders/${n.orderId}?tab=goods#equipment`} className="underline">
                            {t('Take them on the job’s page')}
                          </Link>
                        </div>
                      )}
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
