// A stand-in for a connected mailbox: the tests put messages into it and look at what was asked of it.
import { Readable } from 'node:stream';
import type { Mailbox } from '@bluven/core';
import { MailApiError, type MailApi, type MailAttachmentInfo, type MailFolder, type MailSignature, type OutgoingMail } from '../src';

export interface FakeMessage {
  id: string;
  folderId: string;
  threadId: string | null;
  subject: string;
  from: Mailbox;
  to: Mailbox[];
  cc: Mailbox[];
  time: Date;
  html: string;
  messageIdHeader: string;
  inReplyTo?: string;
  /** Further headers, by their names in lower case. */
  headers?: Record<string, string[]>;
  attachments: { id: string; name: string; body: Buffer | 'unreachable'; size?: number }[];
}

/** Messages are numbered across all mailboxes of a test. Set back to 0 before each. */
export const numbering = { last: 0 };

export const SAM_MAIL = 'sam@bluven.example';
export const who = (address: string, name = ''): Mailbox => ({ address, name });

/** A stand-in mailbox that the tests fill and inspect. */
export class FakeMail implements MailApi {
  constructor(private readonly now: () => Date) {}

  account = { accountId: 'acc_1', primaryAddress: SAM_MAIL, addresses: [SAM_MAIL, 'sam.alias@bluven.example'], displayName: 'Sam Sales' };
  folders: MailFolder[] = [
    { id: 'f_inbox', name: 'Inbox', type: 'Inbox', path: '/Inbox' },
    { id: 'f_sent', name: 'Sent', type: 'Sent', path: '/Sent' },
    { id: 'f_spam', name: 'Spam', type: 'Spam', path: '/Spam' },
    { id: 'f_filed', name: 'Customers', type: 'Inbox', path: '/Customers' },
  ];
  messages: FakeMessage[] = [];
  signatures: MailSignature[] = [];
  sent: OutgoingMail[] = [];
  uploads: { name: string; bytes: number }[] = [];
  calls: string[] = [];
  authFailed = false;
  down = false;
  throttled = false;
  reportSentId = true;
  reportSentHeader = false;
  /** Messages whose content the provider will not hand out: for good ("bad"), or for now ("flaky"). */
  broken: Record<string, 'bad' | 'flaky'> = {};

  private check(call: string) {
    this.calls.push(call);
    if (this.throttled) throw new MailApiError('Zoho Mail answered 429', 429, true, false, { throttled: true });
    if (this.authFailed) throw new MailApiError('Zoho Mail answered 401 (INVALID_OAUTHTOKEN)', 401, false, true);
    if (this.down) throw new MailApiError('Zoho Mail answered 503', 503, true);
  }
  add(over: Partial<FakeMessage> & Pick<FakeMessage, 'from' | 'to'>): FakeMessage {
    const n = ++numbering.last;
    const m: FakeMessage = { id: `m${n}`, folderId: 'f_inbox', threadId: `t${n}`, subject: 'Your solar quote', cc: [], time: new Date(this.now().getTime() - 60_000), html: '<p>Hello</p>', messageIdHeader: `msg-${n}@mail.example`, attachments: [], ...over };
    this.messages.push(m);
    return m;
  }
  /** The requests of one kind made since the list was last emptied. */
  made(prefix: string): string[] {
    return this.calls.filter((c) => c.startsWith(prefix));
  }
  async listAccounts() {
    this.check('accounts');
    return [this.account];
  }
  async listFolders() {
    this.check('folders');
    return this.folders;
  }
  async listSignatures() {
    this.check('signatures');
    return this.signatures;
  }
  async listMessages(_account: string, folderId: string, opts: { start: number; limit: number }) {
    this.check(`list:${folderId}:${opts.start}`);
    const items = this.messages
      .filter((m) => m.folderId === folderId)
      .sort((a, b) => b.time.getTime() - a.time.getTime())
      .slice(opts.start - 1, opts.start - 1 + opts.limit)
      .map((m) => ({ messageId: m.id, folderId: m.folderId, threadId: m.threadId, subject: m.subject, from: m.from, to: m.to, cc: m.cc, time: m.time, hasAttachment: m.attachments.length > 0, summary: '' }));
    return { items, received: items.length };
  }
  private find(id: string) {
    return this.messages.find((m) => m.id === id)!;
  }
  async getContent(_a: string, _f: string, id: string) {
    this.check(`content:${id}`);
    if (this.broken[id] === 'bad') throw new MailApiError('Zoho Mail answered 400 (INVALID_MESSAGE)', 400, false);
    if (this.broken[id] === 'flaky') throw new MailApiError('Zoho Mail answered 502', 502, true);
    return this.find(id).html;
  }
  async getHeaders(_a: string, _f: string, id: string) {
    this.check(`headers:${id}`);
    const m = this.find(id);
    return { 'message-id': [`<${m.messageIdHeader}>`], ...(m.inReplyTo ? { 'in-reply-to': [`<${m.inReplyTo}>`], references: [`<${m.inReplyTo}>`] } : {}), ...m.headers };
  }
  async listAttachments(_a: string, _f: string, id: string): Promise<MailAttachmentInfo[]> {
    this.check(`attachments:${id}`);
    return this.find(id).attachments.map((a) => ({ attachmentId: a.id, name: a.name, size: a.size ?? (a.body === 'unreachable' ? 10 : a.body.length) }));
  }
  async downloadAttachment(_a: string, _f: string, id: string, attachmentId: string) {
    this.check(`download:${attachmentId}`);
    const a = this.find(id).attachments.find((x) => x.id === attachmentId)!;
    if (a.body === 'unreachable') throw new MailApiError('Zoho Mail answered 500', 500, true);
    return Readable.from([a.body]);
  }
  async uploadAttachment(_a: string, fileName: string, body: Readable) {
    this.check(`upload:${fileName}`);
    let bytes = 0;
    for await (const chunk of body) bytes += (chunk as Buffer).length;
    this.uploads.push({ name: fileName, bytes });
    return { storeName: `store-${this.uploads.length}`, attachmentPath: `/compose/${fileName}`, attachmentName: fileName };
  }
  async send(_a: string, mail: OutgoingMail) {
    this.check('send');
    this.sent.push(mail);
    return { messageId: this.reportSentId ? `sent${this.sent.length}` : null, messageIdHeader: this.reportSentHeader ? `crm-${this.sent.length}@mail.example` : null };
  }
}
