// E-mail with a customer, on an order or in a request: writing to them, reading what was exchanged,
// and turning what they sent into documents of the order.
import type { Db, Document, EmailAccount, Prisma, Tx } from '@bluven/db';
import {
  ConflictError,
  FieldErrors,
  ForbiddenError,
  INLINE_SAFE_TYPES,
  NotFoundError,
  THUMBNAIL_TYPES,
  ValidationError,
  actorId,
  addActivity,
  addContactPoints,
  archiveContract,
  audit,
  baseSubject,
  can,
  documentsVisibleTo,
  editBlockReason,
  fullName,
  getStorage,
  imageForShowing,
  inTx,
  isManager,
  isOrderStaff,
  loadOrderState,
  lockOrder,
  lockOrderForStaff,
  mailOnRequest,
  markQuoteSentInTx,
  newId,
  normalizeEmailAddress,
  nowOf,
  offSalesSide,
  opsMailBlockReason,
  pictureMark,
  readsOpsSide,
  replacePictures,
  replySubject,
  requestWho,
  requestsVisibleWhere,
  requireOrderView,
  requireRequest,
  requireUser,
  staffAddresses,
  stageUpload,
  stripQuotedReply,
  syncOrderStage,
  textToHtml,
  touchStaffActivity,
  uploadDocument,
  withSource,
  type Ctx,
  type OrderState,
  type PlacedPicture,
  type UserActor,
} from '@bluven/core';
import type { Language } from '@bluven/core/i18n';
import { MailApiError, type MailApi, type UploadedAttachment } from '../zoho/client';
import { mailApiFor, supportMailboxes, type MailDeps } from './accounts';
import { MAX_MESSAGE_HTML_CHARS, messageFromEditor } from './html';
import { matchPictures, textOfLetter } from './pictures';
import { PICTURES_GIVEN_UP } from './sync';

/** What one message may carry in attachments. Mail systems refuse much more than this. */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_RECIPIENTS = 10;

export interface MessageInput {
  to: string[];
  cc?: string[];
  subject: string;
  /** Plain text, as typed. Used when the message comes without formatting. */
  body: string;
  /** The message with its formatting, as the editor produced it. Cleaned before it is sent. */
  bodyHtml?: string | null;
  /** Documents of the order to attach. */
  documentIds?: string[];
  /** The message this one answers or goes on from: the customer's, or an earlier one of our own. */
  replyToEmailId?: string | null;
}

export interface SendEmailInput extends MessageInput {
  orderId: string;
}

function recipients(raw: string[], field: string, errors: FieldErrors): string[] {
  const out: string[] = [];
  for (const entry of raw.flatMap((r) => r.split(/[,;\s]+/)).filter(Boolean)) {
    const address = normalizeEmailAddress(entry);
    if (!address || address !== entry.trim().toLowerCase().replace(/^<|>$/g, '')) errors.add(field, `“${entry}” is not an e-mail address.`);
    else if (!out.includes(address)) out.push(address);
  }
  if (out.length > MAX_RECIPIENTS) errors.add(field, `Use at most ${MAX_RECIPIENTS} addresses.`);
  return out;
}

/** In which capacity somebody writes to the customer of an order: selling it, or as operations while the order is with them. */
export type MailRole = 'STAFF' | 'OPS';

/**
 * Who may write to the customer from an order: its salesperson and the managers at any time,
 * and operations from the push until the job is closed, which is when they deal with the
 * customer themselves. They still add to the folder of a closed job; they do not write from it.
 */
export function mailRoleFor(actor: UserActor, order: OrderState): MailRole {
  if (isOrderStaff(actor, order)) return 'STAFF';
  if (!can(actor, 'ops.handoffs')) throw new ForbiddenError('Only the salesperson for this order, a manager, or operations while the order is with them can write to the customer.');
  const reason = opsMailBlockReason(order);
  if (reason) throw new ConflictError(`${reason} Operations write to the customer while the order is with them.`);
  return 'OPS';
}

/** A message as it goes out. */
interface Draft {
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  html: string;
}

/** Reads what was typed, and notes what is wrong with it. */
function draftFrom(input: MessageInput, errors: FieldErrors): Draft {
  const to = recipients(input.to, 'to', errors);
  const cc = recipients(input.cc ?? [], 'cc', errors).filter((a) => !to.includes(a));
  const subject = input.subject.replace(/[\r\n]+/g, ' ').trim();
  // A formatted message is rebuilt from what is allowed in it; a plain one is laid out as paragraphs.
  const formatted = input.bodyHtml?.trim() ? messageFromEditor(input.bodyHtml) : null;
  const text = formatted ? formatted.text : input.body.replace(/\r\n?/g, '\n').trim();
  if (to.length === 0 && !errors.has('to')) errors.add('to', 'Enter who the message goes to.');
  if (!subject) errors.add('subject', 'Give the message a subject.');
  if (subject.length > 300) errors.add('subject', 'Use at most 300 characters.');
  if (!text) errors.add('body', 'Write the message.');
  if (text.length > 50_000 || (input.bodyHtml?.length ?? 0) > MAX_MESSAGE_HTML_CHARS) errors.add('body', 'Use at most 50,000 characters.');
  return { to, cc, subject, text, html: formatted ? formatted.html : textToHtml(text) };
}

/** The documents of the order that go with a message. */
async function filesFor(ctx: Ctx, orderId: string | null, input: MessageInput, errors: FieldErrors): Promise<Document[]> {
  const ids = [...new Set(input.documentIds ?? [])];
  if (!ids.length) return [];
  if (!orderId) {
    errors.add('documentIds', 'Say which order this is about first. Files are sent from an order.');
    return [];
  }
  const documents = await ctx.db.document.findMany({ where: { id: { in: ids }, orderId, deletedAt: null, ...documentsVisibleTo(ctx) } });
  if (documents.length !== ids.length) errors.add('documentIds', 'One of the chosen files is no longer in this order.');
  if (documents.reduce((sum, d) => sum + d.sizeBytes, 0) > MAX_ATTACHMENT_BYTES) errors.add('documentIds', `The attachments are larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB together. Send fewer or smaller files.`);
  return documents;
}

