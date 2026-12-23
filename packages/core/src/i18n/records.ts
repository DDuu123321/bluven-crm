// The translator for what the services and the background process write: errors, labels,
// timeline entries, notifications. The pages have their own, with their own texts on top.
import { createTranslator, type Language, type Translator } from './index';
import { records } from './zh/records';

const made = new Map<Language, Translator>();

export function recordsTranslator(language: Language): Translator {
  let translator = made.get(language);
  if (!translator) made.set(language, (translator = createTranslator(language, records)));
  return translator;
}

export { records };
