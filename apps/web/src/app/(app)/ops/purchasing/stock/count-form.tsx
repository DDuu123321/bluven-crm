'use client';

import { useMemo, useRef, useSyncExternalStore, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton, WhenFieldError } from '@/components/client';
import { Badge, Checkbox, Input, cx } from '@/components/ui';
import { recordStockCountAction } from '../../actions';

/** A model on the page of a warehouse. */
export interface CountRow {
  id: string;
  name: string;
  facts: string;
  size: string | null;
  isActive: boolean;
  onShelf: number;
  held: number;
  free: number;
  /** The heading it stands under. */
  group: string;
}

type Typed = Record<string, { name: string; count: string }>;

/** What has been typed and not saved, by warehouse. Also kept by the browser for as long as the tab is open, so that a reload does not lose an hour of counting. */
const kept = new Map<string, string>();
const listeners = new Set<() => void>();
const NOTHING = '{}';

function readKept(key: string): string {
  if (!kept.has(key)) {
    try {
      kept.set(key, window.sessionStorage.getItem(key) ?? NOTHING);
    } catch {
      kept.set(key, NOTHING);
    }
  }
  return kept.get(key)!;
}

function keep(key: string, typed: Typed): void {
  const text = JSON.stringify(typed);
  kept.set(key, text);
  try {
    window.sessionStorage.setItem(key, text);
  } catch {
    // Without the browser's memory it still lasts until the page is left.
  }
  for (const tell of listeners) tell();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => listeners.delete(tell);
};

/**
 * The shelves of a warehouse, and the count of them. The list is one page of very many models, so
 * what was typed stays while it is searched and leafed through, and everything typed is saved
 * together. Below the list stands what was counted and is not on the page just now.
 */
