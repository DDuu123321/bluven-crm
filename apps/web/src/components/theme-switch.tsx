'use client';

import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { t } from '#i18n';
import { THEME_COOKIE, type ThemePref } from '@/lib/theme';
import { cx } from './ui';

const OPTIONS: { value: ThemePref; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System|theme', icon: Monitor },
];

/** Remembers the choice for a year and repaints the page now, without a reload. */
function applyTheme(next: ThemePref) {
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax${secure}`;
  const root = document.documentElement;
  root.dataset.themePref = next;
  root.dataset.theme = next === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : next;
}

/** Light, dark, or whatever the computer is set to. Takes effect at once and is remembered on this browser. */
export function ThemeSwitch({ initial }: { initial: ThemePref }) {
  const [pref, setPref] = useState<ThemePref>(initial);

  const choose = (next: ThemePref) => {
    setPref(next);
    applyTheme(next);
  };

  return (
    <div className="px-2 py-1.5">
      <p className="mb-1.5 text-xs font-medium text-slate-500">{t('Theme')}</p>
      <div role="group" aria-label={t('Theme')} className="grid grid-cols-3 gap-0.5 rounded-lg bg-slate-100 p-0.5 ring-1 ring-slate-200/60 ring-inset">
        {OPTIONS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={pref === value}
            onClick={() => choose(value)}
            className={cx(
              'flex items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors',
              pref === value ? 'bg-surface text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800',
            )}
          >
            <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
            {t(label)}
          </button>
        ))}
      </div>
    </div>
  );
}