const answeredSelect = { id: true, providerMessageId: true, providerThreadId: true, accountId: true, messageIdHeader: true, viaWebsite: true } satisfies Prisma.EmailMessageSelect;
type Answered = Prisma.EmailMessageGetPayload<{ select: typeof answeredSelect }>;

/** The message being answered, out of those that may be. */
async function answeredFrom(db: Db, emailId: string | null | undefined, where: Prisma.EmailMessageWhereInput): Promise<Answered | null> {
  if (!emailId) return null;
  const answered = await db.emailMessage.findFirst({ where: { AND: [{ id: emailId }, where] }, select: answeredSelect });
  if (!answered) throw new NotFoundError('The message you are answering was not found.');
  return answered;
}

interface Outgoing {
  mailbox: EmailAccount;
  from: string;
  draft: Draft;
  documents: Document[];
  answered: Answered | null;
}

/**
 * Whether the provider files an answer with the message it answers: when that is in the mailbox it
 * is sent from. What the website passed on is a notice to us, and the customer never saw it: the
 * answer to it is a message of its own.
 */
const answersHere = ({ answered, mailbox }: Outgoing): boolean => !!answered && answered.accountId === mailbox.id && !answered.viaWebsite;

interface Sent {
  messageId: string | null;
  messageIdHeader?: string | null;
  /** It went out as an answer, so the provider files it with the message it answers. */
  asAnswer: boolean;
}

/**
 * The service has looked at the answer and will not have it, now or later: the message it answers is no
 * longer in the mailbox, or is one that cannot be answered. Nothing was sent, and nothing is wrong
 * with the letter itself.
 */
const answerRefused = (e: unknown): boolean => e instanceof MailApiError && e.status !== null && e.status >= 400 && e.status < 500 && !e.retryable && !e.authFailed && !e.throttled && !e.setupFailed;

async function deliver(ctx: Ctx, out: Outgoing, deps: MailDeps): Promise<Sent> {
  const { mailbox, from, draft, documents } = out;
  const api = deps.apiFor ? deps.apiFor(mailbox) : mailApiFor(ctx.db, mailbox, deps);
  // Answering in the mailbox the original is in lets the provider thread it properly.
  const replyToMessageId = answersHere(out) ? out.answered!.providerMessageId : null;
  try {
    const attachments: UploadedAttachment[] = [];
    for (const doc of documents) attachments.push(await api.uploadAttachment(mailbox.providerAccountId, doc.fileName, getStorage().createReadStream(doc.storageKey)));
    const mail = { from, to: draft.to, cc: draft.cc, subject: draft.subject, html: draft.html, attachments };
    if (replyToMessageId) {
      try {
        return { ...(await api.send(mailbox.providerAccountId, { ...mail, replyToMessageId })), asAnswer: true };
      } catch (e) {
        // The customer gets the letter all the same, under the same subject.
        if (!answerRefused(e)) throw e;
        console.warn('[mail] the mail service did not take a letter as an answer; it goes out by itself', (e as Error).message);
      }
    }
    return { ...(await api.send(mailbox.providerAccountId, { ...mail, replyToMessageId: null })), asAnswer: false };
  } catch (e) {
    if (!(e instanceof MailApiError)) throw e;
    if (e.authFailed) {
      await ctx.db.emailAccount.update({ where: { id: mailbox.id }, data: { needsReconnect: true, lastError: e.message.slice(0, 500) } });
      throw new ValidationError(
        mailbox.userId === requireUser(ctx).id
          ? 'Zoho no longer accepts the CRM’s access to your mailbox. Connect it again under your account, then send the message.'
          : `Zoho no longer accepts the CRM’s access to ${mailbox.address}. Whoever connected it has to connect it again under their account.`,
      );
    }
    if (!e.retryable) throw new ValidationError(`The message was not sent: ${e.message}`);
    throw new ValidationError(
      replyToMessageId
        ? 'The message was not sent: the mail service could not be reached. Try again in a moment, or send it as a new e-mail.'
        : 'The message was not sent: the mail service could not be reached. Try again in a moment.',
    );
  }
}

/** Puts a message that has gone out on the timeline and among the customer's mail. */
async function recordSent(tx: Tx, ctx: Ctx, out: Outgoing, sent: Sent, on: { customerId: string | null; orderId: string | null; requestId?: string; who: string; opsSide: boolean; reference: string }): Promise<string> {
  const { mailbox, from, draft, documents, answered } = out;
  const { customerId, orderId, opsSide } = on;
  const requestId = on.requestId ?? null;
  const actor = requireUser(ctx);
  const now = nowOf(ctx);
  const emailId = newId('eml');
  // The provider's conversation: the one being answered, when it is in this mailbox; otherwise this
  // message starts one, and the provider gives a conversation the id of its first message.
  const answeredHere = sent.asAnswer ? (answered!.providerThreadId ?? answered!.providerMessageId) : null;
  // Its Message-ID lets the customer's answer, and the copy in the sent folder, be matched to it.
  const header = sent.messageIdHeader && !(await tx.emailMessage.findUnique({ where: { messageIdHeader: sent.messageIdHeader }, select: { id: true } })) ? sent.messageIdHeader : null;
  const activityId = await addActivity(tx, ctx, {
    customerId,
    orderId,
    requestId,
    type: 'EMAIL_OUT',
    summary: `Email to ${on.who}: ${draft.subject}`,
    body: draft.text.slice(0, 4000),
    occurredAt: now,
    payload: { emailId, attachments: documents.length },
    opsSide,
  });
  await tx.emailMessage.create({
    data: {
      id: emailId,
      accountId: mailbox.id,
      customerId,
      orderId,
      requestId,
      direction: 'OUT',
      providerMessageId: sent.messageId,
      providerThreadId: answeredHere ?? sent.messageId,
      messageIdHeader: header,
      inReplyTo: answered?.messageIdHeader ?? null,
      fromAddress: from,
      fromName: actor.name,
      toAddresses: draft.to,
      ccAddresses: draft.cc,
      subject: draft.subject,
      bodyText: draft.text,
      bodyHtml: draft.html,
      sentAt: now,
      sentById: actor.id,
      activityId,
      opsSide,
      createdAt: now,
    },
  });
  for (const doc of documents) {
    await tx.emailAttachment.create({ data: { id: newId('ema'), messageId: emailId, fileName: doc.fileName, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes, documentId: doc.id, createdAt: now } });
  }
  await audit(tx, ctx, {
    action: 'mail.send',
    entityType: 'EmailMessage',
    entityId: emailId,
    orderId,
    customerId,
    summary: `${on.reference}: sent an e-mail to ${draft.to.join(', ')}`,
    after: { from, to: draft.to, cc: draft.cc, subject: draft.subject, attachments: documents.map((d) => d.fileName), inReplyTo: answered?.id ?? null },
  });
  return emailId;
}

