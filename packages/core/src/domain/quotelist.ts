// What the reading of a quote lists, matched to the catalogue and compared with a job's list. Pure
// functions, safe for browser code.
import { storableText } from './format';
import { modelFor } from './library';
import { LINE_KINDS, lineKey, type LineKind } from './purchasing';

/** One thing the customer bought, as the assistant read it from the quote. */
export interface QuoteItem {
  /** The wording on the quote. */
  text: string;
  quantity: number;
  kind: LineKind;
  /** The catalogue entry the assistant took it for. Null: none. */
  catalogueId: string | null;
}

/** The most of one thing a line of a job's list can hold. */
const MAX_QUANTITY = 9999;

/** The quote's wording, tidied: nothing the database cannot keep, one space between words, at most 200 characters. */
const wordingOf = (text: string): string => storableText(storableText(text).replace(/\s+/g, ' ').trim(), 200).trim();

/** Reads the stored items, leaving out anything that is not shaped like one. */
export function quoteItemsOf(value: unknown): QuoteItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v): QuoteItem[] => {
    if (!v || typeof v !== 'object') return [];
    const o = v as Record<string, unknown>;
    const text = typeof o.text === 'string' ? wordingOf(o.text) : '';
    const quantity = typeof o.quantity === 'number' && Number.isFinite(o.quantity) ? Math.min(MAX_QUANTITY, Math.max(1, Math.round(o.quantity))) : 1;
    const kind = (LINE_KINDS as readonly string[]).includes(o.kind as string) ? (o.kind as LineKind) : 'GOODS';
    const catalogueId = typeof o.catalogueId === 'string' && o.catalogueId ? o.catalogueId : null;
    return text ? [{ text, quantity, kind, catalogueId }] : [];
  });
}

export interface CatalogueEntry {
  id: string;
  name: string;
  isActive: boolean;
  /** The maker and its model number, where they are known, and the number without its signs (see modelKeyOf). */
  brand?: string;
  model?: string;
  modelKey?: string;
  /** One of all the models there are that the company has not used yet: only its whole model number finds it. */
  library?: boolean;
}

/** One line of the quote that lists a thing, in its words and with its number. */
export interface QuotePart {
  text: string;
  quantity: number;
}

/** A thing the quote lists, with the catalogue entry it is. */
export interface MatchedItem {
  /** The quote's wording: of its first line, when it lists the thing more than once. */
  text: string;
  /** How many: see quantityOf for a thing the quote lists more than once. */
  quantity: number;
  kind: LineKind;
  equipmentId: string | null;
  /** The catalogue name, or the quote's wording. */
  name: string;
  /** Each line the quote lists the thing on, in the quote's order. Only when there is more than one. */
  parts?: QuotePart[];
}

const itemKey = (i: { kind: LineKind; equipmentId: string | null; text: string }): string => (i.equipmentId ? `E:${i.equipmentId}` : `${i.kind}:${lineKey(i.text)}`);

/**
 * How a catalogue name and the quote's wording are compared: as lineKey, and without spaces either,
 * so that "6kW" on the quote finds "6 kW" in the catalogue.
 */
const nameKey = (text: string): string => lineKey(text).replace(/ /g, '');

/** The words of a name or a wording, as they are looked for in another: "10.0" is one word, and "6kW" is "6kw". */
const wordsOf = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/\d+(?:[.,]\d+)+|[\p{L}\p{N}]+/gu) ?? [];

/** The same, with letters and digits apart, so that "6kW" reads as "6 kW" and "SG10" is not found in "SG100". */
const bitsOf = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/\p{N}+|\p{L}+/gu) ?? [];

/** Whether the bits stand in the wording one after the other. */
function standsIn(bits: readonly string[], wording: readonly string[]): boolean {
  return wording.some((_, i) => i + bits.length <= wording.length && bits.every((b, j) => wording[i + j] === b));
}

/** "10kW" and "440W" are sizes, not model numbers. */
const SIZE = /^\d+(w|wp|kw|kwp|kwh|wh|v|vdc|vac|a|ah|mm|m|kg|kva|hz|ph)$/;

