// What the company's own website passes on to after-sales: its support form, and its chat once a
// customer there needs a person. Both arrive as e-mail from an address of the company itself, so
// who wrote is taken from what the message says: the address to answer, and the customer's details
// in it. The website's side of this is described in docs/bluven-lead-forwarding-spec.md, part C.
import { htmlToText, normalizeEmailAddress, parseAddressList, type Mailbox } from '@bluven/core';

/** The subject the support form gives: "🛠 Support request — Jane Smith · Battery issue". */
const FORM = /^[^\p{L}[]{0,8}support request\s*[—–-]\s*/iu;
/** The subject the chat gives: "[After-sales] [Urgent] Jane Smith, Ryde NSW 2112: battery fault". */
const CHAT = /^(?:\[update\]\s*)?\[(new enquiry|existing order|after-sales|general enquiry)\]\s*\[(urgent|high|normal)\]\s*/i;
/** What the website tells the office about new leads and subscribers. */
const LEAD = /^[^\p{L}[]{0,8}new (?:quote request|assessment lead|newsletter subscriber)\b/iu;

/** What comes after the message itself, in both. */
const CLOSING = /^(reply to this email to answer|the customer left no email|view in admin panel)/i;

/**
 * What a subject of the website's announces: something for after-sales; a chat that belongs to
 * another team, which after-sales gets as well when it is urgent; or a lead, which the CRM has from
 * the website already. Null for any other mail.
 */
export function websiteMailKind(subject: string): 'service' | 'other' | 'lead' | null {
  if (LEAD.test(subject)) return 'lead';
  if (FORM.test(subject)) return 'service';
  const chat = CHAT.exec(subject);
  if (!chat) return null;
  return chat[1]!.toLowerCase() === 'after-sales' ? 'service' : 'other';
}

/** Whoever a message is to be answered to, when that is somebody outside the company. */
export const answerTo = (headers: Record<string, string[]>, ours: (address: string) => boolean): Mailbox | null => parseAddressList(headers['reply-to']?.join(', ')).find((m) => !ours(m.address)) ?? null;

/** A message of the website, as the customer's own. */
export interface WebsiteMail {
  name: string;
  /** Empty when they left none, which the chat lets them do. */
  address: string;
  phone: string;
  subject: string;
  text: string;
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What it is about, without the name, the place and the marks the website puts in front of it. */
function topicOf(subject: string): string {
  const form = FORM.exec(subject);
  if (form) return capital((subject.slice(form[0].length).split(' · ').at(-1) ?? '').trim()) || subject;
  const chat = CHAT.exec(subject);
  if (!chat) return subject;
  const asked = /: (.*\S)/.exec(subject.slice(chat[0].length))?.[1];
  if (!asked) return subject;
  return chat[2]!.toLowerCase() === 'urgent' ? `Urgent: ${asked}` : capital(asked);
}

interface Table {
  rows: [label: string, value: string][];
  /** Where it starts and ends among the lines, its heading included. Both 0 when there is none. */
  from: number;
  to: number;
}

/** The table under a heading: "Phone 0412 345 678" and so on, up to the first text that is none of its rows. */
function tableUnder(lines: string[], heading: RegExp, labels: string[]): Table {
  const from = lines.findIndex((l) => heading.test(l));
  if (from < 0) return { rows: [], from: 0, to: 0 };
  const rows: Table['rows'] = [];
  let to = from + 1;
  for (; to < lines.length; to++) {
    if (!lines[to]) continue;
    const label = labels.find((l) => lines[to]!.toLowerCase().startsWith(`${l.toLowerCase()} `));
    if (!label) break;
    const value = lines[to]!.slice(label.length).trim();
    if (value !== '—') rows.push([label, value]);
  }
  return { rows, from, to };
}

const listed = (rows: Table['rows']): string => rows.map(([label, value]) => `${label}: ${value}`).join('\n');
const between = (lines: string[], from: number, to?: number): string => lines.slice(from, to).join('\n').trim();
const paragraphs = (...parts: string[]): string => parts.filter(Boolean).join('\n\n');

/**
 * Takes a message of the website apart. What the customer said comes first in the text, and the
 * details they gave under it. A message that is laid out in another way keeps its text as it is.
 */
export function readWebsiteMail(subject: string, html: string, reply: Mailbox | null): WebsiteMail {
  const whole = htmlToText(html);
  const all = whole.split('\n').map((l) => l.trim());
  const closing = all.findIndex((l) => CLOSING.test(l));
  const lines = closing < 0 ? all : all.slice(0, closing);
  const contact = tableUnder(lines, /^customer$/i, ['Name', 'Email', 'Phone', 'Site address', 'Address', 'Request']);
  const given = (label: string): string => contact.rows.find(([l]) => l === label)?.[1] ?? '';

  let text = whole;
  if (contact.rows.length && FORM.test(subject)) {
    const issue = tableUnder(lines, /^issue$/i, ['Type', 'Product', 'Installed']);
    const said = between(lines, issue.to);
    if (issue.rows.length && said) text = paragraphs(said, listed([...contact.rows, ...issue.rows]));
  } else if (contact.rows.length && CHAT.test(subject)) {
    const needs = lines.findIndex((l) => /^what the customer needs$/i.test(l));
    if (needs >= 0 && needs < contact.from) text = paragraphs(between(lines, needs + 1, contact.from), listed(contact.rows), between(lines, contact.to));
  }
  return {
    name: (given('Name') || reply?.name || '').slice(0, 200),
    address: reply?.address ?? normalizeEmailAddress(given('Email')) ?? '',
    phone: given('Phone').slice(0, 40),
    subject: topicOf(subject),
    text,
  };
}
