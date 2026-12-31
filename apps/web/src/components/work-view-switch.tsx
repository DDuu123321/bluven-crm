'use client';

import Link from 'next/link';
import { LayoutList, SquareKanban, type LucideIcon } from 'lucide-react';
import { t } from '#i18n';
import { WORK_VIEW_COOKIE, type WorkView } from '@/lib/work-view';
import { cx } from './ui';

const OPTIONS: { value: WorkView; label: string; icon: LucideIcon }[] = [
  { value: 'list', label: 'List|view', icon: LayoutList },
  { value: 'board', label: 'Board', icon: SquareKanban },
];

/** Remembers the choice for a year, so that the workbench opens the way it was left. */
function remember(view: WorkView) {
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${WORK_VIEW_COOKIE}=${view}; path=/; max-age=31536000; samesite=lax${secure}`;
}

/** Lists or board. Each is a link, so the address says which one is shown. */
export function WorkViewSwitch({ current, hrefs }: { current: WorkView; hrefs: Record<WorkView, string> }) {
  return (
    <div role="group" aria-label={t('View')} className="inline-grid grid-cols-2 gap-0.5 rounded-lg bg-slate-100 p-0.5 ring-1 ring-slate-200/60 ring-inset">
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <Link
          key={value}
          href={hrefs[value]}
          aria-current={current === value ? 'true' : undefined}
          onClick={() => remember(value)}
          className={cx('flex items-center justify-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors', current === value ? 'bg-surface text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800')}
        >
          <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
          {t(label)}
        </Link>
      ))}
    </div>
  );
}
