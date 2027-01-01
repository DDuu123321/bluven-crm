// "The customer answered and it is not in the CRM": what the owner of a mailbox can ask about one address.
import { NotFoundError, ValidationError, can, fullName, isIgnoredSender, isManager, normalizeEmailAddress, nowOf, requireUser, staffAddresses, type Ctx } from '@bluven/core';
import { MailApiError, type MailListItem } from '../zoho/client';
import { MAX_READ_ATTEMPTS, mailApiFor, problemsOf, type MailDeps } from './accounts';
import { RESCAN_DAYS, domainOf, factsFor, foldersOf, fromTheCompany, internalAddresses, involvedWith, isMachineMail, mailReadFrom, placeMessage, refreshMailbox, supportMailOf, writerBehind, type MailFolderRef, type SyncAccount } from './sync';

/** How many of the newest messages of each folder are looked at. */
const LOOK_AT = 200;
const MAX_FOLDERS = 6;
const MAX_SHOWN = 10;

export type MailOutcome = 'on-order' | 'on-customer' | 'on-request' | 'other-customer' | 'colleague' | 'not-on-record' | 'not-yours' | 'no-customer' | 'automatic' | 'unreadable' | 'too-old' | 'next-look';

export interface SenderCheck {
  address: string;
  /** Whose address it is in the CRM, when that is why its mail is never filed. */
  colleague: string | null;
  /** The customers who have it on record, as far as the person asking works with them. */
  customers: { name: string; orderId: string | null }[];
  /** How many more customers have it on record. */
  otherCustomers: number;
  /** The folders looked in: how many messages the provider listed, how many of them the CRM could make out, and when the newest arrived. */
  folders: { name: string; listed: number; readable: number; newest: Date | null }[];
  /** Mail from the address in these folders, newest first. */
  messages: { subject: string; at: Date; folder: string; outcome: MailOutcome; orderId: string | null; requestId: string | null; error: string | null }[];
}

/**
 * Looks in the signed-in person's own mailbox for mail from one address and says for each message
 * where it is in the CRM, or why it is not there. Afterwards recent mail is looked through again,
 * so what should have been filed is filed within a few minutes.
 */
