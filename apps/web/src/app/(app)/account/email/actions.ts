'use server';

import { checkSender, disconnectMailbox, setMailboxScope, setOwnSignature, setSupportAddress, takeSignatureFromMailbox, type MailOutcome, type SenderCheck } from '@bluven/integrations';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { fmtDateTime } from '@/lib/fmt';
import { str } from '@/lib/form';
import type { MailCheckView } from './check';

const OUTCOME: Record<MailOutcome, string> = {
  'on-order': 'It is on the order.',
  'on-request': 'It is in a request, under After-sales.',
  'on-customer': 'It is with the customer, but on no order yet. Someone has to place it on the Email tab of one of their orders.',
  'other-customer': 'It was filed with another customer, whom you do not work with. Please ask your manager.',
  colleague: 'Left out: the CRM takes the sender for a colleague.',
  'not-on-record': 'Left out: the address is on no customer’s record, and the message answers nothing the CRM holds.',
  'not-yours': 'Left out: only mail with the customers you work with is kept from this mailbox, and this customer is not one of them.',
  'no-customer': 'Left out: a colleague said that this address is no customer. It can be let in again on the After-sales page.',
  automatic: 'Left out: no person wrote it. It is an automatic answer, a report or a mailing to many.',
  unreadable: 'Left out: the CRM tried several times and could not read it.',
  'too-old': 'Left out: it is older than the CRM looks back.',
  'next-look': 'Not in the CRM yet. It should be within about five minutes.',
};

/** What became of reading one folder. "Nothing listed" and "listed but not understood" are different faults, and an empty folder is none. */
function folderSays(f: SenderCheck['folders'][number]): string {
  if (f.listed === 0) return 'Zoho lists no messages';
  if (f.readable === 0) return `Zoho lists ${f.listed}, and the CRM can make out none of them`;
  return `newest message ${f.newest ? fmtDateTime(f.newest) : 'unknown'}${f.readable < f.listed ? `, ${f.listed - f.readable} not understood` : ''}`;
}

/** Disconnects the signed-in person's own mailbox, or, for a manager, somebody else's. */
export async function disconnectMailboxAction(userId?: string): Promise<ActionResult> {
  if (userId !== undefined && !validArgs(userId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { revoked } = await disconnectMailbox(ctx, { userId });
    return {
      message: revoked
        ? 'Disconnected.'
        : 'Disconnected: the CRM no longer has access. Zoho did not confirm that the permission is gone on its side too; to be sure, remove the CRM under Connected Apps in the Zoho account.',
    };
  });
}

/** The signed-in person chooses how much of their own mailbox is kept. */
export async function setMailboxScopeAction(scope: string): Promise<ActionResult> {
  if (!validArgs(scope)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setMailboxScope(ctx, { scope });
    return { message: 'Saved.' };
  });
}

/** The signed-in person says which mail in their own mailbox is mail to after-sales. */
export async function setSupportAddressAction(form: FormData): Promise<ActionResult> {
  if (!validArgs(form)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { address } = await setSupportAddress(ctx, { mode: str(form, 'mode'), address: str(form, 'address') });
    return { message: address ? 'Saved. What arrived in the last two weeks is looked through again within a few minutes.' : 'Saved.' };
  });
}

/** The signed-in person sets what stands under the e-mails they write, or takes it away by leaving it empty. */
export async function saveSignatureAction(form: FormData): Promise<ActionResult> {
  if (!validArgs(form)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const { signature } = await setOwnSignature(ctx, { html: str(form, 'signatureHtml') });
    return { message: signature ? 'Saved. It is under every e-mail you start from now on.' : 'Saved. No signature is added to your e-mails.' };
  });
}

/** Takes over the signature the person keeps in Zoho Mail. */
export async function takeSignatureAction(): Promise<ActionResult> {
  return runAction(async (ctx) => {
    const { others } = await takeSignatureFromMailbox(ctx);
    return { message: others > 0 ? 'Taken from Zoho Mail: the first of the signatures you keep there. Pictures are left out. Change it here as you like.' : 'Taken from Zoho Mail. Pictures are left out. Change it here as you like.' };
  });
}

/** Where mail from one address went, looked up in the signed-in person's own mailbox. */
export async function checkSenderAction(form: FormData): Promise<ActionResult> {
  if (!validArgs(form)) return INVALID_REQUEST;
  return runAction(
    async (ctx) => {
      const found = await checkSender(ctx, { address: String(form.get('address') ?? '') });
      const view: MailCheckView = {
        address: found.address,
        colleague: found.colleague,
        customers: found.customers,
        otherCustomers: found.otherCustomers,
        folders: found.folders.map((f) => `${f.name}: ${folderSays(f)}`),
        nothingListed: found.folders.length > 0 && found.folders.every((f) => f.listed === 0),
        messages: found.messages.map((m) => ({ subject: m.subject || '(no subject)', at: fmtDateTime(m.at), folder: m.folder, says: `${OUTCOME[m.outcome]}${m.error ? ` Last error: ${m.error}` : ''}`, orderId: m.orderId, requestId: m.requestId })),
      };
      return { data: { check: view } };
    },
    { refresh: false },
  );
}
