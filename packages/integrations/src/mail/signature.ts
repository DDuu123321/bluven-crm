// What a person puts under the e-mails they write from the CRM: their name, their role, how to
// reach them. It is theirs alone, kept as cleaned HTML, and the compose form puts it under every
// message they start. It can also be taken over from the mail service, without its pictures.
import type { Db } from '@bluven/db';
import { NotFoundError, ValidationError, requireUser, type Ctx } from '@bluven/core';
import { MailApiError } from '../zoho/client';
import { mailApiFor, type MailDeps } from './accounts';
import { MAX_MESSAGE_HTML_CHARS, signatureFromEditor, signatureFromService } from './html';

/** Longer than a signature is. */
export const MAX_SIGNATURE_CHARS = 2_000;

/** A person's signature as HTML for the editor. Empty when they have none. */
export async function signatureOf(db: Db, userId: string): Promise<string> {
  const row = await db.user.findUnique({ where: { id: userId }, select: { emailSignature: true } });
  return row?.emailSignature ?? '';
}

/** The signed-in person's own signature. */
export async function getOwnSignature(ctx: Ctx): Promise<string> {
  return signatureOf(ctx.db, requireUser(ctx).id);
}

async function keep(ctx: Ctx, signature: { html: string; text: string }): Promise<string> {
  const actor = requireUser(ctx);
  if (signature.text.length > MAX_SIGNATURE_CHARS) throw new ValidationError('Please keep the signature shorter.', { signature: `Use at most ${MAX_SIGNATURE_CHARS.toLocaleString('en-AU')} characters.` });
  await ctx.db.user.update({ where: { id: actor.id }, data: { emailSignature: signature.html || null } });
  return signature.html;
}

/** The signed-in person sets their signature, or takes it away by leaving it empty. */
export async function setOwnSignature(ctx: Ctx, input: { html: string }): Promise<{ signature: string }> {
  requireUser(ctx);
  if (input.html.length > MAX_MESSAGE_HTML_CHARS) throw new ValidationError('Please keep the signature shorter.', { signature: 'This is too long for a signature.' });
  return { signature: await keep(ctx, signatureFromEditor(input.html)) };
}

/**
 * Takes over the signature the person keeps in their mail service, the first one where there are
 * several. It replaces the one in the CRM. Pictures do not come along.
 */
export async function takeSignatureFromMailbox(ctx: Ctx, deps: MailDeps = {}): Promise<{ signature: string; name: string; others: number }> {
  const actor = requireUser(ctx);
  const account = await ctx.db.emailAccount.findUnique({ where: { userId: actor.id } });
  if (!account) throw new NotFoundError('No mailbox is connected.');
  if (account.needsReconnect) throw new ValidationError('Your mailbox has to be connected again first.');
  const api = deps.apiFor ? deps.apiFor(account) : mailApiFor(ctx.db, account, deps);
  let found: Awaited<ReturnType<typeof api.listSignatures>>;
  try {
    found = await api.listSignatures();
  } catch (e) {
    if (!(e instanceof MailApiError)) throw e;
    // The mailbox is left as it is: reading and sending mail do not depend on this.
    throw new ValidationError(e.authFailed ? 'Zoho Mail did not allow the CRM to read the signature. Write it here.' : 'Zoho Mail did not hand out the signature. Try again in a moment, or write it here.');
  }
  const usable = found.map((s) => ({ name: s.name, ...signatureFromService(s.content) })).filter((s) => s.text);
  const first = usable[0];
  if (!first) throw new ValidationError(found.length > 0 ? 'The signature in Zoho Mail holds no text, only pictures. Write it here.' : 'There is no signature in Zoho Mail. Write it here.');
  return { signature: await keep(ctx, first), name: first.name, others: usable.length - 1 };
}
