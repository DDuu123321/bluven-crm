// The interface in a second language.
//
// The application is written in English, and the English text itself is the key: a page says
// t('Sign in') and shows the entry for "Sign in" when the person reads Chinese, or the English
// when there is none. So the English stays readable where it is used, and nothing changes for
// people who work in English.
//
// Texts the services write into the database, such as timeline entries and notifications, are
// stored in English with names and dates already in them. For those there are patterns, "Email to
// {name}: {subject}", and `retell` finds the one a stored text was made from.
//
// Nothing here touches the database or Node, so browser code can import it.

import { ORDER_STAGES, STAGE_LABEL } from '../domain/stages';
import { VISIT_KIND_LABEL } from '../domain/visits';

export const LANGUAGES = ['en', 'zh'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Each language by its own name, as the switch shows it. */
export const LANGUAGE_LABEL: Record<Language, string> = { en: 'English', zh: '中文' };

export function parseLanguage(value: unknown): Language | null {
  return (LANGUAGES as readonly unknown[]).includes(value) ? (value as Language) : null;
}

/** English text to its translation. `{name}` marks where a value goes. */
export type Catalogue = Readonly<Record<string, string>>;
export type Values = Readonly<Record<string, string | number | null | undefined>>;

/**
 * One English word can stand for several things: "To" heads the end of a period and the address of
 * a letter. Where that matters the text carries a note after a bar, t('To|letter'), which tells the
 * entries apart and is never shown.
 */
const withoutNote = (text: string): string => text.replace(/\|[a-z ]+$/, '');

/** Puts the values into a text: fill('{n} files', { n: 3 }) is "3 files". */
export function fill(text: string, values?: Values): string {
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key] ?? '') : whole));
}

const HAN = /[\u3400-\u9fff]/;
const LATIN = /[A-Za-z0-9$%)]/;

/**
 * The same for Chinese, which sets a space between its own characters and Latin letters or digits,
 * and none between two of its own. Which of the two a value brings is only known here: a warehouse
 * can be called Sydney or 悉尼.
 */
