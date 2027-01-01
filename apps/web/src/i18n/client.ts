// `#i18n` for components that also run in the browser. Their texts travel to the browser with the
// code, so they have a catalogue of their own and the rest stays on the server.
import { use } from 'react';
import { createTranslator, type Language, type Translator, type Values } from '@bluven/core/i18n';
import { LanguageContext, browserLanguage } from './language-context';
import { client } from './zh/client';

const translators: Record<Language, Translator> = { en: createTranslator('en'), zh: createTranslator('zh', client) };

function current(): Translator {
  // While the server draws the first version of the page, the language comes from the root layout. In
  // the browser it is the one the layout has left there, which holds in event handlers too.
  // eslint-disable-next-line react-hooks/rules-of-hooks -- `use` reads a context wherever rendering happens, unlike the other hooks.
  const language = typeof document === 'undefined' ? use(LanguageContext) : browserLanguage();
  return translators[language];
}

/** A text of the interface in the language of the page: t('{n} files', { n }). */
export const t = (text: string, values?: Values): string => current().t(text, values);

/** A text that was made elsewhere, such as a label or an error, in the language of the page. */
export const retell = (text: string): string => current().retell(text);

/** The text of a letter: somebody's own words, and a mark in the language of the page where a picture stands. */
export const letter = (text: string): string => current().letter(text);

export const pageLanguage = (): Language => current().language;

export { rich } from './rich';