/** What a message to the customer means for the order it is about. */
async function countAsContact(tx: Tx, ctx: Ctx, order: OrderState, documents: Document[], role: MailRole): Promise<void> {
  const now = nowOf(ctx);
  if (!order.firstContactedAt) await tx.order.update({ where: { id: order.id }, data: { firstContactedAt: now } });
  // Sending the file of a quote version is sending that version, when it is sales who sends it.
  if (role === 'STAFF' && documents.length && !editBlockReason(order)) {
    const quotes = await tx.quote.findMany({ where: { orderId: order.id, documentId: { in: documents.map((d) => d.id) }, sentAt: null }, select: { id: true } });
    for (const quote of quotes) await markQuoteSentInTx(tx, ctx, order, quote.id, { sentAt: now, via: 'EMAIL' });
  }
  // Work on the sale, when sales writes. A message from operations does not reset the salesperson's idle clock.
  await touchStaffActivity(tx, ctx, order);
  await syncOrderStage(tx, ctx, order.id);
}

/** The message is out. If recording it fails, the next read of the sent folder puts it on the timeline anyway. */
async function recorded(work: Promise<string>): Promise<{ id: string | null }> {
  try {
    return { id: await work };
  } catch (e) {
    console.error('[mail] the message was sent but could not be recorded', e);
    return { id: null };
  }
}

/**
 * Sends an e-mail to the customer from the writer's own mailbox, so it sits in their sent
 * folder like any other, and records it on the order. Attaching the file of a quote version
 * records that version as sent.
 */
export async function sendOrderEmail(ctx: Ctx, input: SendEmailInput, deps: MailDeps = {}): Promise<{ id: string | null }> {
  const actor = requireUser(ctx);
  const db = ctx.db;
  const { order } = await requireOrderView(db, ctx, input.orderId);
  const role = mailRoleFor(actor, order);
  if (!order.openedAt) throw new ConflictError('Open the job first. Until then it is only a lead.');

  const errors = new FieldErrors();
  const draft = draftFrom(input, errors);
  // A message from an order goes to that order's customer. Others may be copied in, but an
  // address typed wrongly must not send one customer's quote to a stranger unnoticed.
  // An address that only came with a website enquiry does not count until someone has confirmed it:
  // anybody can fill in that form with another person's phone number and their own address.
  const addresses = await db.customerEmail.findMany({ where: { customerId: order.customerId }, select: { email: true, unconfirmed: true } });
  const onRecord = new Set(addresses.filter((e) => !e.unconfirmed).map((e) => e.email));
  if (draft.to.length > 0 && !draft.to.some((a) => onRecord.has(a))) {
    const waiting = addresses.find((e) => e.unconfirmed && draft.to.includes(e.email));
    errors.add(
      'to',
      waiting
        ? `${waiting.email} came with a website enquiry and nobody has confirmed that it is the customer’s. Confirm it on the customer first, or write to an address that is confirmed.`
        : 'At least one recipient must be an address on this customer’s record. Add the address to the customer first.',
    );
  }
  const documents = await filesFor(ctx, order.id, input, errors);
  errors.throwIfAny();

  const mailbox = await db.emailAccount.findUnique({ where: { userId: actor.id } });
  if (!mailbox) throw new ValidationError('Connect your mailbox first, under your account, so the message can be sent from your own address.');
  if (mailbox.needsReconnect) throw new ValidationError('Your mailbox has to be connected again before you can send. You can do that under your account.');
  const answered = await answeredFrom(db, input.replyToEmailId, { customerId: order.customerId, ...mailVisibleTo(ctx) });

  const out: Outgoing = { mailbox, from: mailbox.address, draft, documents, answered };
  const sent = await deliver(ctx, out, deps);
  return recorded(
    inTx(db, async (tx) => {
      // Operations was let through above. The message is out: it is recorded whatever has happened to the order since.
      const locked = role === 'STAFF' ? await lockOrderForStaff(tx, ctx, order.id) : (await lockOrder(tx, order.id), (await loadOrderState(tx, order.id))!);
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: locked.customerId }, select: { firstName: true, lastName: true } });
      const emailId = await recordSent(tx, ctx, out, sent, { customerId: locked.customerId, orderId: locked.id, who: fullName(customer), opsSide: role === 'OPS', reference: locked.orderNo });
      await countAsContact(tx, ctx, locked, documents, role);
      return emailId;
    }),
  );
}

export interface SendRequestEmailInput extends MessageInput {
  requestId: string;
}

/**
 * The mailbox a request is answered from, and the address: the after-sales one its mail came
 * through, whoever writes, so that the customer's answer comes back to the request. While no
 * after-sales mailbox is connected, the writer's own.
 */
async function senderFor(ctx: Ctx, requestId: string): Promise<Pick<Outgoing, 'mailbox' | 'from'>> {
  const actor = requireUser(ctx);
  const shared = await supportMailboxes(ctx.db);
  const usable = shared.filter((m) => !m.needsReconnect);
  if (shared.length && !usable.length) throw new ValidationError(`The after-sales mailbox ${shared[0]!.address} has to be connected again before a request can be answered. Whoever connected it does that under their account.`);
  if (usable.length) {
    const through = await ctx.db.emailMessage.findMany({ where: { requestId, accountId: { in: usable.map((m) => m.id) } }, orderBy: { sentAt: 'desc' }, take: 1, select: { accountId: true } });
    const mailbox = usable.find((m) => m.id === through[0]?.accountId) ?? usable.find((m) => m.userId === actor.id) ?? usable[0]!;
    // A group is not an address of the mailbox itself, and the provider sends from those only.
    return { mailbox, from: mailbox.addresses.includes(mailbox.supportAddress) ? mailbox.supportAddress : mailbox.address };
  }
  const own = await ctx.db.emailAccount.findUnique({ where: { userId: actor.id } });
  if (!own) throw new ValidationError('No mailbox is connected for after-sales. Connect it under “Your mailbox”, or connect your own.');
  if (own.needsReconnect) throw new ValidationError('Your mailbox has to be connected again before you can send. You can do that under your account.');
  return { mailbox: own, from: own.address };
}

