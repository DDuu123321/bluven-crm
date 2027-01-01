// A stand-in for Zoho's sign-in and mail services, for the end-to-end tests. It speaks the same
// HTTP as the real thing as far as the CRM uses it, keeps everything in memory, and has a few
// extra addresses (under /__test) through which a test plays the customer.
//
// Where Zoho's reference shows a peculiarity in its sample answers, this follows the sample:
// ids are nineteen digits that begin with the time, a conversation has no id until it has a
// second message and then carries the id of its first, "sentDateInGMT" is off by the mailbox's
// distance from UTC, and sending answers with the Message-ID of what was sent as "mailId".
import http from 'node:http';
import { E2E } from '../env';

interface Attachment {
  attachmentId: string;
  attachmentName: string;
  body: Buffer;
  /** For a picture that stands in the text: what the text calls it by. */
  cid?: string;
}
interface Message {
  messageId: string;
  /** The mailbox it lies in. */
  account: string;
  folderId: string;
  /** The id of the first message of the conversation this one belongs to. */
  conversation: string;
  subject: string;
  fromAddress: string;
  sender: string;
  to: string[];
  cc: string[];
  time: number;
  html: string;
  messageIdHeader: string;
  inReplyTo: string | null;
  replyTo?: string;
  attachments: Attachment[];
}

interface Mailbox {
  account: string;
  address: string;
  owner: string;
  /** What signing in to it hands out. */
  code: string;
  access: string;
  refresh: string;
}

const MAILBOXES: Mailbox[] = [
  { account: '9001', address: E2E.mailbox, owner: 'Sam Sales', code: 'fake-code', access: 'at-1', refresh: 'rt-1' },
  { account: '9002', address: E2E.supportMailbox, owner: 'Bluven Support', code: 'support-code', access: 'at-2', refresh: 'rt-2' },
  { account: '9003', address: E2E.adminMailbox, owner: 'Ada Admin', code: 'admin-code', access: 'at-3', refresh: 'rt-3' },
];
/** The mailbox the next person signs in to, which a test chooses beforehand. */
let signingInTo = MAILBOXES[0]!;
const INBOX = '1001';
const SENT = '1002';
let seq = 100;
/** Ids as Zoho makes them: the time in milliseconds, then six more digits. */
const nextId = (): string => `${Date.now()}${String(++seq).padStart(6, '0')}`;
/** What Zoho's samples show for a mailbox in Sydney: the same moment, eleven hours off. */
const SYDNEY_OFFSET_MS = 11 * 3_600_000;
const revoked = new Set<string>();
const messages: Message[] = [];
const uploads = new Map<string, { name: string; body: Buffer }>();
const sent: { from: string; to: string[]; cc: string[]; subject: string; content: string; attachments: string[]; replyTo: string | null }[] = [];

