import Form from 'next/form';
import Link from 'next/link';
import { SUGGESTION_REASON_LABEL, cameByMail, listCustomers, listsBuyersOnly, suggestCustomers, type Ctx, type CustomerCard, type RequestDetail } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { StandingBadge } from '@/components/status';
import { Badge, Card, CardBody, CardHeader, Checkbox, Dl, Input, LinkButton, buttonClass } from '@/components/ui';
import { addCustomerContactAction, dismissSenderAction, matchRequestAction, setRequestOrderAction } from '../actions';

/** A telephone number that calls when it is pressed. */
export function PhoneLink({ phone }: { phone: string }) {
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="text-brand-700 hover:underline">
      {phone}
    </a>
  );
}

/** The customer of the request: how to reach them, and their orders. */
export function CustomerSide({ r, card, works, choosing }: { r: RequestDetail; card: CustomerCard | null; works: boolean; choosing: boolean }) {
  const customer = r.customer!;
  // They wrote or gave an address that is not on their record.
  const strange = r.contact.email && !customer.emails.some((e) => e.email === r.contact.email && !e.unconfirmed) ? r.contact.email : null;
  return (
    <>
      <Card id="customer">
        <CardHeader
          title={t('Customer')}
          actions={
            card && (
              <LinkButton href={`/customers/${customer.id}`} size="sm">
                {t('Everything about them')}
              </LinkButton>
            )
          }
        />
        <CardBody className="space-y-3">
          <Dl
            rows={[
              [t('Name|person'), customer.name],
              [t('Phone'), customer.phones.length ? <span key="p" className="flex flex-col">{customer.phones.map((phone) => <PhoneLink key={phone} phone={phone} />)}</span> : null],
              [t('Email'), customer.emails.length ? <span key="e" className="flex flex-col break-all">{customer.emails.map((e) => <span key={e.email}>{e.email}</span>)}</span> : null],
              ...(r.contact.name && r.contact.name !== customer.name ? [[t('Got in touch'), r.contact.name] as [string, string]] : []),
              ...(r.contact.phone ? [[t('Number given'), <PhoneLink key="g" phone={r.contact.phone} />] as [string, React.ReactNode]] : []),
            ]}
          />
          {strange && works && (
            <ActionForm action={addCustomerContactAction.bind(null, customer.id)} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
              <input type="hidden" name="email" value={strange} />
              <p className="break-words">{t('{address} is not on their record. Mail from it is only recognised in this conversation.', { address: strange })}</p>
              <SubmitButton variant="link" size="sm">
                {t('Put it on their record')}
              </SubmitButton>
              <FieldError name="email" />
            </ActionForm>
          )}
          {works && !choosing && (
            <Link href={`/support/${r.id}?change=1`} className="text-xs text-slate-500 hover:text-slate-800">
              {t('It is another customer')}
            </Link>
          )}
        </CardBody>
      </Card>

      <Card id="orders">
        <CardHeader title={t('Their orders')} description={r.handles && card && card.orders.length > 1 ? t('Say which one this is about. The conversation is then kept on it as well.') : undefined} />
        {card && card.orders.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {card.orders.map((o) => (
              <li key={o.id} className="space-y-1 px-5 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {o.opens ? (
                    <Link href={`/orders/${o.id}`} className="font-medium text-brand-700 hover:underline">
                      {o.orderNo}
                    </Link>
                  ) : (
                    <span className="font-medium text-slate-900">{o.orderNo}</span>
                  )}
                  <StandingBadge status={o.status} stage={o.stage} sideState={o.sideState} />
                </div>
                <p className="text-slate-600">{o.address}</p>
                {!o.opens && <p className="text-xs text-slate-500">{o.salesperson ? t('Still with sales: {name}', { name: o.salesperson }) : t('Still with sales')}</p>}
                {o.id === r.order?.id ? (
                  <Badge tone="green">{t('This request is about it')}</Badge>
                ) : (
                  r.handles && (
                    <ActionButton action={setRequestOrderAction.bind(null, r.id, o.id)} variant="link" className="text-xs">
                      {t('The request is about this one')}
                    </ActionButton>
                  )
                )}
              </li>
            ))}
          </ul>
        ) : (
          <CardBody className="text-sm text-slate-600">{r.order ? t('This request is about order {orderNo}.', { orderNo: r.order.orderNo }) : t('No orders yet.')}</CardBody>
        )}
        {r.order && r.handles && card && card.orders.length > 0 && (
          <CardBody className="border-t border-slate-100 py-2.5">
            <ActionButton action={setRequestOrderAction.bind(null, r.id, 'none')} variant="link" className="text-xs">
              {t('It is about none of them')}
            </ActionButton>
          </CardBody>
        )}
      </Card>
    </>
  );
}