/** The address a request would be answered from, or why it cannot be answered by e-mail now. */
export async function requestSender(ctx: Ctx, requestId: string): Promise<{ from: string; problem: null } | { from: null; problem: string }> {
  try {
    return { from: (await senderFor(ctx, requestId)).from, problem: null };
  } catch (e) {
    if (e instanceof ValidationError) return { from: null, problem: e.message };
    throw e;
  }
}

/**
 * Writes to whoever a request is from. The next step is theirs afterwards. Files come from the
 * order the request is about.
 */
export async function sendRequestEmail(ctx: Ctx, input: SendRequestEmailInput, deps: MailDeps = {}): Promise<{ id: string | null }> {
  const actor = requireUser(ctx);
  const db = ctx.db;
  const { request, handles } = await requireRequest(db, ctx, input.requestId);
  if (!handles) throw new ForbiddenError('This request is with somebody else. Add a note if there is something they should know.');

  const errors = new FieldErrors();
  const draft = draftFrom(input, errors);
  // As on an order, one recipient at least must be known: on the customer's record, or somebody who wrote here.
  const [onRecord, wrote] = await Promise.all([
    request.customerId ? db.customerEmail.findMany({ where: { customerId: request.customerId, unconfirmed: false }, select: { email: true } }) : Promise.resolve([]),
    db.emailMessage.findMany({ where: { requestId: request.id, direction: 'IN' }, distinct: ['fromAddress'], select: { fromAddress: true } }),
  ]);
  const known = new Set([request.contactEmail, ...onRecord.map((e) => e.email), ...wrote.map((m) => m.fromAddress)]);
  if (draft.to.length > 0 && !draft.to.some((a) => known.has(a))) errors.add('to', 'At least one recipient must be an address they wrote from, or one on the customer’s record.');
  const documents = await filesFor(ctx, request.orderId, input, errors);
  errors.throwIfAny();

  const answered = await answeredFrom(db, input.replyToEmailId, { requestId: request.id });
  const out: Outgoing = { ...(await senderFor(ctx, request.id)), draft, documents, answered };
  const sent = await deliver(ctx, out, deps);
  return recorded(
    inTx(db, async (tx) => {
      const r = await mailOnRequest(tx, request.id, { direction: 'OUT', at: nowOf(ctx) });
      const emailId = await recordSent(tx, ctx, out, sent, { customerId: r.customerId, orderId: r.orderId, requestId: r.id, who: requestWho(r), opsSide: offSalesSide(r.order), reference: r.requestNo });
      // A salesperson answering about an order they are selling is working on the sale.
      const order = r.orderId ? await loadOrderState(tx, r.orderId) : null;
      if (order && isOrderStaff(actor, order)) await countAsContact(tx, ctx, order, documents, 'STAFF');
      return emailId;
    }),
  );
}

// ---------------------------------------------------------------------------
// Going on with what was written before
// ---------------------------------------------------------------------------

/** An exchange with the customer that the next letter can go on with, so that they find it under the ones before. */
export interface MailExchange {
  /** The message the letter answers. */
  replyTo: string;
  subject: string;
  /** When its last message was written. */
  at: Date;
  /** Who the letter goes to. Null where the one who wrote is not known to be the customer: whoever writes decides. */
  to: string | null;
  /** The customer wrote last. */
  awaitsAnswer: boolean;
}

const MAX_EXCHANGES = 10;

/**
 * The exchanges among some messages that can be gone on with from a mailbox, the latest first. The
 * provider keeps a conversation together by its id; what the customer's own mail program shows
 * under one subject is one exchange too. The letter answers the customer's last message where
 * there is one, and our own last one where they have not written yet.
 */
async function exchangesIn(db: Db, mailboxId: string, where: Prisma.EmailMessageWhereInput): Promise<MailExchange[]> {
  const messages = await db.emailMessage.findMany({
    where: { AND: [where, { accountId: mailboxId, viaWebsite: false, providerMessageId: { not: null } }] },
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: 200,
    select: { id: true, direction: true, subject: true, sentAt: true, providerMessageId: true, providerThreadId: true, fromAddress: true, toAddresses: true, unknownSender: true },
  });
  const all: (MailExchange & { theirs: boolean })[] = [];
  const known = new Map<string, MailExchange & { theirs: boolean }>();
  for (const m of messages) {
    const theirs = m.direction === 'IN';
    const to = theirs ? (m.unknownSender ? null : m.fromAddress || null) : m.toAddresses.join(', ') || null;
    const base = baseSubject(m.subject).toLowerCase();
    const keys = [`id:${m.providerThreadId ?? m.providerMessageId}`, ...(base ? [`subject:${base}`] : [])];
    let exchange = keys.map((key) => known.get(key)).find((found) => found !== undefined);
    if (!exchange) {
      exchange = { replyTo: m.id, subject: replySubject(m.subject), at: m.sentAt, to, awaitsAnswer: theirs, theirs };
      all.push(exchange);
    } else if (theirs && !exchange.theirs) Object.assign(exchange, { replyTo: m.id, to, theirs });
    for (const key of keys) known.set(key, exchange);
  }
  return all.slice(0, MAX_EXCHANGES).map(({ replyTo, subject, at, to, awaitsAnswer }) => ({ replyTo, subject, at, to, awaitsAnswer }));
}

