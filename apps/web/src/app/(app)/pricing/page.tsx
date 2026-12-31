import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JOB_KIND_LABEL, formatDollars, formatPercent, getConfig, getPricingStandard, isManager, listOrderPricing, listPricedEquipment, localDateString, orderStatuses, seesPricing, standardGaps, startPricing, type Ctx, type OrderPricingRow, type OrderStatus } from '@bluven/core';
import { t } from '#i18n';
import { StandardGaps } from '@/components/order-pricing';
import { PricingCalculator } from '@/components/pricing';
import { StandardFigures } from '@/components/pricing-standard';
import { StandingBadge } from '@/components/status';
import { Badge, Card, EmptyState, Input, PageHeader, Pagination, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { fmtDate } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { updateStandardAction } from './actions';

export const generateMetadata = pageTitle('Pricing');

const TABS = [
  { key: 'calculator', label: 'Calculator', href: '/pricing' },
  { key: 'orders', label: 'Every order', href: '/pricing?tab=orders' },
  { key: 'standard', label: 'Standard figures', href: '/pricing?tab=standard' },
];

/** What a job is sold for and what is left of it: worked out freely, for every order, and the figures it all begins with. */
export default async function PricingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!seesPricing(user)) notFound();
  const sp = await searchParams;
  const tab = TABS.find((x) => x.key === one(sp.tab))?.key ?? 'calculator';
  const standard = await getPricingStandard(ctx);

  return (
    <>
      <PageHeader title={t('Pricing')} description={t('Type in the system and its costs, and see the price, what is left of it and the lowest price that still pays. Only the managers and finance see this.')} />
      <Tabs current={tab} tabs={TABS.map((x) => ({ ...x, label: t(x.label) }))} />
      {tab === 'standard' ? (
        <StandardFigures standard={standard} save={updateStandardAction} />
      ) : (
        <div className="space-y-4">
          <StandardGaps missing={standardGaps(standard).length > 0} />
          {tab === 'orders' ? (
            <EveryOrder ctx={ctx} result={await listOrderPricing(ctx, { q: one(sp.q), page: Number(one(sp.page) ?? '1') || 1 })} q={one(sp.q) ?? ''} orderHref={(id) => `${isManager(user) ? '/orders' : '/finance/orders'}/${id}?tab=pricing`} />
          ) : (
            <PricingCalculator start={startPricing(standard, localDateString(new Date(), getConfig().timeZone), null)} standard={standard} catalogue={await listPricedEquipment(ctx)} />
          )}
        </div>
      )}
    </>
  );
}

async function EveryOrder({ ctx, result, q, orderHref }: { ctx: Ctx; result: Awaited<ReturnType<typeof listOrderPricing>>; q: string; orderHref: (id: string) => string }) {
  // How far each order is, in the words everybody reads for it.
  const statuses = await orderStatuses(ctx.db, result.rows.map((row) => row.orderId), new Date());
  return (
    <>
      <Form action="/pricing" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="tab" value="orders" />
        <div className="w-full max-w-md">
          <label htmlFor="q" className="mb-1 block text-xs font-medium text-slate-600">
            {t('Search')}
          </label>
          <Input id="q" name="q" type="search" defaultValue={q} placeholder={t('Name, phone, email, address or order number')} />
        </div>
        <button type="submit" className={buttonClass('secondary')}>
          {t('Search')}
        </button>
        {q && (
          <Link href="/pricing?tab=orders" className="pb-2 text-xs text-slate-500 hover:text-slate-800">
            {t('Show all')}
          </Link>
        )}
      </Form>
      <Card>
        {result.rows.length === 0 ? (
          <EmptyState title={q ? t('Nothing found') : t('No order with a price yet')}>{q ? undefined : t('An order appears here as soon as it has a proposal with a price.')}</EmptyState>
        ) : (
          <Table head={[t('Order'), t('Customer'), t('Job|pricing'), t('Price for the customer'), t('Gross profit, ex GST'), t('Contribution'), t('Lowest advised price'), t('Worked out from')]}>
            {result.rows.map((row) => (
              <OrderRow key={row.orderId} row={row} status={statuses.get(row.orderId)} href={orderHref(row.orderId)} />
            ))}
          </Table>
        )}
        {result.rows.length > 0 && <Pagination page={result.page} pageCount={result.pageCount} total={result.total} hrefFor={(page) => withParams('/pricing', { tab: 'orders', q, page: String(page) })} />}
      </Card>
    </>
  );
}

function OrderRow({ row, status, href }: { row: OrderPricingRow; status: OrderStatus | undefined; href: string }) {
  const r = row.outcome.ok ? row.outcome.result : null;
  const size = [row.inputs.pvWatts ? `${row.inputs.pvWatts / 1000} kW` : '', row.inputs.batteryKwh ? `${row.inputs.batteryKwh} kWh` : ''].filter(Boolean).join(' + ');
  const below = !!r?.warnings.includes('BELOW_FLOOR');
  const amount = (value: number | undefined, className?: string) => (value === undefined ? <span className="text-slate-300">—</span> : <span className={className}>{formatDollars(value)}</span>);
  return (
    <tr>
      <Td>
        <Link href={href} className="font-medium text-brand-700 hover:underline">
          {row.orderNo}
        </Link>
        <div className="mt-1">
          <StandingBadge status={status} stage={row.stage} sideState={row.sideState} />
        </div>
      </Td>
      <Td className="max-w-52 whitespace-normal text-slate-900">{row.customerName}</Td>
      <Td className="max-w-48">
        <div className="whitespace-normal text-slate-900">{t(JOB_KIND_LABEL[row.inputs.kind])}</div>
        <div className="text-xs text-slate-500">{size || t('Size not known')}</div>
      </Td>
      <Td className="font-semibold tabular-nums text-slate-900">{amount(r?.price ?? row.inputs.totalPrice ?? undefined)}</Td>
      <Td className="tabular-nums">
        {amount(r?.grossProfit, r && r.grossProfit < 0 ? 'text-red-700' : 'text-slate-700')}
        {r && <div className="text-xs text-slate-500">{formatPercent(r.grossMargin)}</div>}
      </Td>
      <Td className="tabular-nums">
        {amount(r?.contribution, r && r.contribution < 0 ? 'text-red-700' : 'text-slate-700')}
        {r && <div className="text-xs text-slate-500">{formatPercent(r.contributionMargin)}</div>}
      </Td>
      <Td className="tabular-nums">
        {amount(r?.floor, below ? 'text-amber-700' : 'text-slate-700')}
        {below && <div className="text-xs text-amber-700">{t('The price is below it')}</div>}
      </Td>
      <Td className="max-w-52">
        {row.savedAt ? <Badge tone="green">{t('Saved {date}', { date: fmtDate(row.savedAt) })}</Badge> : <Badge>{t('Standard figures')}</Badge>}
        {!r && <div className="mt-1 text-xs whitespace-normal text-amber-700">{t('Figures are missing')}</div>}
        {row.batteryPriceInDoubt && <div className="mt-1 text-xs whitespace-normal text-amber-700">{t('The battery is not of the usual size, so its price is in doubt')}</div>}
      </Td>
    </tr>
  );
}
