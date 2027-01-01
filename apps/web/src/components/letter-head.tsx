'use client';

// The head of a letter: the exchange it goes on with, who it goes to, its subject, and what its
// text starts from. They hang together. Going on with an exchange keeps its subject, so that the
// customer finds the letter under the ones before; a new e-mail takes the subject of the template
// it is started from. What the person has typed themselves is not written over by either.
import { useEffect, useRef, useState } from 'react';
import { t } from '#i18n';
import type { ActionFn } from '@/lib/action-types';
import { AiDraft } from './ai-draft';
import { FieldError } from './client';
import { messageBody } from './message-body';
import { Input, Label, Select } from './ui';

/** An exchange with the customer the letter can go on with. */
export interface PickableExchange {
  /** The message it would answer. */
  replyTo: string;
  /** What it is called in the list: its subject and the day of its last message. */
  label: string;
  subject: string;
  /** Who it would go to, where that is known. */
  to: string | null;
  /** The customer wrote last. */
  awaitsAnswer: boolean;
}

export interface PickableTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  /** One of the writer's own. */
  own: boolean;
}

export function LetterHead({
  idPrefix,
  to,
  subject,
  replyTo,
  exchanges,
  templates,
  draft,
}: {
  idPrefix: string;
  to: string;
  subject: string;
  /** The one message this letter answers, when it was opened from that message. */
  replyTo?: string;
  /** The latest first. The letter goes on with that one unless the person chooses otherwise. */
  exchanges: PickableExchange[];
  templates: PickableTemplate[];
  draft?: ActionFn;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Null: nobody has chosen or typed anything here, so it follows from the rest.
  const [goesOn, setGoesOn] = useState<string | null>(null);
  const [toTyped, setTo] = useState<string | null>(null);
  const [subjectTyped, setSubject] = useState<string | null>(null);
  const [template, setTemplate] = useState('');
  const [round, setRound] = useState(0);

  // A sent letter leaves an empty form behind.
  useEffect(() => {
    const form = box.current?.closest('form');
    const clear = () => {
      setGoesOn(null);
      setTo(null);
      setSubject(null);
      setTemplate('');
      setRound((n) => n + 1);
    };
    form?.addEventListener('reset', clear);
    return () => form?.removeEventListener('reset', clear);
  }, []);

  const bodyId = `${idPrefix}-body`;
  const chosen = goesOn === '' || exchanges.some((e) => e.replyTo === goesOn) ? goesOn : null;
  const thread = replyTo ?? chosen ?? exchanges[0]?.replyTo ?? '';
  const exchange = replyTo ? undefined : exchanges.find((e) => e.replyTo === thread);
  const subjectNow = subjectTyped ?? (replyTo ? subject : exchange ? exchange.subject : templates.find((x) => x.id === template)?.subject || subject);

  function start(id: string) {
    const picked = templates.find((x) => x.id === id);
    if (!picked) return;
    const body = messageBody(bodyId);
    if (body && !body.isEmpty() && !window.confirm(t('Replace what you have written with this template?'))) return;
    body?.setText(picked.body);
    setTemplate(id);
    if (!thread && picked.subject) setSubject(null);
  }

  const option = (x: PickableTemplate) => (
    <option key={x.id} value={x.id}>
      {x.name}
    </option>
  );
  const own = templates.filter((x) => x.own);
  const shared = templates.filter((x) => !x.own);

  return (
    <div ref={box} className="space-y-4">
      {replyTo ? (
        <input type="hidden" name="replyTo" value={replyTo} />
      ) : (
        exchanges.length > 0 && (
          <div>
            <Label htmlFor={`${idPrefix}-goes-on`}>{t('Goes on with')}</Label>
            {/* A form that is emptied puts a list back to what it first showed; drawn anew it shows what is chosen. */}
            <Select key={round} id={`${idPrefix}-goes-on`} name="replyTo" value={thread} onChange={(e) => setGoesOn(e.target.value)}>
              {exchanges.map((e) => (
                <option key={e.replyTo} value={e.replyTo}>
                  {e.label}
                </option>
              ))}
              <option value="">{t('Nothing: start a new e-mail')}</option>
            </Select>
            <p className="mt-1 text-xs text-slate-500">{thread ? t('The customer finds it under the e-mails you have exchanged before.') : t('The customer gets it as an e-mail of its own.')}</p>
          </div>
        )
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-to`}>{t('To|letter')}</Label>
          <Input id={`${idPrefix}-to`} name="to" value={toTyped ?? exchange?.to ?? to} onChange={(e) => setTo(e.target.value)} autoComplete="off" />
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
        <Input id={`${idPrefix}-subject`} name="subject" value={subjectNow} onChange={(e) => setSubject(e.target.value)} maxLength={300} />
        <FieldError name="subject" />
      </div>
      <div>
        <div className="mb-1.5 flex items-baseline justify-between gap-3 text-xs">
          <label htmlFor={`${bodyId}-template`} className="font-medium text-slate-600">
            {t('Start from a template')}
            <span className="ml-1 font-normal text-slate-400">{t('optional')}</span>
          </label>
          <a href="/account/templates" target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
            {t('My templates')}
          </a>
        </div>
        {templates.length > 0 ? (
          <Select key={round} id={`${bodyId}-template`} value={template} onChange={(e) => start(e.target.value)}>
            <option value="">{t('Choose a template…')}</option>
            {own.length > 0 && shared.length > 0 ? (
              <>
                <optgroup label={t('My templates')}>{own.map(option)}</optgroup>
                <optgroup label={t('For everybody')}>{shared.map(option)}</optgroup>
              </>
            ) : (
              templates.map(option)
            )}
          </Select>
        ) : (
          <p className="text-xs text-slate-500">{t('None yet. Write the e-mail, then keep it as a template below.')}</p>
        )}
      </div>
      {draft && (
        <AiDraft
          action={draft}
          replyTo={thread}
          bodyId={bodyId}
          needsWords={replyTo ? false : !exchange?.awaitsAnswer}
          // An answer keeps the subject of its exchange.
          onSubject={(value) => {
            if (!thread || !subjectNow.trim()) setSubject(value);
          }}
        />
      )}
    </div>
  );
}