interface Candidate {
  id: string;
  name: string;
  why: string;
}

/** For a request whose sender is not on record, or was put on the wrong customer: who it may be, a search, and the way out for advertising. */
export async function WhoIsThis({ ctx, r, find }: { ctx: Ctx; r: RequestDetail; find: string }) {
  const [suggested, found] = await Promise.all([suggestCustomers(ctx, r.id), find ? listCustomers(ctx, { view: 'all', q: find, pageSize: 8 }) : null]);
  const candidates: Candidate[] = found
    ? found.rows.filter((c) => c.id !== r.customer?.id).map((c) => ({ id: c.id, name: c.name, why: [c.phone, c.email, c.orders[0]?.address].filter(Boolean).join(' · ') }))
    : suggested.map((c) => ({ id: c.id, name: c.name, why: c.reasons.map((reason) => t(SUGGESTION_REASON_LABEL[reason])).join(' · ') }));
  return (
    <Card id="who">
      <CardHeader title={r.customer ? t('Which customer is it?') : t('Who is this?')} description={t('Once it is said, the whole conversation is with that customer, and you see their orders.')} />
      <CardBody className="space-y-4">
        {!r.customer && (
          <Dl
            rows={[
              [t('Name|person'), r.contact.name],
              [t('Phone'), r.contact.phone ? <PhoneLink key="p" phone={r.contact.phone} /> : null],
              [t('Email'), r.contact.email ? <span key="e" className="break-all">{r.contact.email}</span> : null],
            ]}
          />
        )}
        <Form action={`/support/${r.id}`} className="flex gap-2">
          {r.customer && <input type="hidden" name="change" value="1" />}
          <Input name="find" type="search" defaultValue={find} aria-label={t('Find the customer')} placeholder={t('Name, phone, email, address or order number')} />
          <button type="submit" className={buttonClass('secondary')}>
            {t('Search')}
          </button>
        </Form>
        {candidates.length > 0 ? (
          <ActionForm action={matchRequestAction.bind(null, r.id)} className="space-y-3">
            <p className="text-xs font-medium text-slate-500">{found ? t('Found') : t('It may be')}</p>
            <ul className="space-y-2">
              {candidates.map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <Link href={`/customers/${c.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                      {c.name}
                    </Link>
                    <p className="text-xs break-words text-slate-500">{c.why}</p>
                  </div>
                  <SubmitButton name="customerId" value={c.id} size="sm" variant="secondary">
                    {t('It is them')}
                  </SubmitButton>
                </li>
              ))}
            </ul>
            {r.contact.email && <Checkbox name="keepAddress" defaultChecked label={<span className="break-words">{t('Put {address} on their record as well', { address: r.contact.email })}</span>} />}
            <FormMessage />
          </ActionForm>
        ) : (
          <p className="text-sm text-slate-500">
            {!found
              ? t('The CRM has nobody to suggest. Search for them.')
              : ctx.actor.kind === 'user' && listsBuyersOnly(ctx.actor)
                ? t('Nobody found. To find somebody who is still with sales, enter their whole phone number, e-mail address or order number.')
                : t('Nobody found. Try a phone number or part of the address.')}
          </p>
        )}
        {r.customer ? (
          <Link href={`/support/${r.id}`} className="text-xs text-slate-500 hover:text-slate-800">
            {t('Leave it as it is')}
          </Link>
        ) : (
          cameByMail({ channel: r.channel, contactEmail: r.contact.email }) && (
            <div className="border-t border-slate-100 pt-3">
              <ActionButton
                action={dismissSenderAction.bind(null, r.id)}
                variant="link-danger"
                className="text-xs"
                confirm={t('Is {address} no customer at all, but advertising for example? The request is deleted with its messages, and what they write from now on is left out.', { address: r.contact.email })}
              >
                {t('This is no customer')}
              </ActionButton>
            </div>
          )
        )}
      </CardBody>
    </Card>
  );
}
