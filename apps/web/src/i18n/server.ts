// `#i18n` for components that run on the server only.
//
// Which language it is, is known once the person is: requireSession() settles it for the request
// before a page draws anything. From then on any component or helper can ask for a text without
// being handed a translator. React keeps the choice apart for every request.
//
// Server Actions and route handlers are not part of drawing a page. They take the translator of
// the person asking, see `translatorFor`.
import 'server-only';
import { cache } from 'react';
import { createTranslator, type Language, type Translator, type Values } from '@bluven/core/i18n';
import { records } from '@bluven/core/i18n/records';
import { client } from './zh/client';
import { pages } from './zh/pages';

const translators: Record<Language, Translator> = { en: createTranslator('en'), zh: createTranslator('zh', records, client, pages) };

export const translatorFor = (language: Language): Translator => translators[language];

const chosen = cache((): { language: Language } => ({ language: 'en' }));

/** Settles the language for the rest of the request. */
export function setPageLanguage(language: Language): void {
  chosen().language = language;
}

export const pageLanguage = (): Language => chosen().language;

/** A text of the interface in the language of the page: t('{n} files', { n }). */
export const t = (text: string, values?: Values): string => translators[pageLanguage()].t(text, values);

/** A text that was made elsewhere, such as a label or an entry in the database, in the language of the page. */
export const retell = (text: string): string => translators[pageLanguage()].retell(text);

/** The text of a letter: somebody's own words, and a mark in the language of the page where a picture stands. */
export const letter = (text: string): string => translators[pageLanguage()].letter(text);

export { rich } from './rich';
