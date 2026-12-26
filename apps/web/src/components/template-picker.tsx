'use client';

// Puts a ready-made text into the subject and message fields of the form it sits in.
import { useEffect, useRef, useState } from 'react';
import { t } from '#i18n';
import { messageBody } from './message-body';

export interface PickableTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
}

export function TemplatePicker({ templates, subjectId, bodyId, keepSubject }: { templates: PickableTemplate[]; subjectId: string; bodyId: string; keepSubject: boolean }) {
  const [chosen, setChosen] = useState('');
  const box = useRef<HTMLDivElement>(null);
  // A sent message leaves an empty form behind, with no template chosen.
  useEffect(() => {
    const form = box.current?.closest('form');
    const clear = () => setChosen('');
    form?.addEventListener('reset', clear);
    return () => form?.removeEventListener('reset', clear);
  }, [templates.length]);
  if (templates.length === 0) return null;

  function use(id: string) {
    const template = templates.find((t) => t.id === id);
    if (!template) return;
    const body = messageBody(bodyId);
    const subject = document.getElementById(subjectId) as HTMLInputElement | null;
    if (body && !body.isEmpty() && !window.confirm(t('Replace what you have written with this template?'))) {
      setChosen('');
      return;
    }
    body?.setText(template.body);
    // A reply stays in its conversation; a new e-mail takes the template's subject.
    if (subject && template.subject && !keepSubject) subject.value = template.subject;
    setChosen(id);
  }

  return (
    <div ref={box}>
      <label htmlFor={`${bodyId}-template`} className="mb-1 block text-xs font-medium text-slate-600">
        {t('Start from a template')}{' '}<span className="font-normal text-slate-400">{t('optional')}</span>
      </label>
      <select
        id={`${bodyId}-template`}
        value={chosen}
        onChange={(e) => use(e.target.value)}
        className="block h-9 w-full rounded-md border border-slate-300 bg-surface px-3 pr-8 text-sm text-slate-900"
      >
        <option value="">{t('Choose a template…')}</option>
        {templates.map((template) => (
          <option key={template.id} value={template.id}>
            {template.name}
          </option>
        ))}
      </select>
    </div>
  );
}