/** The model numbers in a text, without what stands between their parts: letters with digits, five signs or more. */
const codesOf = (text: string): string[] =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .split(/[\s,;:()[\]/|"“”]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]+/gu, ''))
    .filter((w) => w.length >= 5 && /\p{L}/u.test(w) && /\p{N}/u.test(w) && !SIZE.test(w));

/**
 * The catalogue entry a wording is: the one whose name it is, or else the one whose name or model
 * number stands in it, as "SolarMax X 10.0 (10kW)" is "SolarMax X 10.0". The quote's wording often
 * says more than the catalogue. First among what the company works with, then among all the models
 * there are, of which only a whole model number finds one (see modelFor). Where that number says
 * more than the model the company has, as "SMILE-B5 II" says more than "SMILE-B5", it is the other.
 */
export function entryFor<T extends CatalogueEntry>(text: string, entries: readonly T[]): T | null {
  const active = entries.filter((e) => e.isActive);
  const own = active.filter((e) => !e.library);
  const key = nameKey(text);
  const same = key ? own.find((e) => nameKey(e.name) === key) : undefined;
  if (same) return same;
  const used = entryInUse(text, own);
  const exact = modelFor(text, active);
  if (!used || !exact || exact.id === used.id) return used ?? exact;
  return used.modelKey && exact.modelKey!.length > used.modelKey.length && exact.modelKey!.includes(used.modelKey) ? exact : used;
}

/**
 * The entry the company works with that a wording names. One is looked for only when its name says
 * enough: a number, or three words. Where several fit, the one that says all the others say and
 * more; with none like that, no entry, and a person says which it is.
 */
function entryInUse<T extends CatalogueEntry>(text: string, active: readonly T[]): T | null {
  const words = new Set(wordsOf(text));
  const bits = bitsOf(text);
  const codes = new Set(codesOf(text));
  const saysEnough = (e: T) => /\p{N}/u.test(e.name) || wordsOf(e.name).length >= 3;
  const best = (fits: readonly T[]): T | null => {
    const sorted = [...fits].sort((a, b) => wordsOf(b.name).length - wordsOf(a.name).length);
    const first = sorted[0];
    if (!first) return null;
    const all = new Set(wordsOf(first.name));
    return sorted.slice(1).every((e) => wordsOf(e.name).length < wordsOf(first.name).length && wordsOf(e.name).every((w) => all.has(w))) ? first : null;
  };
  const byName = active.filter((e) => saysEnough(e) && (standsIn(bitsOf(e.name), bits) || (wordsOf(e.name).length > 1 && wordsOf(e.name).every((w) => words.has(w)))));
  if (byName.length > 0) return best(byName);
  return best(active.filter((e) => [...codesOf(e.name), ...codesOf(e.model ?? '')].some((c) => codes.has(c))));
}

const partsOf = (item: MatchedItem): QuotePart[] => item.parts ?? [{ text: item.text, quantity: item.quantity }];
const sumOf = (parts: readonly QuotePart[]): number => parts.reduce((n, p) => n + p.quantity, 0);

/** The line whose number is all the others added up, if there is one. */
const coveringPart = (parts: readonly QuotePart[]): QuotePart | undefined => {
  const sum = sumOf(parts);
  return parts.find((p) => p.quantity * 2 === sum);
};

/** All of a thing's lines added up, at most what a line of the list can hold. */
const allOf = (item: MatchedItem): number => Math.min(MAX_QUANTITY, sumOf(partsOf(item)));

/**
 * Whether the number taken for a thing is in doubt: the quote lists it on several lines and one of
 * them seems to cover the others, though they may all be separate.
 */
const inDoubt = (item: MatchedItem): boolean => !!item.parts && item.parts.length > 1 && !!coveringPart(item.parts);

/**
 * How many of a thing the quote lists on several lines. When one line's number is the sum of the
 * others' it is a summary and its detail, or the same line twice: that number. Otherwise they are
 * lines of their own, such as panels on two roofs: all of them added up.
 */
export function quantityOf(parts: readonly QuotePart[]): number {
  return Math.min(MAX_QUANTITY, coveringPart(parts)?.quantity ?? sumOf(parts));
}

/**
 * Says which catalogue entry each of the goods is: the entry the quote's wording is (see entryFor),
 * or else the one the assistant took it for, if it can still be chosen. Lines that are the same
 * entry, or the same kind in the same words, are one thing with its parts (see quantityOf). So are
 * goods the assistant matched on one line and not on another in the same words.
 */
export function matchQuoteItems(items: readonly QuoteItem[], catalogue: readonly CatalogueEntry[]): MatchedItem[] {
  const active = catalogue.filter((c) => c.isActive);
  const byId = new Map(active.map((c) => [c.id, c]));
  type Group = { kind: LineKind; equipmentId: string | null; name: string; parts: (QuotePart & { at: number })[] };
  const groups = new Map<string, Group>();
  items.forEach((item, at) => {
    const entry = item.kind === 'GOODS' ? (entryFor(item.text, active) ?? (item.catalogueId ? byId.get(item.catalogueId) : undefined)) : undefined;
    const key = itemKey({ kind: item.kind, equipmentId: entry?.id ?? null, text: item.text });
    const part = { text: item.text, quantity: item.quantity, at };
    const group = groups.get(key);
    if (group) group.parts.push(part);
    else groups.set(key, { kind: item.kind, equipmentId: entry?.id ?? null, name: entry?.name ?? item.text, parts: [part] });
  });
  for (const [key, group] of groups) {
    if (group.equipmentId || group.kind !== 'GOODS') continue;
    const words = lineKey(group.parts[0]!.text);
    const into = words ? [...groups.values()].find((g) => g.equipmentId && g.parts.some((p) => lineKey(p.text) === words)) : undefined;
    if (!into) continue;
    into.parts.push(...group.parts);
    groups.delete(key);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, parts: [...g.parts].sort((a, b) => a.at - b.at) }))
    .sort((a, b) => a.parts[0]!.at - b.parts[0]!.at)
    .map((g): MatchedItem => {
      const parts = g.parts.map((p) => ({ text: p.text, quantity: p.quantity }));
      const item: MatchedItem = { text: parts[0]!.text, quantity: quantityOf(parts), kind: g.kind, equipmentId: g.equipmentId, name: g.name };
      return parts.length > 1 ? { ...item, parts } : item;
    });
}

