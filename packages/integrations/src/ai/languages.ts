// The languages the assistant writes in. People read the CRM in English or in Chinese, so what
// the assistant writes for colleagues is written in both in one go, and everyone sees their own.
// An administrator can choose one of the two instead. Drafts for customers are not part of this:
// they follow the customer's language.
import { LANGUAGES, type Language } from '@bluven/core/i18n';
import { S } from './shape';

export const WRITES_IN = ['both', ...LANGUAGES] as const;
export type WritesIn = (typeof WRITES_IN)[number];

export const WRITES_IN_LABEL: Record<WritesIn, string> = { both: 'English and Chinese', en: 'English only', zh: 'Chinese only' };

export const parseWritesIn = (value: unknown): WritesIn => ((WRITES_IN as readonly unknown[]).includes(value) ? (value as WritesIn) : 'both');

const NAME: Record<Language, string> = { en: 'English', zh: 'Simplified Chinese (简体中文)' };

/**
 * The part of an instruction that says in which language `what` is written. Written in both, the
 * fields themselves are in English and the same ones are given again in Chinese under "zh".
 */
export function writeIn(writesIn: WritesIn, what = ''): string {
  const subject = what ? `Write ${what}` : 'Write';
  if (writesIn !== 'both') return `${subject} in ${NAME[writesIn]}.`;
  return `${subject} in ${NAME.en}, and give the same again in ${NAME.zh} under "zh": the same content, item for item, in the words a Chinese-speaking colleague in the trade would use. Names, addresses, brands, models, numbers and units stay as they are in both.`;
}

/** The properties of an answer: `written` is asked for a second time under "zh" when both languages are written. */
export const inLanguages = (writesIn: WritesIn, written: Record<string, unknown>, rest: Record<string, unknown> = {}): Record<string, unknown> =>
  S.object({ ...written, ...rest, ...(writesIn === 'both' ? { zh: S.object(written) } : {}) });

const HAN = /[\u3400-\u9fff]/;

/**
 * Whether a text of the assistant's is in the other language than its reader's although it would
 * now be written in theirs: it dates from before both languages were written, and writing it
 * again puts that right.
 */
export function writtenForOthers(text: string, reader: Language, writesIn: WritesIn): boolean {
  return (writesIn === 'both' || writesIn === reader) && HAN.test(text) !== (reader === 'zh');
}
