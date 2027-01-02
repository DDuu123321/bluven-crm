import { notFound } from 'next/navigation';
import { MapPin, Phone, Send, Sun, UserRound } from 'lucide-react';
import { can, customerPageState, formatKw, formatKwh, getOrderStanding, getOrderTimeline, isManager, isWithOperations, orderNews, type Ctx } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { NewsAlert } from '@/components/customer-news';
import { OpenStory } from '@/components/open-story';
import { formerNumberFacts } from '@/components/order-number';
import { CustomerPageWindow } from '@/components/outside-pages';
import { orderRelatedLinks } from '@/components/related';
import { MilestoneLine, StatusChip } from '@/components/status';
import { Timeline } from '@/components/timeline';
import { Alert, Card, CardHeader, RecordHeader, Tabs } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { restoreCancelledAction } from '../../../orders/[id]/actions';
import { undoReturnAction } from '../../actions';
import { CustomerTab } from './customer';
import { Decisions } from './decisions';
import { DocumentsTab } from './documents';
import { EmailTab } from './email';
import { FormalitiesTab } from './formalities';
import { CostTab, GoodsTab } from './goods';
import { InvoiceTab } from './invoice';
import { OldLinks } from './old-links';
import { loadOpsOrder } from './order';
import { OverviewTab } from './overview';

export const generateMetadata = pageTitle('Order with operations');

const TABS = ['overview', 'goods', 'formalities', 'cost', 'invoice', 'documents', 'email', 'customer', 'history'] as const;
type Tab = (typeof TABS)[number];