export async function checkSender(ctx: Ctx, input: { address: string }, deps: MailDeps = {}): Promise<SenderCheck> {
  const actor = requireUser(ctx);
  const { db } = ctx;
  const now = nowOf(ctx);
  const address = normalizeEmailAddress(input.address);
  if (!address) throw new ValidationError('Enter one e-mail address.', { address: 'Enter one e-mail address.' });
  const connected = await db.emailAccount.findUnique({ where: { userId: actor.id }, include: { user: { select: { id: true, name: true, email: true, roles: true } } } });
  if (!connected) throw new NotFoundError('No mailbox is connected.');
  let account: SyncAccount = connected;
  if (account.needsReconnect) throw new ValidationError('Your mailbox has to be connected again first.');

  const api = deps.apiFor ? deps.apiFor(account) : mailApiFor(db, account, deps);
  const found: { item: MailListItem; folder: MailFolderRef }[] = [];
  const folders: SenderCheck['folders'] = [];
  // What the website passed on for this address is listed under the website's.
  const passedOn = new Set((await db.emailMessage.findMany({ where: { accountId: account.id, fromAddress: address, direction: 'IN' }, select: { providerMessageId: true } })).map((m) => m.providerMessageId));
  try {
    account = await refreshMailbox(db, account, api, now);
    for (const folder of foldersOf(account).slice(0, MAX_FOLDERS)) {
      const { items, received } = await api.listMessages(account.providerAccountId, folder.id, { start: 1, limit: LOOK_AT, sent: folder.kind === 'sent' });
      folders.push({ name: folder.name, listed: received, readable: items.length, newest: items[0]?.time ?? null });
      for (const item of items) if (item.from?.address === address || passedOn.has(item.messageId)) found.push({ item, folder });
    }
  } catch (e) {
    if (e instanceof MailApiError) throw new ValidationError(`Your mailbox could not be read just now: ${e.message}`);
    throw e;
  }
  found.sort((a, b) => b.item.time.getTime() - a.item.time.getTime());
  const shown = found.slice(0, MAX_SHOWN);

  const own = new Set(account.addresses);
  const internal = await internalAddresses(db);
  const support = supportMailOf(account);
  const facts = await factsFor(db, account, shown.map((f) => f.item));
  const problems = problemsOf(account);
  const readFrom = await mailReadFrom(db, account);
  /** Whether the person asking works with this customer, and so may be told who it is. */
  const works = async (customerId: string) => isManager(actor) || (await db.customer.count({ where: { id: customerId, ...involvedWith({ id: actor.id, roles: account.user.roles }) } })) > 0;

  /** What becomes of a message from an address of the company: a colleague's stays out, and what the website passed on for a customer is theirs. */
  const fromUs = async (item: MailListItem, folder: MailFolderRef): Promise<MailOutcome | null> => {
    if (!support || !fromTheCompany(item, folder, own, internal, support)) return 'colleague';
    const headers = await api.getHeaders(account.providerAccountId, item.folderId, item.messageId).catch(() => null);
    const behind = headers && writerBehind(item, headers, own, internal, support);
    if (!behind) return 'colleague';
    return behind.writer && (await isIgnoredSender(db, behind.writer.address)) && !(await db.customerEmail.count({ where: { email: behind.writer.address } })) ? 'no-customer' : null;
  };
  /** Why a message to after-sales from somebody who is not on record was left out, if it was. */
  const leftOut = async (item: MailListItem): Promise<MailOutcome | null> => {
    if (await isIgnoredSender(db, address)) return 'no-customer';
    const headers = await api.getHeaders(account.providerAccountId, item.folderId, item.messageId).catch(() => null);
    return headers && isMachineMail(item, headers, support!.address) ? 'automatic' : null;
  };

  const messages: SenderCheck['messages'] = [];
  for (const { item, folder } of shown) {
    const known = facts.known.get(item.messageId);
    const at = { subject: item.subject, at: item.time, folder: folder.name, orderId: null as string | null, requestId: null as string | null, error: null as string | null };
    if (known) {
      const held = await db.emailMessage.findUniqueOrThrow({ where: { id: known.id }, select: { customerId: true, orderId: true, requestId: true } });
      if (held.requestId && can(actor, 'support.work')) {
        messages.push({ ...at, outcome: 'on-request', requestId: held.requestId });
        continue;
      }
      const visible = !!held.customerId && (await works(held.customerId));
      messages.push({ ...at, outcome: !visible ? 'other-customer' : held.orderId ? 'on-order' : 'on-customer', orderId: visible ? held.orderId : null });
      continue;
    }
    const problem = problems[item.messageId];
    const placed = placeMessage(item, folder, own, internal, facts, support);
    const ours = own.has(address) || internal.has(address) || (!placed && !!support && domainOf(address) === domainOf(support.address));
    const reason = ours ? await fromUs(item, folder) : placed && !placed.customerId && !placed.viaThread ? await leftOut(item) : null;
    let outcome: MailOutcome = 'next-look';
    if (reason) outcome = reason;
    else if (!ours && !placed) outcome = 'not-on-record';
    else if (!ours && !placed!.viaThread && !placed!.support && account.scope !== 'ALL' && !(await works(placed!.customerId!))) outcome = 'not-yours';
    else if (problem && problem.attempts >= MAX_READ_ATTEMPTS) outcome = 'unreadable';
    else if (item.time < readFrom || now.getTime() - item.time.getTime() > RESCAN_DAYS * 86_400_000) outcome = 'too-old';
    messages.push({ ...at, outcome, error: problem?.error ?? null });
  }

  const rows = await db.customerEmail.findMany({ where: { email: address }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { customerId: true, customer: { select: { firstName: true, lastName: true, orders: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } } } } } });
  const customers: SenderCheck['customers'] = [];
  for (const row of rows) if (await works(row.customerId)) customers.push({ name: fullName(row.customer), orderId: row.customer.orders[0]?.id ?? null });

  await db.emailAccount.update({ where: { id: account.id }, data: { scopeChangedAt: now } });
  return { address, colleague: (await staffAddresses(db, [address])).get(address) ?? null, customers, otherCustomers: rows.length - customers.length, folders, messages };
}
