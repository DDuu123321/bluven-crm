// A message written with formatting, made safe to send. The editor in the browser produces HTML,
// but whatever reaches the server is rebuilt here from scratch: only the formatting the editor
// offers survives, every other tag is dropped or reduced to its text, and every attribute and
// style is checked against a short list. What comes out is the HTML the customer receives and the
// plain text the CRM shows and searches.
import { parseDocument } from 'htmlparser2';
import { isTag, isText, type ChildNode, type Element } from 'domhandler';
import { EMAIL_FRAME_STYLE, EMAIL_PARAGRAPH_STYLE } from '@bluven/core';

/** Longer than any message a person writes; anything bigger is refused before it is read. */
export const MAX_MESSAGE_HTML_CHARS = 500_000;
/** Deeper nesting than formatting ever needs. Below this, only the text is kept. */
const MAX_DEPTH = 40;

/** Elements whose content is not text the reader sees: dropped with everything inside. */
const DROPPED = new Set([
  'script', 'style', 'head', 'title', 'template', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'svg', 'math', 'select', 'option', 'textarea', 'button', 'input', 'form', 'img', 'picture', 'video', 'audio', 'source',
  'track', 'canvas', 'map', 'area', 'meta', 'link', 'base',
]);
/** Simple formatting, kept as it is. */
const INLINE: Record<string, string> = { strong: 'strong', b: 'strong', em: 'em', i: 'em', u: 'u' };

const LIST_STYLE = 'margin:0 0 12px;padding-left:24px';
const NESTED_LIST_STYLE = 'margin:4px 0 0;padding-left:24px';
const ITEM_STYLE = 'margin:0 0 4px';

const escapeText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (text: string): string => escapeText(text).replace(/"/g, '&quot;');

/** Links go to web pages or mail addresses, nothing else. */
function safeHref(raw: string | undefined): string | null {
  const href = (raw ?? '').replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!href || href.length > 2000) return null;
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : null;
}

