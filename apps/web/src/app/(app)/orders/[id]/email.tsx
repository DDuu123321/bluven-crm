import Link from 'next/link';
import { CURRENT_DOCUMENT, documentsVisibleTo, fullName, replySubject, type Ctx, type OrderHeader } from '@bluven/core';
import { NO_FOLDER, assistantConfigured, getOrderMail, getOwnMailbox, getOwnSignature, templatesForOrder, zohoSettings, type EmailAttachmentView, type EmailView } from '@bluven/integrations';
import { pageLanguage, retell, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { senderOf } from '@/components/email-list';
import { Compose, composeUpload, type ComposeData } from '@/components/mail-compose';
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, Input, Label, Select, buttonClass } from '@/components/ui';
import { fmtDateTime, inputDate, sentenceGap } from '@/lib/fmt';
import { addSenderAction, archiveAttachmentAction, draftReplyAction, fileAttachmentAction, placeEmailAction, sendEmailAction } from './actions';

const size = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

interface Filing {
  types: { id: string; key: string; label: string }[];
  quotes: { id: string; label: string }[];
  today: string;
  canArchive: boolean;
}

/**
 * What the assistant took a received file for, put into words, and the folder to offer first.
 * A guess it was not sure of is mentioned but not pre-selected.
 */
function suggestionFor(a: EmailAttachmentView, labels: Map<string, string>, filing: Filing | null): { text: string; typeId: string | null; contract: boolean } | null {
  if (!a.suggestedKind) return null;
  if (a.suggestedKind === NO_FOLDER) return { text: t('Does not look like a document for the order'), typeId: null, contract: false };
  const label = labels.get(a.suggestedKind);
  if (!label) return null;
  const sure = a.suggestedConfidence !== 'low';
  const folder = filing?.types.find((t) => t.key === a.suggestedKind);
  return { text: `${sure ? t('Looks like') : t('Might be')}: ${label}`, typeId: sure && folder ? folder.id : null, contract: a.suggestedKind === 'signed_contract' };
}

