import type { ReactNode } from 'react';
import Link from 'next/link';
import type { EmailAttachmentView, EmailView } from '@bluven/integrations';
import { letter, retell, t } from '#i18n';
import { fmtDateTime } from '@/lib/fmt';
import { Badge } from './ui';

export const fileSize = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Who wrote a message: one of the three sides of the company, the customer, an address that may not be theirs, or somebody who is on no record. */
function Writer({ email, stranger }: { email: EmailView; stranger: boolean }) {
  if (email.direction === 'OUT') return <Badge>{email.fromSupport ? t('From after-sales') : email.fromOperations ? t('From operations') : t('From sales')}</Badge>;
  const doubt = stranger ? <Badge tone="violet">{t('Not on record yet')}</Badge> : email.unknownSender ? <Badge tone="amber">{t('From an address not confirmed as the customer’s')}</Badge> : null;
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      {email.viaWebsite ? <Badge tone="blue">{t('From the website')}</Badge> : !doubt && <Badge tone="blue">{t('From the customer')}</Badge>}
      {doubt}
    </span>
  );
}

/** Who a received message is from, in words. Somebody who wrote on the website may have left no address. */
export const senderOf = (email: Pick<EmailView, 'fromName' | 'fromAddress'>): string => (email.fromName && email.fromAddress ? `${email.fromName} <${email.fromAddress}>` : email.fromName || email.fromAddress);

/** More than this of a message is folded away. */
const LINES_SHOWN = 12;
const CHARS_SHOWN = 900;

/**
 * The text of a message: what its sender wrote. The conversation they quote underneath is a click
 * away, and so is the rest of a long message.
 */
export function LetterText({ email }: { email: EmailView }) {
  const [own, whole] = [letter(email.ownText), letter(email.bodyText)];
  const lines = own.split('\n');
  const short = lines.length > LINES_SHOWN || own.length > CHARS_SHOWN ? lines.slice(0, 6).join('\n').slice(0, 600) : own;
  return (
    <>
      {short === whole ? (
        <p className="mt-2 text-sm break-words whitespace-pre-wrap text-slate-800">{whole || <span className="text-slate-400">{t('(no text)')}</span>}</p>
      ) : (
        <details className="group mt-2">
          <summary className="cursor-pointer text-sm text-slate-800">
            <span className="break-words whitespace-pre-wrap group-open:hidden">{short}</span>
            <span className="ml-1 text-brand-700 group-open:hidden">{t('… show the whole message')}</span>
            <span className="hidden text-brand-700 group-open:inline">{t('Show less of the message')}</span>
          </summary>
          <p className="mt-2 text-sm break-words whitespace-pre-wrap text-slate-800">{whole}</p>
        </details>
      )}
      {email.pictures && (
        <p className="mt-2 text-xs text-amber-700">
          {email.pictures === 'later' ? t('There are pictures in this message that are still to be fetched from the mailbox.') : t('There are pictures in this message that could not be fetched. Open it in the mailbox to see them.')}
        </p>
      )}
    </>
  );
}

/** A picture that came with a message, small. A click opens it in full. */
export function PicturePreview({ file }: { file: EmailAttachmentView }) {
  return (
    <a href={`/api/mail/attachments/${file.id}`} target="_blank" rel="noreferrer" title={t('Open in a new tab')} className="block shrink-0 overflow-hidden rounded bg-slate-100 hover:opacity-80">
      {/* eslint-disable-next-line @next/next/no-img-element -- access-controlled preview served by our own route */}
      <img src={`/api/mail/attachments/${file.id}/preview`} alt={file.fileName} loading="lazy" className="h-40 w-auto max-w-56 object-contain" />
    </a>
  );
}

/** One e-mail with its text and files. `about`: what it belongs to, where that is not plain from the page. `stranger`: nobody has said yet which customer wrote it. */
export function EmailItem({ email, about, stranger = false, children }: { email: EmailView; about?: ReactNode; stranger?: boolean; children?: ReactNode }) {
  return (
    <div id={email.id} className="scroll-mt-24">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <Writer email={email} stranger={stranger} />
          <span className="ml-2 font-medium text-slate-900">{email.subject || t('(no subject)')}</span>
        </div>
        <span className="text-xs whitespace-nowrap text-slate-500">{fmtDateTime(email.sentAt)}</span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {email.direction === 'IN' ? senderOf(email) : t('{sender} to {recipients}', { sender: email.sentByName ?? (email.fromName || email.fromAddress), recipients: email.to.join(', ') })}
        {about && <> · {about}</>}
      </p>
      <LetterText email={email} />
      {email.attachments.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2 text-sm">
          {email.attachments.map((a) => (
            <li key={a.id} className={a.hasPreview ? 'rounded-md border border-slate-200 p-2' : 'rounded-md border border-slate-200 px-2 py-1'}>
              {a.hasPreview && (
                <div className="mb-1">
                  <PicturePreview file={a} />
                </div>
              )}
              {a.available ? (
                <a href={`/api/mail/attachments/${a.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                  {a.fileName}
                </a>
              ) : a.documentId ? (
                <a href={`/api/documents/${a.documentId}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                  {a.fileName}
                </a>
              ) : (
                <span className="text-slate-600">{a.fileName}</span>
              )}
              <span className="ml-1 text-xs text-slate-400">{fileSize(a.sizeBytes)}</span>
              {a.skippedReason && <span className="ml-1 text-xs text-amber-700">{retell(a.skippedReason)}</span>}
            </li>
          ))}
        </ul>
      )}
      {children && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">{children}</div>}
    </div>
  );
}

/** The request an e-mail belongs to, as a link. */
export const requestLink = (email: EmailView): ReactNode =>
  email.request ? (
    <Link href={`/support/${email.request.id}`} className="text-brand-700 hover:underline">
      {t('Request {number}', { number: email.request.requestNo })}
    </Link>
  ) : null;

/**
 * The correspondence of an order as operations and after-sales read it: what everybody at the
 * company wrote to the customer, and what the customer wrote. `reply` gives the control for
 * answering a message the customer sent, where the reader may write to them.
 */
export function EmailList({ emails, reply, about = requestLink }: { emails: EmailView[]; reply?: (email: EmailView) => ReactNode; about?: (email: EmailView) => ReactNode }) {
  return (
    <ul className="divide-y divide-slate-100">
      {emails.map((email) => (
        <li key={email.id} className="px-5 py-3">
          <EmailItem email={email} about={about(email)}>
            {email.direction === 'IN' && reply ? reply(email) : null}
          </EmailItem>
        </li>
      ))}
    </ul>
  );
}
