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
  /** What is attached and, with what the text calls it by as `cid`, what stands in the text. `unlisted`: the mailbox does not mention it. */
  attachments: { id: string; name: string; body: Buffer | 'unreachable' | 'refused'; size?: number; cid?: string; unlisted?: boolean }[];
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
  /** It sends letters, and will not have one as an answer to the message named: for good ("refused"), or for now ("flaky"). */
  answers: 'taken' | 'refused' | 'flaky' = 'taken';
  reportSentId = true;
  reportSentHeader = false;
  /** Messages whose content the provider will not hand out: for good ("bad"), or for now ("flaky"). */
  broken: Record<string, 'bad' | 'flaky'> = {};
  /** How it answers when asked for the pictures in the text of a message: it refuses ("bad"), or cannot say now ("flaky"). */
  pictures: 'listed' | 'bad' | 'flaky' = 'listed';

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
      .map((m) => ({ messageId: m.id, folderId: m.folderId, threadId: m.threadId, subject: m.subject, from: m.from, to: m.to, cc: m.cc, time: m.time, hasAttachment: m.attachments.some((a) => a.cid === undefined), hasInline: m.attachments.some((a) => a.cid !== undefined && !a.unlisted), summary: '' }));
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
  async listAttachments(_a: string, _f: string, id: string, opts: { pictures?: boolean } = {}): Promise<MailAttachmentInfo[]> {
    this.check(`${opts.pictures ? 'pictures' : 'attachments'}:${id}`);
    if (opts.pictures && this.pictures === 'bad') throw new MailApiError('Zoho Mail answered 400 (EXTRA_PARAM_FOUND)', 400, false);
    if (opts.pictures && this.pictures === 'flaky') throw new MailApiError('Zoho Mail answered 502', 502, true);
    return this.find(id)
      .attachments.filter((a) => !a.unlisted && (opts.pictures || a.cid === undefined))
      .map((a) => ({ attachmentId: a.id, name: a.name, size: a.size ?? (typeof a.body === 'string' ? 60_000 : a.body.length), contentId: a.cid ?? null }));
  }
  async downloadAttachment(_a: string, _f: string, id: string, file: Pick<MailAttachmentInfo, 'attachmentId' | 'contentId'>) {
    this.check(`download:${file.attachmentId || `cid:${file.contentId}`}`);
    const a = this.find(id).attachments.find((x) => (file.attachmentId ? x.id === file.attachmentId : x.cid === file.contentId));
    if (!a || a.body === 'refused') throw new MailApiError('Zoho Mail answered 404', 404, false);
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
    if (mail.replyToMessageId && this.answers === 'refused') throw new MailApiError('Zoho Mail answered 400 (INVALID_MESSAGE_ID)', 400, false);
    if (mail.replyToMessageId && this.answers === 'flaky') throw new MailApiError('Zoho Mail answered 502', 502, true);
    this.sent.push(mail);
    return { messageId: this.reportSentId ? `sent${this.sent.length}` : null, messageIdHeader: this.reportSentHeader ? `crm-${this.sent.length}@mail.example` : null };
  }
}
