'use client';

import { useEffect } from 'react';
import { LANGUAGES, LANGUAGE_LABEL, type Language } from '@bluven/core/i18n';
import { pageLanguage, t } from '#i18n';
import { chooseLanguageAction } from '@/app/login/actions';
import { cx } from './ui';
import { useWaiting } from './waiting';

/**
 * English or Chinese, each by its own name so that it can be found from either. The page is loaded
 * afresh: every text on it changes, those already in the browser included.
 */
export function LanguageSwitch({ bare }: { /** Without the heading, for the sign-in page. */ bare?: boolean }) {
  const current = pageLanguage();
  const [pending, start] = useWaiting();

  const choose = (next: Language) => {
    if (next === current) return;
    start(async () => {
      const result = await chooseLanguageAction(next).catch(() => null);
      if (result?.ok) window.location.reload();
    });
  };

  return (
    <div className={bare ? 'w-40' : 'px-2 py-1.5'}>
      {!bare && <p className="mb-1.5 text-xs font-medium text-slate-500">{t('Language')}</p>}
      <div role="group" aria-label={t('Language')} className="grid grid-cols-2 gap-0.5 rounded-lg bg-slate-100 p-0.5 ring-1 ring-slate-200/60 ring-inset">
        {LANGUAGES.map((language) => (
          <button
            key={language}
            type="button"
            lang={language === 'zh' ? 'zh-CN' : 'en-AU'}
            aria-pressed={current === language}
            disabled={pending}
            onClick={() => choose(language)}
            className={cx(
              'rounded-md py-1 text-xs font-medium transition-colors',
              current === language ? 'bg-surface text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800',
            )}
          >
            {LANGUAGE_LABEL[language]}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Loads the page afresh when the browser still holds one in the other language: after signing in
 * as somebody who reads the CRM in another language, or after switching it in another tab.
 */
export function LanguageCheck({ language }: { language: Language }) {
  useEffect(() => {
    if (pageLanguage() !== language) window.location.reload();
  }, [language]);
  return null;
}
