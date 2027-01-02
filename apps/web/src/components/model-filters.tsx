import Form from 'next/form';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, type BrandCount, type EquipmentCategory } from '@bluven/core';
import { t } from '#i18n';
import { withParams } from '@/lib/params';
import { FilterCheck, FilterSearch, FilterSelect } from './list-filters';
import { buttonClass, cx } from './ui';

/** What the address of a list of models narrows it down to. */
export interface ModelFilterValues {
  q: string;
  kind: string;
  brand: string;
  /** The one yes or no this list has, such as only what is in stock. */
  only: boolean;
}

/**
 * What stands above a list of models: words to search for, the maker, the one yes or no of that
 * list, and the kinds with how many there are of each. There are some ten thousand models, so the
 * list is always looked at through these.
 */
export function ModelFilters({
  path,
  values: { q, kind, brand, only },
  onlyLabel,
  kinds,
  brands,
  children,
}: {
  path: string;
  values: ModelFilterValues;
  onlyLabel: string;
  kinds: Record<EquipmentCategory, number>;
  brands: BrandCount[];
  children?: ReactNode;
}) {
  const all = EQUIPMENT_CATEGORIES.reduce((n, c) => n + kinds[c], 0);
  const kindHref = (k: string) => withParams(path, { q, kind: k, only: only ? '1' : undefined });
  const groups: [string, BrandCount[]][] = [
    [t('Makers we use'), brands.filter((b) => b.inUse)],
    [t('All other makers'), brands.filter((b) => !b.inUse)],
  ];
  return (
    <div className="border-b border-slate-100 px-5 pt-4">
      <Form action={path} scroll={false} className="flex flex-wrap items-center gap-2">
        {kind && <input type="hidden" name="kind" value={kind} />}
        <FilterSearch id="model-search" name="q" label={t('Search the models')} value={q} placeholder={t('Maker or model number')} className="min-w-56 flex-1 sm:max-w-sm" />
        <FilterSelect id="model-brand" name="brand" label={t('Maker')} value={brand}>
          <option value="">{t('All|makers')}</option>
          {brand && !brands.some((b) => b.brand === brand) && <option value={brand}>{brand}</option>}
          {groups.map(
            ([label, list]) =>
              list.length > 0 && (
                <optgroup key={label} label={label}>
                  {list.map((b) => (
                    <option key={b.brand} value={b.brand}>
                      {`${b.brand} (${b.count})`}
                    </option>
                  ))}
                </optgroup>
              ),
          )}
        </FilterSelect>
        <FilterCheck name="only" label={onlyLabel} checked={only} />
        <button type="submit" className={buttonClass('secondary')}>
          {t('Search')}
        </button>
        {(q || brand || kind || only) && (
          <Link href={path} scroll={false} className="text-xs text-slate-500 hover:text-slate-800">
            {t('Clear the search')}
          </Link>
        )}
        {children}
      </Form>
      <nav aria-label={t('Kind')} className="mt-3 flex gap-x-5 overflow-x-auto overflow-y-hidden">
        {(['', ...EQUIPMENT_CATEGORIES] as const)
          .filter((k) => !k || k === kind || kinds[k] > 0)
          .map((k) => (
            <Link
              key={k}
              href={kindHref(k)}
              scroll={false}
              aria-current={k === kind ? 'true' : undefined}
              className={cx('shrink-0 border-b-2 pb-2.5 text-[13px] font-medium whitespace-nowrap transition-colors', k === kind ? 'border-brand-600 text-slate-900' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800')}
            >
              {k ? t(EQUIPMENT_CATEGORY_LABEL[k]) : t('All models')}
              <span className="ml-1.5 text-xs font-normal text-slate-400 tabular-nums">{(k ? kinds[k] : all).toLocaleString('en-AU')}</span>
            </Link>
          ))}
      </nav>
    </div>
  );
}

/** The maker and the model number of an entry as far as its name leaves them out, then its product line. */
export function modelFacts(e: { brand: string; maker: string; series: string; model: string }, name: string): string {
  const said = name.toLowerCase();
  return [e.brand, e.series, e.model].filter((words, i, all) => words && !said.includes(words.toLowerCase()) && all.indexOf(words) === i).join(' · ');
}

/** The heading over a part of a list of models. */
export function GroupRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <tr className="bg-slate-50/80 hover:bg-slate-50/80!">
      <th colSpan={columns} scope="colgroup" className="px-5 py-1.5 text-left text-xs font-medium text-slate-500">
        {children}
      </th>
    </tr>
  );
}