export default async function OpsOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const { id } = await params;
  const o = await loadOpsOrder(ctx, user, id);
  const { order, latest, packages, snap, view, invoices, active, pending, deciding, arranging, installed } = o;

  const requested = one((await searchParams).tab) as Tab | undefined;
  const tab: Tab = requested && TABS.includes(requested) && ((requested !== 'goods' && requested !== 'formalities' && requested !== 'cost') || view) && (requested !== 'invoice' || invoices) ? requested : 'overview';
  const base = `/ops/orders/${order.id}`;
  const earlierReturns = packages.filter((p) => p.decision === 'RETURNED' && p.id !== latest.id);
  const labelFor = new Map(snap.checklist.map((i) => [i.key, i.label]));
  // What the customer sent that this person was told about and has not looked at. Being here is looking at it.
  const [newsOf, standing, related, customerPage] = await Promise.all([orderNews(ctx, [order.id]), getOrderStanding(ctx, order.id), orderRelatedLinks(ctx, order.id, 'OPS'), customerPageState(ctx.db, order.id)]);
  const news = newsOf.get(order.id);
  // What was sold, in a few words: the size of the system and of its battery.
  const sold = snap.quote ? [formatKw(snap.quote.dcWatts), snap.quote.storageWh ? t('{power} battery', { power: formatKwh(snap.quote.storageWh) }) : ''].filter(Boolean).join(' + ') : '';

  return (
    <>
      <RecordHeader
        back={{ href: arranging ? '/ops?tab=jobs' : installed ? '/ops?tab=installed' : order.stage === 'COMPLETED' ? '/ops?tab=closed' : '/ops', label: t('Operations') }}
        title={snap.customer.name}
        code={order.orderNo}
        status={<StatusChip status={standing.status} />}
        facts={[
          { icon: <MapPin />, label: t('Address'), text: snap.property.address },
          ...(snap.customer.phones.length > 0 ? [{ icon: <Phone />, label: t('Phone'), text: snap.customer.phones.join(t(', ')) }] : []),
          { icon: <UserRound />, label: t('Salesperson'), named: true, text: t('Salesperson: {name}', { name: snap.owner?.name ?? t('unassigned') }) },
          ...(sold ? [{ icon: <Sun />, label: t('System|solar'), text: sold }] : []),
          ...(pending ? [{ icon: <Send />, label: t('Submission'), named: true, text: t('Submission {version}, pushed {date}', { version: latest.version, date: fmtDateTime(latest.pushedAt) }) }] : []),
          ...formerNumberFacts(order.formerNos),
        ]}
        related={related}
        actions={
          <>
            {view && order.sideState !== 'CANCELLED' && <CustomerPageWindow orderId={order.id} firstName={order.customer.firstName} state={customerPage} />}
            <Decisions o={o} />
          </>
        }
      />

      <div className="mb-4 space-y-2">
        {/* The same line the salesperson reads on their page of the order: how far it is, and whose move it is. */}
        <Card className="px-5 py-4">
          <MilestoneLine status={standing.status} milestones={standing.milestones} />
        </Card>
        <NewsAlert news={news} mailHref={tab === 'email' ? undefined : `${base}?tab=email#mail`} />
        {order.sideState === 'CANCELLED' && (
          <Alert tone="red" title={t('This order was cancelled')}>
            <p className="whitespace-pre-wrap">{order.cancelNote}</p>
            {/* Whoever could cancel it can take that back: operations once the order was theirs, a manager always. */}
            {(isWithOperations(order.stage) || isManager(user)) &&
              (order.refundStatus === 'REFUNDED' ? (
                <p className="mt-1">{t('The deposit is marked as refunded, so the order stays cancelled. If it was not paid back, finance sets that right first.')}</p>
              ) : (
                <div className="mt-2">
                  <ActionButton
                    size="sm"
                    saysOnPage
                    action={restoreCancelledAction.bind(null, order.id)}
                    confirm={t('Take the cancellation of {orderNo} back? The order stands where it stood, and its goods come back to it as far as they are still there.', { orderNo: order.orderNo })}
                  >
                    {t('Take the cancellation back')}
                  </ActionButton>
                </div>
              ))}
          </Alert>
        )}
        {latest.decision === 'WITHDRAWN' && active && <Alert tone="amber">{t('Sales took this order back before a decision was made on it. It will reappear under “To accept” once sales pushes it again.')}</Alert>}
        {latest.decision === 'ACCEPTED' && active && order.stage === 'COMPLETED' && (
          <Alert tone="green">
            {latest.decidedBy ? t('Accepted {date} by {name}. The final payment has arrived and the job was closed {date2}.', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name, date2: fmtDateTime(order.completedAt) }) : t('Accepted {date}. The final payment has arrived and the job was closed {date2}.', { date: fmtDateTime(latest.decidedAt), date2: fmtDateTime(order.completedAt) })}
          </Alert>
        )}
        {latest.decision === 'RETURNED' && (
          <Alert tone="amber" title={latest.acceptedAt ? latest.decidedBy ? t('Returned to sales {date} by {name}', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : t('Returned to sales {date}', { date: fmtDateTime(latest.decidedAt) }) : latest.decidedBy ? t('Refused {date} by {name}', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : t('Refused {date}', { date: fmtDateTime(latest.decidedAt) })}>
            <p className="whitespace-pre-wrap">{latest.returnReason}</p>
            <p className="mt-1">{t('It will reappear under “To accept” once sales pushes it again.')}</p>
            {active && order.stage === 'RETURNED' && (
              <div className="mt-2">
                <ActionButton
                  size="sm"
                  saysOnPage
                  action={undoReturnAction.bind(null, order.id)}
                  confirm={
                    latest.acceptedAt
                      ? t('Take the return of {orderNo} back? The job is yours again as it was, and the salesperson is told that there is nothing to sort out.', { orderNo: order.orderNo })
                      : t('Take the refusal of {orderNo} back? The order waits for your decision again, and the salesperson is told that there is nothing to sort out.', { orderNo: order.orderNo })
                  }
                >
                  {latest.acceptedAt ? t('Take the return back') : t('Take the refusal back')}
                </ActionButton>
              </div>
            )}
          </Alert>
        )}
        {deciding && earlierReturns.length > 0 && (
          <Alert tone="blue" title={earlierReturns.length === 1 ? t('Back with sales {n} time before', { n: earlierReturns.length }) : t('Back with sales {n} times before', { n: earlierReturns.length })}>
            <ul className="mt-1 space-y-1">
              {earlierReturns.map((p) => (
                <li key={p.id}>
                  <span className="font-medium">
                    {p.acceptedAt ? t('Submission {version}, returned after it was accepted:', { version: p.version }) : t('Submission {version}, refused:', { version: p.version })}
                  </span>{' '}
                  <span className="whitespace-pre-wrap">{p.returnReason}</span>
                  {p.returnMissing.length > 0 && <span className="text-slate-600"> {t('({items})', { items: p.returnMissing.map((k) => t(labelFor.get(k) ?? k)).join(t(', ')) })}</span>}
                </li>
              ))}
            </ul>
          </Alert>
        )}
      </div>

      <Tabs
        current={tab}
        tabs={[
          { key: 'overview', label: t('Overview'), href: base, count: active ? view?.todo.filter((i) => i.state !== 'WAITING').length : undefined },
          ...(view
            ? [
                { key: 'goods', label: t('Goods|job'), href: `${base}?tab=goods` },
                { key: 'formalities', label: t('Formalities'), href: `${base}?tab=formalities` },
                { key: 'cost', label: t('Cost|job'), href: `${base}?tab=cost` },
              ]
            : []),
          ...(invoices ? [{ key: 'invoice', label: t('Invoice'), href: `${base}?tab=invoice` }] : []),
          { key: 'documents', label: t('Documents'), href: `${base}?tab=documents` },
          { key: 'email', label: t('Email|letters'), href: `${base}?tab=email`, fresh: news?.mail, freshTitle: t('Unread e-mail from the customer') },
          { key: 'customer', label: t('Customer & sale'), href: `${base}?tab=customer` },
          { key: 'history', label: t('Timeline'), href: `${base}?tab=history` },
        ]}
      />

      {tab === 'overview' && (
        <>
          <OldLinks />
          <OverviewTab o={o} base={base} />
        </>
      )}
      {tab === 'goods' && view && <GoodsTab o={o} view={view} />}
      {tab === 'formalities' && view && <FormalitiesTab o={o} view={view} base={base} />}
      {tab === 'cost' && view && <CostTab o={o} />}
      {tab === 'invoice' && invoices && <InvoiceTab o={o} invoices={invoices} />}
      {tab === 'documents' && <DocumentsTab o={o} base={base} />}
      {tab === 'email' && <EmailTab o={o} />}
      {tab === 'customer' && <CustomerTab o={o} />}
      {tab === 'history' && <HistoryTab ctx={ctx} orderId={order.id} />}
    </>
  );
}

async function HistoryTab({ ctx, orderId }: { ctx: Ctx; orderId: string }) {
  return (
    <Card>
      <CardHeader title={t('Timeline')} description={t('The full history of the sale, for context.')} actions={<OpenStory />} />
      <Timeline entries={await getOrderTimeline(ctx, orderId)} show={15} />
    </Card>
  );
}
