import type { FilledTemplate } from '@bluven/integrations';
import type { ActionFn } from '@/lib/action-types';
import { AiDraft } from './ai-draft';
import { ActionForm, CancelButton, FieldError, FormMessage, SubmitButton } from './client';
import { TemplatePicker } from './template-picker';
import { Input, Label, Textarea } from './ui';

const size = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export interface ComposeData {
  /** Sends the message from the writer's own mailbox. */
  send: ActionFn;
  /** Asks the assistant for a draft. Left out where none can be asked for. */
  draft?: ActionFn;
  to: string;
  /** Files of the order that can go with the message. */
  documents: { id: string; fileName: string; label: string; sizeBytes: number }[];
  /** Ready-made texts, with this order's details filled in. */
  templates: FilledTemplate[];
  /** Said under the list of files, where attaching one means more than sending it. */
  attachNote?: string;
}

/** The form for writing to the customer. Used for a new message and, with a subject and a message to answer, for a reply. */
export function Compose({ data, idPrefix, subject = '', replyTo }: { data: ComposeData; idPrefix: string; subject?: string; replyTo?: string }) {
  return (
    <ActionForm action={data.send} className="space-y-4">
      {replyTo && <input type="hidden" name="replyTo" value={replyTo} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-to`}>To</Label>
          <Input id={`${idPrefix}-to`} name="to" defaultValue={data.to} autoComplete="off" />
          <FieldError name="to" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-cc`} optional>
            Copy to
          </Label>
          <Input id={`${idPrefix}-cc`} name="cc" autoComplete="off" />
          <FieldError name="cc" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-subject`}>Subject</Label>
        <Input id={`${idPrefix}-subject`} name="subject" defaultValue={subject} maxLength={300} />
        <FieldError name="subject" />
      </div>
      <TemplatePicker templates={data.templates} subjectId={`${idPrefix}-subject`} bodyId={`${idPrefix}-body`} keepSubject={!!replyTo} />
      {data.draft && <AiDraft action={data.draft} replyTo={replyTo} subjectId={`${idPrefix}-subject`} bodyId={`${idPrefix}-body`} needsWords={!replyTo} />}
      <div>
        <Label htmlFor={`${idPrefix}-body`}>Message</Label>
        <Textarea id={`${idPrefix}-body`} name="body" rows={10} />
        <FieldError name="body" />
      </div>
      {data.documents.length > 0 && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-slate-700">Attach files of this order</legend>
          <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
            {data.documents.map((d) => (
              <label key={d.id} className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" name="documentIds" value={d.id} className="size-4 rounded border-slate-300" />
                <span className="min-w-0 truncate">{d.fileName}</span>
                <span className="shrink-0 text-xs text-slate-400">
                  {d.label} · {size(d.sizeBytes)}
                </span>
              </label>
            ))}
          </div>
          {data.attachNote && <p className="mt-1 text-xs text-slate-500">{data.attachNote}</p>}
          <FieldError name="documentIds" />
        </fieldset>
      )}
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel="Sending…">Send</SubmitButton>
      </div>
    </ActionForm>
  );
}
