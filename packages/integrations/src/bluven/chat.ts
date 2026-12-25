// New enquiries from the chat on the Bluven website that reach the CRM by e-mail.
//
// The website makes a quote request of a chat only when the visitor left a phone number, and that
// one comes with its other leads (see pull.ts). Of a visitor who left an e-mail address alone it
// tells the office by e-mail and no more. The CRM takes that enquiry from the message itself, in
// whichever connected mailbox receives it.
import { createHash } from 'node:crypto';
import type { Db } from '@bluven/db';
import { SOURCE_KEY, ingestLeads, systemCtx, type Ctx } from '@bluven/core';
import { readChatEnquiry } from '../mail/website';
import { CHAT_SOURCE_DETAIL } from './pull';

/** What the external ids of these leads begin with. The conversation follows, then what was said in it. */
const PREFIX = 'chat:';

/** When the message was sent that a lead was made of. */
const sentAt = (payload: unknown): number => Date.parse((payload as { createdAt?: string } | null)?.createdAt ?? '');

/**
 * Makes a lead of a new enquiry the chat handed over, unless the website has done so or nobody
 * could be reached by it. An urgent one goes to several mailboxes and is one lead. When the visitor
 * adds something later, the chat sends it all again: that joins the lead it has made. Returns
 * whether anything came in.
 */
export async function takeChatEnquiry(ctx: Ctx, message: { subject: string; html: string; at: Date }): Promise<boolean> {
  const { conversation, quoted, lead } = readChatEnquiry(message.subject, message.html);
  if (quoted || !lead) return false;
  const source = await ctx.db.leadSource.findUniqueOrThrow({ where: { key: SOURCE_KEY.bluven }, select: { id: true } });
  const sameConversation = conversation ? `${PREFIX}${conversation}:` : undefined;
  if (sameConversation) {
    // Mailboxes are read newest message first, and the later message says all that the earlier one did.
    const taken = await ctx.db.leadReceipt.findMany({ where: { sourceId: source.id, externalId: { startsWith: sameConversation } }, select: { payload: true } });
    if (taken.some((r) => sentAt(r.payload) >= message.at.getTime())) return false;
  }
  const said = createHash('sha256').update(JSON.stringify(lead)).digest('hex').slice(0, 16);
  const { results } = await ingestLeads(
    systemCtx(ctx.db, 'Bluven website', ctx.now),
    [{ ...lead, externalId: `${sameConversation ?? PREFIX}${said}`, createdAt: message.at.toISOString(), sourceDetail: CHAT_SOURCE_DETAIL }],
    { sourceId: source.id, requireExternalId: true, emailSuffices: true, conversation: sameConversation },
  );
  const [result] = results;
  if (!result!.ok) throw new Error(`An enquiry from the website's chat could not be taken over: ${result!.error}`);
  return result!.status !== 'already_received';
}

/** When an enquiry last came in this way. */
export async function lastChatEnquiryAt(db: Db): Promise<Date | null> {
  const last = await db.leadReceipt.findFirst({ where: { source: { is: { key: SOURCE_KEY.bluven } }, externalId: { startsWith: PREFIX } }, orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } });
  return last?.receivedAt ?? null;
}
