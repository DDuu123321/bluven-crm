import { notFound, redirect } from 'next/navigation';
import { CalendarCheck, MapPin, UserRound } from 'lucide-react';
import { can, customerPageState, getOrderStanding, getOrderTimeline, keepsDevices, listDevices, listVariations, orderNews, requestsOf } from '@bluven/core';
import { getOrderMail, type EmailView } from '@bluven/integrations';
import { pageLanguage, t } from '#i18n';
import { NewsAlert } from '@/components/customer-news';
import { DevicesCard } from '@/components/devices';
import { EmailList } from '@/components/email-list';
import { InvoiceReading } from '@/components/invoices';
import { JobLinesCard } from '@/components/job-lines';
import { SupplyLines } from '@/components/job-goods';
import { OpsNotes } from '@/components/operations';
import { OpenStory } from '@/components/open-story';
import { formerNumberFacts } from '@/components/order-number';
import { CustomerPageWindow } from '@/components/outside-pages';
import { orderRelatedLinks } from '@/components/related';
import { NewRequest, RequestsCard } from '@/components/requests';
import { MilestoneLine, StatusChip } from '@/components/status';
import { Timeline } from '@/components/timeline';
import { Alert, Card, CardBody, CardHeader, Dl, EmptyState, LinkButton, RecordHeader, Tabs } from '@/components/ui';
import { VariationsCard } from '@/components/variations';
import { fmtDate } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { SalesNotesCard, SiteCard, SoldCard } from '../../../ops/orders/[id]/customer';
import { DocumentsTab } from '../../../ops/orders/[id]/documents';
import { loadOpsOrder } from '../../../ops/orders/[id]/order';
import { PhoneLink } from '../../[id]/customer';

export const generateMetadata = pageTitle('Order');

const TABS = ['overview', 'invoice', 'documents', 'email', 'history'] as const;
type Tab = (typeof TABS)[number];

/**
 * An order as after-sales reads it, from the day it was pushed to operations: what was sold, what
 * was installed, the files, the invoice and everything that was written. Nothing of it can be
 * changed here, but files can be added.
 */