const encode = (addresses: string[]): string => (addresses.length ? addresses.map((a) => `&lt;${a}&gt;`).join(',') : 'Not Provided');

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', E2E.zohoUrl);
  const path = url.pathname;
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const ok = (data: unknown) => send(200, { status: { code: 200, description: 'success' }, data });

  try {
    if (path === '/health') return send(200, { ok: true });

    // ---- sign-in
    if (path === '/oauth/v2/auth') {
      // The person "agrees" at once: straight back to the application with a code.
      const back = new URL(url.searchParams.get('redirect_uri') ?? '');
      back.searchParams.set('code', signingInTo.code);
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      back.searchParams.set('location', 'au');
      res.writeHead(302, { Location: back.toString() });
      return res.end();
    }
    if (path === '/oauth/v2/token' && req.method === 'POST') {
      const form = new URLSearchParams((await readBody(req)).toString());
      if (form.get('client_id') !== E2E.zohoClientId || form.get('client_secret') !== E2E.zohoClientSecret) return send(200, { error: 'invalid_client' });
      const first = form.get('grant_type') === 'authorization_code';
      const box = MAILBOXES.find((b) => (first ? b.code === form.get('code') : b.refresh === form.get('refresh_token') && !revoked.has(b.refresh)));
      return send(200, box ? { access_token: box.access, ...(first ? { refresh_token: box.refresh } : {}), expires_in: 3600, token_type: 'Bearer' } : { error: 'invalid_code' });
    }
    // The documented form: the application's own credentials in the header, the token in the body.
    if (path === '/oauth/v2/revoke/token' && req.method === 'POST') {
      const expected = `Basic ${Buffer.from(`${E2E.zohoClientId}:${E2E.zohoClientSecret}`).toString('base64')}`;
      const token = new URLSearchParams((await readBody(req)).toString()).get('token');
      if (req.headers.authorization !== expected || !token) return send(400, { error: 'invalid_request' });
      revoked.add(token);
      return send(200, { status: 'success' });
    }
    // The older form, which the Mail API guide still shows.
    if (path === '/oauth/v2/token/revoke' && req.method === 'POST') {
      revoked.add(url.searchParams.get('token') ?? '');
      return send(200, { status: 'success' });
    }
    if (path === '/__test/revoked') return send(200, [...revoked]);

    // ---- what a test does as the person at Zoho's sign-in page, and as the customer
    if (path === '/__test/sign-in-to' && req.method === 'POST') {
      const { address } = JSON.parse((await readBody(req)).toString()) as { address: string };
      signingInTo = MAILBOXES.find((b) => b.address === address) ?? MAILBOXES[0]!;
      return send(200, { address: signingInTo.address });
    }
    if (path === '/__test/receive' && req.method === 'POST') {
      const input = JSON.parse((await readBody(req)).toString()) as { to?: string; from: string; fromName?: string; subject: string; html: string; inReplyToSubject?: string; replyTo?: string; attachments?: { name: string; base64: string; cid?: string }[] };
      const box = MAILBOXES.find((b) => b.address === input.to) ?? MAILBOXES[0]!;
      const answered = input.inReplyToSubject ? messages.find((m) => m.account === box.account && m.subject === input.inReplyToSubject) : undefined;
      const id = nextId();
      const files = input.attachments ?? [];
      // Where the letter says "cid:…", the mailbox gives an address of its own.
      const html = files.reduce((text, f) => (f.cid ? text.replaceAll(`cid:${f.cid}`, `/mail/ImageDisplay?na=${box.account}&amp;nmsgId=${id}&amp;f=${encodeURIComponent(f.name)}&amp;mode=inline&amp;cid=${encodeURIComponent(f.cid)}&amp;`) : text), input.html);
      messages.push({
        messageId: id,
        account: box.account,
        folderId: INBOX,
        conversation: answered?.conversation ?? id,
        subject: input.subject,
        fromAddress: input.from,
        sender: input.fromName ?? input.from,
        to: [box.address],
        cc: [],
        time: Date.now(),
        html,
        messageIdHeader: `customer-${id}@mail.example`,
        inReplyTo: answered?.messageIdHeader ?? null,
        replyTo: input.replyTo,
        attachments: files.map((a, i) => ({ attachmentId: `${++seq}${i}`, attachmentName: a.name, body: Buffer.from(a.base64, 'base64'), cid: a.cid })),
      });
      return send(200, { messageId: id });
    }
    if (path === '/__test/sent') return send(200, sent);

    // ---- mail
    if (!path.startsWith('/api/')) return send(404, { error: 'not found' });
    const box = MAILBOXES.find((b) => req.headers.authorization === `Zoho-oauthtoken ${b.access}`);
    if (!box) return send(401, { status: { code: 401 }, data: { errorCode: 'INVALID_OAUTHTOKEN' } });

    if (path === '/api/accounts') {
      return ok([{ accountId: box.account, primaryEmailAddress: box.address, emailAddress: [{ mailId: box.address, isPrimary: true, isAlias: false }], displayName: box.owner, type: 'ZOHO_ACCOUNT', enabled: true }]);
    }
    // The signatures a person keeps, as Zoho writes them: lines as blocks, a picture among them. The first mailbox has one.
    if (path === '/api/accounts/signature') {
      return ok(box === MAILBOXES[0] ? [{ id: '2442552000000167007', name: 'Work', signatureType: 'USER_SIGNATURE', position: 0, content: '<div><b>Sam Sales</b><br /></div><div>Solar consultant</div><div><img src="/zm/ImageSignature?fileName=logo.png" /></div>' }] : []);
    }
    const base = `/api/accounts/${box.account}`;
    const held = messages.filter((m) => m.account === box.account);
    if (path === `${base}/folders`) {
      return ok([
        { folderId: INBOX, folderName: 'Inbox', folderType: 'Inbox', path: '/Inbox' },
        { folderId: SENT, folderName: 'Sent', folderType: 'Sent', path: '/Sent' },
        { folderId: '1003', folderName: 'Spam', folderType: 'Spam', path: '/Spam' },
      ]);
    }
    if (path === `${base}/messages/view`) {
      const start = Number(url.searchParams.get('start') ?? '1');
      const limit = Number(url.searchParams.get('limit') ?? '10');
      // As Zoho does: asked to include archived mail, it answers with none of the ordinary mail.
      const asked = url.searchParams.get('includearchive') === 'true' ? [] : held;
      const list = asked
        .filter((m) => m.folderId === url.searchParams.get('folderId') && (m.folderId !== SENT || url.searchParams.get('includesent') === 'true'))
        .sort((a, b) => b.time - a.time)
        .slice(start - 1, start - 1 + limit);
      return ok(
        list.map((m) => ({
          messageId: m.messageId,
          folderId: m.folderId,
          // No conversation id while the message is the only one of its conversation.
          ...(held.filter((x) => x.conversation === m.conversation).length > 1 ? { threadId: m.conversation } : {}),
          subject: m.subject.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
          summary: '',
          sender: m.sender,
          fromAddress: m.fromAddress,
          toAddress: encode(m.to),
          ccAddress: encode(m.cc),
          receivedTime: String(m.time),
          sentDateInGMT: String(Math.floor(m.time / 1000) * 1000 - SYDNEY_OFFSET_MS),
          hasAttachment: m.attachments.some((a) => !a.cid) ? '1' : '0',
          hasInline: String(m.attachments.some((a) => a.cid)),
        })),
      );
    }
    if (path === `${base}/messages/attachments` && req.method === 'POST') {
      const name = url.searchParams.get('fileName') ?? 'file';
      const storeName = `store-${++seq}`;
      uploads.set(storeName, { name, body: await readBody(req) });
      return ok({ storeName, attachmentName: name, attachmentPath: `/compose/${name}` });
    }
    const reply = new RegExp(`^${base}/messages/(\\d+)$`).exec(path);
    if ((path === `${base}/messages` || reply) && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString()) as { fromAddress: string; toAddress: string; ccAddress?: string; subject: string; content: string; attachments?: { storeName: string }[]; action?: string };
      const original = reply ? held.find((m) => m.messageId === reply[1]) : undefined;
      if (reply && (!original || body.action !== 'reply')) return send(404, { status: { code: 404 }, data: { errorCode: 'URL_RULE_NOT_CONFIGURED' } });
      const id = nextId();
      const files = (body.attachments ?? []).map((a) => uploads.get(a.storeName)).filter((u): u is { name: string; body: Buffer } => !!u);
      messages.push({
        messageId: id,
        account: box.account,
        folderId: SENT,
        conversation: original?.conversation ?? id,
        subject: body.subject,
        fromAddress: body.fromAddress,
        sender: box.owner,
        to: body.toAddress.split(','),
        cc: body.ccAddress ? body.ccAddress.split(',') : [],
        time: Date.now(),
        html: body.content,
        messageIdHeader: `crm-${id}@mail.example`,
        inReplyTo: original?.messageIdHeader ?? null,
        attachments: files.map((f, i) => ({ attachmentId: `${++seq}${i}`, attachmentName: f.name, body: f.body })),
      });
      sent.push({ from: body.fromAddress, to: body.toAddress.split(','), cc: body.ccAddress ? body.ccAddress.split(',') : [], subject: body.subject, content: body.content, attachments: files.map((f) => f.name), replyTo: original?.messageId ?? null });
      return ok({ messageId: id, mailId: `<crm-${id}@mail.example>`, subject: body.subject });
    }
    const one = new RegExp(`^${base}/folders/(\\d+)/messages/(\\d+)/(content|header|attachmentinfo|inline|attachments/(\\d+))$`).exec(path);
    if (one) {
      const message = held.find((m) => m.messageId === one[2] && m.folderId === one[1]);
      if (!message) return send(404, { status: { code: 404 }, data: { errorCode: 'EXTRA_KEY_FOUND_IN_JSON' } });
      if (one[3] === 'content') return ok({ messageId: message.messageId, content: message.html });
      if (one[3] === 'header') return ok({ headerContent: { 'Message-Id': [`<${message.messageIdHeader}>`], ...(message.inReplyTo ? { 'In-Reply-To': [`<${message.inReplyTo}>`], References: [`<${message.inReplyTo}>`] } : {}), ...(message.replyTo ? { 'Reply-To': [message.replyTo] } : {}) } });
      if (one[3] === 'attachmentinfo') {
        const info = (a: Attachment) => ({ attachmentId: a.attachmentId, attachmentName: a.attachmentName, attachmentSize: a.body.length });
        // The pictures in the text are not mentioned unless they are asked for.
        const inline = url.searchParams.get('includeInline') === 'true' ? { inline: message.attachments.filter((a) => a.cid).map((a) => ({ ...info(a), cid: a.cid })) } : {};
        return ok({ attachments: message.attachments.filter((a) => !a.cid).map(info), ...inline, messageId: message.messageId });
      }
      const attachment = message.attachments.find((a) => (one[3] === 'inline' ? !!a.cid && a.cid === url.searchParams.get('contentId') : a.attachmentId === one[4]));
      if (!attachment) return send(404, { status: { code: 404 } });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': attachment.body.length });
      return res.end(attachment.body);
    }
    return send(404, { status: { code: 404 }, data: { errorCode: 'URL_RULE_NOT_CONFIGURED' } });
  } catch (e) {
    return send(500, { error: e instanceof Error ? e.message : String(e) });
  }
});

server.listen(E2E.zohoPort, '127.0.0.1', () => console.log(`stand-in for Zoho on ${E2E.zohoUrl}`));