/** The exchanges on an order that the person asking can go on with from their own mailbox. */
export async function orderExchanges(ctx: Ctx, orderId: string): Promise<MailExchange[]> {
  const actor = requireUser(ctx);
  await requireMailView(ctx, orderId);
  const mailbox = await ctx.db.emailAccount.findUnique({ where: { userId: actor.id }, select: { id: true } });
  return mailbox ? exchangesIn(ctx.db, mailbox.id, { orderId, ...mailVisibleTo(ctx) }) : [];
}

/** The same in a request, from the mailbox it is answered from. */
export async function requestExchanges(ctx: Ctx, requestId: string): Promise<MailExchange[]> {
  const { request } = await requireRequest(ctx.db, ctx, requestId);
  try {
    return await exchangesIn(ctx.db, (await senderFor(ctx, request.id)).mailbox.id, { requestId: request.id });
  } catch (e) {
    if (e instanceof ValidationError) return [];
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface EmailAttachmentView {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Whether the CRM holds the file (received attachments that were fetched). */
  available: boolean;
  /** A picture the CRM holds, of a kind the pages can show. */
  hasPreview: boolean;
  skippedReason: string | null;
  /** The order document it was filed as, or was sent from. */
  documentId: string | null;
  documentLabel: string | null;
  /**
   * What the assistant took a received file for: the key of a document type, "none" for a file
   * that belongs in no folder, or null when it has not looked or could not tell.
   */
  suggestedKind: string | null;
  suggestedConfidence: string | null;
  /** One line on what the file shows. */
  suggestedNote: string | null;
}

export interface EmailView {
  id: string;
  direction: 'IN' | 'OUT';
  subject: string;
  fromName: string;
  fromAddress: string;
  to: string[];
  cc: string[];
  sentAt: Date;
  bodyText: string;
  /** What the sender wrote, without the conversation they quote underneath. */
  ownText: string;
  /** Pictures stand in the text that the CRM does not hold: it is still to fetch them ("later"), or could not ("missing"). */
  pictures: 'later' | 'missing' | null;
  hasHtml: boolean;
  orderId: string | null;
  /** The request it belongs to. */
  request: { id: string; requestNo: string } | null;
  /** Who wrote it in the CRM, when that is how it was sent. */
  sentByName: string | null;
  /** Sent by operations: written by one of them in the CRM, or sent from a mailbox of theirs. */
  fromOperations: boolean;
  /** The same for after-sales. */
  fromSupport: boolean;
  /** Written on the company's website, which passed it on. `fromAddress` is empty when they left none there. */
  viaWebsite: boolean;
  /** A sender whose address is not, or not confirmed to be, the customer's. */
  unknownSender: string | null;
  /** That address is on the customer's record, waiting for someone to confirm it. */
  senderAwaitsConfirmation: boolean;
  attachments: EmailAttachmentView[];
}

const emailInclude = { sentBy: { select: { name: true, roles: true } }, request: { select: { id: true, requestNo: true } }, account: { select: { user: { select: { roles: true } } } }, attachments: { orderBy: { createdAt: 'asc' }, include: { document: { select: { deletedAt: true, type: { select: { label: true } } } } } } } satisfies Prisma.EmailMessageInclude;
type EmailRow = Prisma.EmailMessageGetPayload<{ include: typeof emailInclude }>;

/** Somebody who is in operations and does not sell: what they send is operations' mail. */
const isOperationsOnly = (roles: readonly string[]): boolean => roles.includes('OPS') && !roles.includes('SALES') && !roles.includes('MANAGER') && !roles.includes('ADMIN');
const isSupportOnly = (roles: readonly string[]): boolean => roles.includes('SUPPORT') && !roles.includes('OPS') && !roles.includes('SALES') && !roles.includes('MANAGER') && !roles.includes('ADMIN');
const writerRoles = (m: EmailRow): readonly string[] => m.sentBy?.roles ?? m.account?.user.roles ?? [];

/** The pictures of a message that stand in its text, as far as they are recorded. */
const picturesIn = (m: EmailRow) => m.attachments.filter((a) => a.contentId !== null).map((a) => ({ name: a.fileName, contentId: a.contentId, file: a }));

/**
 * The text of a message, and the sender's own part of it. One that was stored before its pictures
 * were fetched does not say where they stand, and is read again from the message as it came.
 */
function textsOf(m: EmailRow): Pick<EmailView, 'bodyText' | 'ownText'> {
  const pictures = picturesIn(m);
  const bodyText = m.bodyHtml && pictures.some((p) => !m.bodyText.includes(pictureMark(p.name))) ? textOfLetter({ subject: m.subject, html: m.bodyHtml }, pictures) : m.bodyText;
  return { bodyText, ownText: stripQuotedReply(bodyText) };
}

const toView = (m: EmailRow, unconfirmed: ReadonlySet<string> = new Set(), language: Language = 'en'): EmailView => ({
  id: m.id,
  direction: m.direction,
  subject: m.subject,
  fromName: m.fromName,
  fromAddress: m.fromAddress,
  to: m.toAddresses,
  cc: m.ccAddresses,
  sentAt: m.sentAt,
  ...textsOf(m),
  pictures: m.picturesDueAt && m.accountId ? 'later' : m.picturesDueAt || m.picturesTries >= PICTURES_GIVEN_UP ? 'missing' : null,
  hasHtml: !!m.bodyHtml,
  orderId: m.orderId,
  request: m.request,
  sentByName: m.sentBy?.name ?? null,
  fromOperations: m.direction === 'OUT' && isOperationsOnly(writerRoles(m)),
  fromSupport: m.direction === 'OUT' && isSupportOnly(writerRoles(m)),
  viaWebsite: m.viaWebsite,
  unknownSender: m.unknownSender,
  senderAwaitsConfirmation: !!m.unknownSender && unconfirmed.has(m.unknownSender),
  attachments: m.attachments.map((a) => ({
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    available: !!a.storageKey,
    hasPreview: !!a.storageKey && THUMBNAIL_TYPES.has(a.mimeType),
    skippedReason: a.skippedReason,
    documentId: a.document && !a.document.deletedAt ? a.documentId : null,
    documentLabel: a.document && !a.document.deletedAt ? a.document.type.label : null,
    suggestedKind: a.aiKind,
    suggestedConfidence: a.aiConfidence,
    suggestedNote: (language === 'zh' && a.aiNoteZh) || a.aiNote,
  })),
});

/**
 * Which e-mail whoever is asking may read, as a filter on messages. What operations exchange
 * with the customer stays on their side of the order: operations and the managers read it, the
 * salesperson does not.
 */
export function mailVisibleTo(ctx: Ctx): Prisma.EmailMessageWhereInput {
  return readsOpsSide(ctx) ? {} : { opsSide: false };
}

/** Whether the actor may read a message that is on no order: the managers, and whoever sells to the customer. After-sales, what is not sales' own. */
async function canSeeCustomerMail(ctx: Ctx, m: { customerId: string | null; opsSide: boolean }): Promise<boolean> {
  if (ctx.actor.kind !== 'user') return true;
  if (isManager(ctx.actor)) return true;
  if (!m.customerId) return false;
  if (m.opsSide && can(ctx.actor, 'support.work')) return true;
  return !!(await ctx.db.order.findFirst({ where: { customerId: m.customerId, ownerId: ctx.actor.id }, select: { id: true } }));
}

/** Whether the actor sees the request a message belongs to. Whoever does reads its messages. */
const seesRequestOf = async (ctx: Ctx, requestId: string): Promise<boolean> =>
  requireRequest(ctx.db, ctx, requestId).then(
    () => true,
    (e: unknown) => {
      if (e instanceof NotFoundError) return false;
      throw e;
    },
  );

/**
 * E-mail is correspondence about the sale: sales and managers read it, and operations once the
 * order has been pushed to them. Finance sees the deposit, not the letters. What operations
 * write and receive themselves is theirs and the managers' to read.
 */
async function requireMailView(ctx: Ctx, orderId: string): Promise<{ staff: boolean; customerId: string }> {
  const { order, view } = await requireOrderView(ctx.db, ctx, orderId);
  if (view !== 'FULL' && view !== 'OPS') throw new NotFoundError('Order not found.');
  return { staff: ctx.actor.kind !== 'user' || isOrderStaff(ctx.actor, order), customerId: order.customerId };
}

export interface OrderMail {
  /** Newest first. */
  emails: EmailView[];
  /** Mail with this customer that is not on any order yet, for staff to place. What is in a request is placed there. */
  unplaced: EmailView[];
  /** Addresses on the customer's record that are a colleague's in the CRM: mail from them is never filed here. */
  colleagues: { address: string; name: string }[];
}

export async function getOrderMail(ctx: Ctx, orderId: string, language: Language = 'en'): Promise<OrderMail> {
  const { staff, customerId } = await requireMailView(ctx, orderId);
  const [emails, unplaced, addresses] = await Promise.all([
    ctx.db.emailMessage.findMany({ where: { orderId, ...mailVisibleTo(ctx) }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], include: emailInclude, take: 200 }),
    staff ? ctx.db.emailMessage.findMany({ where: { customerId, orderId: null, requestId: null, ...mailVisibleTo(ctx) }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], include: emailInclude, take: 50 }) : Promise.resolve([]),
    ctx.db.customerEmail.findMany({ where: { customerId }, select: { email: true, unconfirmed: true } }),
  ]);
  const unconfirmed = new Set(addresses.filter((e) => e.unconfirmed).map((e) => e.email));
  const colleagues = staff ? await staffAddresses(ctx.db, addresses.map((a) => a.email)) : new Map<string, string>();
  return { emails: emails.map((m) => toView(m, unconfirmed, language)), unplaced: unplaced.map((m) => toView(m, unconfirmed, language)), colleagues: [...colleagues].map(([address, name]) => ({ address, name })) };
}

