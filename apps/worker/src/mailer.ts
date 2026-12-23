// Notification emails. Every in-app notification is also offered by email; whether it is sent
// depends on a way to send being configured and on the person not having read it in the app already.
//
// It is written in the language the person reads the CRM in.
//
// Two ways to send, chosen by configuration:
//   MAIL_RELAY_URL + MAIL_RELAY_KEY   hand the message to an HTTPS relay (the Bluven website runs
//                                     one at /api/send-mail). For hosts that block outgoing SMTP.
//   SMTP_URL                          talk to the mail server directly.
import nodemailer, { type Transporter } from 'nodemailer';
import type { Db, Prisma } from '@bluven/db';
import { NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL, getConfig, hostOf, localDateTimeInput, missingOfPair, notificationEmailRoute, notificationKind, parseDateOnly, withJobLock, type NotificationKind } from '@bluven/core';
import { parseLanguage } from '@bluven/core/i18n';
import { recordsTranslator } from '@bluven/core/i18n/records';

/** Give the person a moment to see it in the app before an email goes out. */
const GRACE_MS = 2 * 60_000;
/**
 * How long to wait after each failed attempt before the next one. A mail server that is down for
 * an afternoon must not cost anyone their notifications, so the attempts are spread over a day
 * before a message is given up on.
 */
const RETRY_AFTER_MS = [2, 10, 30, 2 * 60, 6 * 60, 12 * 60].map((minutes) => minutes * 60_000);
const MAX_ATTEMPTS = RETRY_AFTER_MS.length + 1;
const RELAY_TIMEOUT_MS = 25_000;

interface OutgoingMail {
  to: { name: string; address: string };
  subject: string;
  text: string;
  html: string;
}

/** Something that can deliver one message. Rejects when it could not. */
export type MailSender = (mail: OutgoingMail) => Promise<void>;

let sender: MailSender | null | undefined;

function relaySender(url: string, key: string): MailSender {
  return async (mail) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-relay-key': key },
      // The relay decides who the mail is from; a caller cannot choose the sender.
      body: JSON.stringify({ to: mail.to.address, subject: mail.subject, html: mail.html }),
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
      redirect: 'error',
    }).catch((e: unknown) => {
      // "fetch failed" alone says nothing. Whether the name was not found, the connection was
      // refused or the certificate did not fit is one level down, so that is added.
      const cause = e instanceof Error ? (e as { cause?: unknown }).cause : undefined;
      throw e instanceof Error && cause instanceof Error && cause.message && !e.message.includes(cause.message) ? new Error(`${e.message}: ${cause.message}`) : e;
    });
    if (!response.ok) throw new Error(`mail relay answered ${response.status}: ${(await response.text().catch(() => '')).slice(0, 200)}`);
  };
}

function smtpSender(transport: Transporter, from: string): MailSender {
  return async (mail) => {
    // Marked as written by a machine, so that nobody's out-of-office notice answers it.
    await transport.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, headers: { 'Auto-Submitted': 'auto-generated' } });
  };
}

const SMTP_URL_PROBLEM =
  'SMTP_URL is not a valid address. It has the form smtps://user:password@host:465 with nothing after the port, and an @ / ? # : or % in the user name or the password is written as %40 %2F %3F %23 %3A or %25.';

/**
 * SMTP_URL as nodemailer reads it: without the spaces and control characters around it, and with
 * the // that it puts back after a scheme written without one (smtps:user:password@host:465).
 */
function smtpUrlAsRead(url: string): string {
  let start = 0;
  let end = url.length;
  while (start < end && url.charCodeAt(start) <= 0x20) start++;
  while (end > start && url.charCodeAt(end - 1) <= 0x20) end--;
  const trimmed = url.slice(start, end);
  const slashless = /^([a-zA-Z][a-zA-Z0-9+.-]*:)(?!\/\/)([\s\S]+)$/.exec(trimmed);
  return slashless ? `${slashless[1]}//${slashless[2]}` : trimmed;
}

