import 'server-only';
import * as core from '@bluven/core';
import { chineseDate } from '@bluven/core/i18n';
import { pageLanguage, retell, t } from '#i18n';

const { getConfig, localDateString, localDateTimeInput } = core;

const tz = () => getConfig().timeZone;

/** A date the way the reader writes it: "9 Nov 2026" stays, or becomes 2026年11月9日. */
const inPageLanguage = (text: string) => (pageLanguage() === 'zh' ? (chineseDate(text) ?? text) : text);

/** "9 Nov 2026" in the business time zone. */
export const fmtDate = (d: Date | null | undefined) => inPageLanguage(core.formatDate(d, tz()));
/** "9 Nov 2026, 2:05 pm" in the business time zone. */
export const fmtDateTime = (d: Date | null | undefined) => inPageLanguage(core.formatDateTime(d, tz()));
/** A calendar date as entered, such as an installation date: the same day in every time zone. */
export const formatDateOnly = (d: Date | null | undefined) => inPageLanguage(core.formatDateOnly(d));
/** The same without its year, for a day that is near: "9 Nov". */
export const formatDayMonth = (d: Date) => formatDateOnly(d).replace(/ \d{4}$|^\d{4}年/, '');
/** When something happened, as short as it can be said: the time if it was today, else the day, with its year once that is over. */
export const shortWhen = (d: Date, now: Date): string => {
  if (inputDate(d) === inputDate(now)) return fmtDateTime(d).replace(/^.*\d{4}(年\d+月\d+日 |, )/, '');
  return inputDate(d).slice(0, 4) === inputDate(now).slice(0, 4) ? fmtDate(d).replace(/ \d{4}$|^\d{4}年/, '') : fmtDate(d);
};
/** "3 hours ago" */
export const relativeTime = (d: Date, now?: Date) => retell(core.relativeTime(d, now));
/** What stands between two sentences: a space, and nothing in Chinese. */
export const sentenceGap = (): string => (pageLanguage() === 'zh' ? '' : ' ');
/** Sentences one after another. */
export const sentences = (...parts: string[]): string => parts.filter(Boolean).join(sentenceGap());
/** Parts of one sentence. The words of a list have a comma of their own in Chinese, so they are not joined with this. */
export const clauses = (...parts: string[]): string => parts.filter(Boolean).join(t(', |between clauses'));
/** The words of a task. One that somebody made says what they wrote; one the CRM made is told in the language of the page. */
export const taskWords = (task: { kind: string; title: string; notes: string }) => (task.kind === 'MANUAL' ? task : { title: retell(task.title), notes: retell(task.notes) });
/** Value for <input type="datetime-local">. */
export const inputDateTime = (d: Date) => localDateTimeInput(d, tz());
/** Value for <input type="date"> of an instant. */
export const inputDate = (d: Date) => localDateString(d, tz());