/** The messages of a request, newest first, for whoever sees it. */
export async function getRequestMail(ctx: Ctx, requestId: string, language: Language = 'en'): Promise<EmailView[]> {
  const { request } = await requireRequest(ctx.db, ctx, requestId);
  const [emails, unconfirmed] = await Promise.all([
    ctx.db.emailMessage.findMany({ where: { requestId }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], include: emailInclude, take: 200 }),
    request.customerId ? ctx.db.customerEmail.findMany({ where: { customerId: request.customerId, unconfirmed: true }, select: { email: true } }) : Promise.resolve([]),
  ]);
  return emails.map((m) => toView(m, new Set(unconfirmed.map((e) => e.email)), language));
}

/**
 * All mail with a customer that whoever is asking may read, on whichever order or request it is,
 * newest first: sales on their own orders and without what is operations' side, operations and
 * after-sales on every order that has been with operations, and everybody in the requests they see.
 */
export async function getCustomerMail(ctx: Ctx, customerId: string, language: Language = 'en'): Promise<EmailView[]> {
  const actor = requireUser(ctx);
  if (!can(actor, 'customers.view')) throw new ForbiddenError();
  const or: Prisma.EmailMessageWhereInput[] = [can(actor, 'support.work') ? { requestId: { not: null } } : { request: { is: requestsVisibleWhere(actor) } }];
  if (actor.roles.includes('SALES')) or.push({ opsSide: false, OR: [{ order: { is: { ownerId: actor.id } } }, { orderId: null, customer: { is: { orders: { some: { ownerId: actor.id } } } } }] });
  if (actor.roles.includes('OPS') || actor.roles.includes('SUPPORT')) or.push({ order: { is: { firstPushedAt: { not: null } } } });
  if (actor.roles.includes('SUPPORT')) or.push({ orderId: null, opsSide: true });
  const [emails, unconfirmed] = await Promise.all([
    ctx.db.emailMessage.findMany({ where: { customerId, ...(isManager(actor) ? {} : { OR: or }) }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], include: emailInclude, take: 200 }),
    ctx.db.customerEmail.findMany({ where: { customerId, unconfirmed: true }, select: { email: true } }),
  ]);
  return emails.map((m) => toView(m, new Set(unconfirmed.map((e) => e.email)), language));
}