function Message({ email, compose, filing, labels }: { email: EmailView; compose: ComposeData | null; filing: Filing | null; labels: Map<string, string> }) {
  const incoming = email.direction === 'IN';
  const lines = email.bodyText.split('\n');
  const long = lines.length > 14 || email.bodyText.length > 1200;
  return (
    <li className="px-5 py-4" id={email.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <Badge tone={incoming ? 'blue' : 'slate'}>{incoming ? t('Received') : t('Sent')}</Badge>
          <span className="ml-2 font-medium text-slate-900">{email.subject || t('(no subject)')}</span>
        </div>
        <span className="text-xs whitespace-nowrap text-slate-500">{fmtDateTime(email.sentAt)}</span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {incoming ? t('From {value}', { value: senderOf(email) }) : t('From {sentByName} to {to}', { sentByName: email.sentByName ?? email.fromName ?? email.fromAddress, to: email.to.join(', ') })}
        {email.cc.length > 0 && t(' · copy to {cc}', { cc: email.cc.join(', ') })}
        {!incoming && email.sentByName && t(' · written in the CRM')}
      </p>

      {email.unknownSender && (
        <div className="mt-2 flex flex-wrap items-center gap-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
          <span>
            {email.senderAwaitsConfirmation
              ? t('This came from {unknownSender}. That address reached the customer’s record through a website enquiry and nobody has confirmed that it is theirs. Check before you answer or send anything to it.', { unknownSender: email.unknownSender })
              : t('This came from {unknownSender}, which is not on the customer’s record. It may not be from the customer.', { unknownSender: email.unknownSender })}
          </span>
          {filing && (
            <ActionButton action={addSenderAction.bind(null, email.id)} size="sm" confirm={t('Is {unknownSender} really this customer’s address? From then on mail from it is shown as the customer’s, and quotes and contracts can be sent to it.', { unknownSender: email.unknownSender })}>
              {email.senderAwaitsConfirmation ? t('It is the customer’s address') : t('Add this address to the customer')}
            </ActionButton>
          )}
        </div>
      )}

      {long ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm text-slate-800">
            <span className="whitespace-pre-wrap">{lines.slice(0, 6).join('\n').slice(0, 600)}</span>
            <span className="ml-1 text-brand-700">{t('… show the whole message')}</span>
          </summary>
          <p className="mt-2 text-sm whitespace-pre-wrap text-slate-800">{email.bodyText}</p>
        </details>
      ) : (
        <p className="mt-2 text-sm whitespace-pre-wrap text-slate-800">{email.bodyText || <span className="text-slate-400">{t('(no text)')}</span>}</p>
      )}

      {email.attachments.length > 0 && (
        <ul className="mt-3 space-y-2">
          {email.attachments.map((a) => {
            const suggestion = incoming && !a.documentId ? suggestionFor(a, labels, filing) : null;
            return (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-slate-200 px-3 py-2 text-sm">
              {a.available ? (
                <a href={`/api/mail/attachments/${a.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                  {a.fileName}
                </a>
              ) : a.documentId ? (
                <a href={`/api/documents/${a.documentId}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                  {a.fileName}
                </a>
              ) : (
                <span className="font-medium text-slate-700">{a.fileName}</span>
              )}
              <span className="text-xs text-slate-400">{size(a.sizeBytes)}</span>
              {a.skippedReason && <span className="text-xs text-amber-700">{retell(a.skippedReason)}</span>}
              {a.documentLabel && <Badge tone="green">{incoming ? t('Filed as {documentLabel}', { documentLabel: t(a.documentLabel) }) : t(a.documentLabel)}</Badge>}
              {suggestion && (
                <span className="text-xs text-violet-700" title={t('What the assistant made of this file. It can be wrong.')}>
                  {a.suggestedNote ? t('AI: {text} · {suggestedNote}', { text: suggestion.text, suggestedNote: a.suggestedNote }) : t('AI: {text}', { text: suggestion.text })}
                </span>
              )}
              {incoming && a.available && !a.documentId && filing && (
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  {/* The key makes the folder choice follow a suggestion that arrives after the page was first shown. */}
                  <ActionForm key={suggestion?.typeId ?? 'none'} action={fileAttachmentAction.bind(null, a.id)} className="flex items-center gap-2">
                    <Select name="typeId" aria-label={t('Folder for {fileName}', { fileName: a.fileName })} defaultValue={suggestion?.typeId ?? ''} className="h-8 py-0 text-sm">
                      <option value="" disabled>
                        {t('File under…')}
                      </option>
                      {filing.types.map((type) => (
                        <option key={type.id} value={type.id}>
                          {t(type.label)}
                        </option>
                      ))}
                    </Select>
                    <SubmitButton size="sm" variant="secondary" pendingLabel={t('Filing…')}>
                      {t('File')}
                    </SubmitButton>
                    <FormMessage className="py-1 text-xs" />
                  </ActionForm>
                  {filing.canArchive && (
                    <Modal trigger={t('Signed copy…')} title={t('File as the signed copy')} size="sm" variant={suggestion?.contract ? 'primary' : 'secondary'} description={t('“{fileName}” becomes the signed copy of this order. It is optional: the deposit and the push to operations do not wait for it.', { fileName: a.fileName })}>
                      <ActionForm action={archiveAttachmentAction.bind(null, a.id)} className="space-y-4">
                        <div>
                          <Label htmlFor={`sc-quote-${a.id}`}>{t('Quote version the customer signed')}</Label>
                          <Select id={`sc-quote-${a.id}`} name="quoteId" defaultValue={filing.quotes[0]?.id ?? ''}>
                            {filing.quotes.length === 0 && <option value="">{t('No quote version yet')}</option>}
                            {filing.quotes.map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.label}
                              </option>
                            ))}
                          </Select>
                          <FieldError name="quoteId" />
                        </div>
                        <div>
                          <Label htmlFor={`sc-date-${a.id}`}>{t('Signed on')}</Label>
                          <Input id={`sc-date-${a.id}`} name="signedOn" type="date" defaultValue={inputDate(email.sentAt)} max={filing.today} className="max-w-48" />
                          <FieldError name="signedOn" />
                        </div>
                        <FormMessage />
                        <div className="flex justify-end gap-2">
                          <CancelButton />
                          <SubmitButton>{t('Archive contract')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </Modal>
                  )}
                </span>
              )}
            </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        {compose && incoming && (
          <Modal trigger={t('Reply')} title={t('Reply to {fromName}', { fromName: email.fromName || email.fromAddress })} size="sm" variant="secondary">
            <Compose data={{ ...compose, to: email.unknownSender || !email.fromAddress ? compose.to : email.fromAddress }} idPrefix={`reply-${email.id}`} subject={replySubject(email.subject)} replyTo={email.id} />
          </Modal>
        )}
        {email.hasHtml && (
          <a href={`/api/mail/messages/${email.id}/html`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
            {t('View with original formatting')}
          </a>
        )}
      </div>
    </li>
  );
}

export async function EmailTab({ ctx, header, staff, editable }: { ctx: Ctx; header: OrderHeader; staff: boolean; editable: boolean }) {
  const { order } = header;
  const configured = !!zohoSettings();
  const [mail, mailbox, documents, types, quotes, contract, templates, signature] = await Promise.all([
    getOrderMail(ctx, order.id, pageLanguage()),
    staff && configured ? getOwnMailbox(ctx) : Promise.resolve(null),
    staff ? ctx.db.document.findMany({ where: { orderId: order.id, ...CURRENT_DOCUMENT, ...documentsVisibleTo(ctx) }, include: { type: { select: { label: true } } }, orderBy: { createdAt: 'desc' }, take: 100 }) : Promise.resolve([]),
    ctx.db.documentType.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, key: true, label: true, isSystem: true } }),
    editable ? ctx.db.quote.findMany({ where: { orderId: order.id }, orderBy: { version: 'desc' }, select: { id: true, version: true, title: true } }) : Promise.resolve([]),
    editable ? ctx.db.contract.findFirst({ where: { orderId: order.id, voidedAt: null }, select: { id: true } }) : Promise.resolve(null),
    staff && configured ? templatesForOrder(ctx, order.id) : Promise.resolve([]),
    staff && configured ? getOwnSignature(ctx) : Promise.resolve(''),
  ]);
  const canSend = staff && !!mailbox && !mailbox.needsReconnect;
  const compose: ComposeData | null = canSend
    ? {
        send: sendEmailAction.bind(null, order.id),
        draft: assistantConfigured() ? draftReplyAction.bind(null, order.id) : undefined,
        to: order.customer.emails[0]?.email ?? '',
        documents: documents.map((d) => ({ id: d.id, fileName: d.fileName, label: t(d.type.label), sizeBytes: d.sizeBytes })),
        // Files from the computer are added to the order first, while it is the salesperson's to work on.
        upload: editable ? composeUpload(order.id, types) : null,
        templates,
        signature,
        attachNote: t('Attaching the file of a quote version records that version as sent to the customer.'),
      }
    : null;
  const labels = new Map(types.map((type) => [type.key, t(type.label)]));
  const filing: Filing | null = editable
    ? { types: types.filter((type) => !type.isSystem), quotes: quotes.map((q) => ({ id: q.id, label: `v${q.version}${q.title ? `: ${q.title}` : ''}` })), today: inputDate(new Date()), canArchive: !contract }
    : null;

  return (
    <div className="space-y-4">
      {staff && !configured && <Alert tone="slate">{t('E-mail is not set up on this server yet. Until an administrator connects Zoho, record e-mails as notes on the Overview tab.')}</Alert>}
      {staff && configured && !mailbox && (
        <Alert tone="amber" title={t('Your mailbox is not connected')}>
          {t('Connect it and your e-mail with this customer appears here by itself, and you can write to them from this page.')}
          {sentenceGap()}
          <Link href="/account/email" className="font-medium underline">
            {t('Connect your mailbox')}
          </Link>
        </Alert>
      )}
      {staff && mailbox?.needsReconnect && (
        <Alert tone="red" title={t('Your mailbox has to be connected again')}>
          {t('New e-mails are not arriving here.')}
          {sentenceGap()}
          <Link href="/account/email" className="font-medium underline">
            {t('Connect it again')}
          </Link>
        </Alert>
      )}

      {mail.colleagues.map((c) => (
        <Alert key={c.address} tone="amber" title={t('Mail from {address} does not arrive here', { address: c.address })}>
          {t('It is {name}’s address in the CRM, and mail from a colleague is never filed on a customer. Use an address of the customer’s own on this record.', { name: c.name })}
        </Alert>
      ))}

      {mail.unplaced.length > 0 && (
        <Card>
          <CardHeader title={t('Not on an order yet')} description={t('{name} has more than one open order, so these could not be placed automatically. Put them where they belong.', { name: fullName(order.customer) })} />
          <ul className="divide-y divide-slate-100">
            {mail.unplaced.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <Badge tone={m.direction === 'IN' ? 'blue' : 'slate'}>{m.direction === 'IN' ? t('Received') : t('Sent')}</Badge>
                  <span className="ml-2 font-medium text-slate-900">{m.subject || t('(no subject)')}</span>
                  <span className="ml-2 text-xs text-slate-500">{fmtDateTime(m.sentAt)}</span>
                  <p className="mt-1 line-clamp-2 text-slate-600">{m.bodyText.slice(0, 300)}</p>
                </div>
                <ActionButton action={placeEmailAction.bind(null, order.id, m.id)} size="sm">
                  {t('It is about this order')}
                </ActionButton>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader
          title={t('Email with the customer')}
          description={t('Read from the mailboxes of the people who work on this order. Only mail to or from this customer is kept.')}
          actions={
            compose ? (
              <Modal trigger={t('Write an email')} title={t('Write to {name}', { name: fullName(order.customer) })} variant="primary" description={t('Sent from {address}. It also appears in your own sent folder.', { address: mailbox!.address })}>
                <Compose data={compose} idPrefix="new-mail" />
              </Modal>
            ) : staff && configured ? (
              <Link href="/account/email" className={buttonClass('secondary')}>
                {t('Connect your mailbox')}
              </Link>
            ) : null
          }
        />
        {mail.emails.length === 0 ? (
          <EmptyState title={t('No email yet')}>{configured ? t('Messages to and from this customer appear here within a minute or two of being sent or received.') : t('Nothing has been recorded.')}</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {mail.emails.map((m) => (
              <Message key={m.id} email={m} compose={compose} filing={filing} labels={labels} />
            ))}
          </ul>
        )}
      </Card>
      {staff && mail.emails.length > 0 && <CardBody className="px-0 py-0 text-xs text-slate-500">{t('Operations see this correspondence once the order has been pushed to them, and write to the customer themselves while they have it. Finance does not see it.')}</CardBody>}
    </div>
  );
}
