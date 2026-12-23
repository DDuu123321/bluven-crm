// Sending the e-mails the CRM writes to customers by itself: the welcome, the dates of the
// installation, the thank-you, the invoice with its file. They are queued by the steps
// operations takes; this sends them through the operations mailbox and files what was sent on
// the order, like any other e-mail.
import type { CustomerNotice, Document } from '@bluven/db';
import {
  NOTICE_KIND_LABEL,
  NO_INVOICE_MAILBOX,
  NO_NOTICE_MAILBOX,
  addActivity,
  can,
  financeHref,
  fullName,
  getStorage,
  inTx,
  newId,
  noticeMailbox,
  notifyFinance,
  notifyRoles,
  notifyUsers,
  nowOf,
  systemCtx,
  textToHtml,
  withJobLock,
  type Ctx,
  type NoticeKind,
} from '@bluven/core';
import { MailApiError, type MailApi } from '../zoho/client';
import { mailApiFor, type MailDeps } from './accounts';
import { getMailPause } from './sync';

export interface NoticeRun {
  sent: number;
  /** Tried and not sent this time; they are tried again later. */
  waiting: number;
  /** Given up on, or impossible to send. Operations is told and can send them again; for an invoice, finance. */
  stopped: number;
}

const LOCK_KEY = 760602;
/** How long to wait before each further try, when the mail service could not be reached. After the last one the e-mail is given up on. */
const RETRY_MINUTES = [5, 30, 180];

/** Stops trying to send a notice and tells the people who can put it right. */
async function stop(ctx: Ctx, notice: CustomerNotice & { order: { orderNo: string } }, status: 'FAILED' | 'SKIPPED', note: string): Promise<void> {
  await ctx.db.customerNotice.update({ where: { id: notice.id }, data: { status, nextAttemptAt: null, note: note.slice(0, 500) } });
  const what = NOTICE_KIND_LABEL[notice.kind as NoticeKind] ?? notice.kind;
  const news = { type: 'mail.notice_failed', title: `${notice.order.orderNo}: the “${what}” e-mail to the customer was not sent`, body: note, href: `/ops/orders/${notice.orderId}?tab=email#notices`, orderId: notice.orderId };
  // The invoice is finance's to send again.
  if (notice.kind === 'INVOICE') {
    await notifyFinance(ctx.db, ctx, { ...news, type: 'payment.invoice_failed', href: financeHref(notice.orderId) });
    return;
  }
  // The others go to whoever took the step, and failing that to everyone in operations.
  const sender = notice.createdById ? await ctx.db.user.findUnique({ where: { id: notice.createdById }, select: { id: true, roles: true, isActive: true } }) : null;
  if (notice.createdById && sender?.isActive && can(sender, 'ops.handoffs')) await notifyUsers(ctx.db, ctx, [notice.createdById], news);
  else await notifyRoles(ctx.db, ctx, ['OPS'], news);
}

/** The file that goes with an e-mail: the invoice as it is now. `gone`: it was voided, or its file is not there. */
async function fileOf(ctx: Ctx, notice: CustomerNotice): Promise<{ file: Document | null; gone: boolean }> {
  if (notice.kind !== 'INVOICE') return { file: null, gone: false };
  const invoiceId = (notice.payload as { invoiceId?: string } | null)?.invoiceId;
  const invoice = invoiceId ? await ctx.db.invoice.findUnique({ where: { id: invoiceId }, include: { document: true } }) : null;
  const file = invoice?.status === 'ISSUED' && invoice.document && !invoice.document.deletedAt ? invoice.document : null;
  return { file, gone: !file };
}

/**
 * Sends the notices that are due. One that cannot be sent for a passing reason is tried again
 * three times, further apart each time. One that cannot be sent at all (no mailbox, the order
 * was cancelled) is set aside with the reason, for operations to send again once it is put right.
 * Returns null when another process is already at it.
 */
