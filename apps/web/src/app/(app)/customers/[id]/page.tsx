import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Mail, MapPin, Phone } from 'lucide-react';
import { NotFoundError, can, formatKw, formatKwh, getCustomerCard, getCustomerTimeline, keepsDevices, listDevices, requestsOf, type Ctx, type CustomerCard, type CustomerOrder } from '@bluven/core';
import { getCustomerMail } from '@bluven/integrations';
import { pageLanguage, t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { DevicesCard } from '@/components/devices';
import { EmailList, requestLink } from '@/components/email-list';
import { NewRequest, RequestsCard } from '@/components/requests';
import { StandingBadge } from '@/components/status';
import { CustomerStory } from '@/components/timeline';
import { Badge, Card, CardBody, CardHeader, Dl, EmptyState, Input, Label, RecordHeader, Tabs } from '@/components/ui';
import { fmtDate, inputDate } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { addCustomerContactAction } from '../../support/actions';
import { PhoneLink } from '../../support/[id]/customer';

export const generateMetadata = pageTitle('Customer');

const TABS = ['overview', 'email', 'history'] as const;
type Tab = (typeof TABS)[number];

/** One customer: how to reach them, all their orders, what they got in touch about, and what was written. */
export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'customers.view')) notFound();
  const { id } = await params;
  let customer: CustomerCard;
  try {
    customer = await getCustomerCard(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const asked = one((await searchParams).tab);
  const tab: Tab = TABS.find((key) => key === asked) ?? 'overview';
  const base = `/customers/${customer.id}`;
  const works = can(user, 'support.work');
  const keeps = keepsDevices(ctx);
  const [requests, devices] = await Promise.all([requestsOf(ctx, { customerId: customer.id }), listDevices(ctx, { customerId: customer.id })]);

  return (
    <>
      <RecordHeader
        back={{ href: '/customers', label: t('Customers') }}
        title={customer.name}
        facts={[
          ...(customer.phones[0] ? [{ icon: <Phone />, label: t('Phone'), text: customer.phones[0].raw }] : []),
          ...(customer.emails[0] ? [{ icon: <Mail />, label: t('Email'), text: customer.emails[0].email }] : []),
          ...(customer.orders[0]?.address ? [{ icon: <MapPin />, label: t('Address'), text: customer.orders[0].address }] : []),
        ]}
        actions={<NewRequest customer={{ id: customer.id, orders: customer.orders.map((o) => ({ id: o.id, label: [o.orderNo, o.address].filter(Boolean).join(' · ') })) }} />}
      />
      <Tabs
        current={tab}
        tabs={[
          { key: 'overview', label: t('Overview'), href: base },
          { key: 'email', label: t('Email|letters'), href: `${base}?tab=email` },
          { key: 'history', label: t('Timeline'), href: `${base}?tab=history` },
        ]}
      />

      {tab === 'overview' && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            <Card>
              <CardHeader title={t('Orders')} />
              {customer.orders.length === 0 ? (
                <EmptyState title={t('No orders yet')} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {customer.orders.map((o) => (
                    <OrderLine key={o.id} o={o} />
                  ))}
                </ul>
              )}
            </Card>
            {devices.length > 0 && <DevicesCard devices={devices} canKeep={keeps} today={inputDate(new Date())} showOrder />}
            <RequestsCard requests={requests} description={t('What they got in touch about after the sale, the latest first.')} empty={works ? t('They have not got in touch yet, or nobody entered it.') : t('None that you work on or entered.')} />
          </div>
          <div className="space-y-4">
            <Card>
              <CardHeader title={t('Contact|details')} actions={works && <AddContact customerId={customer.id} />} />
              <CardBody>
                <Dl
                  rows={[
                    [t('Phone'), customer.phones.length ? <span key="p" className="flex flex-col">{customer.phones.map((phone) => <PhoneLink key={phone.id} phone={phone.raw} />)}</span> : null],
                    [
                      t('Email'),
                      customer.emails.length ? (
                        <span key="e" className="flex flex-col gap-0.5 break-all">
                          {customer.emails.map((e) => (
                            <span key={e.id}>
                              {e.email} {e.unconfirmed && <Badge tone="amber">{t('Not confirmed')}</Badge>}
                            </span>
                          ))}
                        </span>
                      ) : null,
                    ],
                    [t('Notes'), customer.notes ? <span key="n" className="whitespace-pre-wrap">{customer.notes}</span> : null],
                  ]}
                />
              </CardBody>
            </Card>
          </div>
        </div>
      )}

      {tab === 'email' && (
        <Card>
          <CardHeader title={t('Email with the customer')} description={t('On all their orders and requests, newest first, as far as you may read it.')} />
          <CustomerMail ctx={ctx} customer={customer} />
        </Card>
      )}

      {tab === 'history' && (
        <Card>
          <CardHeader title={t('Timeline')} description={t('What happened on all their orders and requests, newest first, as far as you may read it.')} />
          <CustomerStory entries={await getCustomerTimeline(ctx, customer.id)} />
        </Card>
      )}
    </>
  );
}

