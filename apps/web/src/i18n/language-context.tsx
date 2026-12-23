'use client';

import { createContext, type ReactNode } from 'react';
import type { Language } from '@bluven/core/i18n';

/** The language of the page, for components that also run in the browser. Set once, by the root layout. */
export const LanguageContext = createContext<Language>('en');

// A browser shows one page to one person, so there it can simply be remembered. The attribute on
// <html> says the same, but not yet while React replaces a page that was not found.
const shown: { language: Language | null } = { language: null };

export const browserLanguage = (): Language => shown.language ?? (document.documentElement.lang.startsWith('zh') ? 'zh' : 'en');

function remember(language: Language): void {
  if (typeof document !== 'undefined') shown.language = language;
}

export function LanguageProvider({ language, children }: { language: Language; children: ReactNode }) {
  remember(language);
  return <LanguageContext value={language}>{children}</LanguageContext>;
}