export async function sendCustomerNotices(base: Ctx, deps: MailDeps = {}, limit = 20): Promise<NoticeRun | null> {
  const ctx = base.actor.kind === 'system' ? base : systemCtx(base.db, 'Operations e-mail', base.now);
  return withJobLock(ctx.db, LOCK_KEY, async () => {
    const run: NoticeRun = { sent: 0, waiting: 0, stopped: 0 };
    // While reading mail is paused because the provider asked us to slow down, sending waits too.
    const paused = await getMailPause(ctx.db);
    if (paused && paused.until > nowOf(ctx)) return run;
    const due = await ctx.db.customerNotice.findMany({
      where: { status: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: nowOf(ctx) } }] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { order: { select: { orderNo: true, customerId: true, sideState: true, customer: { select: { firstName: true, lastName: true } } } } },
      take: limit,
    });
    for (const notice of due) {
      if (notice.order.sideState === 'CANCELLED' || notice.order.sideState === 'LOST') {
        await ctx.db.customerNotice.update({ where: { id: notice.id }, data: { status: 'SKIPPED', nextAttemptAt: null, note: 'The order was closed before this went out.' } });
        run.stopped++;
        continue;
      }
      const mailbox = await noticeMailbox(ctx.db, notice.createdById);
      if (!mailbox) {
        await stop(ctx, notice, 'SKIPPED', notice.kind === 'INVOICE' ? NO_INVOICE_MAILBOX : NO_NOTICE_MAILBOX);
        run.stopped++;
        continue;
      }
      const { file, gone } = await fileOf(ctx, notice);
      if (gone) {
        await stop(ctx, notice, 'SKIPPED', 'The invoice was voided before this went out.');
        run.stopped++;
        continue;
      }
      const html = textToHtml(notice.body);
      let sent: { messageId: string | null; messageIdHeader?: string | null };
      try {
        const api: MailApi = deps.apiFor ? deps.apiFor(mailbox) : mailApiFor(ctx.db, mailbox, deps);
        const attachments = file ? [await api.uploadAttachment(mailbox.providerAccountId, file.fileName, getStorage().createReadStream(file.storageKey))] : [];
        sent = await api.send(mailbox.providerAccountId, { from: mailbox.address, to: [notice.toAddress], cc: [], subject: notice.subject, html, attachments });
      } catch (e) {
        // Anything else than the mail service's own answers is unforeseen. It is tried again and given up on
        // like them: thrown on, it would leave the e-mail waiting for ever without a word on the order.
        const said = e instanceof MailApiError ? e : null;
        if (!said) console.error(`[mail] sending the ${notice.kind} e-mail of ${notice.order.orderNo} failed`, e);
        if (said?.authFailed) {
          await ctx.db.emailAccount.update({ where: { id: mailbox.id }, data: { needsReconnect: true, lastError: said.message.slice(0, 500) } });
          await stop(ctx, notice, 'SKIPPED', `Zoho no longer accepts the CRM’s access to ${mailbox.address}. Connect that mailbox again, then send the e-mail again from the order.`);
          run.stopped++;
        } else if ((!said || said.retryable) && notice.attempts < RETRY_MINUTES.length) {
          const wait = RETRY_MINUTES[notice.attempts]!;
          await ctx.db.customerNotice.update({ where: { id: notice.id }, data: { attempts: { increment: 1 }, nextAttemptAt: new Date(nowOf(ctx).getTime() + wait * 60_000), note: `${!said ? 'Something went wrong while sending.' : said.throttled ? 'The mail service asked the CRM to wait.' : 'The mail service could not be reached.'} Trying again in ${wait} minutes.` } });
          run.waiting++;
        } else {
          await stop(ctx, notice, 'FAILED', !said ? 'Something went wrong while sending, four times in a row. The server’s log says what.' : said.retryable ? 'The mail service could not be reached, four times in a row.' : `The mail service did not take the message: ${said.message}`);
          run.stopped++;
        }
        continue;
      }

      // From here on the customer has the message, so it counts as sent whatever happens next: left waiting, it
      // would go out again every minute. It is filed on the order like one a person wrote; if that fails, the
      // next read of the sent folder puts it there.
      const now = nowOf(ctx);
      await inTx(ctx.db, async (tx) => {
        const emailId = newId('eml');
        const header = sent.messageIdHeader && !(await tx.emailMessage.findUnique({ where: { messageIdHeader: sent.messageIdHeader }, select: { id: true } })) ? sent.messageIdHeader : null;
        const activityId = await addActivity(tx, ctx, {
          customerId: notice.order.customerId,
          orderId: notice.orderId,
          type: 'EMAIL_OUT',
          summary: `Email to ${fullName(notice.order.customer)}: ${notice.subject}`,
          body: notice.body.slice(0, 4000),
          occurredAt: now,
          payload: { emailId, noticeId: notice.id, kind: notice.kind },
          // Sent for operations: it is their correspondence with the customer.
          opsSide: true,
        });
        await tx.emailMessage.create({
          data: {
            id: emailId,
            accountId: mailbox.id,
            customerId: notice.order.customerId,
            orderId: notice.orderId,
            direction: 'OUT',
            providerMessageId: sent.messageId,
            providerThreadId: sent.messageId,
            messageIdHeader: header,
            fromAddress: mailbox.address,
            fromName: mailbox.displayName || 'Bluven Operations',
            toAddresses: [notice.toAddress],
            ccAddresses: [],
            subject: notice.subject,
            bodyText: notice.body,
            bodyHtml: html,
            sentAt: now,
            // Nobody wrote it: it went out because of a step somebody took.
            sentById: null,
            activityId,
            opsSide: true,
            createdAt: now,
          },
        });
        if (file) await tx.emailAttachment.create({ data: { id: newId('ema'), messageId: emailId, fileName: file.fileName, mimeType: file.mimeType, sizeBytes: file.sizeBytes, documentId: file.id, createdAt: now } });
        await tx.customerNotice.update({ where: { id: notice.id }, data: { status: 'SENT', sentAt: now, nextAttemptAt: null, note: '', emailMessageId: emailId, attempts: { increment: 1 } } });
      }).catch(async (e: unknown) => {
        console.error(`[mail] the ${notice.kind} e-mail of ${notice.order.orderNo} went out but could not be filed`, e);
        await ctx.db.customerNotice.update({ where: { id: notice.id }, data: { status: 'SENT', sentAt: now, nextAttemptAt: null, note: '', attempts: { increment: 1 } } });
      });
      run.sent++;
    }
    return run;
  });
}

/**
 * For a server on which customer e-mail is not set up at all: the notices that are waiting are
 * set aside with the reason, so that operations sees on the order that nothing went out and
 * writes to the customer themselves. Sending them again later is possible once e-mail is set up.
 */
export async function setAsideCustomerNotices(base: Ctx): Promise<number> {
  const { count } = await base.db.customerNotice.updateMany({
    where: { status: 'PENDING' },
    data: { status: 'SKIPPED', nextAttemptAt: null, note: 'Customer e-mail is not set up on this server, so this was not sent. Write to the customer yourself, or send it again from here once an administrator has set e-mail up.' },
  });
  return count;
}
