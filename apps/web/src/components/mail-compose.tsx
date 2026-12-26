import type { FilledTemplate } from '@bluven/integrations';
import { t } from '#i18n';
import type { ActionFn } from '@/lib/action-types';
import { AiDraft } from './ai-draft';
import { ActionForm, CancelButton, FieldError, FormMessage, SubmitButton } from './client';
import { ComposeAttachments, type AttachableDocument, type AttachmentUpload } from './compose-attachments';
import { MessageEditor } from './message-editor';
import { TemplatePicker } from './template-picker';
import { Input, Label } from './ui';

export interface ComposeData {
  /** Sends the message from the writer's own mailbox. */
  send: ActionFn;
  /** Asks the assistant for a draft. Left out where none can be asked for. */
  draft?: ActionFn;
  to: string;
  /** Files of the order that can go with the message. */
  documents: AttachableDocument[];
  /** Where a file from the computer is put into the order before it goes with the message. Left out where nobody may add files. */
  upload?: AttachmentUpload | null;
  /** Ready-made texts, with this order's details filled in. */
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

/** The form for writing to the customer. Used for a new message and, with a subject and a message to answer, for a reply. */
export function Compose({ data, idPrefix, subject = '', replyTo }: { data: ComposeData; idPrefix: string; subject?: string; replyTo?: string }) {
  return (
    <ActionForm action={data.send} className="space-y-4">
      {replyTo && <input type="hidden" name="replyTo" value={replyTo} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-to`}>{t('To|letter')}</Label>
          <Input id={`${idPrefix}-to`} name="to" defaultValue={data.to} autoComplete="off" />
          <FieldError name="to" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-cc`} optional>
            {t('Copy to')}
          </Label>
          <Input id={`${idPrefix}-cc`} name="cc" autoComplete="off" />
          <FieldError name="cc" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-subject`}>{t('Subject')}</Label>
        <Input id={`${idPrefix}-subject`} name="subject" defaultValue={subject} maxLength={300} />
        <FieldError name="subject" />
      </div>
      <TemplatePicker templates={data.templates.map((template) => ({ ...template, name: t(template.name) }))} subjectId={`${idPrefix}-subject`} bodyId={`${idPrefix}-body`} keepSubject={!!replyTo} />
      {data.draft && <AiDraft action={data.draft} replyTo={replyTo} subjectId={`${idPrefix}-subject`} bodyId={`${idPrefix}-body`} needsWords={!replyTo} />}
      <div>
        <MessageEditor id={`${idPrefix}-body`} signature={data.signature} />
        <FieldError name="body" />
      </div>
      <div>
        {data.noFiles ? <p className="text-xs text-slate-500">{data.noFiles}</p> : <ComposeAttachments documents={data.documents} upload={data.upload ?? null} note={data.attachNote} />}
        <FieldError name="documentIds" />
      </div>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Sending…')}>{t('Send')}</SubmitButton>
      </div>
    </ActionForm>
  );
}
