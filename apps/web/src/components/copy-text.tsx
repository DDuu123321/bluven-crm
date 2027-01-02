'use client';

import { useId, useRef, useState } from 'react';
import { t } from '#i18n';
import { Label, buttonClass } from './ui';

/** Words to take along, with the button that copies them: the address of a page, or a message ready to send. */
export function CopyText({ label, text, rows = 1 }: { label: string; text: string; rows?: number }) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-start gap-2">
        <textarea
          ref={field}
          id={id}
          readOnly
          rows={rows}
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          className="block w-full resize-none rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm wrap-anywhere text-slate-700 focus:outline-2 focus:outline-brand-500"
        />
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
            } catch {
              // A browser that does not let the page copy: the words are marked, ready to be copied by hand.
              field.current?.select();
            }
          }}
        >
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
    </div>
  );
}
