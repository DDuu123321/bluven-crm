import Link from 'next/link';
import { getOrderDocuments, noticeStaysBack, replySubject } from '@bluven/core';
import { getMailPause, getOrderMail, getOwnMailbox, getOwnSignature, orderExchanges, templatesForOrder, zohoSettings } from '@bluven/integrations';
import { pageLanguage, t } from '#i18n';
import { ActionButton, Modal } from '@/components/client';
import { EmailList } from '@/components/email-list';
import { Compose, composeUpload, type ComposeData } from '@/components/mail-compose';
import { NoticeList } from '@/components/operations';
import { Alert, Card, CardHeader, EmptyState, buttonClass } from '@/components/ui';
import { sentenceGap } from '@/lib/fmt';
import { confirmEmailAction } from '../../../orders/[id]/actions';
import { retryNoticeAction, sendCustomerEmailAction } from '../../actions';
import type { OpsOrder } from './order';

/** The correspondence with the customer, and the e-mails that go out by themselves. */
export async function EmailTab({ o }: { o: OpsOrder }) {
  const { ctx, order, snap, view, active, canWrite } = o;
  const [mail, mailPause, { documents, types }] = await Promise.all([getOrderMail(ctx, order.id, pageLanguage()), getMailPause(ctx.db), getOrderDocuments(ctx, order.id)]);
  // The e-mails that go to the customer by themselves need an address somebody has confirmed.
  const addresses = order.customer.emails;
  const noConfirmedAddress = !addresses.some((a) => !a.unconfirmed);
  // While the order is with them, operations write to the customer themselves, from their own mailbox.
  const mailSetUp = !!zohoSettings();
  const [mailbox, signature, templates, exchanges] = canWrite && mailSetUp ? await Promise.all([getOwnMailbox(ctx), getOwnSignature(ctx), templatesForOrder(ctx, order.id), orderExchanges(ctx, order.id)]) : [null, '', [], []];
  const compose: ComposeData | null =
    mailbox && !mailbox.needsReconnect
      ? {
          about: { kind: 'order', id: order.id },
          send: sendCustomerEmailAction.bind(null, order.id),
          to: addresses.find((a) => !a.unconfirmed)?.email ?? '',
          exchanges,
          documents: documents.map((d) => ({ id: d.id, fileName: d.fileName, label: t(types.find((type) => type.id === d.typeId)?.label ?? ''), sizeBytes: d.sizeBytes })),
          // The mailbox is only offered while operations may add to the folder, so a file from the computer can always be filed.
          upload: composeUpload(order.id, types),
          signature,
          templates,
        }
      : null;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card id="mail">
        <CardHeader
          title={t('Email with the customer')}
          description={t('What sales, you and the customer wrote to each other, newest first. Sales does not see what you write or receive.')}
          actions={
            compose ? (
              <Modal trigger={t('Write an email')} title={t('Write to {name}', { name: snap.customer.name })} variant="primary" size="sm" description={t('Sent from {address}. It also appears in that mailbox’s sent folder.', { address: mailbox!.address })}>
                <Compose data={compose} idPrefix="ops-mail" />
              </Modal>
            ) : canWrite && mailSetUp && !mailbox ? (
              <Link href="/account/email" className={buttonClass('secondary', 'sm')}>
                {t('Connect your mailbox')}
              </Link>
            ) : null
          }
        />
        {mailbox?.needsReconnect && (
          <div className="px-5 pt-3">
            <Alert tone="red" title={t('Your mailbox has to be connected again')}>
              {t('You cannot write from here and new e-mails are not arriving.')}
              {sentenceGap()}
              <Link href="/account/email" className="font-medium underline">
                {t('Connect it again')}
              </Link>
            </Alert>
          </div>
        )}
        {mail.emails.length === 0 ? (
          <EmptyState title={t('No email yet')}>{mailbox ? t('Messages to and from this customer appear here within a minute or two of being sent or received.') : canWrite && mailSetUp ? t('Connect your mailbox to write to the customer from here.') : undefined}</EmptyState>
        ) : (
          <EmailList
            emails={mail.emails}
            reply={
              compose
                ? (email) => (
                    <Modal trigger={t('Reply')} title={t('Reply to {fromName}', { fromName: email.fromName || email.fromAddress })} size="sm" variant="secondary">
                      <Compose data={{ ...compose, to: email.unknownSender || !email.fromAddress ? compose.to : email.fromAddress }} idPrefix={`reply-${email.id}`} subject={replySubject(email.subject)} replyTo={email.id} />
                    </Modal>
                  )
                : undefined
            }
          />
        )}
      </Card>
      {view && (
        <Card id="notices">
          <CardHeader title={t('E-mails to the customer')} description={t('They go out by themselves: the welcome when you accept, the dates when you send them, and the thank-you when the job is done.')} />
          {addresses.some((a) => a.unconfirmed) && active && (
            <div className="border-b border-slate-100 px-5 py-3">
              <p className="text-sm text-slate-700">{noConfirmedAddress ? t('Nobody has confirmed the customer’s e-mail address yet, so nothing can be sent.') : t('One of the customer’s addresses has not been confirmed.')}</p>
              <ul className="mt-2 space-y-1.5">
                {addresses
                  .filter((a) => a.unconfirmed)
                  .map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-slate-900">{a.email}</span>
                      <ActionButton action={confirmEmailAction.bind(null, order.id, a.id)} size="sm" confirm={t('Confirm that {email} is the customer’s own address?', { email: a.email })}>
                        {t('This is the customer’s address')}
                      </ActionButton>
                    </li>
                  ))}
              </ul>
            </div>
          )}
          <NoticeList notices={view.notices} pausedUntil={mailPause?.until ?? null} retry={active ? (notice) => (notice.kind === 'INVOICE' || noticeStaysBack(notice.note) ? null : retryNoticeAction.bind(null, notice.id)) : undefined} />
        </Card>
      )}
    </div>
  );
}
