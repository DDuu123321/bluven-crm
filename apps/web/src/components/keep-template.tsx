'use client';

// Keeps the letter that is being written as a template of one's own. What it says about this
// customer comes back as fields, and the person reads the text before anything is saved.
import { useRef, useState, type ReactNode } from 'react';
import { t } from '#i18n';
import type { ActionFn, ActionResult } from '@/lib/action-types';
import { Input, Label, Textarea, buttonClass } from './ui';
import { useWaiting } from './waiting';

interface Draft {
  name: string;
  subject: string;
  body: string;
  /** The customer's first name, which still stands in the text. */
  left: string | null;
}

/** The last row of a letter: keeping it as a template on one side, its own buttons on the other. */
export function KeepTemplate({ draft, save, idPrefix, children }: { draft: ActionFn; save: ActionFn; idPrefix: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pending, start] = useWaiting();
  const [kept, setKept] = useState<Draft | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const errors = result && !result.ok ? (result.fieldErrors ?? {}) : {};

  const ask = (action: ActionFn, data: FormData, then: (answer: Extract<ActionResult, { ok: true }>) => void) => {
    setResult(null);
    start(async () => {
      let answer: ActionResult;
      try {
        answer = await action(data);
      } catch {
        answer = { ok: false, error: t('Could not reach the server. Check your connection and try again.') };
      }
      if (answer.ok) then(answer);
      else setResult(answer);
    });
  };

  function read() {
    const form = box.current?.closest('form');
    if (!form) return;
    const written = new FormData(form);
    const data = new FormData();
    data.set('subject', String(written.get('subject') ?? ''));
    data.set('bodyHtml', String(written.get('bodyHtml') ?? ''));
    ask(draft, data, ({ data: found }) => {
      const subject = typeof found?.subject === 'string' ? found.subject : '';
      setKept({ name: subject.replace(/\{\{[^}]*\}\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 80), subject, body: typeof found?.body === 'string' ? found.body : '', left: typeof found?.left === 'string' ? found.left : null });
    });
  }

  function keep() {
    if (!kept) return;
    const data = new FormData();
    for (const field of ['name', 'subject', 'body'] as const) data.set(field, kept[field]);
    ask(save, data, (answer) => {
      setKept(null);
      setResult(answer);
    });
  }

  const error = (field: string) =>
    errors[field] && (
      <p role="alert" className="mt-1 text-xs text-red-600">
        {errors[field]}
      </p>
    );

  return (
    <div ref={box} className="space-y-3">
      {kept && (
        <div
          role="group"
          aria-label={t('Keep as my template')}
          className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5"
          onKeyDown={(e) => {
            // Enter in one of these fields keeps the template; it must not send the e-mail.
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
              e.preventDefault();
              if (!pending) keep();
            }
          }}
        >
          <p className="text-xs text-slate-600">{t('What stands in {{double braces}} is filled in with the next customer’s own details when you use it.')}</p>
          <div>
            <Label htmlFor={`${idPrefix}-keep-name`}>{t('Name of the template')}</Label>
            <Input id={`${idPrefix}-keep-name`} value={kept.name} onChange={(e) => setKept({ ...kept, name: e.target.value })} maxLength={80} autoFocus />
            {error('name')}
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-keep-subject`} optional>
              {t('Subject of a new e-mail')}
            </Label>
            <Input id={`${idPrefix}-keep-subject`} value={kept.subject} onChange={(e) => setKept({ ...kept, subject: e.target.value })} maxLength={300} />
            {error('subject')}
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-keep-body`}>{t('Text')}</Label>
            <Textarea id={`${idPrefix}-keep-body`} rows={8} value={kept.body} onChange={(e) => setKept({ ...kept, body: e.target.value })} />
            {error('body')}
          </div>
          {kept.left && <p className="text-xs text-amber-700">{t('The name {name} still stands in the text. Take it out if the template is for other customers too.', { name: kept.left })}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setKept(null)}>
              {t('Cancel')}
            </button>
            <button type="button" className={buttonClass('primary', 'sm')} disabled={pending} onClick={keep}>
              {pending ? t('Saving…') : t('Save the template')}
            </button>
          </div>
        </div>
      )}
      {result && !(kept && Object.keys(errors).length > 0) && (
        <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-xs text-emerald-700' : 'text-xs text-red-600'}>
          {result.ok ? result.message : result.error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {kept ? (
          <span />
        ) : (
          <button type="button" disabled={pending} onClick={read} className={buttonClass('link')}>
            <span className="text-sm">{t('Keep as my template')}</span>
          </button>
        )}
        <div className="flex gap-2">{children}</div>
      </div>
    </div>
  );
}