/** All mail with the customer that the reader may see, each message with what it is on. */
async function CustomerMail({ ctx, customer }: { ctx: Ctx; customer: CustomerCard }) {
  const emails = await getCustomerMail(ctx, customer.id, pageLanguage());
  if (emails.length === 0) return <EmptyState title={t('No email yet')} />;
  const orderNos = new Map(customer.orders.map((o) => [o.id, o.orderNo]));
  return (
    <EmailList
      emails={emails}
      about={(email) => {
        const order = email.orderId ? orderNos.get(email.orderId) : undefined;
        return (
          <>
            {order && (
              <Link href={`/orders/${email.orderId}`} className="text-brand-700 hover:underline">
                {order}
              </Link>
            )}
            {order && email.request && ' · '}
            {requestLink(email) ?? (order ? null : t('on no order yet'))}
          </>
        );
      }}
    />
  );
}

function OrderLine({ o }: { o: CustomerOrder }) {
  const system = o.system ? [formatKw(o.system.dcWatts), o.system.storageWh ? t('{power} battery', { power: formatKwh(o.system.storageWh) }) : ''].filter(Boolean).join(' + ') : '';
  const dates = [t('Enquired {date}', { date: fmtDate(o.leadCreatedAt) }), ...(o.jobDoneAt ? [t('Installed {date}', { date: fmtDate(o.jobDoneAt) })] : []), ...(o.completedAt ? [t('Closed {date}', { date: fmtDate(o.completedAt) })] : [])];
  return (
    <li className="px-5 py-3.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {o.opens ? (
          <Link href={`/orders/${o.id}`} className="font-medium text-brand-700 hover:underline">
            {o.orderNo}
          </Link>
        ) : (
          <span className="font-medium text-slate-900">{o.orderNo}</span>
        )}
        <StandingBadge status={o.status} stage={o.stage} sideState={o.sideState} />
        {system && <span className="text-slate-700">{system}</span>}
      </div>
      <p className="mt-1 text-slate-600">{o.address}</p>
      <p className="mt-0.5 text-xs text-slate-500">{[...dates, ...(o.salesperson ? [t('Salesperson: {name}', { name: o.salesperson })] : [])].join(' · ')}</p>
      {!o.opens && <p className="mt-0.5 text-xs text-slate-500">{t('This order is not with you, so only this line of it is shown.')}</p>}
    </li>
  );
}

/** A number or an address the customer gave. Taking one off, or changing the name, is for the salesperson and the managers on the order. */
function AddContact({ customerId }: { customerId: string }) {
  return (
    <Modal trigger={t('Add')} title={t('Add a phone number or an e-mail address')} size="sm" description={t('Mail from an address on their record is recognised as theirs from then on.')}>
      <ActionForm action={addCustomerContactAction.bind(null, customerId)} className="space-y-4">
        <div>
          <Label htmlFor="contact-phone" optional>
            {t('Phone')}
          </Label>
          <Input id="contact-phone" name="phone" type="tel" autoComplete="off" />
          <FieldError name="phone" />
        </div>
        <div>
          <Label htmlFor="contact-email" optional>
            {t('Email')}
          </Label>
          <Input id="contact-email" name="email" type="email" autoComplete="off" />
          <FieldError name="email" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Add')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
