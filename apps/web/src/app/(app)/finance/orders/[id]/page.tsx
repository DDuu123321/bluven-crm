import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MapPin, UserRound } from 'lucide-react';
import { NotFoundError, can, formatAddress, formatCents, fullName, getJobCost, getOrderDeal, getOrderHeader, getOrderInvoices, getOrderStanding, isManager, listVariations, seesPricing, type AgreedPrice, type OrderHeader, type OrderInvoices } from '@bluven/core';
import { t } from '#i18n';
import { InvoiceReading } from '@/components/invoices';
import { JobCostCard } from '@/components/operations';
import { OrderPricing } from '@/components/order-pricing';
import { OrderNumberWindow, formerNumberFacts } from '@/components/order-number';
import { orderRelatedLinks } from '@/components/related';
import { MilestoneLine, StatusChip } from '@/components/status';
import { Card, CardBody, CardHeader, Dl, EmptyState, RecordHeader, Tabs } from '@/components/ui';
import { VariationsCard } from '@/components/variations';
import { formatDateOnly, inputDate } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { FinanceJobCost } from '../../job-cost';
import { FinanceInvoice } from './invoice';

export const generateMetadata = pageTitle('Invoice, cost and pricing');

const BACK = { invoice: { href: '/invoices', label: 'Invoices' }, cost: { href: '/costs', label: 'Costs' }, pricing: { href: '/pricing?tab=orders', label: 'Pricing' } };

/** One order as finance has it: its invoice, what it costs us, and what is left of its price. The managers can read it. */
export default async function FinanceOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'finance.deposits') && !isManager(user)) notFound();
  const { id } = await params;
  let header: OrderHeader;
  try {
    header = await getOrderHeader(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { order } = header;
  const [invoices, cost, { deposits }, standing, { changes, price }, related] = await Promise.all([getOrderInvoices(ctx, id), getJobCost(ctx, id), getOrderDeal(ctx, id), getOrderStanding(ctx, id), listVariations(ctx, id), orderRelatedLinks(ctx, id, 'FINANCE')]);
  const asked = one((await searchParams).tab);
  const tab = asked === 'cost' || (asked === 'pricing' && seesPricing(user)) ? asked : 'invoice';
  const base = `/finance/orders/${order.id}`;
  const closed = order.stage === 'COMPLETED';
  // The one that counts, otherwise the last one there was.
  const deposit = deposits.find((d) => d.status === 'CONFIRMED' || d.status === 'PENDING') ?? deposits[0];

  return (
    <>
      <RecordHeader
        back={{ href: BACK[tab].href, label: t(BACK[tab].label) }}
        title={fullName(order.customer)}
        code={order.orderNo}
        status={<StatusChip status={standing.status} />}
        facts={[
          ...(formatAddress(order.property) ? [{ icon: <MapPin />, label: t('Address'), text: formatAddress(order.property) }] : []),
          { icon: <UserRound />, label: t('Salesperson'), named: true, text: t('Salesperson: {name}', { name: order.owner?.name ?? t('unassigned') }) },
          ...formerNumberFacts(order.formerNos),
        ]}
        related={related}
        actions={can(user, 'finance.numbers') && <OrderNumberWindow orderId={order.id} orderNo={order.orderNo} customerName={fullName(order.customer)} />}
      />
      <Card className="mb-4 px-5 py-4">
        <MilestoneLine status={standing.status} milestones={standing.milestones} />
      </Card>
      <Tabs
        current={tab}
        tabs={[
          { key: 'invoice', label: t('Invoice'), href: base },
          { key: 'cost', label: t('Cost'), href: `${base}?tab=cost` },
          ...(seesPricing(user) ? [{ key: 'pricing', label: t('Pricing'), href: `${base}?tab=pricing` }] : []),
        ]}
      />
      {tab === 'pricing' ? (
        <OrderPricing ctx={ctx} orderId={order.id} />
      ) : !invoices || !cost ? (
        <Card>
          <EmptyState title={t('Nothing here yet')}>{t('An order has its invoice and its costs from the day operations accepts it.')}</EmptyState>
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {tab === 'cost' ? (
            can(user, 'finance.costs') ? <FinanceJobCost orderId={order.id} cost={cost} /> : <JobCostCard cost={cost} />
          ) : can(user, 'finance.invoices') ? (
            <FinanceInvoice o={{ orderId: order.id, active: order.sideState === 'NONE', closed, admin: can(user, 'admin.settings'), today: inputDate(new Date()) }} invoices={invoices} />
          ) : (
            <InvoiceReading invoices={invoices} closed={closed} />
          )}
          <div className="space-y-4">
            <Payments invoices={invoices} price={price} due={order.stage === 'INSTALLED' && order.sideState === 'NONE'} depositHref={deposit && can(user, 'finance.deposits') ? `/finance/deposits/${deposit.id}` : null} />
            {changes.length > 0 && <VariationsCard changes={changes} price={price} />}
          </div>
        </div>
      )}
    </>
  );
}

/** What the customer pays and has paid. */
function Payments({ invoices, price, due, depositHref }: { invoices: OrderInvoices; price: AgreedPrice; due: boolean; depositHref: string | null }) {
  const { deposit, final } = invoices;
  const paid = (p: { amountCents: number | null; receivedOn: Date | null }) => {
    const amount = p.amountCents !== null ? formatCents(p.amountCents) : t('Amount not recorded');
    return p.receivedOn ? t('{amount} on {date}', { amount, date: formatDateOnly(p.receivedOn) }) : amount;
  };
  return (
    <Card>
      <CardHeader title={t('What the customer pays')} />
      <CardBody>
        <Dl
          rows={[
            [t('Accepted proposal'), price.quoteCents !== null ? formatCents(price.quoteCents) : t('Not known')],
            ...(price.totalCents !== null && price.changesCents !== 0 ? ([[t('With the changes agreed since'), formatCents(price.totalCents)]] as [string, string][]) : []),
            [
              t('Deposit'),
              <span key="d">
                {deposit ? paid(deposit) : t('Not confirmed')}
                {depositHref && (
                  <Link href={depositHref} className="ml-2 text-brand-700 hover:underline">
                    {t('Proof and contract')}
                  </Link>
                )}
              </span>,
            ],
            [
              t('Final payment'),
              final ? (
                paid(final)
              ) : (
                <span key="f">
                  {t('Not yet')}
                  {due && depositHref && (
                    <Link href="/finance?tab=final" className="ml-2 text-brand-700 hover:underline">
                      {t('Balances due')}
                    </Link>
                  )}
                </span>
              ),
            ],
          ]}
        />
      </CardBody>
    </Card>
  );
}