/**
 * What the page and the timeline say of a thing the quote lists more than once. Empty for one it
 * lists once. Where one line's number is the others added up, they may still be lines of their own,
 * such as 8 panels on each of two roofs: the words say what was taken, and what it is if they are.
 */
export function partsWords(item: MatchedItem): string {
  const parts = item.parts ?? [];
  if (parts.length < 2) return '';
  const listed = `Listed ${parts.length === 2 ? 'twice' : `${parts.length} times`} on the quote: ${parts.map((p) => `${p.quantity} (${p.text})`).join(', ')}`;
  return coveringPart(parts) ? `${listed}. Taken as ${item.quantity}, as one line seems to cover the others; if they are all separate, it is ${sumOf(parts)}` : listed;
}

/**
 * What a reading lists, as text that is the same for two readings that list the same: each thing
 * as its catalogue entry or its kind and words, with the number taken for it. A thing in doubt (one
 * of its lines seems to cover the others) has the numbers of its lines as well, as they are what is
 * in doubt: the same number newly split, or split otherwise, does not read the same. Lines that are
 * added up count by what they come to, so 10 and 6 read as 16 on one line. The order does not
 * count, nor do the words of a thing's lines.
 */
export function readingKey(items: readonly MatchedItem[]): string {
  const split = (i: MatchedItem) =>
    partsOf(i)
      .map((p) => p.quantity)
      .sort((x, y) => x - y)
      .join('+');
  return items
    .map((i) => `${itemKey(i)}|${i.quantity}${inDoubt(i) ? `|${split(i)}` : ''}`)
    .sort()
    .join('\n');
}

