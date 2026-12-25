// What the company's own website passes on by e-mail: its support form, and its chat once a visitor
// there needs a person, be it after-sales or sales. Both arrive from an address of the company
// itself, so who wrote is taken from what the message says: the address to answer, and the
// customer's details in it. The website's side of this is described in
// docs/bluven-lead-forwarding-spec.md, part C.
import { AU_STATES, htmlToText, normalizeEmail, normalizeEmailAddress, normalizePhone, parseAddressList, type Mailbox } from '@bluven/core';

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

/** Whether a subject is that of a new enquiry which the chat hands to sales. */
export const isChatEnquiry = (subject: string): boolean => CHAT.exec(subject)?.[1]?.toLowerCase() === 'new enquiry';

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
    const label = labels.find((l) => new RegExp(`^${l}:? `, 'i').test(lines[to]!));
    if (!label) break;
    const value = lines[to]!.slice(label.length).replace(/^:/, '').trim();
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

/** A new enquiry from the chat, as far as the CRM can make a lead of it. */
export interface ChatEnquiry {
  /** The website's number of the conversation. Null when the message does not say. */
  conversation: string | null;
  /** The website has made a quote request of it, which comes with its other leads. */
  quoted: boolean;
  /** Null when they left neither a phone number nor an e-mail address that can be used. */
  lead: Record<string, unknown> | null;
}

/** "Ryde NSW 2112" in its parts, any of which can be missing. */
function placeOf(where: string): { suburb: string; state: string; postcode: string } {
  const words = where.split(' ');
  const postcode = /^\d{4}$/.test(words.at(-1)!) ? words.pop()! : '';
  const state = (AU_STATES as readonly string[]).includes(words.at(-1) ?? '') ? words.pop()! : '';
  return { suburb: words.join(' '), state, postcode };
}

/**
 * Reads a new enquiry that the chat hands to sales. What the salesperson gets to read is what the
 * website puts on a quote request it makes of a chat, and the details it collected.
 */
export function readChatEnquiry(subject: string, html: string): ChatEnquiry {
  // A colon between the two cells of a row, to tell where the label of a detail ends.
  const lines = htmlToText(html.replace(/<\/td\s*>\s*(?=<td\b)/gi, ': </td>')).split('\n').map((l) => l.trim());
  // Looked for from the end: above it stands what the visitor typed, which can be anything.
  const closing = lines.filter((l) => /^(reply to this email to answer|the customer left no email)/i.test(l)).at(-1) ?? '';
  const conversation = [...html.matchAll(/\/chat-conversations\/([A-Za-z0-9-]{1,40})(?![\w-])/g)].at(-1)?.[1] ?? null;
  const quoted = /quote record \(#[^)]*\) was created/i.test(closing);

  const contact = tableUnder(lines, /^customer$/i, ['Name', 'Phone', 'Email', 'Address', 'Request']);
  const given = (label: string): string => contact.rows.find(([l]) => l === label)?.[1] ?? '';
  const email = normalizeEmail(given('Email'));
  const phone = given('Phone');
  const callable = normalizePhone(phone).valid;
  if (!email && !callable) return { conversation, quoted, lead: null };

  const [firstName, ...rest] = (given('Name') || 'Website visitor').split(' ');
  // The subject repeats the place, which tells it from the street: "Jane Smith, Ryde NSW 2112: a battery".
  const address = given('Address');
  const where = address.split(', ').map((_, i, parts) => parts.slice(i).join(', ')).find((end) => end && subject.replace(/\s+/g, ' ').includes(`, ${end}: `)) ?? '';
  const needs = lines.findIndex((l) => /^what the customer needs$/i.test(l));
  const talk = lines.findIndex((l, i) => i >= contact.to && /^full conversation$/i.test(l));
  const notes = paragraphs(
    ['Lead captured by Sunny (AI chat).', given('Request') && `Request: ${given('Request')}`].filter(Boolean).join('\n'),
    between(lines, needs + 1, contact.from),
    phone && !callable ? `Phone as they wrote it: ${phone}` : '',
    talk < 0 ? '' : between(lines, contact.to, talk).replace(/\n{2,}/g, '\n'),
  );
  return {
    conversation,
    quoted,
    lead: {
      firstName: firstName!.slice(0, 100),
      lastName: rest.join(' ').slice(0, 100),
      phone: callable ? phone : '',
      email: email ?? '',
      address: address.slice(0, address.length - where.length).replace(/, $/, '').slice(0, 200),
      ...placeOf(where),
      notes: notes.slice(0, 5000),
    },
  };
}