export function CountForm({ warehouseId, rows, counting, counted }: { warehouseId: string; rows: CountRow[]; counting: boolean; counted: boolean }) {
  const key = `count-${warehouseId}`;
  const text = useSyncExternalStore(subscribe, () => readKept(key), () => NOTHING);
  const typed = useMemo(() => JSON.parse(text) as Typed, [text]);
  const body = useRef<HTMLTableSectionElement>(null);
  const shown = new Set(rows.map((r) => r.id));
  const entered = Object.entries(typed);
  const elsewhere = entered.filter(([id]) => !shown.has(id));

  const type = (row: CountRow, count: string) => {
    const { [row.id]: _, ...others } = typed;
    keep(key, count.trim() ? { ...others, [row.id]: { name: row.name, count } } : others);
  };
  const forget = (id: string) => {
    const { [id]: _, ...others } = typed;
    keep(key, others);
  };
  // Whoever counts goes down the list with Enter. Saving is a button of its own.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const fields = [...(body.current?.querySelectorAll<HTMLInputElement>('input[data-count]') ?? [])];
    fields[fields.indexOf(event.currentTarget) + 1]?.focus();
  };

  return (
    <ActionForm
      action={async (formData) => {
        const result = await recordStockCountAction(warehouseId, formData);
        if (result.ok) keep(key, {});
        return result;
      }}
    >
      <table className="w-full table-fixed border-collapse text-left text-sm">
        <colgroup>
          <col />
          <col className="hidden w-40 lg:table-column" />
          <col className="w-20 sm:w-24" />
          <col className="hidden w-28 sm:table-column" />
          <col className="hidden w-24 sm:table-column" />
          {counting && <col className="w-28 sm:w-36" />}
        </colgroup>
        <thead>
          <tr className="border-b border-slate-200 text-xs text-slate-500">
            <th scope="col" className="py-2.5 pr-3 pl-5 font-medium">
              {t('Model|equipment')}
            </th>
            <th scope="col" className="hidden px-3 py-2.5 font-medium lg:table-cell">
              {t('Size|equipment')}
            </th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">
              {t('On record')}
            </th>
            <th scope="col" className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">
              {t('Kept for jobs')}
            </th>
            <th scope="col" className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">
              {t('Free')}
            </th>
            {counting && (
              <th scope="col" className="py-2.5 pr-5 pl-3 text-right font-medium">
                {t('Counted')}
              </th>
            )}
          </tr>
        </thead>
        <tbody ref={body} className="divide-y divide-slate-100">
          {rows.map((r, i) => (
            <Row key={r.id} row={r} heading={rows[i - 1]?.group === r.group ? null : r.group} counting={counting}>
              {counting && (
                <td className="py-2 pr-5 pl-3 text-right align-top">
                  <Input
                    data-count
                    name={`count-${r.id}`}
                    inputMode="numeric"
                    autoComplete="off"
                    aria-label={t('Counted: {equipment}', { equipment: r.name })}
                    value={typed[r.id]?.count ?? ''}
                    onChange={(event) => type(r, event.target.value)}
                    onKeyDown={onKeyDown}
                    className={cx('ml-auto w-20! text-right tabular-nums sm:w-24!', typed[r.id] && 'border-brand-500! bg-brand-50/50')}
                  />
                </td>
              )}
            </Row>
          ))}
        </tbody>
      </table>
      {counting && (
        <div className="sticky bottom-0 z-10 space-y-3 rounded-b-xl border-t border-slate-200 bg-surface px-5 py-3">
          {elsewhere.length > 0 && (
            <div>
              <p className="text-xs text-slate-500">{t('Also counted, on other pages of the list:')}</p>
              <ul className="mt-1 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                {elsewhere.map(([id, { name, count }]) => (
                  <li key={id} className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 py-0.5 pr-1 pl-2 text-xs text-slate-700">
                    <input type="hidden" name={`count-${id}`} value={count} />
                    {name}: <b className="font-semibold tabular-nums">{count}</b>
                    <button type="button" onClick={() => forget(id)} aria-label={t('Forget the count of {equipment}', { equipment: name })} className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700">
                      <X aria-hidden className="size-3" />
                    </button>
                    <FieldError name={`count-${id}`} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <FieldError name="counts" />
          {/* Offered when a count is below what is held for jobs: the CRM cannot know whether the goods are on a site. */}
          <WhenFieldError name="takeBackKept">
            <div className="rounded-lg bg-amber-50 px-3.5 py-3 ring-1 ring-amber-600/25 ring-inset">
              <Checkbox name="takeBackKept" label={t('None of them went to a customer: they are not there. Take the difference back from what the CRM kept for jobs, the job accepted last first. Those jobs are told, and what they miss is to order again.')} />
              <FieldError name="takeBackKept" />
            </div>
          </WhenFieldError>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-56 flex-1 items-center gap-2">
              <label htmlFor="count-note" className="shrink-0 text-[13px] font-medium text-slate-700">
                {t('Note')}
              </label>
              <Input id="count-note" name="note" maxLength={500} placeholder={counted ? t('For example: end of month count') : t('Opening stock')} className="max-w-md" />
              <FieldError name="note" />
            </div>
            <span className="text-xs text-slate-500">{entered.length === 0 ? t('Nothing entered yet') : entered.length === 1 ? t('1 model counted') : t('{n} models counted', { n: entered.length })}</span>
            <SubmitButton pendingLabel={t('Saving…')}>{t('Save the count')}</SubmitButton>
          </div>
          <FormMessage />
        </div>
      )}
    </ActionForm>
  );
}

/** A model with how many there are. On a telephone what is held and free stands under its name. */
function Row({ row: r, heading, counting, children }: { row: CountRow; heading: string | null; counting: boolean; children: React.ReactNode }) {
  return (
    <>
      {heading && (
        <tr className="bg-slate-50/80">
          <th colSpan={2} scope="colgroup" className="px-5 py-1.5 text-left text-xs font-medium text-slate-500">
            {heading}
          </th>
          {/* As many cells as there are columns at this width. One more, and the table makes room for it out of the names. */}
          <td className="hidden lg:table-cell" />
          <td colSpan={2} className="hidden sm:table-cell" />
          {counting && <td />}
        </tr>
      )}
      <tr className={cx('transition-colors hover:bg-slate-50/70', !r.isActive && 'opacity-60')}>
        <td className="py-2.5 pr-3 pl-5 align-top">
          <Link href={`/ops/purchasing/stock/models/${r.id}`} className="font-medium break-words text-slate-900 hover:text-brand-700">
            {r.name}
          </Link>
          {!r.isActive && (
            <span className="ml-1.5">
              <Badge>{t('Switched off')}</Badge>
            </span>
          )}
          {(r.facts || r.size) && (
            <span className="block text-xs break-words text-slate-500">
              {r.size && <span className={cx('lg:hidden', r.facts && "after:content-['_·_']")}>{r.size}</span>}
              {r.facts}
            </span>
          )}
          {(r.held !== 0 || r.free !== 0) && <span className="block text-xs text-slate-500 sm:hidden">{t('{held} kept for jobs, {free} free', { held: r.held, free: r.free })}</span>}
          <FieldError name={`count-${r.id}`} />
        </td>
        <td className="hidden px-3 py-2.5 align-top text-slate-600 lg:table-cell">{r.size ?? <span className="text-slate-300">—</span>}</td>
        <Figure value={r.onShelf} />
        <Figure value={r.held} className="hidden sm:table-cell" />
        <Figure value={r.free} strong className="hidden sm:table-cell" />
        {children}
      </tr>
    </>
  );
}

/** A number of units. A nought is light, so that the eye finds what is there. */
function Figure({ value, strong, className }: { value: number; strong?: boolean; className?: string }) {
  return <td className={cx('px-3 py-2.5 text-right align-top tabular-nums', value < 0 ? 'font-medium text-red-700' : value === 0 ? 'text-slate-300' : strong ? 'font-semibold text-slate-900' : 'text-slate-700', className)}>{value}</td>;
}
