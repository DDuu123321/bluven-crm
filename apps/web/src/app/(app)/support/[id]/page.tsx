import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CircleUserRound, Clock, Headset, Mail, MessageSquare, PenLine, Phone } from 'lucide-react';
import {
  NotFoundError,
  REQUEST_CHANNEL_LABEL,
  can,
  canAddToFolder,
  getCustomerCard,
  getOrderDocuments,
  getRequest,
  getRequestTimeline,
  listDevices,
  listSalespeople,
  replySubject,
  requestNews,
  salespersonFor,
  type Ctx,
  type CustomerCard,
  type RequestDetail,
} from '@bluven/core';
import { getOwnSignature, getRequestMail, requestExchanges, requestSender, templatesFor, zohoSettings } from '@bluven/integrations';
import { pageLanguage, retell, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { NewsAlert } from '@/components/customer-news';
import { EmailItem } from '@/components/email-list';
import { Compose, composeUpload, type ComposeData } from '@/components/mail-compose';
import { RequestBadge, requestWith } from '@/components/requests';
import { StoryItem } from '@/components/timeline';
import { Alert, Card, CardBody, CardHeader, Label, RecordHeader, Select, Textarea, cx } from '@/components/ui';
import { fmtDateTime, inputDateTime, sentenceGap } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { ActivityFields } from '../../orders/[id]/activity-fields';
import { closeRequestAction, logOnRequestAction, passRequestAction, sendRequestEmailAction, setRequestStateAction } from '../actions';
import { CustomerSide, WhoIsThis } from './customer';
import { RequestDevice, RequestVisits } from './house';

export const generateMetadata = pageTitle('Request');

/** Null where a page would say "not found": the request is theirs to work on, the rest of the customer may not be. */
const orNull = <T,>(e: unknown): T | null => {
  if (e instanceof NotFoundError) return null;
  throw e;
};

/** One request: what was said about it so far, and what to do next. */
export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  const { id } = await params;
  const sp = await searchParams;
  const r = await getRequest(ctx, id).catch((e: unknown) => orNull<RequestDetail>(e));
  if (!r) notFound();
  const [news, mail, entries, card, sender, devices] = await Promise.all([
    // What the customer sent that this person was told about and has not looked at. Being here is looking at it.
    requestNews(ctx, [r.id]).then((found) => found.get(r.id)),
    getRequestMail(ctx, r.id, pageLanguage()),
    getRequestTimeline(ctx, r.id),
    r.customer && can(user, 'customers.view') ? getCustomerCard(ctx, r.customer.id).catch((e: unknown) => orNull<CustomerCard>(e)) : null,
    r.handles && zohoSettings() ? requestSender(ctx, r.id) : null,
    // What is installed at their place, for whoever may read the customer.
    r.customer && can(user, 'customers.view') ? listDevices(ctx, { customerId: r.customer.id }) : [],
  ]);
  const works = can(user, 'support.work');
  const closed = r.state === 'CLOSED';
  const compose = sender?.from ? await composeFor(ctx, r, card) : null;
  const find = (one(sp.find) ?? '').trim();
  const choosing = works && (!r.customer || !!find || one(sp.change) === '1');
  const now = new Date();

  // The messages in full, and between them what was noted and decided. Messages are on the timeline too, as a line each: once is enough.
  const story = [
    ...mail.map((email) => ({
      at: email.sentAt,
      key: email.id,
      node: (
        <EmailItem email={email} stranger={!r.customer}>
          {compose && email.direction === 'IN' && email.fromAddress ? (
            <Modal trigger={t('Reply')} title={t('Reply to {fromName}', { fromName: email.fromName || email.fromAddress })} size="sm" variant="secondary" description={t('Sent from {address}.', { address: sender!.from! })}>
              <Compose data={{ ...compose, to: email.fromAddress }} idPrefix={`reply-${email.id}`} subject={replySubject(email.subject)} replyTo={email.id} />
            </Modal>
          ) : null}
          {email.hasHtml && (
            <a href={`/api/mail/messages/${email.id}/html`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
              {t('View with original formatting')}
            </a>
          )}
        </EmailItem>
      ),
    })),
    ...entries.filter((e) => e.type !== 'EMAIL_IN' && e.type !== 'EMAIL_OUT').map((e) => ({ at: e.occurredAt, key: e.id, node: <StoryItem entry={e} now={now} /> })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  return (
    <>
      <RecordHeader
        back={{ href: '/support', label: t('Requests|customers') }}
        title={r.subject}
        code={r.requestNo}
        status={<RequestBadge state={r.state} visit={r.visit} />}
        facts={[
          { icon: <CircleUserRound />, label: t('Customer'), text: r.who },
          { icon: r.channel === 'PHONE' ? <Phone /> : r.channel === 'EMAIL' ? <Mail /> : <MessageSquare />, label: t('Channel'), text: t(REQUEST_CHANNEL_LABEL[r.channel]) },
          { icon: <Clock />, label: t('Opened'), named: true, text: t('since {date}', { date: fmtDateTime(r.openedAt) }) },
          ...(closed ? [] : [{ icon: <Headset />, label: t('Handled by'), named: true, text: t('with {name}', { name: requestWith(r) }) }]),
          ...(r.createdBy ? [{ icon: <PenLine />, label: t('Entered by'), named: true, text: t('entered by {name}', { name: r.createdBy }) }] : []),
        ]}
        actions={
          r.handles && (
            <>
              {compose && (
                <Modal trigger={t('Write an email')} title={t('Write to {name}', { name: r.who })} variant="primary" description={t('Sent from {address}.', { address: sender!.from! })}>
                  <Compose data={compose} idPrefix="request-mail" subject={r.subject} />
                </Modal>
              )}
              {closed ? (
                <ActionButton action={setRequestStateAction.bind(null, r.id, 'OPEN')}>{t('Open again')}</ActionButton>
              ) : (
                <>
                  <PassOn ctx={ctx} r={r} />
                  {r.state === 'OPEN' ? (
                    <ActionButton action={setRequestStateAction.bind(null, r.id, 'WAITING')} title={t('It leaves the list of what is to be done until they get in touch again.')}>
                      {t('Waiting for the customer')}
                    </ActionButton>
                  ) : (
                    <ActionButton action={setRequestStateAction.bind(null, r.id, 'OPEN')}>{t('To do again')}</ActionButton>
                  )}
                  <Modal trigger={t('Close|request')} title={t('Close the request')} description={t('If the customer writes again about it, it opens again by itself.')}>
                    <ActionForm action={closeRequestAction.bind(null, r.id)} className="space-y-4">
                      <div>
                        <Label htmlFor="resolution">{t('What was done')}</Label>
                        <Textarea id="resolution" name="resolution" rows={3} required />
                        <FieldError name="resolution" />
                      </div>
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>{t('Close the request')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                </>
              )}
            </>
          )
        }
      />

      <div className="mb-4 space-y-2 empty:hidden">
        <NewsAlert news={news} />
        {closed && (
          <Alert tone="green" title={r.closedBy ? t('Closed {date} by {name}', { date: fmtDateTime(r.closedAt), name: r.closedBy }) : t('Closed {date}', { date: fmtDateTime(r.closedAt) })}>
            <p className="whitespace-pre-wrap">{r.resolution}</p>
          </Alert>
        )}
        {one(sp.notice) === 'address' && r.contact.email && <Alert tone="amber">{t('The request is with the customer now. {address} was not put on their record: it belongs to somebody else, or the customer has as many addresses as fit.', { address: r.contact.email })}</Alert>}
        {!r.handles && !closed && <Alert tone="slate">{t('This request is with {name}. You can read it and add a note.', { name: requestWith(r) })}</Alert>}
        {sender?.problem && !closed && (
          <Alert tone="amber">
            {retell(sender.problem)}
            {sentenceGap()}
            <Link href="/account/email" className="font-medium underline">
              {t('Your mailbox')}
            </Link>
          </Alert>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <RequestVisits ctx={ctx} r={r} devices={devices} />
          <Card>
            <CardHeader title={r.handles ? t('Add a call or a note') : t('Add a note')} />
            <CardBody>
              <ActionForm action={logOnRequestAction.bind(null, r.id)} className="space-y-3">
                {r.handles ? (
                  <ActivityFields nowLocal={inputDateTime(now)} />
                ) : (
                  <div>
                    <input type="hidden" name="type" value="NOTE" />
                    <Textarea name="body" rows={2} required aria-label={t('Note')} />
                    <FieldError name="body" />
                  </div>
                )}
                <FormMessage />
                <SubmitButton pendingLabel={t('Saving…')}>{t('Add|entry')}</SubmitButton>
              </ActionForm>
            </CardBody>
          </Card>
          <Card id="said">
            <CardHeader title={t('What was said and done')} description={t('Newest first.')} />
            <ol className="divide-y divide-slate-100">
              {story.map((item) => (
                <li key={item.key} className="px-5 py-3.5">
                  {item.node}
                </li>
              ))}
            </ol>
          </Card>
        </div>
        {/* Who it is comes first on a phone as well, as long as nobody has said. */}
        <div className={cx('space-y-4', !r.customer && 'order-first lg:order-none')}>
          {choosing && <WhoIsThis ctx={ctx} r={r} find={find} />}
          <RequestDevice r={r} devices={devices} />
          {r.customer && <CustomerSide r={r} card={card} works={works} choosing={choosing} />}
          {!r.customer && !works && (
            <Card>
              <CardHeader title={t('Who is this?')} />
              <CardBody className="text-sm text-slate-600">{t('After-sales has not said yet which customer this is.')}</CardBody>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/** What the form for writing needs: whom to, and the files of the order the request is about. */
async function composeFor(ctx: Ctx, r: RequestDetail, card: CustomerCard | null): Promise<ComposeData> {
  const opens = !!r.order && !!card?.orders.some((o) => o.id === r.order!.id && o.opens);
  const [files, mayAdd, signature, exchanges, templates] = await Promise.all([
    opens ? getOrderDocuments(ctx, r.order!.id) : null,
    opens ? canAddToFolder(ctx, r.order!.id) : false,
    getOwnSignature(ctx),
    requestExchanges(ctx, r.id),
    templatesFor(ctx, { requestId: r.id }),
  ]);
  return {
    about: { kind: 'request', id: r.id },
    signature,
    send: sendRequestEmailAction.bind(null, r.id),
    to: r.contact.email || (r.customer?.emails.find((e) => !e.unconfirmed)?.email ?? ''),
    exchanges,
    documents: (files?.documents ?? []).map((d) => ({ id: d.id, fileName: d.fileName, label: t(files!.types.find((type) => type.id === d.typeId)?.label ?? ''), sizeBytes: d.sizeBytes })),
    upload: files && mayAdd ? composeUpload(r.order!.id, files.types) : null,
    templates,
    noFiles: opens ? undefined : r.order ? t('Files of this order can only be sent by those who work on it.') : t('Files can go with the message once the request is on an order.'),
  };
}

/** Hands the request to another team or to a salesperson. */
async function PassOn({ ctx, r }: { ctx: Ctx; r: RequestDetail }): Promise<ReactNode> {
  const [salespeople, theirs] = await Promise.all([listSalespeople(ctx.db), r.customer ? salespersonFor(ctx.db, r.customer.id) : null]);
  return (
    <Modal trigger={t('Pass on')} title={t('Pass the request on')} description={t('It is theirs to do from then on, and they get a notification.')}>
      <ActionForm action={passRequestAction.bind(null, r.id)} className="space-y-4">
        <div>
          <Label htmlFor="pass-to">{t('To|person')}</Label>
          <Select id="pass-to" name="to" defaultValue="">
            <option value="" disabled>
              {t('Choose who it goes to')}
            </option>
            {r.line !== 'SUPPORT' && <option value="SUPPORT">{t('After-sales')}</option>}
            {r.line !== 'OPERATIONS' && <option value="OPERATIONS">{t('Operations')}</option>}
            <optgroup label={t('Sales')}>
              {salespeople
                .filter((s) => r.line !== 'SALES' || s.id !== r.assigneeId)
                .map((s) => (
                  <option key={s.id} value={`SALES:${s.id}`}>
                    {s.id === theirs ? t('{name} (salesperson on their latest order)', { name: s.name }) : s.name}
                  </option>
                ))}
              {(r.line !== 'SALES' || r.assigneeId) && <option value="SALES">{t('The managers decide who')}</option>}
            </optgroup>
          </Select>
          <FieldError name="line" />
          <FieldError name="assigneeId" />
        </div>
        <div>
          <Label htmlFor="pass-note" optional>
            {t('What they should know')}
          </Label>
          <Textarea id="pass-note" name="note" rows={3} />
          <FieldError name="note" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Pass on')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