export default async function SupportOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  const { id } = await params;
  if (!can(user, 'support.work')) notFound();
  // Who works on orders has a page of their own for it.
  if (can(user, 'ops.handoffs')) redirect(`/ops/orders/${id}`);
  if (can(user, 'orders.assign')) redirect(`/orders/${id}`);
  const o = await loadOpsOrder(ctx, user, id);
  const { order, snap, view, invoices } = o;
  const asked = one((await searchParams).tab);
  const tab: Tab = TABS.find((key) => key === asked && (key !== 'invoice' || invoices)) ?? 'overview';
  const base = `/support/orders/${order.id}`;
  const c = order.customer;
  // What the customer sent that this person was told about and has not looked at. Being here is looking at it.
  const [newsOf, standing, related, customerPage] = await Promise.all([orderNews(ctx, [order.id]), getOrderStanding(ctx, order.id), orderRelatedLinks(ctx, order.id, 'SUPPORT'), customerPageState(ctx.db, order.id)]);
  const keeps = keepsDevices(ctx);
  // What they ring about first: what stands at the house, and what was agreed differently since the proposal.
  const [devices, { changes, price }] = tab === 'overview' ? await Promise.all([listDevices(ctx, { orderId: order.id }), listVariations(ctx, order.id)]) : [[], { changes: [], price: null }];
  const news = newsOf.get(order.id);

  return (
    <>
      <RecordHeader
        back={{ href: `/customers/${order.customerId}`, label: snap.customer.name }}
        title={snap.customer.name}
        code={order.orderNo}
        status={<StatusChip status={standing.status} />}
        facts={[
          { icon: <MapPin />, label: t('Address'), text: snap.property.address },
          ...(order.jobDoneAt ? [{ icon: <CalendarCheck />, label: t('Installed'), named: true, text: t('Installed {date}', { date: fmtDate(order.jobDoneAt) }) }] : []),
          { icon: <UserRound />, label: t('Salesperson'), named: true, text: t('Salesperson: {name}', { name: order.owner?.name ?? t('unassigned') }) },
          ...formerNumberFacts(order.formerNos),
        ]}
        related={related}
        actions={
          <>
            {view && order.sideState !== 'CANCELLED' && <CustomerPageWindow orderId={order.id} firstName={c.firstName} state={customerPage} />}
            <NewRequest customer={{ id: order.customerId, orders: [{ id: order.id, label: order.orderNo }] }} />
          </>
        }
      />

      <div className="mb-4 space-y-2">
        {/* How far the order is, in the words everybody else reads: a customer who rings asks exactly this. */}
        <Card className="px-5 py-4">
          <MilestoneLine status={standing.status} milestones={standing.milestones} />
        </Card>
        <NewsAlert news={news} mailHref={tab === 'email' ? undefined : `${base}?tab=email`} />
        {order.sideState === 'CANCELLED' && <Alert tone="red" title={t('This order was cancelled')}>{order.cancelNote}</Alert>}
        {order.stage === 'RETURNED' && <Alert tone="amber">{t('Operations sent this order back to sales. It shows as it was when it was last pushed.')}</Alert>}
        {o.pending && <Alert tone="blue">{t('Sales has pushed this order, and operations has not accepted it yet.')}</Alert>}
      </div>

      <Tabs
        current={tab}
        tabs={[
          { key: 'overview', label: t('Overview'), href: base },
          ...(invoices ? [{ key: 'invoice', label: t('Invoice'), href: `${base}?tab=invoice` }] : []),
          { key: 'documents', label: t('Documents'), href: `${base}?tab=documents` },
          { key: 'email', label: t('Email|letters'), href: `${base}?tab=email` },
          { key: 'history', label: t('Timeline'), href: `${base}?tab=history` },
        ]}
      />

      {tab === 'overview' && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="space-y-4">
            {devices.length > 0 && <DevicesCard devices={devices} canKeep={keeps} orderId={order.id} today={o.today} />}
            <SoldCard o={o} />
            {price && changes.length > 0 && <VariationsCard changes={changes} price={price} />}
            {view && view.supply.lines.length > 0 && (
              <Card>
                <CardHeader title={t('What the customer bought')} description={t('The equipment and the work on this job, as operations listed it.')} />
                <SupplyLines supply={view.supply} />
              </Card>
            )}
            {view && <JobLinesCard view={view} title={t('The job, line by line')} description={t('What operations has arranged for this job, and how each line of it stands.')} />}
          </div>
          <div className="space-y-4">
            <Card>
              <CardHeader
                title={t('Customer')}
                actions={
                  <LinkButton href={`/customers/${order.customerId}`} size="sm">
                    {t('Everything about them')}
                  </LinkButton>
                }
              />
              <CardBody>
                <Dl
                  rows={[
                    [t('Phone'), c.phones.length ? <span key="p" className="flex flex-col">{c.phones.map((phone) => <PhoneLink key={phone.id} phone={phone.raw} />)}</span> : null],
                    [t('Email'), c.emails.length ? <span key="e" className="flex flex-col break-all">{c.emails.map((e) => <span key={e.id}>{e.email}</span>)}</span> : null],
                  ]}
                />
              </CardBody>
            </Card>
            <RequestsCard requests={await requestsOf(ctx, { orderId: order.id })} />
            <SiteCard o={o} />
            <SalesNotesCard o={o} />
            {view && view.notes.length > 0 && (
              <Card>
                <CardHeader title={t('Notes from operations')} />
                <CardBody>
                  <OpsNotes notes={view.notes} />
                </CardBody>
              </Card>
            )}
          </div>
        </div>
      )}
      {tab === 'invoice' && invoices && (
        <div className="max-w-3xl">
          <InvoiceReading invoices={invoices} closed={order.stage === 'COMPLETED'} />
        </div>
      )}
      {tab === 'documents' && <DocumentsTab o={o} base={base} />}
      {tab === 'email' && (
        <Card>
          <CardHeader title={t('Email with the customer')} description={t('What everybody at the company and the customer wrote to each other about this order, newest first. To write to them, open or enter a request.')} />
          <OrderMail emails={(await getOrderMail(ctx, order.id, pageLanguage())).emails} />
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <CardHeader title={t('Timeline')} description={t('The full history of the sale, for context.')} actions={<OpenStory />} />
          <Timeline entries={await getOrderTimeline(ctx, order.id)} show={15} />
        </Card>
      )}
    </>
  );
}

function OrderMail({ emails }: { emails: EmailView[] }) {
  return emails.length === 0 ? <EmptyState title={t('No email yet')} /> : <EmailList emails={emails} />;
}