async function loadVisibleEmail(ctx: Ctx, emailId: string): Promise<EmailRow & { bodyHtml: string | null }> {
  const email = await ctx.db.emailMessage.findUnique({ where: { id: emailId }, include: emailInclude });
  if (email?.requestId && (await seesRequestOf(ctx, email.requestId))) return email;
  if (!email || (email.opsSide && !readsOpsSide(ctx))) throw new NotFoundError('E-mail not found.');
  if (email.orderId) {
    await requireMailView(ctx, email.orderId).catch(() => {
      throw new NotFoundError('E-mail not found.');
    });
  } else if (!(await canSeeCustomerMail(ctx, email))) throw new NotFoundError('E-mail not found.');
  return email;
}

/** The longest side of a picture in a message shown with its formatting, in pixels: enough to read a photographed bill. */
const PICTURE_IN_MESSAGE = 1_600;

/**
 * The message as it was received, for display inside a sandbox. Never put this into a page as it
 * is. The pictures the CRM holds are written into it: where they stand, the message names a place
 * in the mailbox, and the sandbox loads nothing.
 */
export async function openEmailHtml(ctx: Ctx, emailId: string): Promise<{ subject: string; html: string }> {
  const email = await loadVisibleEmail(ctx, emailId);
  if (!email.bodyHtml) throw new NotFoundError('E-mail not found.');
  const held = picturesIn(email).filter((p) => p.file.storageKey);
  if (!held.length) return { subject: email.subject, html: email.bodyHtml };
  const places: PlacedPicture[] = [];
  replacePictures(email.bodyHtml, (place) => {
    places.push(place);
    return null;
  });
  const match = matchPictures(places, held);
  const shown = new Map<string, string>();
  for (const { file } of new Set(match.filter((p) => p !== null))) {
    const picture = await imageForShowing(file.storageKey!, file.mimeType, PICTURE_IN_MESSAGE);
    if (picture) shown.set(file.id, `data:image/webp;base64,${picture.toString('base64')}`);
  }
  const html = replacePictures(email.bodyHtml, ({ tag }, at) => {
    const source = match[at] && shown.get(match[at].file.id);
    return source ? withSource(tag, source) : null;
  });
  return { subject: email.subject, html };
}

export interface OpenedAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  inlineSafe: boolean;
}

/** Access to a received attachment, checked and logged like access to any document. */
export async function openEmailAttachment(ctx: Ctx, input: { attachmentId: string; purpose: 'download' | 'head' | 'preview' }): Promise<OpenedAttachment> {
  const attachment = await ctx.db.emailAttachment.findUnique({ where: { id: input.attachmentId }, include: { message: { select: { id: true, orderId: true, customerId: true, subject: true } } } });
  if (!attachment || !attachment.storageKey) throw new NotFoundError('Attachment not found.');
  await loadVisibleEmail(ctx, attachment.message.id).catch(() => {
    throw new NotFoundError('Attachment not found.');
  });
  if (input.purpose === 'download') {
    const recent = await ctx.db.auditLog.findFirst({ where: { entityType: 'EmailAttachment', entityId: attachment.id, action: 'mail.attachment_download', actorId: actorId(ctx), at: { gte: new Date(nowOf(ctx).getTime() - 5 * 60_000) } }, select: { id: true } });
    if (!recent) {
      await audit(ctx.db, ctx, {
        action: 'mail.attachment_download',
        entityType: 'EmailAttachment',
        entityId: attachment.id,
        orderId: attachment.message.orderId,
        customerId: attachment.message.customerId,
        summary: `Opened the e-mail attachment “${attachment.fileName}”`,
      });
    }
  }
  return { fileName: attachment.fileName, mimeType: attachment.mimeType, sizeBytes: attachment.sizeBytes, storageKey: attachment.storageKey, inlineSafe: INLINE_SAFE_TYPES.has(attachment.mimeType) };
}

// ---------------------------------------------------------------------------
// Placing mail and using what came with it
// ---------------------------------------------------------------------------

