// Pure helpers for e-mail: addresses, subjects, and turning message bodies into text and back.

export interface Mailbox {
  name: string;
  /** Lower-cased. */
  address: string;
}

const ADDRESS_RE = /[A-Z0-9._%+'-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/i;

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™' };

/** Decodes the HTML entities that occur in mail. Unknown ones are left as they are. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1]?.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      // Control characters and anything outside Unicode stay out.
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

export function normalizeEmailAddress(raw: string | null | undefined): string | null {
  const match = ADDRESS_RE.exec((raw ?? '').trim());
  return match ? match[0].toLowerCase() : null;
}

/**
 * Reads a list of recipients as mail systems write it: `Name <a@b>`, `"Last, First" <a@b>`,
 * bare addresses, separated by commas or semicolons. Zoho returns these HTML-encoded and writes
 * "Not Provided" for an empty field. Entries without an address are dropped.
 */
export function parseAddressList(raw: string | null | undefined): Mailbox[] {
  const text = decodeEntities(raw ?? '').trim();
  if (!text || /^not provided$/i.test(text)) return [];
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  let angle = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (ch === '<' && !quoted) angle = true;
    else if (ch === '>' && !quoted) angle = false;
    if ((ch === ',' || ch === ';') && !quoted && !angle) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  parts.push(current);
  const seen = new Set<string>();
  const out: Mailbox[] = [];
  for (const part of parts) {
    const address = normalizeEmailAddress(part);
    if (!address || seen.has(address)) continue;
    seen.add(address);
    const name = part
      .replace(/<[^>]*>/g, ' ')
      .replace(ADDRESS_RE, ' ')
      .replace(/["']/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    out.push({ name, address });
  }
  return out;
}

/** The ids in a Message-ID, In-Reply-To or References header, without the angle brackets. */
export function parseMessageIds(raw: string | null | undefined): string[] {
  const ids: string[] = [];
  for (const match of (raw ?? '').matchAll(/<([^<>\s]{3,300})>/g)) ids.push(match[1]!);
  return [...new Set(ids)];
}

/** A subject without its "Re:" and "Fwd:" prefixes, for showing replies under what they answer. */
export function baseSubject(subject: string): string {
  let s = subject.trim();
  for (let i = 0; i < 10; i++) {
    const next = s.replace(/^(?:re|fw|fwd|aw|wg|回复|答复|转发)\s*(?:\[\d+\])?\s*[:：]\s*/i, '');
    if (next === s) break;
    s = next;
  }
  return s.trim();
}

/** Whether a subject says that the message passes another one on. What that one holds is then what the sender wants to show. */
export function isForward(subject: string): boolean {
  return /^(?:fw|fwd|wg|转发|轉寄)\s*(?:\[\d+\])?\s*[:：]/i.test(subject.trim());
}

/** The subject for a reply: one "Re: ", however many the conversation has collected. */
export function replySubject(subject: string): string {
  const base = baseSubject(subject);
  return base ? `Re: ${base}` : 'Re:';
}

const BLOCK_TAGS = 'p|div|br|tr|h[1-6]|table|blockquote|section|article|header|footer|ul|ol|pre|hr';

/** No more of a message than this is turned into text. A message is never this long; what is, is not a message. */
const MAX_HTML_CHARS = 1_000_000;

// The steps below look for a closing mark after an opening one. Written as one pattern each they
// took time growing with the square of the length when the closing marks were missing: every
// opening mark sent the search to the end of the text. A message of a megabyte made that way held
// the reading of every mailbox up for minutes. Here no stretch of the text is searched twice.

/** Finds `needle` at or after a position. Asked for positions that never go back, it reads the text once in all. */
function finderOf(text: string, needle: string): (from: number) => number {
  let found = -2;
  return (from) => {
    if (found !== -1 && found < from) found = text.indexOf(needle, from);
    return found;
  };
}

/**
 * Cuts out what a mail program does not show as text: comments, styles, scripts, the head,
 * drawings. They are taken in the order they come, so a comment mark inside a style belongs to
 * the style, and a style inside a comment to the comment.
 */
function withoutHiddenParts(s: string): string {
  const opener = /<(?:!--|(head|style|script|title|noscript|template|svg)\b)/gi;
  const commentEnd = finderOf(s, '-->');
  const commentEndBang = finderOf(s, '--!>');
  const closers = new Map<string, RegExp>();
  const neverClosed = new Set<string>();
  let out = '';
  let at = 0;
  for (let m = opener.exec(s); m; m = opener.exec(s)) {
    const name = m[1]?.toLowerCase();
    let end = -1;
    if (!name) {
      // "<!-->" and "<!--->" are whole comments, and "--!>" closes one as "-->" does.
      const plain = commentEnd(m.index + 2);
      const bang = commentEndBang(m.index + 4);
      if (plain >= 0 && (bang < 0 || plain < bang)) end = plain + 3;
      else if (bang >= 0) end = bang + 4;
    } else if (!neverClosed.has(name)) {
      let closer = closers.get(name);
      if (!closer) closers.set(name, (closer = new RegExp(`</${name}\\s*>`, 'gi')));
      closer.lastIndex = opener.lastIndex;
      const found = closer.exec(s);
      if (found) end = found.index + found[0].length;
      else neverClosed.add(name);
    }
    if (end < 0) {
      // A comment, a style or a script that is never closed runs to the end of the message in a
      // mail program, and nothing after it is shown. The other tags go with the tags further down.
      if (!name || name === 'style' || name === 'script') return out + s.slice(at, m.index);
      continue;
    }
    out += s.slice(at, m.index);
    at = end;
    opener.lastIndex = end;
  }
  return out + s.slice(at);
}

/** Where the tag that begins at `from` ends: the first ">" outside a quoted value. -1 when it never ends. */
function tagEndOf(s: string, from: number): number {
  let quote = 0;
  let afterEquals = false;
  for (let i = from; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (quote) {
      if (ch === quote) quote = 0;
    } else if (ch === 62) {
      return i;
    } else if (afterEquals && (ch === 34 || ch === 39)) {
      quote = ch;
      afterEquals = false;
    } else if (ch === 61) {
      afterEquals = true;
    } else if (ch !== 32 && ch !== 9 && ch !== 10 && ch !== 12 && ch !== 13) {
      afterEquals = false;
    }
  }
  return -1;
}

/** Takes the tags out. A tag ends with ">", so after the last one there are none, and a long run of "<" with nothing closing it costs nothing. */
function withoutTags(s: string): string {
  const end = s.lastIndexOf('>') + 1;
  return s.slice(0, end).replace(/<[^>]*>/g, '') + s.slice(end);
}

/** Links keep their target when it says more than the text does. */
function withLinkTargets(s: string): string {
  const opener = /<a\b/gi;
  const closer = /<\/a\s*>/gi;
  let out = '';
  let at = 0;
  for (let m = opener.exec(s); m; m = opener.exec(s)) {
    const tagEnd = tagEndOf(s, m.index);
    if (tagEnd < 0) break;
    const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(s.slice(m.index, tagEnd + 1));
    if (!href) {
      opener.lastIndex = tagEnd + 1;
      continue;
    }
    closer.lastIndex = tagEnd + 1;
    const end = closer.exec(s);
    if (!end) break;
    const inner = s.slice(tagEnd + 1, end.index);
    const target = decodeEntities(href[1] ?? href[2] ?? '').trim();
    const label = withoutTags(inner).trim();
    let shown = inner;
    if (/^https?:\/\//i.test(target) && label) {
      const text = decodeEntities(label).replace(/\s+/g, ' ');
      shown = text.includes(target.replace(/^https?:\/\//i, '').replace(/\/$/, '')) || text === target ? text : `${text} (${target})`;
    }
    out += s.slice(at, m.index) + shown;
    at = end.index + end[0].length;
    opener.lastIndex = at;
  }
  return out + s.slice(at);
}

/** A picture in an HTML message, as its tag gives it. */
export interface PlacedPicture {
  /** The whole tag, as written. What names the picture is somewhere in it. */
  tag: string;
  /** Where the tag says the picture is. Empty when it does not say. */
  src: string;
}

/** The value of an attribute of a tag. Null when the tag does not have it. */
function attributeOf(tag: string, name: string): string | null {
  const m = new RegExp(`[\\s"'/]${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]*))`, 'i').exec(tag);
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
}

/** Puts something in the place of the pictures of a message. Those for which `shown` gives null stay as they are. */
export function replacePictures(html: string, shown: (picture: PlacedPicture, index: number) => string | null): string {
  const opener = /<img\b/gi;
  let out = '';
  let at = 0;
  let index = 0;
  for (let m = opener.exec(html); m; m = opener.exec(html)) {
    const end = tagEndOf(html, m.index);
    if (end < 0) break;
    const tag = html.slice(m.index, end + 1);
    const instead = shown({ tag, src: attributeOf(tag, 'src') ?? '' }, index++);
    opener.lastIndex = end + 1;
    if (instead === null) continue;
    out += html.slice(at, m.index) + instead;
    at = end + 1;
  }
  return out + html.slice(at);
}

/** The tag of a picture with another source, and everything else about it as it was. */
export function withSource(tag: string, src: string): string {
  return `<img src="${escapeHtml(src)}"${tag.slice('<img'.length).replace(/([\s"'/])(?:src|srcset)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '$1')}`;
}

/**
 * What stands in the text of a message where the message has a picture. The CRM stores it in
 * English, like everything it writes; the pages say it in the language of the reader.
 */
export function pictureMark(name: string): string {
  const shown = name.replace(/\s+/g, ' ').replace(/\[/g, '(').replace(/\]/g, ')').trim();
  return shown ? `[image: ${shown}]` : '[image]';
}

/** No more of a message than can be read, without what a mail program does not show. */
const visiblePart = (html: string): string => withoutHiddenParts(html.slice(0, MAX_HTML_CHARS).replace(/\r\n?/g, '\n'));

/**
 * The readable text of an HTML message: no markup, no styles or scripts, no hidden preview text,
 * paragraphs and line breaks kept. This is what the CRM shows and searches; the HTML itself is
 * only ever displayed inside a sandbox. Pictures leave no trace, unless `pictureText` has
 * something to put in their place.
 */
export function htmlToText(html: string, pictureText?: (picture: PlacedPicture, index: number) => string): string {
  const visible = visiblePart(html);
  return textOfVisible(pictureText ? replacePictures(visible, (picture, index) => ` ${escapeHtml(pictureText(picture, index))} `) : visible);
}

function textOfVisible(visible: string): string {
  let s = withLinkTargets(visible);
  // As in withoutTags: what follows the last ">" holds no tag and is left alone.
  const lastTagEnd = s.lastIndexOf('>') + 1;
  let tagged = s.slice(0, lastTagEnd);
  tagged = tagged.replace(/<li\b[^>]*>/gi, '\n• ').replace(/<\/li\s*>/gi, '');
  tagged = tagged.replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n');
  tagged = tagged.replace(/<\/t[dh]\s*>/gi, ' ');
  tagged = tagged.replace(/<[^>]*>/g, '');
  s = decodeEntities(tagged + s.slice(lastTagEnd));
  s = s.replace(/[​-‍⁠﻿­]/g, '');
  s = s
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The look of every e-mail the CRM sends: the frame around the message, and its paragraphs. */
export const EMAIL_FRAME_STYLE = 'font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937';
export const EMAIL_PARAGRAPH_STYLE = 'margin:0 0 12px';

/** A plain-text message as simple HTML: paragraphs, line breaks, and links people can click. */
export function textToHtml(text: string): string {
  const paragraphs = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  const body = paragraphs
    .map((p) => {
      const html = escapeHtml(p).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]]/g, (url) => `<a href="${url}">${url}</a>`);
      return `<p style="${EMAIL_PARAGRAPH_STYLE}">${html.replace(/\n/g, '<br>')}</p>`;
    })
    .join('');
  return `<div style="${EMAIL_FRAME_STYLE}">${body}</div>`;
}

/**
 * A text that ends with the writer's own name, as the templates and the assistant's drafts do
 * ("Regards," then the name, then "Bluven"), without those last lines: for somebody whose
 * signature follows and says the same. Only lines that are nothing but the name or the company
 * are taken off, only when the name is among them, and never the whole text.
 */
export function withoutOwnSignOff(text: string, writerName: string): string {
  const name = writerName.trim().toLowerCase();
  const names = new Set([name, name.split(/\s+/)[0] ?? name].filter(Boolean));
  const company = new Set(['bluven', 'bluven energy']);
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  const last = (i: number) => lines[i - 1]!.trim().toLowerCase();
  let end = lines.length;
  while (end > 1 && (last(end) === '' || names.has(last(end)) || company.has(last(end)))) end--;
  // Without the writer's name at the end, the text stays as it was written.
  if (!lines.slice(end).some((line) => names.has(line.trim().toLowerCase()))) return text;
  return lines.slice(0, end).join('\n').trimEnd();
}

/** The start of a message, on one line, for lists. */
export function emailSnippet(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** Lines that mail programs put between an answer and the message it answers. */
const QUOTE_LINES = [
  /^On .{6,300} wrote:$/i,
  /^-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}$/i,
  /^_{10,}$/,
  /^-{2,}\s*On .+ wrote\s*(?::\s*)?-{2,}$/i,
  // In Chinese: as Apple Mail has it, as Gmail has it, and as QQ Mail and NetEase do.
  /^在.{4,200}[写寫]道\s*[:：]$/,
  /^.{0,200}[于於]\s?\d{4}\s?年.{4,60}[写寫]道\s*[:：]$/,
  /^-{2,}\s*(?:原始邮件|原邮件|回复的原邮件|原始郵件)\s*-{2,}$/,
];
/** The head of the quoted message, which Outlook puts there instead: who it is from, and below that when, to whom and about what. */
const QUOTE_HEAD = /^(?:From|发件人|寄件者)\s*[:：]\s*\S/i;
const QUOTE_HEAD_GOES_ON = /^(?:Sent|Date|To|Subject|发送时间|发送日期|日期|时间|收件人|主题|寄件日期|收件者|主旨)\s*[:：]/i;

/** What stands before the quoted conversation: nothing for an answer written below it. Null when nothing is quoted. */
function beforeQuote(text: string): string | null {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const quotedBlock = line.startsWith('>') && lines.slice(i, i + 3).every((l) => !l.trim() || l.trim().startsWith('>'));
    const head = QUOTE_HEAD.test(line) && lines.slice(i + 1, i + 5).some((l) => QUOTE_HEAD_GOES_ON.test(l.trim()));
    if (quotedBlock || head || QUOTE_LINES.some((m) => m.test(line))) return lines.slice(0, i).join('\n').trim();
  }
  return null;
}

/**
 * The part of a reply that the sender wrote, without the conversation quoted underneath.
 * Recognises the usual separators; when none is found, or nothing stands before it, the whole
 * text is returned.
 */
export function stripQuotedReply(text: string): string {
  return beforeQuote(text) || text.trim();
}

/** A picture in the text of a message, and whose it is. */
export interface LetterPicture extends PlacedPicture {
  /** It stands in what the sender wrote, not in the conversation they quote. */
  own: boolean;
  /** The shorter side it is shown at, in pixels, when the message says so. */
  shownSide: number | null;
}

/** What mail programs call the part of an answer that holds the message it answers. */
const QUOTE_NAMES = /gmail_quote|yahoo_quoted|zmail_extra|blockquote_zmail|moz-cite-prefix|protonmail_quote|qmbox|appendonsend|divRplyFwdMsg|ms-outlook-mobile-(?:body-separator|reference)|mail-editor-reference-message|isReplyContent/i;
/** How a block quotation says that it quotes a message. A plain one may be the sender's own text, set in. */
const QUOTES_A_MESSAGE = /\btype\s*=\s*["']?cite|\bcite\s*=|border-left/i;

/** Where the quoted conversation begins by what the markup says, in whatever language the separator is. -1 when it does not say. */
function quoteTagAt(s: string): number {
  const opener = /<(blockquote|div|table|span|p|hr|section|details)\b/gi;
  for (let m = opener.exec(s); m; m = opener.exec(s)) {
    const end = tagEndOf(s, m.index);
    if (end < 0) break;
    const attributes = s.slice(opener.lastIndex, end);
    if (QUOTE_NAMES.test(attributes) || (m[1]!.toLowerCase() === 'blockquote' && QUOTES_A_MESSAGE.test(attributes))) return m.index;
    opener.lastIndex = end + 1;
  }
  return -1;
}

/** The shorter side a picture is shown at, out of what its tag says: width="120", or a style with "width: 120px". */
function shownSideOf(tag: string): number | null {
  const sides: number[] = [];
  for (const name of ['width', 'height']) {
    const said = attributeOf(tag, name) ?? '';
    const styled = new RegExp(`[;\\s"'](?:${name})\\s*:\\s*(\\d+(?:\\.\\d+)?)px`, 'i').exec(tag)?.[1];
    const side = Number(styled ?? (/^\d+(?:\.\d+)?(?:px)?$/i.test(said) ? said.replace(/px$/i, '') : ''));
    if (side > 0) sides.push(side);
  }
  return sides.length ? Math.min(...sides) : null;
}

/**
 * The pictures in the text of a message, in their order. An answer carries the pictures of the
 * messages it quotes along with the sender's own, so each says which it is. Where the sender wrote
 * nothing before the quote they wrote below it or inside it, and every picture may be theirs.
 */
export function picturesIn(html: string): LetterPicture[] {
  if (!/<img\b/i.test(html)) return [];
  const found: PlacedPicture[] = [];
  const mark = (index: number): string => `\uE000${index}\uE001`;
  const marked = replacePictures(visiblePart(html), (picture, index) => {
    found.push(picture);
    return mark(index);
  });
  if (!found.length) return [];
  const quoteAt = quoteTagAt(marked);
  const before = textOfVisible(quoteAt < 0 ? marked : marked.slice(0, quoteAt));
  const written = beforeQuote(before) ?? before;
  const own = new Set(written.match(/\uE000\d+\uE001/g));
  return found.map((picture, index) => ({ ...picture, own: !written || own.has(mark(index)), shownSide: shownSideOf(picture.tag) }));
}

/** A picture with a side shorter than this, in pixels, is an icon or a line. */
export const ICON_SIDE = 50;

/** A picture from the text of a message, measured. */
export interface PictureFacts {
  bytes: number;
  /** Its own size in pixels, when it could be read. */
  width: number | null;
  height: number | null;
  /** The shorter side the message shows it at, when it says. */
  shownSide: number | null;
}

/**
 * What a picture from the text of a message is worth. A photograph or a scan is always kept. A
 * line, an icon or a picture that only counts who looks never is: "leave". In between are small
 * pictures, which may be the logo in a signature or a cutting from a bill. A logo comes with every
 * message and a cutting comes once, so these are kept the first time the sender sends them: "once".
 */
export function pictureWorth(p: PictureFacts): 'keep' | 'once' | 'leave' {
  const side = p.width && p.height ? Math.min(p.width, p.height) : null;
  if (p.bytes < 4 * 1024 || (side !== null && side < ICON_SIDE)) return 'leave';
  if (p.bytes < 50 * 1024 || (side !== null && side < 250) || (p.shownSide !== null && p.shownSide < 120)) return 'once';
  return 'keep';
}

// ---------------------------------------------------------------------------
// Ready-made texts
// ---------------------------------------------------------------------------

/** What a ready-made text can refer to. Each is written in double braces, for example {{first_name}}. */
export const TEMPLATE_FIELDS = {
  first_name: 'The customer’s first name',
  full_name: 'The customer’s full name',
  address: 'The address of the property',
  order_no: 'The order number',
  my_name: 'Your own name',
  my_first_name: 'Your own first name',
} as const;
export type TemplateField = keyof typeof TEMPLATE_FIELDS;

/**
 * Puts the values into a ready-made text. A field that has no value, and anything in braces that
 * is not a known field, is left as it is written, so the person sending sees that something is
 * still to be filled in.
 */
export function fillTemplate<Field extends string = TemplateField>(text: string, values: Partial<Record<Field, string>>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (whole, name: string) => {
    // Only what was put into `values`: a name such as "constructor" is on every object, and is not a field.
    const key = name.toLowerCase();
    const value = Object.hasOwn(values, key) ? (values as Record<string, string | undefined>)[key] : undefined;
    return typeof value === 'string' && value.trim() ? value.trim() : whole;
  });
}

const literally = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What stands on its own: not a part of a longer word or number, and not a field already. */
const standing = (value: string): string => `(?<![\\p{L}\\p{N}_{])${literally(value)}(?![\\p{L}\\p{N}_}])`;

/** Where a letter calls somebody by their first name: in a greeting or a thank-you, or set off by a comma. */
const ADDRESSED = '(?:\\b(?:hi|hello|hey|dear|thanks|thank you|cheers|morning|afternoon|evening),?[ \\t]+|,[ \\t]+)';

/**
 * The other way round from `fillTemplate`: a letter that was written to somebody, made into a text
 * for the next customer. What it says about this one becomes the field it would be filled from.
 * A first name is taken only where somebody is addressed by it, because names such as Will, May or
 * Bill are words too; `left` says that it still stands somewhere, for the person to look at.
 * `also` holds other ways a value is written, such as the street without the town.
 */
export function toTemplateText(text: string, values: Partial<Record<TemplateField, string>>, also: Partial<Record<TemplateField, string[]>> = {}): { text: string; left: string | null } {
  let out = text;
  const put = (field: TemplateField, value: string | undefined) => {
    if (value && value.trim().length > 1) out = out.replace(new RegExp(standing(value.trim()), 'gu'), `{{${field}}}`);
  };
  for (const field of ['address', 'full_name', 'order_no', 'my_name'] as const) for (const value of [values[field], ...(also[field] ?? [])]) put(field, value);

  const first = values.first_name?.trim() ?? '';
  const mine = values.my_first_name?.trim() ?? '';
  const lines = out.split('\n');
  if (mine) {
    // Signed with the first name: the last lines of the letter, where it stands alone.
    for (let i = lines.length - 1, seen = 0; i > 0 && seen < 4; i--) {
      if (!lines[i]!.trim()) continue;
      seen++;
      if (lines[i]!.trim() === mine) lines[i] = lines[i]!.replace(mine, '{{my_first_name}}');
    }
  }
  if (first) {
    const greeting = lines.findIndex((line) => line.trim());
    out = lines
      .map((line, i) => (i === greeting && line.length <= 80 ? line.replace(new RegExp(standing(first), 'gu'), '{{first_name}}') : line.replace(new RegExp(`(${ADDRESSED})${standing(first)}(?=[ \\t]*(?:[,.!?;:]|$))`, 'giu'), '$1{{first_name}}')))
      .join('\n');
  } else out = lines.join('\n');
  return { text: out, left: first && new RegExp(standing(first), 'u').test(out) ? first : null };
}

/** The names in double braces that are not known fields, for telling the person writing a template. */
export function unknownTemplateFields(text: string, fields: Readonly<Record<string, string>> = TEMPLATE_FIELDS): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
    const name = m[1]!.toLowerCase();
    if (!Object.hasOwn(fields, name)) found.add(m[1]!);
  }
  return [...found];
}