/** Whether two readings list the same: the same things in the same numbers, as readingKey says. */
export function sameItems(a: readonly MatchedItem[], b: readonly MatchedItem[]): boolean {
  return readingKey(a) === readingKey(b);
}

/**
 * A reading's items as they are set against another reading of the same quote. `guesses` holds the
 * entries the reader gave the items of each kind and words (lineKey) in the two readings together.
 * An item the reader gave no catalogue entry takes the entry the two readings together gave the
 * items of its kind and words, where that is one entry. Where they gave them two or more, nothing
 * is lent. An item with an entry of its own keeps it.
 */
function withGuessesOf(items: readonly QuoteItem[], guesses: ReadonlyMap<string, ReadonlySet<string>>): QuoteItem[] {
  return items.map((item) => {
    const guessed = item.catalogueId ? undefined : guesses.get(`${item.kind}:${lineKey(item.text)}`);
    return guessed?.size === 1 ? { ...item, catalogueId: [...guessed][0]! } : item;
  });
}

/**
 * Whether two readings of the same quote, as the reader stored them, list the same (see sameItems).
 * Both are matched to the catalogue as it stands, so that an entry added, renamed or switched off
 * since one of them was read does not by itself make them differ. Before that, in both readings, an
 * item the reader gave no entry takes the entry the two readings together gave the items of its
 * kind and words, where that is one entry (see withGuessesOf), as the reader's own guess changes
 * with the catalogue too: it may take an item for an entry added, renamed or switched on again
 * since, though it gave it none before. Where they gave them two, in one reading or across the two,
 * nothing is lent, on whichever of the quote's lines the reader gave them, so two different entries
 * are not made the same. The readings themselves are left as they are.
 */
export function sameReadings(a: readonly QuoteItem[], b: readonly QuoteItem[], catalogue: readonly CatalogueEntry[]): boolean {
  const guesses = new Map<string, Set<string>>();
  for (const item of [...a, ...b]) {
    const words = lineKey(item.text);
    if (!item.catalogueId || !words) continue;
    const key = `${item.kind}:${words}`;
    guesses.set(key, (guesses.get(key) ?? new Set<string>()).add(item.catalogueId));
  }
  return sameItems(matchQuoteItems(withGuessesOf(a, guesses), catalogue), matchQuoteItems(withGuessesOf(b, guesses), catalogue));
}

/** A line of the job's list, as it is compared with the quote. */
export interface ComparedLine {
  id: string;
  kind: LineKind;
  equipmentId: string | null;
  text: string;
  name: string;
  quantity: number;
}

/**
 * Where the quote and the job's list part. ADD: the quote has a thing the list does not. SET: the
 * list has it in another number. UNSURE: the list has the number taken for a thing the quote lists
 * on several lines, one of which seems to cover the others; if they are all separate, the thing is
 * `to`, all of them added up. TAKE_OFF: the list has a line the quote does not.
 */
export type QuoteDifference =
  | { key: string; type: 'ADD'; item: MatchedItem }
  | { key: string; type: 'SET'; lineId: string; name: string; from: number; to: number }
  | { key: string; type: 'UNSURE'; lineId: string; name: string; item: MatchedItem; from: number; to: number }
  | { key: string; type: 'TAKE_OFF'; lineId: string; name: string; quantity: number };

/** What compareWithList reports besides the differences it always reports. */
export interface QuoteCompareOptions {
  /** A line in doubt as well (UNSURE). */
  unsure?: boolean;
}

/**
 * Whether a line's number says what the quote says: the number taken for the thing, or all of its
 * lines added up (at most what a line can hold). For lines of their own the two are one number, so
 * a list with the number of one of them is short by the others. Where one line seems to cover the
 * others (a summary and its detail, or the same line twice), both agree: the quote does not say
 * which it means.
 */
function agrees(item: MatchedItem, quantity: number): boolean {
  return quantity === item.quantity || quantity === allOf(item);
}