/** Puts a message that is on no order (the customer has several open ones) onto this order, with the rest of its conversation. */
export async function assignEmailToOrder(ctx: Ctx, input: { emailId: string; orderId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    const email = await tx.emailMessage.findUnique({ where: { id: input.emailId } });
    if (!email || email.customerId !== order.customerId || (email.opsSide && !readsOpsSide(ctx))) throw new NotFoundError('E-mail not found.');
    if (email.orderId === order.id) return;
    if (email.orderId) throw new ConflictError('This message is already on another order.');
    if (email.requestId) throw new ConflictError('This message is part of a request. Choose the order there.');
    const thread = email.providerThreadId ? await tx.emailMessage.findMany({ where: { customerId: order.customerId, orderId: null, requestId: null, accountId: email.accountId, providerThreadId: email.providerThreadId } }) : [email];
    const moved = thread.some((m) => m.id === email.id) ? thread : [...thread, email];
    await tx.emailMessage.updateMany({ where: { id: { in: moved.map((m) => m.id) } }, data: { orderId: order.id } });
    const activityIds = moved.map((m) => m.activityId).filter((id): id is string => !!id);
    await tx.activity.updateMany({ where: { id: { in: activityIds } }, data: { orderId: order.id } });
    // A summary written between the arrival of this mail and now does not know about it. The
    // entries keep the time they arrived, so the summary's own mark is moved back before them.
    const earliest = await tx.activity.findFirst({ where: { id: { in: activityIds } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (earliest) await tx.orderSummary.updateMany({ where: { orderId: order.id, coversUntil: { gte: earliest.createdAt } }, data: { coversUntil: new Date(earliest.createdAt.getTime() - 1) } });
    const { leadCreatedAt } = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { leadCreatedAt: true } });
    const firstSent = moved.filter((m) => m.direction === 'OUT' && m.sentAt >= leadCreatedAt).sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())[0];
    if (firstSent && !order.firstContactedAt) await tx.order.update({ where: { id: order.id }, data: { firstContactedAt: firstSent.sentAt } });
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'mail.assign',
      entityType: 'EmailMessage',
      entityId: email.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: placed ${moved.length === 1 ? 'an e-mail' : `${moved.length} e-mails`} on this order (“${email.subject}”)`,
      after: { emailIds: moved.map((m) => m.id) },
    });
  });
}

/** The customer answered from an address that is not on their record: add it, so their mail keeps arriving here. */
export async function addSenderToCustomer(ctx: Ctx, input: { emailId: string }): Promise<{ address: string }> {
  const actor = requireUser(ctx);
  return inTx(ctx.db, async (tx) => {
    const email = await tx.emailMessage.findUnique({ where: { id: input.emailId } });
    if (!email || !email.unknownSender || !email.customerId || (email.opsSide && !readsOpsSide(ctx))) throw new NotFoundError('E-mail not found.');
    const { customerId, unknownSender: address } = email;
    if (email.requestId && can(actor, 'support.work')) {
      const problem = (await addContactPoints(tx, ctx, { customerId, email: address })).email;
      if (problem) throw new ConflictError(problem);
      return { address };
    }
    if (email.orderId) await lockOrderForStaff(tx, ctx, email.orderId, 'E-mail');
    else if (!isManager(actor) && !(await tx.order.findFirst({ where: { customerId, ownerId: actor.id }, select: { id: true } }))) throw new NotFoundError('E-mail not found.');
    const existing = await tx.customerEmail.findMany({ where: { customerId }, select: { id: true, email: true, unconfirmed: true } });
    const onRecord = existing.find((e) => e.email === address);
    if (onRecord?.unconfirmed) {
      // It came with a website enquiry; now a person says it is the customer's.
      await tx.customerEmail.update({ where: { id: onRecord.id }, data: { unconfirmed: false } });
      await audit(tx, ctx, {
        action: 'customer.update',
        entityType: 'Customer',
        entityId: customerId,
        orderId: email.orderId,
        customerId,
        summary: `Confirmed that ${address} is the customer’s address`,
        before: { email: address, unconfirmed: true },
        after: { email: address, unconfirmed: false },
      });
    } else if (!onRecord) {
      if (existing.length >= 6) throw new ValidationError('This customer already has six e-mail addresses. Remove one that is no longer used first.');
      // The same rule as when editing a customer by hand: an address on somebody else's customer is a manager's call.
      const elsewhere = await tx.customerEmail.findFirst({ where: { email: address, customerId: { not: customerId } }, select: { id: true } });
      if (elsewhere && !isManager(actor)) throw new ConflictError('This address is on another customer’s record. Please ask your manager.');
      await tx.customerEmail.create({ data: { id: newId('cem'), customerId, email: address, isPrimary: false, createdAt: nowOf(ctx) } });
      await audit(tx, ctx, {
        action: 'customer.update',
        entityType: 'Customer',
        entityId: customerId,
        orderId: email.orderId,
        customerId,
        summary: `Added the e-mail address ${address}, which the customer wrote from`,
        before: { emails: existing.map((e) => e.email) },
        after: { emails: [...existing.map((e) => e.email), address] },
      });
    }
    await tx.emailMessage.updateMany({ where: { customerId, unknownSender: address }, data: { unknownSender: null } });
    return { address };
  });
}

async function attachmentForFiling(db: Db, ctx: Ctx, attachmentId: string) {
  const attachment = await db.emailAttachment.findUnique({ where: { id: attachmentId }, include: { message: { select: { id: true, orderId: true, customerId: true, subject: true, sentAt: true, direction: true, opsSide: true } } } });
  if (!attachment || attachment.message.direction !== 'IN' || (attachment.message.opsSide && !readsOpsSide(ctx))) throw new NotFoundError('Attachment not found.');
  if (!attachment.message.orderId) {
    // Not found rather than an explanation for someone who may not see this customer's mail at all.
    if (!(await canSeeCustomerMail(ctx, attachment.message))) throw new NotFoundError('Attachment not found.');
    throw new ValidationError('Place the e-mail on an order first.');
  }
  // Not found rather than forbidden for someone who may not see the order at all.
  const order = await loadOrderState(db, attachment.message.orderId);
  if (!order || (ctx.actor.kind === 'user' && !isOrderStaff(ctx.actor, order))) throw new NotFoundError('Attachment not found.');
  if (!attachment.storageKey) throw new ValidationError(attachment.skippedReason ?? 'The CRM does not hold this file.');
  return { attachment, orderId: attachment.message.orderId, storageKey: attachment.storageKey };
}

/** Files what the customer sent into one of the order's document folders. */
export async function fileEmailAttachment(ctx: Ctx, input: { attachmentId: string; typeId: string }): Promise<{ documentId: string }> {
  const { attachment, orderId, storageKey } = await attachmentForFiling(ctx.db, ctx, input.attachmentId);
  const doc = await uploadDocument(ctx, {
    orderId,
    typeId: input.typeId,
    fileName: attachment.fileName,
    body: getStorage().createReadStream(storageKey),
    note: `From the customer’s e-mail “${attachment.message.subject || '(no subject)'}”`.slice(0, 500),
    source: 'EMAIL',
  });
  await ctx.db.emailAttachment.update({ where: { id: attachment.id }, data: { documentId: doc.id } });
  return { documentId: doc.id };
}

/** The customer sent the signed contract back by e-mail: archive it against the version they signed. */
export async function archiveContractFromAttachment(ctx: Ctx, input: { attachmentId: string; quoteId: string | null; signedOn: Date | null; replaceExisting?: boolean }): Promise<{ contractId: string }> {
  const { attachment, orderId, storageKey } = await attachmentForFiling(ctx.db, ctx, input.attachmentId);
  const staged = await stageUpload(getStorage().createReadStream(storageKey), attachment.fileName);
  // archiveContract removes the staged copy itself if it refuses.
  const contract = await archiveContract(ctx, { orderId, quoteId: input.quoteId, signedOn: input.signedOn, files: [staged], source: 'EMAIL', replaceExisting: input.replaceExisting });
  const doc = await ctx.db.contract.findUnique({ where: { id: contract.id }, select: { documentId: true } });
  if (doc?.documentId) await ctx.db.emailAttachment.update({ where: { id: attachment.id }, data: { documentId: doc.documentId } });
  return { contractId: contract.id };
}

/** For the job that reads mailboxes: the API of each stored mailbox. */
export const mailApiFactory =
  (db: Db, deps: MailDeps = {}) =>
  (account: EmailAccount): MailApi =>
    deps.apiFor ? deps.apiFor(account) : mailApiFor(db, account, deps);
