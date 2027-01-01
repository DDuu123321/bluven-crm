import type { FilledTemplate, MailExchange } from '@bluven/integrations';
import { t } from '#i18n';
import { letterAsTemplateAction, saveOwnTemplateAction } from '@/app/(app)/account/templates/actions';
import type { ActionFn } from '@/lib/action-types';
import { fmtDate } from '@/lib/fmt';
import { ActionForm, CancelButton, FieldError, FormMessage, SubmitButton } from './client';
import { ComposeAttachments, type AttachableDocument, type AttachmentUpload } from './compose-attachments';
import { KeepTemplate } from './keep-template';
import { LetterHead } from './letter-head';
import { MessageEditor } from './message-editor';

export interface ComposeData {
  /** What the letter is about: an order, or a request of after-sales. */
  about: { kind: 'order' | 'request'; id: string };
  /** Sends the message from the writer's own mailbox. */
  send: ActionFn;
  /** Asks the assistant for a draft. Left out where none can be asked for. */
  draft?: ActionFn;
  to: string;
  /** What was exchanged before and can be gone on with from the mailbox the letter leaves from, the latest first. */
  exchanges: MailExchange[];
  /** Files of the order that can go with the message. */
  documents: AttachableDocument[];
  /** Where a file from the computer is put into the order before it goes with the message. Left out where nobody may add files. */
  upload?: AttachmentUpload | null;
  /** Ready-made texts, the writer's own first, with this customer's details filled in. */
  templates: FilledTemplate[];
  /** Said under the list of files, where attaching one means more than sending it. */
  attachNote?: string;
  /** Said in place of the list of files where none can go with the message. */
  noFiles?: string;
  /** The writer's own signature, as HTML. It stands under every message they start. */
  signature?: string;
}

/**
 * Where a file from the computer goes before it is sent: into the order's documents, as any kind
 * of document a person may add by hand, "Other documents" unless they choose another.
 */
export function composeUpload(orderId: string, types: { id: string; key: string; label: string; isSystem: boolean; isActive?: boolean }[]): AttachmentUpload | null {
  const open = types.filter((type) => !type.isSystem && type.isActive !== false);
  const first = open.find((type) => type.key === 'other') ?? open[0];
  if (!first) return null;
  return { url: `/api/orders/${orderId}/documents`, types: open.map((type) => ({ id: type.id, label: t(type.label) })), defaultTypeId: first.id };
}

/**
 * The form for writing to the customer. Opened by itself, the letter goes on with what was
 * exchanged last unless the person starts a new e-mail. Opened from one message, it answers that
 * one, and takes a subject for it.
 */
export function Compose({ data, idPrefix, subject = '', replyTo }: { data: ComposeData; idPrefix: string; subject?: string; replyTo?: string }) {
  return (
    <ActionForm action={data.send} className="space-y-4">
      <LetterHead
        idPrefix={idPrefix}
        to={data.to}
        subject={subject}
        replyTo={replyTo}
        exchanges={data.exchanges.map((e) => ({ replyTo: e.replyTo, subject: e.subject, to: e.to, awaitsAnswer: e.awaitsAnswer, label: `${e.subject} · ${fmtDate(e.at)}` }))}
        templates={data.templates.map((template) => ({ ...template, name: template.own ? template.name : t(template.name) }))}
        draft={data.draft}
      />
      <div>
        <MessageEditor id={`${idPrefix}-body`} signature={data.signature} />
        <FieldError name="body" />
      </div>
      <div>
        {data.noFiles ? <p className="text-xs text-slate-500">{data.noFiles}</p> : <ComposeAttachments documents={data.documents} upload={data.upload ?? null} note={data.attachNote} />}
        <FieldError name="documentIds" />
      </div>
      <FormMessage />
      <KeepTemplate idPrefix={idPrefix} draft={letterAsTemplateAction.bind(null, data.about.kind, data.about.id)} save={saveOwnTemplateAction.bind(null, 'new')}>
        <CancelButton />
        <SubmitButton pendingLabel={t('Sending…')}>{t('Send')}</SubmitButton>
      </KeepTemplate>
    </ActionForm>
  );
}
