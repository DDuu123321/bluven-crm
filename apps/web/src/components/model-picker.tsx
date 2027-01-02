'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Search, Star } from 'lucide-react';
import { t } from '#i18n';
import { Badge, buttonClass, cx } from './ui';

/** A model as a field for choosing one offers it. */
export interface FoundModel {
  id: string;
  name: string;
  /** The maker, the product line and the model number, as far as the name does not say them. */
  facts: string;
  size: string | null;
  /** The company works with it. */
  ours: boolean;
  /** How many are free on our shelves. Null: not asked, or not for this person to know. */
  free: number | null;
}
export interface FoundModels {
  total: number;
  kinds: Record<string, number>;
  rows: FoundModel[];
}

const KINDS = [
  ['', () => t('All|kinds')],
  ['PANEL', () => t('Panels')],
  ['INVERTER', () => t('Inverters')],
  ['BATTERY', () => t('Batteries')],
  ['OTHER', () => t('Other equipment')],
] as const;

/** So long nobody types on, and the search starts. */
const PAUSE_MS = 180;

/**
 * Chooses a model out of all there are, by typing part of its name or number. The list stands below
 * the field and not over the page, so that a window it is in shows all of it. What the company works
 * with comes first. The choice goes into the surrounding form as `name`.
 */
export function ModelPicker({
  id,
  name,
  chosen: first = null,
  start = '',
  except = [],
  free = false,
  placeholder,
  label,
  onChoose,
}: {
  id: string;
  name: string;
  /** What is chosen to begin with. */
  chosen?: { id: string; name: string } | null;
  /** What is searched for to begin with. */
  start?: string;
  /** Entries that cannot be chosen, such as those a list has already. */
  except?: readonly string[];
  /** Say how many are free on our shelves. */
  free?: boolean;
  /** What stands in the empty field, such as what it means to leave it so. */
  placeholder?: string;
  /** The name of the field, where no label of its own stands over it. */
  label?: string;
  /** Told of every choice, and with null when it is taken back. */
  onChoose?: (model: { id: string; name: string } | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [chosen, setChosen] = useState<Pick<FoundModel, 'id' | 'name'> | null>(first);
  const [q, setQ] = useState(start);
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [answer, setAnswer] = useState<{ found: FoundModels | null; problem: boolean }>({ found: null, problem: false });
  const not = except.join(',');

  useEffect(() => {
    if (!open) return;
    const stop = new AbortController();
    const wait = setTimeout(async () => {
      const params = new URLSearchParams({ q, kind, ...(free ? { free: '1' } : {}) });
      for (const entry of not ? not.split(',') : []) params.append('not', entry);
      try {
        const res = await fetch(`/api/equipment/search?${params.toString()}`, { signal: stop.signal });
        const body = (await res.json()) as { ok: boolean; data?: FoundModels };
        setAnswer({ found: body.data ?? null, problem: !body.ok });
      } catch {
        if (!stop.signal.aborted) setAnswer({ found: null, problem: true });
      }
    }, PAUSE_MS);
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [open, q, kind, free, not]);

  // A form that is put back has what it had to begin with.
  const [firstId, firstName] = [first?.id, first?.name];
  useEffect(() => {
    const form = box.current?.closest('form');
    if (!form) return;
    const putBack = () => {
      setChosen(firstId ? { id: firstId, name: firstName ?? '' } : null);
      setQ(start);
      setKind('');
      setOpen(false);
    };
    form.addEventListener('reset', putBack);
    return () => form.removeEventListener('reset', putBack);
  }, [firstId, firstName, start]);

  const rows = answer.found?.rows ?? [];
  const at = Math.min(active, rows.length - 1);
  const focusField = () => setTimeout(() => document.getElementById(id)?.focus());
  const choose = (model: FoundModel) => {
    setChosen(model);
    onChoose?.(model);
    setOpen(false);
    focusField();
  };

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return setOpen(true);
      const next = Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      // Never the whole form from inside this field: it would go off without the choice.
      event.preventDefault();
      if (open && rows[at]) choose(rows[at]);
    } else if (event.key === 'Escape' && open) {
      // Only the list: the window this is in stays open.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div
      ref={box}
      onBlur={(event) => {
        // Going on to another field closes the list. Pressing a button does not: it would move away from under the pointer.
        const next = event.relatedTarget;
        if (next instanceof HTMLElement && !box.current?.contains(next) && next.matches('input, select, textarea')) setOpen(false);
      }}
    >
      <input type="hidden" name={name} value={chosen?.id ?? ''} />
      {chosen ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-300 bg-surface px-3 py-1.5 shadow-xs">
          <span className="min-w-0 text-sm font-medium break-words text-slate-900">{chosen.name}</span>
          <button
            type="button"
            id={id}
            aria-label={t('Choose another than {name}', { name: chosen.name })}
            className={buttonClass('ghost', 'sm')}
            onClick={() => {
              setChosen(null);
              onChoose?.(null);
              setOpen(true);
              setActive(0);
              focusField();
            }}
          >
            {t('Change')}
          </button>
        </div>
      ) : (
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" strokeWidth={1.75} />
          <input
            id={id}
            type="text"
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && rows.length > 0 ? `${listId}-${at}` : undefined}
            autoComplete="off"
            spellCheck={false}
            value={q}
            placeholder={placeholder ?? t('Maker or model number')}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(event) => {
              setQ(event.target.value);
              setActive(0);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
            className="block h-9 w-full rounded-lg border border-slate-300 bg-surface pr-3 pl-9 text-sm text-slate-900 shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-slate-400 hover:border-slate-400/70 focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 focus:outline-none"
          />
        </div>
      )}
      {open && !chosen && (
        <div className="mt-1.5 overflow-hidden rounded-lg border border-slate-200 bg-surface shadow-sm">
          <div className="flex flex-wrap gap-1 border-b border-slate-100 p-1.5" role="group" aria-label={t('Kind')}>
            {KINDS.filter(([k]) => !k || k === kind || (answer.found?.kinds[k] ?? 0) > 0).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setKind(k);
                  setActive(0);
                }}
                className={cx('rounded-md px-2 py-1 text-xs font-medium transition-colors', kind === k ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-600/20 ring-inset' : 'text-slate-600 hover:bg-slate-100')}
              >
                {label()}
                {k && <span className="ml-1 text-slate-400 tabular-nums">{answer.found?.kinds[k]?.toLocaleString('en-AU')}</span>}
              </button>
            ))}
          </div>
          <ul id={listId} role="listbox" aria-label={t('Models')} className="max-h-64 overflow-y-auto py-1">
            {rows.map((model, i) => (
              <li
                key={model.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === at}
                // The pointer leaves the field where it is, so that the list does not close before the click.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => i !== at && setActive(i)}
                onClick={() => choose(model)}
                className={cx('flex cursor-pointer items-start justify-between gap-3 px-3 py-1.5', i === at && 'bg-slate-100')}
              >
                <span className="min-w-0">
                  <span className="block text-sm break-words text-slate-900">
                    {model.name}
                    {model.ours && <Star aria-label={t('One of the models we use')} className="ml-1.5 inline size-3 -translate-y-px fill-amber-400 text-amber-400" />}
                  </span>
                  {(model.facts || model.size) && <span className="block text-xs text-slate-500">{[model.size, model.facts].filter(Boolean).join(' · ')}</span>}
                </span>
                {!!model.free && <Badge tone="green">{t('{n} free', { n: model.free })}</Badge>}
              </li>
            ))}
          </ul>
          <p className="border-t border-slate-100 px-3 py-1.5 text-xs text-slate-500" role="status">
            {answer.problem
              ? t('The models could not be read. Check your connection and type again.')
              : !answer.found
                ? t('Searching…')
                : rows.length === 0
                  ? t('No model matches. Try fewer letters, or only the number.')
                  : answer.found.total > rows.length
                    ? t('{n} of {total} shown. Type more to narrow them down.', { n: rows.length, total: answer.found.total.toLocaleString('en-AU') })
                    : t('The models with a star are the ones we use.')}
          </p>
        </div>
      )}
    </div>
  );
}