function fillChinese(text: string, values?: Values): string {
  if (!values) return text;
  const join = (before: string, after: string): string => {
    const [a, b] = [before.replace(/ $/, ''), after.replace(/^ /, '')];
    const [last, first] = [a.at(-1) ?? '', b[0] ?? ''];
    if (HAN.test(last) && HAN.test(first)) return a + b;
    if ((HAN.test(last) && LATIN.test(first)) || (LATIN.test(last) && HAN.test(first))) return `${a} ${b}`;
    return before + after;
  };
  return text
    .split(/(\{\w+\})/)
    .map((piece) => fill(piece, values))
    .reduce(join, '');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = /^(\d{1,2}) ([A-Z][a-z]{2,8}) (\d{4})(?:, (\d{1,2}):(\d{2})\s?([ap]m))?$/;

/** "9 Nov 2026, 2:05 pm" as "2026年11月9日 下午2:05". Null when the text is not a date the CRM writes. */
export function chineseDate(text: string): string | null {
  const m = DATE.exec(text);
  const month = m ? MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1 : 0;
  if (!m || !month) return null;
  return `${m[3]}年${month}月${m[1]}日${m[4] ? ` ${m[6] === 'am' ? '上午' : '下午'}${m[4]}:${m[5]}` : ''}`;
}

/**
 * Values that are somebody's own words or a name, and stay as they are even when a word of the
 * interface happens to read the same. Every other value is translated in its turn: in "Stage
 * changed from {from} to {to}" both are stages.
 */
const AS_WRITTEN = new Set(['name', 'other', 'customer', 'person', 'file', 'address', 'email', 'order', 'subject', 'reference', 'words', 'url', 'note', 'item', 'warehouseId']);

/** What a value looks like, where its name says so. "Quote v{version}" is not "Quote v1 marked as accepted". */
const NUMBER = '\\d[\\d,.]*';
const LOOKS_LIKE: Readonly<Record<string, string>> = {
  order: '[A-Z]{2,5}-\\d{4}-\\d+',
  quantity: '\\d+ × .+?',
  again: '\\d+ × .+?',
  // An item on the quote is not a sentence of its own.
  item: '[^:.]+',
  storageWh: `${NUMBER} kWh`,
  documents: '\\d+ documents?',
  // More can follow it: "Said yes on 7 Jan 2027 · followed up once".
  saidOn: '\\d{1,2} [A-Z][a-z]{2,8} \\d{4}',
  // Their names have a "to" of their own: "Stage changed from Pushed to Ops to With operations".
  STAGE_LABEL: ORDER_STAGES.map((stage) => STAGE_LABEL[stage]).join('|'),
  // "Return visit called off", and in the middle of a sentence "the day of the return visit".
  visit: Object.values(VISIT_KIND_LABEL).flatMap((label) => [label, label.toLowerCase()]).join('|'),
  ...Object.fromEntries(['n', 'version', 'open', 'counted', 'changed', 'deleted', 'designs', 'fromStock', 'kw', 'kwh', 'dailyKwh', 'usageKwh', 'otherSupply'].map((name) => [name, NUMBER])),
};

/** The name of a value without its number: {name2} is a second {name}. */
const kindOf = (name: string): string => name.replace(/\d+$/, '');
const asWritten = (name: string): boolean => AS_WRITTEN.has(kindOf(name));

/** So little text around the values that they have to be recognised themselves: "{periodFrom} to {periodTo}". */
const SLIGHT = 5;

interface Pattern {
  /** The longest stretch without a value in it. A text that lacks it cannot match, which is quick to see. */
  anchor: string;
  /** Letters outside the values. The most specific pattern is tried first. */
  weight: number;
  expression: RegExp;
  length: number;
  names: string[];
  translation: string;
}

function toPattern(source: string, translation: string): Pattern | null {
  const pieces = source.split(/\{(\w+)\}/);
  if (pieces.length < 3) return null;
  const literals = pieces.filter((_, i) => i % 2 === 0);
  const names = pieces.filter((_, i) => i % 2 === 1);
  const weight = literals.join('').replace(/[^A-Za-z]/g, '').length;
  // Too little of its own to be told by: "{a}: {b}" would claim any sentence with a colon.
  if (weight < 2) return null;
  const expression = pieces.map((p, i) => (i % 2 ? `(${LOOKS_LIKE[kindOf(p)] ?? '.+?'})` : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
  return { anchor: literals.reduce((a, b) => (b.length > a.length ? b : a), ''), weight, expression: new RegExp(`^${expression}$`), length: source.length, names, translation };
}

export interface Translator {
  language: Language;
  /** The translation of a text written in the interface itself. */
  t: (text: string, values?: Values) => string;
  /** The translation of a text made elsewhere: an error, a label, or something the CRM wrote into the database. */
  retell: (text: string) => string;
  /** A letter. Its words are somebody's own and stay as they are; only what the CRM puts in the place of a picture is translated. */
  letter: (text: string) => string;
}

/** What stands for a picture in the text of a letter, see pictureMark. Where a text has been shortened it can end in the middle of one. */
const PICTURE_MARK = /\[image(?:: ([^\]\n]{0,220}?))?(\]|…$)/gm;
const letterInChinese = (text: string): string => text.replace(PICTURE_MARK, (_mark, name: string | undefined, end: string) => `[图片${name ? `：${name}` : ''}${end}`);

const REMEMBERED = 5_000;

const NEXT_SENTENCE = /(?<=[.!?]) (?=[A-Z“])/;

/** Goods with their number, on one line: not a sentence about them, and not followed by one. */
const GOODS = /^\d+ × (?!.*[.!?](?: [A-Z]|$)).+$/;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * `stored` holds the texts that end up in the database or in an error with their values already in
 * them, `shown` those the pages say themselves. Only the first are looked for as patterns.
 */
export function createTranslator(language: Language, stored: Catalogue = {}, ...shown: Catalogue[]): Translator {
  if (language === 'en') return { language, t: (text, values) => fill(withoutNote(text), values), retell: (text) => text, letter: (text) => text };
  const entries = new Map<string, string>([stored, ...shown].flatMap((catalogue) => Object.entries(catalogue)));

  let patterns: Pattern[] | null = null;
  let small: Map<string, string> | null = null;
  const known = new Map<string, string | null>();

  /** The translation of the whole of a text, or null when it is not one the CRM writes. */
  const whole = (text: string, depth: number): string | null => {
    const exact = entries.get(text) ?? chineseDate(text);
    if (exact !== null) return exact;
    if (depth > 4 || !/[A-Za-z]/.test(text)) return null;
    const key = `${depth > 0 ? 1 : 0}${text}`;
    const before = known.get(key);
    if (before !== undefined) return before;
    const found = GOODS.test(text) ? goods(text, depth) : (aboutOrder(text, depth) ?? matched(text, depth) ?? composed(text, depth));
    if (known.size >= REMEMBERED) known.clear();
    known.set(key, found);
    return found;
  };

  /** "BLV-2026-00001: deposit of $900.00 received": the audit log names the order and goes on with a small letter. */
  const aboutOrder = (text: string, depth: number): string | null => {
    const m = /^([A-Z]{2,5}-\d{4}-\d+): (.+)$/.exec(text);
    const rest = m ? (whole(capital(m[2]!), depth + 1) ?? whole(m[2]!, depth + 1)) : null;
    return rest === null ? null : `${m![1]}：${rest}`;
  };

  /** A name stays as it is, but for those the CRM itself has given: the channel "Manual entry", the document type "Electricity bill". */
  const named = (kind: string, text: string): string => (kindOf(kind) === 'name' && text.includes(' ') ? (entries.get(text) ?? text) : text);

  /**
   * "15 × Helio 440 W panel, 4 from stock (not in the catalogue yet)": what an item is called belongs
   * to the supplier, so only what the CRM says around the name is translated.
   */
  const goods = (text: string, depth: number): string => {
    // Of several words: "(work on site)". A single one, "(black)", is part of the name.
    const remark = /^(.+) \(([^()]+ [^()]+)\)$/.exec(text);
    const kind = remark && label(remark[2]!);
    if (kind) return `${goods(remark![1]!, depth)}（${kind}）`;
    return text
      .split(', ')
      .map((part) => {
        // Brought over: where from, and where to.
        const way = /^(\d+ × .+?) from (.+?) to (.+)$/.exec(part);
        if (way) return `${way[1]}（${fillChinese('从 {name} 到 {name2}', { name: way[2]!, name2: way[3] === 'the customer' ? '客户家' : way[3]! })}）`;
        const place = /^(\d+ × .+) (at|from) (.+)$/.exec(part);
        if (place) return `${place[1]}（${place[2] === 'at' ? place[3] : fillChinese('从 {name} 出', { name: place[3] })}）`;
        return GOODS.test(part) ? part : (whole(part, depth + 1) ?? part);
      })
      .reduce((said, part) => `${said}${HAN.test(part) && !GOODS.test(part) ? '，' : ', '}${part}`);
  };

  /** A label that stands in small letters inside a sentence. */
  const label = (text: string): string | null => {
    small ??= new Map([...entries].map(([source, translation]) => [source.toLowerCase(), translation]));
    return entries.get(text) ?? small.get(text) ?? null;
  };

  const matched = (text: string, depth: number): string | null => {
    patterns ??= Object.entries(stored).map(([source, translation]) => toPattern(source, translation)).filter((p): p is Pattern => p !== null).sort((a, b) => b.weight - a.weight || b.length - a.length);
    for (const p of patterns) {
      if (!text.includes(p.anchor)) continue;
      const m = p.expression.exec(text);
      if (!m) continue;
      if (p.weight <= SLIGHT && (p.names.every(asWritten) ? depth === 0 : p.names.some((name, i) => !asWritten(name) && !/^\$?\d/.test(m[i + 1]!) && whole(m[i + 1]!, depth + 1) === null))) continue;
      return fillChinese(p.translation, Object.fromEntries(p.names.map((name, i) => [name, asWritten(name) ? named(name, m[i + 1]!) : value(m[i + 1]!, depth + 1)])));
    }
    return null;
  };

  /** Labels put together on the spot: "Delivery: On its way", "Applied for (AUS-1)", and a label in small letters inside a sentence. */
  const composed = (text: string, depth: number): string | null => {
    const line = /^([^:\n]+): ([^\n]+)$/.exec(text);
    const head = line && entries.get(line[1]!);
    if (head) return `${head}：${value(line[2]!, depth + 1)}`;
    const remark = /^([^\n]+) \(([^()\n]+)\)$/.exec(text);
    if (remark) {
      const [what, kind] = [entries.get(remark[1]!), /^[$\d]/.test(text) ? label(remark[2]!) : null];
      if (what || kind) return `${what ?? remark[1]}（${kind ?? value(remark[2]!, depth + 1)}）`;
    }
    return depth > 0 && /^[a-z]/.test(text) ? (label(text) ?? whole(capital(text), depth)) : null;
  };

  /** A value inside a text: a label, a date, a list of labels, or anything else as it is. */
  const value = (text: string, depth: number): string => {
    const direct = whole(text, depth);
    if (direct !== null) return direct;
    for (const separator of [', ', ' · ', '; ']) {
      if (!text.includes(separator)) continue;
      const parts = text.split(separator).map((part) => ({ part, told: whole(part, depth + 1) }));
      if (parts.some((p) => p.told !== null && p.told !== p.part)) return parts.map((p) => p.told ?? p.part).join(separator === ', ' ? '、' : separator);
    }
    return text;
  };

  const retell = (text: string): string => {
    // Every line is a text of its own.
    if (text.includes('\n')) return text.split('\n').map(retell).join('\n');
    const direct = whole(text, 0);
    if (direct !== null && !NEXT_SENTENCE.test(direct)) return direct;
    // Several sentences, each written by the CRM on its own.
    const sentences = text.split(NEXT_SENTENCE);
    if (sentences.length > 1) {
      const told = sentences.map((s) => whole(s, 0));
      if (direct === null ? told.some((s) => s !== null) : told.every((s) => s !== null)) return told.map((s, i) => (s === null ? `${sentences[i]} ` : s.replace(/\.$/, '。'))).join('').trimEnd();
    }
    return direct ?? value(text, 1);
  };

  const t = (text: string, values?: Values): string => {
    const translation = entries.get(text);
    return translation === undefined ? fill(withoutNote(text), values) : fillChinese(translation, values);
  };

  // What is said of a letter quotes from it.
  return { language, t, retell: (text) => letterInChinese(retell(text)), letter: letterInChinese };
}
