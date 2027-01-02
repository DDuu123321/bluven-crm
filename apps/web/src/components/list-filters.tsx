'use client';

import { useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { cx } from './ui';

/**
 * What a filter shows: what the person picked or typed, until the address changes; from then on
 * what the address says. A filter that kept its own value would go on showing it after
 * "Clear filters", over a list that is no longer filtered.
 */
function useFromAddress(value: string): [string, (next: string) => void] {
  const [state, setState] = useState<{ address: string; typed: string | null }>({ address: value, typed: null });
  // The address changed: what was typed before belongs to the list as it was.
  if (state.address !== value) setState({ address: value, typed: null });
  return [state.address === value && state.typed !== null ? state.typed : value, (typed) => setState({ address: value, typed })];
}

/**
 * One filter of a list in one control: what it filters stands in front of the choice, so that a
 * row of filters needs no labels above it. Choosing applies it at once; where scripts do not
 * run, the form's own button does.
 */
export function FilterSelect({ id, name, label, value, children }: { id: string; name: string; label: string; value: string; children: ReactNode }) {
  const [chosen, setChosen] = useFromAddress(value);
  return (
    <div className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-surface shadow-xs transition-[border-color,box-shadow] duration-150 focus-within:border-brand-500 focus-within:ring-3 focus-within:ring-brand-500/15 hover:border-slate-400/70">
      <label htmlFor={id} className="pl-3 text-xs whitespace-nowrap text-slate-500">
        {label}
      </label>
      <select
        id={id}
        name={name}
        value={chosen}
        onChange={(event) => {
          setChosen(event.currentTarget.value);
          event.currentTarget.form?.requestSubmit();
        }}
        className="h-full max-w-44 cursor-pointer truncate rounded-lg border-0 bg-surface py-0 pr-1 pl-1.5 text-sm text-slate-900 focus:outline-none"
      >
        {children}
      </select>
    </div>
  );
}

/** The words a list is searched by. */
export function FilterSearch({ id, name, label, value, placeholder, className }: { id: string; name: string; label: string; value: string; placeholder: string; className?: string }) {
  const [typed, setTyped] = useFromAddress(value);
  return (
    <div className={cx('relative', className)}>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" strokeWidth={1.75} />
      <input
        id={id}
        name={name}
        type="search"
        aria-label={label}
        value={typed}
        onChange={(event) => setTyped(event.currentTarget.value)}
        placeholder={placeholder}
        className="block h-9 w-full rounded-lg border border-slate-300 bg-surface pr-3 pl-9 text-sm text-slate-900 shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-slate-400 hover:border-slate-400/70 focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 focus:outline-none"
      />
    </div>
  );
}

/** A yes or no that narrows a list. Ticking applies it at once. */
export function FilterCheck({ name, label, checked }: { name: string; label: string; checked: boolean }) {
  const [value, setValue] = useFromAddress(checked ? '1' : '');
  return (
    <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg whitespace-nowrap border border-slate-300 bg-surface px-3 text-sm text-slate-700 shadow-xs transition-[border-color] duration-150 hover:border-slate-400/70">
      <input
        type="checkbox"
        name={name}
        value="1"
        checked={value === '1'}
        onChange={(event) => {
          const form = event.currentTarget.form;
          setValue(event.currentTarget.checked ? '1' : '');
          // The form is read once the box shows what was chosen.
          setTimeout(() => form?.requestSubmit());
        }}
        className="size-4 rounded border-slate-300 accent-brand-600"
      />
      {label}
    </label>
  );
}