const COLOUR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|[a-z]{3,20})$/i;
const FONT = /^[a-z0-9 ,'"-]{1,120}$/i;
const SIZE = /^(\d{1,2}(?:\.\d{1,2})?)(px|pt)$/i;

/** The text colour, typeface and size of a stretch of text, when they are plain values. Nothing else. */
function safeStyle(raw: string | undefined): string {
  const kept: string[] = [];
  for (const declaration of (raw ?? '').split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().replace(/\s*!important$/i, '');
    if (property === 'color' && COLOUR.test(value)) {
      // Browsers hand colours back as rgb(); mail programs all read the shorter #rrggbb as well.
      const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(value);
      const parts = rgb ? rgb.slice(1).map(Number) : [];
      if (!rgb) kept.push(`color:${value.toLowerCase()}`);
      else if (parts.every((n) => n <= 255)) kept.push(`color:#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`);
    }
    else if (property === 'font-family' && FONT.test(value)) kept.push(`font-family:${value.replace(/"/g, "'").replace(/\s+/g, ' ')}`);
    else if (property === 'font-size') {
      const size = SIZE.exec(value);
      const n = size ? Number(size[1]) : NaN;
      if (size && n >= 6 && n <= 72) kept.push(`font-size:${n}${size[2]!.toLowerCase()}`);
    }
  }
  return [...new Map(kept.map((k) => [k.slice(0, k.indexOf(':')), k])).values()].join(';');
}

interface Place {
  depth: number;
  /** Inside a list item, where paragraphs take no space of their own. */
  inItem: boolean;
  /** Inside a list, so a list here is a nested one. */
  inList: boolean;
}

function children(nodes: ChildNode[], place: Place): string {
  return nodes.map((n) => node(n, place)).join('');
}

/** The words under some nodes, read without recursion: below the depth limit the nesting can be as deep as the input. */
function flatText(nodes: ChildNode[]): string {
  let out = '';
  const stack: ChildNode[] = [...nodes].reverse();
  for (let n = stack.pop(); n; n = stack.pop()) {
    if (isText(n)) out += n.data;
    else if (isTag(n) && !DROPPED.has(n.name.toLowerCase())) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  return out;
}

function element(el: Element, place: Place): string {
  const name = el.name.toLowerCase();
  if (DROPPED.has(name)) return '';
  if (place.depth >= MAX_DEPTH) return escapeText(flatText(el.children));
  const inner = (next: Partial<Place> = {}) => children(el.children, { ...place, depth: place.depth + 1, ...next });

  if (name === 'br') return '<br>';
  if (name === 'p') {
    const content = inner();
    // An empty paragraph is a blank line the writer left on purpose.
    return `<p style="${place.inItem ? 'margin:0' : EMAIL_PARAGRAPH_STYLE}">${content || '<br>'}</p>`;
  }
  if (INLINE[name]) {
    const content = inner();
    return content ? `<${INLINE[name]}>${content}</${INLINE[name]}>` : '';
  }
  if (name === 'ul' || name === 'ol') {
    const items = el.children.filter((c): c is Element => isTag(c) && c.name.toLowerCase() === 'li');
    if (items.length === 0) return inner();
    const content = items.map((li) => element(li, { depth: place.depth + 1, inItem: false, inList: true })).join('');
    return `<${name} style="${place.inList ? NESTED_LIST_STYLE : LIST_STYLE}">${content}</${name}>`;
  }
  if (name === 'li') {
    if (!place.inList) return inner();
    return `<li style="${ITEM_STYLE}">${inner({ inItem: true }) || '<br>'}</li>`;
  }
  if (name === 'a') {
    const href = safeHref(el.attribs.href);
    const content = inner();
    if (!href || !content) return content;
    return `<a href="${escapeAttr(href)}">${content}</a>`;
  }
  if (name === 'span') {
    const style = safeStyle(el.attribs.style);
    const content = inner();
    return style && content ? `<span style="${escapeAttr(style)}">${content}</span>` : content;
  }
  // Anything else gives up its markup and keeps its text and the formatting inside it.
  return inner();
}

function node(n: ChildNode, place: Place): string {
  if (isText(n)) return escapeText(n.data);
  if (isTag(n)) return element(n, place);
  return '';
}

/** The message as plain text: paragraphs apart, lists with their bullets and numbers, links with where they go. */
function plain(nodes: ChildNode[], indent = '', depth = 0): string {
  let out = '';
  for (const n of nodes) {
    if (isText(n)) {
      out += n.data.replace(/\s+/g, ' ');
      continue;
    }
    if (!isTag(n)) continue;
    const name = n.name.toLowerCase();
    if (DROPPED.has(name)) continue;
    if (depth >= MAX_DEPTH) {
      out += flatText(n.children).replace(/\s+/g, ' ');
      continue;
    }
    if (name === 'br') out += '\n';
    else if (name === 'p') out += `\n${plain(n.children, indent, depth + 1).trim()}\n\n`;
    else if (name === 'ul' || name === 'ol') {
      const items = n.children.filter((c): c is Element => isTag(c) && c.name.toLowerCase() === 'li');
      if (items.length === 0) out += plain(n.children, indent, depth + 1);
      else {
        out += '\n';
        items.forEach((li, i) => {
          const marker = name === 'ol' ? `${i + 1}. ` : '• ';
          const text = plain(li.children, `${indent}   `, depth + 2).replace(/\n{2,}/g, '\n').trim();
          out += `${indent}${marker}${text.replace(/\n(?!\s*(?:•|\d+\.) )/g, `\n${indent}   `)}\n`;
        });
        out += indent ? '' : '\n';
      }
    } else if (name === 'a') {
      const label = plain(n.children, indent, depth + 1);
      const href = safeHref(n.attribs.href);
      const target = href?.replace(/^mailto:/i, '');
      out += href && target && !label.includes(target.replace(/^https?:\/\//i, '').replace(/\/$/, '')) ? `${label} (${target})` : label;
    } else out += plain(n.children, indent, depth + 1);
  }
  return out;
}

const BLANK_PARAGRAPH = new RegExp(`^<p style="${EMAIL_PARAGRAPH_STYLE}"><br></p>`);
const BLANK_PARAGRAPH_AT_END = new RegExp(`<p style="${EMAIL_PARAGRAPH_STYLE}"><br></p>$`);

/**
 * The HTML to send and the text to keep, from what the editor produced. The text is empty when
 * nothing was written. Throws nothing: whatever the input, the result is safe to send.
 */
export function messageFromEditor(raw: string): { html: string; text: string } {
  const { body, text } = cleaned(raw);
  return { html: `<div style="${EMAIL_FRAME_STYLE}">${body}</div>`, text };
}

const PARAGRAPH = `<p style="${EMAIL_PARAGRAPH_STYLE}">`;

/**
 * The lines of a signature stand close together, as in a letter: paragraphs that follow each
 * other become the lines of one, and an empty one between them a single blank line. Lists stay.
 */
function closeLines(body: string): string {
  return body
    .split(`${PARAGRAPH}<br></p>`)
    .join(`${PARAGRAPH}</p>`)
    .split(`</p>${PARAGRAPH}`)
    .join('<br>')
    .replace(/(<br>\s*){3,}/g, '<br><br>')
    .replace(new RegExp(`(${PARAGRAPH})(?:\\s|<br>)+`, 'g'), '$1')
    .replace(/(?:<br>\s*)+<\/p>/g, '</p>')
    .split(`${PARAGRAPH}</p>`)
    .join('');
}

/**
 * A signature written in the editor, cleaned by the same rules as a message. What comes out goes
 * back into the editor under each new message, and is cleaned once more with the message it is
 * sent in. Empty when nothing was written.
 */
export function signatureFromEditor(raw: string): { html: string; text: string } {
  const { body, text } = cleaned(raw);
  return { html: text ? closeLines(body) : '', text };
}

/** What tells a signature written as HTML from one in plain text, which may hold an address in angle brackets. */
const MARKUP = /<\/?(?:div|p|br|span|b|i|u|a|strong|em|font|table|tr|td|img|ul|ol|li|h[1-6])\b[^>]*>/i;
const BLOCK_END = /<\/(?:div|p|tr|table|li|h[1-6]|blockquote|center)\s*>/gi;
const BLOCK_TAG = /<\/?(?:div|p|table|tbody|thead|tfoot|tr|td|th|ul|ol|li|h[1-6]|blockquote|center|section|article)\b[^>]*>/gi;

/**
 * A signature as a mail service holds it: lines made of div and br elements, a table, or plain
 * text. Each line is kept as a line; pictures and the layout of a table are not. The result is
 * cleaned like everything else that is sent.
 */
export function signatureFromService(raw: string): { html: string; text: string } {
  const source = raw.slice(0, MAX_MESSAGE_HTML_CHARS);
  const lines = MARKUP.test(source)
    ? source
        .replace(/\s*\r?\n\s*/g, ' ')
        .replace(/<\/t[dh]\s*>/gi, ' ')
        // A line break that ends a block is the end of that line, not a second one.
        .replace(/<br\s*\/?>\s*(?=<\/(?:div|p|li|h[1-6])\s*>)/gi, '')
        .replace(BLOCK_END, '<br>')
        .replace(BLOCK_TAG, '')
        .replace(/\s*<br\s*\/?>\s*/gi, '<br>')
        .trim()
    : escapeText(source.trim()).replace(/[ \t]*(?:\r\n?|\n)[ \t]*/g, '<br>');
  const { body, text } = cleaned(`<p>${lines}</p>`);
  return { html: text ? closeLines(body) : '', text };
}

function cleaned(raw: string): { body: string; text: string } {
  const doc = parseDocument(raw.slice(0, MAX_MESSAGE_HTML_CHARS).replace(/\r\n?/g, '\n'), { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
  let body = children(doc.children, { depth: 0, inItem: false, inList: false }).trim();
  // Blank lines at the start and the end are left over from editing, not meant to be sent.
  for (let before = ''; before !== body; ) {
    before = body;
    body = body.replace(BLANK_PARAGRAPH, '').replace(BLANK_PARAGRAPH_AT_END, '').trim();
  }
  const text = plain(doc.children)
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { body, text };
}
