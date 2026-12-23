import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, formatCents, listOpenNeeds, listPurchaseOrders, purchasingCounts, type PurchaseOrderRow } from '@bluven/core';
import { t } from '#i18n';
import { formatDateOnly } from '@/lib/fmt';
import { PaymentBadge } from '@/components/operations';
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';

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
  const done = tab === 'done' ? await listPurchaseOrders(ctx, 'DONE') : [];

  return (
    <>
      <PageHeader
        back={{ href: '/ops', label: t('Operations') }}
        title={t('Purchasing')}
        description={t('What the jobs still need ordered, and the orders placed with suppliers. A purchase order is entered once it has been placed; goods are marked here when they arrive. A job’s electrician and installation date can be booked once everything it needs is here.')}
        actions={
          <>
            <LinkButton href="/ops/purchasing/suppliers" variant="secondary" size="sm">
              {t('Suppliers')}
            </LinkButton>
            <LinkButton href="/ops/purchasing/equipment" variant="secondary" size="sm">
              {t('Equipment')}
            </LinkButton>
            <LinkButton href="/ops/purchasing/stock" variant="secondary" size="sm">
              {t('Stock')}
            </LinkButton>
            <LinkButton href="/ops/purchasing/new" variant="primary" size="sm">
              {t('Enter a purchase order')}
            </LinkButton>
          </>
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
            <EmptyState title={t('Nothing is waiting to be ordered')}>{t('Goods appear here when they are on the list of a job that is being arranged, and are neither taken from stock, nor supplied another way, nor on a purchase order.')}</EmptyState>
          ) : (
            // A plain form: the ticked lines travel in the address of the next page.
            <form action="/ops/purchasing/new" method="get">
              <Table head={['', t('Order'), t('Customer'), t('Goods'), t('To order')]}>
                {needs.map((n) => (
                  <tr key={n.needId} className={n.blocked ? 'bg-slate-50/60' : 'hover:bg-slate-50/60'}>
                    <Td className="w-8">
                      {!n.blocked && <input type="checkbox" name="need" value={n.needId} aria-label={`${n.orderNo}: ${n.missing} × ${n.equipment}`} className="size-4 rounded border-slate-300 accent-brand-600" />}
                    </Td>
                    <Td>
                      <Link href={`/ops/orders/${n.orderId}#equipment`} className="font-medium text-brand-700 hover:underline">
                        {n.orderNo}
                      </Link>
                    </Td>
                    <Td className="text-slate-700">{n.customerName}</Td>
                    <Td>
                      <div className={n.blocked ? 'text-slate-500' : 'text-slate-900'}>{n.equipment}</div>
                      {n.blocked && (
                        <div className="text-xs text-amber-700">{n.blocked === 'CHECK' ? t('Check the job’s list against the quote before ordering.') : t('Match it to the catalogue on the job before ordering.')}</div>
                      )}
                    </Td>
                    <Td className="tabular-nums text-slate-900">{n.missing}</Td>
                  </tr>
                ))}
              </Table>
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-4 py-3">
                <button type="submit" className={buttonClass('primary', 'sm')}>
                  {t('Enter a purchase order for the ticked lines')}
                </button>
                <span className="text-xs text-slate-500">{t('Tick the lines of one job for an order for one customer, or of several jobs for a batch.')}</span>
              </div>
            </form>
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
