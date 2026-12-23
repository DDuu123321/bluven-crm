import { notFound } from 'next/navigation';
import { NotFoundError, can, getOperationsSettings, getOperationsView, getOrderHandoff, getOrderHeader, getOrderInvoices, getOrderTimeline, opsFolderBlockReason, type Ctx, type HandoffSnapshot, type OrderHeader } from '@bluven/core';
import { t } from '#i18n';
import { Timeline } from '@/components/timeline';
import { Alert, Card, CardHeader, PageHeader, StageBadge, Tabs } from '@/components/ui';
import { fmtDateTime, inputDate } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { CustomerTab } from './customer';
import { Decisions } from './decisions';
import { DocumentsTab } from './documents';
import { EmailTab } from './email';
import { GoodsTab } from './goods';
import { InvoiceTab } from './invoice';
import { OldLinks } from './old-links';
import type { OpsOrder } from './order';
import { OverviewTab } from './overview';

export const generateMetadata = pageTitle('Order with operations');

const TABS = ['overview', 'goods', 'invoice', 'documents', 'email', 'customer', 'history'] as const;
type Tab = (typeof TABS)[number];

export default async function OpsOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const { id } = await params;
  let header: OrderHeader;
  try {
    header = await getOrderHeader(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { order } = header;
  const [{ packages }, view, settings, invoices] = await Promise.all([getOrderHandoff(ctx, id), getOperationsView(ctx, id), getOperationsSettings(ctx.db), getOrderInvoices(ctx, id)]);
  const latest = packages.find((p) => p.decision !== 'WITHDRAWN') ?? packages[0];
  if (!latest) notFound();
  const snap = latest.snapshot as unknown as HandoffSnapshot;
  const active = order.sideState === 'NONE';
  const pending = latest.decision === 'PENDING' && active;
  // After acceptance: being arranged, then installed and waiting for the balance, then closed.
  const arranging = active && order.stage === 'IN_PROGRESS';
  const installed = active && order.stage === 'INSTALLED';
  const deciding = pending || !view;
  const o: OpsOrder = { ctx, user, header, order, latest, snap, view, settings, invoices, active, pending, deciding, arranging, installed, canAddFiles: opsFolderBlockReason(order) === null, today: inputDate(new Date()) };

  const requested = one((await searchParams).tab) as Tab | undefined;
  const tab: Tab = requested && TABS.includes(requested) && (requested !== 'goods' || view) && (requested !== 'invoice' || invoices) ? requested : 'overview';
  const base = `/ops/orders/${order.id}`;
  const earlierReturns = packages.filter((p) => p.decision === 'RETURNED' && p.id !== latest.id);
  const labelFor = new Map(snap.checklist.map((i) => [i.key, i.label]));

  return (
    <>
      <PageHeader
        back={{ href: arranging ? '/ops?tab=jobs' : installed ? '/ops?tab=installed' : order.stage === 'COMPLETED' ? '/ops?tab=closed' : '/ops', label: t('Operations') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {snap.customer.name}
            <span className="text-sm font-normal text-slate-500">{order.orderNo}</span>
            <StageBadge stage={order.stage} sideState={order.sideState} />
          </span>
        }
        description={[snap.property.address, ...snap.customer.phones, t('Salesperson: {name}', { name: snap.owner?.name ?? t('unassigned') }), ...(pending ? [t('Submission {version}, pushed {date}', { version: latest.version, date: fmtDateTime(latest.pushedAt) })] : [])].join(' · ')}
        actions={<Decisions o={o} />}
      />

      <div className="mb-4 space-y-2">
        {order.sideState === 'CANCELLED' && <Alert tone="red" title={t('This order was cancelled')}>{order.cancelNote}</Alert>}
        {latest.decision === 'ACCEPTED' && active && order.stage === 'COMPLETED' && (
          <Alert tone="green">
            {latest.decidedBy ? t('Accepted {date} by {name}. The final payment has arrived and the job was closed {date2}.', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name, date2: fmtDateTime(order.completedAt) }) : t('Accepted {date}. The final payment has arrived and the job was closed {date2}.', { date: fmtDateTime(latest.decidedAt), date2: fmtDateTime(order.completedAt) })}
          </Alert>
        )}
        {latest.decision === 'RETURNED' && (
          <Alert tone="amber" title={latest.acceptedAt ? latest.decidedBy ? t('Returned to sales {date} by {name}', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : t('Returned to sales {date}', { date: fmtDateTime(latest.decidedAt) }) : latest.decidedBy ? t('Refused {date} by {name}', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : t('Refused {date}', { date: fmtDateTime(latest.decidedAt) })}>
            <p className="whitespace-pre-wrap">{latest.returnReason}</p>
            <p className="mt-1">{t('It will reappear under “To accept” once sales pushes it again.')}</p>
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
          ...(view ? [{ key: 'goods', label: t('Goods & cost'), href: `${base}?tab=goods` }] : []),
          ...(invoices ? [{ key: 'invoice', label: t('Invoice'), href: `${base}?tab=invoice` }] : []),
          { key: 'documents', label: t('Documents'), href: `${base}?tab=documents` },
          { key: 'email', label: t('Email|letters'), href: `${base}?tab=email` },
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
      {tab === 'invoice' && invoices && <InvoiceTab o={o} invoices={invoices} />}
      {tab === 'documents' && <DocumentsTab o={o} />}
      {tab === 'email' && <EmailTab o={o} />}
      {tab === 'customer' && <CustomerTab o={o} />}
      {tab === 'history' && <HistoryTab ctx={ctx} orderId={order.id} />}
    </>
  );
}

async function HistoryTab({ ctx, orderId }: { ctx: Ctx; orderId: string }) {
  return (
    <Card>
      <CardHeader title={t('Timeline')} description={t('The full history of the sale, for context.')} />
      <Timeline entries={await getOrderTimeline(ctx, orderId)} />
    </Card>
  );
}
