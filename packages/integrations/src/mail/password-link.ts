// The e-mail with the link by which somebody who forgot their password chooses a new one.
//
// It goes out from the mailbox of an administrator. Whoever reads that mailbox's sent folder could
// use the link, and an administrator can set anybody's password as it is; from anybody else's
// mailbox it would hand them the account. A mailbox that is after-sales' shared one is left out
// for the same reason. The CRM does not file the message anywhere: it is addressed to a colleague.
import type { Db, EmailAccount } from '@bluven/db';
import { PASSWORD_LINK_MINUTES, getConfig, notePasswordLink, textToHtml, type Ctx, type PasswordLink } from '@bluven/core';
import type { Language } from '@bluven/core/i18n';
import { recordsTranslator } from '@bluven/core/i18n/records';
import { MailApiError } from '../zoho/client';
import { mailApiFor, zohoSettings, type MailDeps } from './accounts';

/** The mailbox the links go out from, when there is one: the first that an administrator connected for themselves. */
export async function passwordLinkMailbox(db: Db): Promise<EmailAccount | null> {
  if (!zohoSettings()) return null;
  const theirs = await db.emailAccount.findMany({
    where: { needsReconnect: false, user: { isActive: true, deletedAt: null, roles: { has: 'ADMIN' } } },
    orderBy: [{ connectedAt: 'asc' }, { id: 'asc' }],
  });
  return theirs.find((mailbox) => mailbox.supportAddress !== mailbox.address) ?? null;
}

/** Where the link leads. */
export const passwordLinkUrl = (token: string): string => `${getConfig().appUrl}/login/reset?token=${token}`;

/**
 * Sends the link to the address of the account, in the language of its owner, or the one the
 * request was made in when they have not chosen yet. What became of it goes into the audit log.
 * False when it did not go out.
 */
export async function sendPasswordLink(db: Db, link: PasswordLink, input: { language: Language } & Pick<Ctx, 'ip' | 'userAgent'>, deps: MailDeps = {}): Promise<boolean> {
  const meta = { ip: input.ip, userAgent: input.userAgent };
  const mailbox = await passwordLinkMailbox(db);
  if (!mailbox) {
    await notePasswordLink(db, link, { problem: 'No administrator has a mailbox connected to send it from.' }, meta);
    return false;
  }
  const { t } = recordsTranslator(link.user.language ?? input.language);
  const text = [
    t('Hello {name},', { name: link.user.name }),
    t('Somebody asked for a link to choose a new password for your account at Bluven CRM. If that was you, open this link:'),
    passwordLinkUrl(link.token),
    t('It works once, for the next {minutes} minutes.', { minutes: PASSWORD_LINK_MINUTES }),
    t('If you did not ask for it, you need not do anything. Your password stays as it is.'),
  ].join('\n\n');
  try {
    const api = deps.apiFor ? deps.apiFor(mailbox) : mailApiFor(db, mailbox, deps);
    await api.send(mailbox.providerAccountId, { from: mailbox.address, to: [link.user.email], cc: [], subject: t('Choose a new password for Bluven CRM'), html: textToHtml(text), attachments: [] });
  } catch (e) {
    const said = e instanceof MailApiError ? e : null;
    if (!said) console.error('[mail] sending a password link failed', e);
    if (said?.authFailed) await db.emailAccount.update({ where: { id: mailbox.id }, data: { needsReconnect: true, lastError: said.message.slice(0, 500) } });
    await notePasswordLink(db, link, { problem: said ? said.message : 'Something went wrong while sending. The server’s log says what.' }, meta);
    return false;
  }
  await notePasswordLink(db, link, { from: mailbox.address }, meta);
  return true;
}
