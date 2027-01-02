'use client';

import { useEffect, useState } from 'react';

/** Tells the company that the page was opened. Said from the browser, so that a program that only fetches the address does not count. */
export function Opened({ path }: { path: string }) {
  useEffect(() => {
    fetch(path, { method: 'POST', keepalive: true }).catch(() => undefined);
  }, [path]);
  return null;
}

/** A number to take along to the bank, with the button that copies it. `shown`: how it is usually written, where that differs. */
export function CopyValue({ label, value, shown = value }: { label: string; value: string; shown?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-xs text-slate-500">{label}</p>
        <p className="font-medium break-words text-slate-900 tabular-nums">{shown}</p>
      </div>
      <button
        type="button"
        aria-label={`Copy: ${label}`}
        className="h-9 shrink-0 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
          } catch {
            // A browser that does not let the page copy: the number stands there to be copied by hand.
          }
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