/** The fields of a set that a text still shows in braces: the ones `fillTemplate` had no value for. */
export function unfilledTemplateFields(text: string, fields: Readonly<Record<string, string>>): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)) {
    if (Object.hasOwn(fields, m[1]!.toLowerCase())) found.add(m[1]!.toLowerCase());
  }
  return [...found];
}

/**
 * What the e-mails the CRM sends to customers by itself can refer to: the welcome when
 * operations accepts an order, the dates of the installation, the thank-you when it is done, which
 * asks for the balance, and the invoice. The ones that start with "invoice" mean something in the
 * invoice's e-mail only, "balance" and "payment_details" in the thank-you only.
 */
export const NOTICE_FIELDS = {
  first_name: 'The customer’s first name',
  full_name: 'The customer’s full name',
  address: 'The address of the installation',
  order_no: 'The order number',
  salesperson: 'The name of the customer’s salesperson',
  install_date: 'The day of the installation (dates e-mail)',
  delivery: 'A sentence on how and when the equipment arrives (dates e-mail)',
  installer: 'The installer, or “one of our accredited installers” while none is named (dates e-mail)',
  customer_page: 'A sentence with the address of the customer’s own page, where they see how far their order is, answer the day and find their papers',
  balance_days: 'The number of working days the customer has to pay the balance after the installation',
  balance: 'A sentence that asks for the balance, with the amount and the day it is due by, or says that nothing is left to pay (thank-you e-mail only)',
  payment_details: 'How to pay: the account from the company details, and the order number as the reference (thank-you e-mail only)',
  invoice_no: 'The number of the invoice (invoice e-mail only)',
  invoice_total: 'What the customer pays in all, including GST (invoice e-mail only)',
  invoice_balance: 'A sentence that says it is paid in full, or how much is still open (invoice e-mail only)',
} as const;
export type NoticeField = keyof typeof NOTICE_FIELDS;