/**
 * Where the quote and the list part: what the quote has that the list does not, what both have in
 * a different number, and what the list has that the quote does not. A line is the quote's item
 * when it is the same catalogue entry, which is looked at for every item first. Otherwise when it
 * keeps the quote's words of the item, whatever entry operations matched it to: their match wins
 * over the assistant's. Or else when it is of the same kind and its catalogue name is the item's
 * words, unless both are entries, and different ones. A line that keeps the item's words is the
 * item whatever its kind, as operations may have corrected what it is (goods, work or a fee); lines
 * of another kind are looked at only after every item has looked among its own kind, so that the
 * same words of two kinds each find their own. In each of these rounds, of the lines an item could
 * take it takes one whose number says what the quote says (see agrees) before the first in the
 * list's order, so that goods and work in the same words, whose goods line operations made work,
 * each keep the line of their own number. That holds as a rule, not always: where one of two things
 * in the same words is in doubt, the other's number may agree with it too, and it may take the
 * other's line first (see docs/sales-crm-design.md 11.8). With `unsure`, also a line that agrees
 * with a thing whose number is in doubt, unless it has all of the thing's lines added up already.
 */
export function compareWithList(items: readonly MatchedItem[], lines: readonly ComparedLine[], options: QuoteCompareOptions = {}): QuoteDifference[] {
  const left = [...lines];
  /** The line `item` takes of those left that `could` allows: one whose number agrees with it, else the first. No other item takes it then. */
  const take = (item: MatchedItem, could: (l: ComparedLine) => boolean): ComparedLine | null => {
    const agreeing = left.findIndex((l) => could(l) && agrees(item, l.quantity));
    const i = agreeing >= 0 ? agreeing : left.findIndex(could);
    return i < 0 ? null : left.splice(i, 1)[0]!;
  };
  const words = items.map((item) => new Set(partsOf(item).map((p) => lineKey(p.text)).filter(Boolean)));
  const inWords = (i: number, text: string): boolean => words[i]!.has(lineKey(text));
  const paired = items.map((item) => (item.equipmentId ? take(item, (l) => l.equipmentId === item.equipmentId) : null));
  items.forEach((item, i) => {
    paired[i] ??= take(item, (l) => l.kind === item.kind && (inWords(i, l.text) || (inWords(i, l.name) && (!item.equipmentId || !l.equipmentId))));
  });
  items.forEach((item, i) => {
    paired[i] ??= take(item, (l) => inWords(i, l.text));
  });
  const out: QuoteDifference[] = [];
  items.forEach((item, i) => {
    const line = paired[i];
    if (!line) out.push({ key: `add:${itemKey(item)}`, type: 'ADD', item });
    else if (!agrees(item, line.quantity)) out.push({ key: `set:${line.id}`, type: 'SET', lineId: line.id, name: line.name, from: line.quantity, to: item.quantity });
    else if (options.unsure && inDoubt(item) && line.quantity !== allOf(item)) {
      out.push({ key: `unsure:${line.id}`, type: 'UNSURE', lineId: line.id, name: line.name, item, from: line.quantity, to: allOf(item) });
    }
  });
  for (const line of left) out.push({ key: `off:${line.id}`, type: 'TAKE_OFF', lineId: line.id, name: line.name, quantity: line.quantity });
  return out;
}

/** What the timeline and the page say about a difference. */
export function differenceWords(d: QuoteDifference): string {
  switch (d.type) {
    case 'ADD':
      return `On the quote, not on the list: ${d.item.quantity} × ${d.item.name}`;
    case 'SET':
      return `${d.name}: ${d.to} on the quote, ${d.from} on the list`;
    case 'UNSURE':
      return `${d.name}: ${partsWords(d.item)}`;
    case 'TAKE_OFF':
      return `On the list, not on the quote: ${d.quantity} × ${d.name}`;
  }
}

/**
 * Why a job's list is to be checked against the quote: it was written from the quote when operations
 * accepted the order, the quote reads differently from it, or operations accepted the order again
 * with a later submission than the one the list was made for.
 */
export const LIST_CHECK_REASONS = ['WRITTEN', 'DIFFERS', 'ACCEPTED_AGAIN'] as const;
export type ListCheckReason = (typeof LIST_CHECK_REASONS)[number];