/**
 * nodemailer, set up to send by SMTP_URL, or why it cannot be. nodemailer reads the address itself,
 * and when it cannot, its error carries the whole address, password and all, for the job’s log to
 * print every minute. Nor is an address it can read always read as meant: in a password with an @
 * in it, followed by a / ? or #, the part after the @ is taken for the host, and the error for a
 * host that is not found names it. So the address is read here first, the way nodemailer reads it,
 * and is used only when it is read as written; nothing nodemailer says about it is passed on.
 *
 * Options after a ? are not taken either. nodemailer reads them into its settings, and some send
 * the messages somewhere else or nowhere while they count as sent (jsonTransport, service,
 * tls.host), replace the timeouts below, or are read in a way that prints what they hold: a proxy
 * address that cannot be read is printed whole, with its password, by a warning from Node.
 */
function smtpTransport(url: string): Transporter | string {
  const asRead = smtpUrlAsRead(url);
  let parsed: URL;
  try {
    parsed = new URL(asRead);
  } catch {
    return SMTP_URL_PROBLEM;
  }
  // The address ends with the host and the port. A path, a ? or a # after them is either an option
  // or what is left over when a / ? or # in the user name or the password ended the address too soon.
  const readAsWritten = parsed.hostname !== '' && ['', '/'].includes(parsed.pathname) && !/[?#]/.test(asRead);
  if (!readAsWritten || (parsed.protocol !== 'smtp:' && parsed.protocol !== 'smtps:')) return SMTP_URL_PROBLEM;
  try {
    // Short timeouts: a host that silently drops SMTP must not pin the job for minutes per message.
    return nodemailer.createTransport({ url, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 });
  } catch {
    // Something else it cannot take, such as a %2F in the host. What it says repeats the address.
    return SMTP_URL_PROBLEM;
  }
}

function getSender(): MailSender | null {
  if (sender !== undefined) return sender;
  const config = getConfig();
  const route = notificationEmailRoute(config);
  if (route === 'relay') sender = relaySender(config.mailRelay.url, config.mailRelay.key);
  else if (route === 'smtp') {
    const transport = smtpTransport(config.smtpUrl);
    // An address that cannot be used fails each message with the reason, as a server that refuses
    // them would: the reason is kept where failures are reported, and the messages are tried again.
    sender = typeof transport === 'string' ? () => Promise.reject(new Error(transport)) : smtpSender(transport, config.mailFrom);
  } else sender = null;
  return sender;
}

/** For tests: a fixed sender, null for "no way to send", undefined to read the configuration again. */
export function setMailSender(next: MailSender | null | undefined): void {
  sender = next;
}

/** How notification emails go out, for the start-up log. */
export function describeMailSetup(): string {
  const config = getConfig();
  const route = notificationEmailRoute(config);
  if (route === 'relay') return `on, through the relay at ${hostOf(config.mailRelay.url)}`;
  // The relay needs its address and its key. With one of the two it is not used, and that is
  // said: on a host that blocks SMTP the relay is the only way out.
  const halfRelay = config.mailRelay.url || config.mailRelay.key ? missingOfPair(['MAIL_RELAY_URL', config.mailRelay.url], ['MAIL_RELAY_KEY', config.mailRelay.key]) : '';
  if (route === 'smtp') {
    // Set up as for sending, so that what is said here is what happens to the first message.
    const transport = smtpTransport(config.smtpUrl);
    const problem = typeof transport === 'string' ? transport : '';
    return `on, by SMTP${halfRelay ? ` (the relay is not used: ${halfRelay})` : ''}${problem ? `, but nothing will go out: ${problem}` : ''}`;
  }
  return halfRelay ? `off (${halfRelay})` : 'off (neither MAIL_RELAY_URL nor SMTP_URL is set)';
}

/**
 * A reason for a failure as it may be kept and printed. An error can quote what it was given: a
 * key with a line break in it comes back word for word in the message that refuses it. Neither
 * the relay’s key nor the mail account’s password belongs in the database or in the log.
 */
function withoutSecrets(reason: string): string {
  const config = getConfig();
  const secrets = [config.mailRelay.key, config.smtpUrl];
  try {
    const { password } = new URL(smtpUrlAsRead(config.smtpUrl));
    secrets.push(password);
    secrets.push(decodeURIComponent(password));
  } catch {
    // Not an address, or a password that is not written the way an address needs it: nothing more to look for.
  }
  let text = reason;
  for (const secret of secrets) if (secret.length >= 4) text = text.split(secret).join('[removed]');
  return text;
}

/** How much of a reason goes into a line of the log. */
const SHOWN_OF_REASON = 300;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export interface MailRunResult {
  sent: number;
  skipped: number;
  failed: number;
  /**
   * Why the first of the failed ones could not be sent, on one line, for the log. Each message
   * keeps its own reason in the database; this one is what tells a key that is refused from a
   * relay that is down without anybody having to look there. Left out when nothing failed.
   */
  firstError?: string;
}

/** Sends the emails that are due. Safe to run from several workers: only one runs at a time. */
export async function sendNotificationEmails(db: Db, now: Date = new Date()): Promise<MailRunResult> {
  const result: MailRunResult = { sent: 0, skipped: 0, failed: 0 };
  await withJobLock(db, 760301, async () => {
    const send = getSender();
    if (!send) {
      // No way to send: close the notifications out so they do not queue up forever.
      const { count } = await db.notification.updateMany({ where: { emailStatus: 'PENDING' }, data: { emailStatus: 'SKIPPED' } });
      result.skipped = count;
      return true;
    }
    const config = getConfig();
    // A message that failed before waits its turn; the wait grows with every failure. The wait is
    // part of the question put to the database: a message that is waiting must not take the
    // place of one that is due, or an afternoon's worth of failures holds up everything after it.
    const waitedLongEnough: Prisma.NotificationWhereInput[] = RETRY_AFTER_MS.map((wait, i) => ({
      emailAttempts: i === RETRY_AFTER_MS.length - 1 ? { gte: i + 1 } : i + 1,
      emailLastAttemptAt: { lte: new Date(now.getTime() - wait) },
    }));
    const due = await db.notification.findMany({
      where: {
        emailStatus: 'PENDING',
        createdAt: { lte: new Date(now.getTime() - GRACE_MS) },
        // People who chose a daily summary get theirs in one e-mail each morning instead.
        user: { dailySummary: false },
        OR: [{ emailLastAttemptAt: null }, ...waitedLongEnough],
      },
      include: { user: { select: { email: true, name: true, isActive: true, language: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    for (const n of due) {
      if (n.readAt || !n.user.isActive) {
        await db.notification.update({ where: { id: n.id }, data: { emailStatus: 'SKIPPED' } });
        result.skipped++;
        continue;
      }
      const link = n.href ? `${config.appUrl}/notifications/${n.id}` : `${config.appUrl}/notifications`;
      const attempts = n.emailAttempts + 1;
      const { t, retell } = recordsTranslator(parseLanguage(n.user.language) ?? 'en');
      const title = retell(n.title);
      const body = retell(n.body);
      const open = t('Open in Bluven CRM');
      try {
        await send({
          to: { name: n.user.name, address: n.user.email },
          subject: title,
          text: `${title}\n\n${body ? `${body}\n\n` : ''}${open}: ${link}\n`,
          html: `<p><strong>${escapeHtml(title)}</strong></p>${body ? `<p style="white-space:pre-wrap">${escapeHtml(body)}</p>` : ''}<p><a href="${escapeHtml(link)}">${escapeHtml(open)}</a></p>`,
        });
        await db.notification.update({ where: { id: n.id }, data: { emailStatus: 'SENT', emailAttempts: attempts, emailLastAttemptAt: now, emailError: null } });
        result.sent++;
      } catch (e) {
        const reason = withoutSecrets(e instanceof Error ? e.message : String(e)).slice(0, 500);
        await db.notification.update({
          where: { id: n.id },
          data: { emailAttempts: attempts, emailLastAttemptAt: now, emailError: reason, emailStatus: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING' },
        });
        result.failed++;
        result.firstError ??= reason.replace(/\s+/g, ' ').trim().slice(0, SHOWN_OF_REASON);
      }
    }
    return true;
  });
  return result;
}

// ---------------------------------------------------------------------------
// The daily summary
// ---------------------------------------------------------------------------

/** From this hour of the business day the day's summary goes out. */
const SUMMARY_HOUR = 7;

export interface SummaryRunResult {
  /** People who were sent their summary. */
  sent: number;
  /** People with nothing unread to tell them about: no e-mail, and the day counts as dealt with. */
  nothingToSay: number;
  failed: number;
}

/**
 * Sends each person who chose a daily summary one e-mail with everything that is still unread,
 * once per business day and not before seven in the morning. A summary that could not be sent is
 * tried again at the next run; nothing is marked as sent until it has gone out.
 */
export async function sendDailySummaries(db: Db, now: Date = new Date()): Promise<SummaryRunResult> {
  const result: SummaryRunResult = { sent: 0, nothingToSay: 0, failed: 0 };
  await withJobLock(db, 760302, async () => {
    const send = getSender();
    if (!send) return true;
    const config = getConfig();
    const local = localDateTimeInput(now, config.timeZone);
    if (Number(local.slice(11, 13)) < SUMMARY_HOUR) return true;
    const today = parseDateOnly(local.slice(0, 10))!;
    const people = await db.user.findMany({
      where: { isActive: true, dailySummary: true, OR: [{ dailySummaryOn: null }, { dailySummaryOn: { lt: today } }] },
      select: { id: true, name: true, email: true, language: true },
      orderBy: { id: 'asc' },
    });
    for (const person of people) {
      const waiting = await db.notification.findMany({ where: { userId: person.id, emailStatus: 'PENDING', createdAt: { lte: now } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 });
      const unread = waiting.filter((n) => !n.readAt);
      const read = waiting.filter((n) => n.readAt).map((n) => n.id);
      if (unread.length === 0) {
        await db.$transaction([db.notification.updateMany({ where: { id: { in: read } }, data: { emailStatus: 'SKIPPED' } }), db.user.update({ where: { id: person.id }, data: { dailySummaryOn: today } })]);
        result.nothingToSay++;
        continue;
      }
      const groups = new Map<NotificationKind, typeof unread>();
      for (const n of unread) groups.set(notificationKind(n.type), [...(groups.get(notificationKind(n.type)) ?? []), n]);
      const kinds = NOTIFICATION_KINDS.filter((k) => groups.has(k));
      const link = (n: (typeof unread)[number]) => (n.href ? `${config.appUrl}/notifications/${n.id}` : `${config.appUrl}/notifications`);
      const { t, retell } = recordsTranslator(parseLanguage(person.language) ?? 'en');
      const one = unread.length === 1;
      const n = unread.length;
      const count = one ? t('{n} notification is waiting for you in Bluven CRM.', { n }) : t('{n} notifications are waiting for you in Bluven CRM.', { n });
      const greeting = t('Good morning {name},', { name: person.name.split(/\s+/)[0] ?? person.name });
      const footer = t('You get this once a day because you chose a daily summary. You can change that on the Notifications page.');
      try {
        await send({
          to: { name: person.name, address: person.email },
          subject: one ? t('Bluven CRM: {n} notification waiting for you', { n }) : t('Bluven CRM: {n} notifications waiting for you', { n }),
          text: `${greeting}\n\n${count}\n\n${kinds.map((k) => `${t(NOTIFICATION_KIND_LABEL[k])}\n${groups.get(k)!.map((g) => `- ${retell(g.title)}\n  ${link(g)}`).join('\n')}`).join('\n\n')}\n\n${t('All of them')}: ${config.appUrl}/notifications\n\n${footer}\n`,
          html: `<p>${escapeHtml(greeting)}</p><p>${escapeHtml(count)}</p>${kinds
            .map((k) => `<p style="margin-bottom:4px"><strong>${escapeHtml(t(NOTIFICATION_KIND_LABEL[k]))}</strong></p><ul style="margin-top:0">${groups.get(k)!.map((g) => `<li><a href="${escapeHtml(link(g))}">${escapeHtml(retell(g.title))}</a></li>`).join('')}</ul>`)
            .join('')}<p><a href="${escapeHtml(`${config.appUrl}/notifications`)}">${escapeHtml(t('Open all of them in Bluven CRM'))}</a></p><p style="color:#64748b;font-size:12px">${escapeHtml(footer)}</p>`,
        });
        await db.$transaction([
          db.notification.updateMany({ where: { id: { in: unread.map((n) => n.id) } }, data: { emailStatus: 'SENT', summarisedAt: now, emailLastAttemptAt: now } }),
          db.notification.updateMany({ where: { id: { in: read } }, data: { emailStatus: 'SKIPPED' } }),
          db.user.update({ where: { id: person.id }, data: { dailySummaryOn: today } }),
        ]);
        result.sent++;
      } catch (e) {
        console.error(`[${now.toISOString()}] daily summary for ${person.id} could not be sent`, withoutSecrets(e instanceof Error ? e.message : String(e)));
        result.failed++;
      }
    }
    return true;
  });
  return result;
}
