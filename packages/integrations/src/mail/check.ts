// "The customer answered and it is not in the CRM": what the owner of a mailbox can ask about one address.
import { NotFoundError, ValidationError, fullName, isManager, normalizeEmailAddress, nowOf, requireUser, staffAddresses, type Ctx } from '@bluven/core';
import { MailApiError, type MailListItem } from '../zoho/client';
import { MAX_READ_ATTEMPTS, mailApiFor, problemsOf, type MailDeps } from './accounts';
import { RESCAN_DAYS, factsFor, foldersOf, internalAddresses, involvedWith, placeMessage, refreshMailbox, type MailFolderRef, type SyncAccount } from './sync';

/** How many of the newest messages of each folder are looked at. */
const LOOK_AT = 200;
const MAX_FOLDERS = 6;
const MAX_SHOWN = 10;

export type MailOutcome = 'on-order' | 'on-customer' | 'other-customer' | 'colleague' | 'not-on-record' | 'not-yours' | 'unreadable' | 'too-old' | 'next-look';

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
  messages: { subject: string; at: Date; folder: string; outcome: MailOutcome; orderId: string | null; error: string | null }[];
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
  try {
    account = await refreshMailbox(db, account, api, now);
    for (const folder of foldersOf(account).slice(0, MAX_FOLDERS)) {
      const { items, received } = await api.listMessages(account.providerAccountId, folder.id, { start: 1, limit: LOOK_AT, sent: folder.kind === 'sent' });
      folders.push({ name: folder.name, listed: received, readable: items.length, newest: items[0]?.time ?? null });
      for (const item of items) if (item.from?.address === address) found.push({ item, folder });
    }
  } catch (e) {
    if (e instanceof MailApiError) throw new ValidationError(`Your mailbox could not be read just now: ${e.message}`);
    throw e;
  }
  found.sort((a, b) => b.item.time.getTime() - a.item.time.getTime());
  const shown = found.slice(0, MAX_SHOWN);

  const own = new Set(account.addresses);
  const internal = await internalAddresses(db);
  const facts = await factsFor(db, account, shown.map((f) => f.item));
  const problems = problemsOf(account);
  /** Whether the person asking works with this customer, and so may be told who it is. */
  const works = async (customerId: string) => isManager(actor) || (await db.customer.count({ where: { id: customerId, ...involvedWith({ id: actor.id, roles: account.user.roles }) } })) > 0;

  const messages: SenderCheck['messages'] = [];
  for (const { item, folder } of shown) {
    const known = facts.known.get(item.messageId);
    const at = { subject: item.subject, at: item.time, folder: folder.name, orderId: null as string | null, error: null as string | null };
    if (known) {
      const held = await db.emailMessage.findUniqueOrThrow({ where: { id: known.id }, select: { customerId: true, orderId: true } });
      const visible = await works(held.customerId);
      messages.push({ ...at, outcome: !visible ? 'other-customer' : held.orderId ? 'on-order' : 'on-customer', orderId: visible ? held.orderId : null });
      continue;
    }
    const problem = problems[item.messageId];
    const placed = placeMessage(item, folder, own, internal, facts);
    let outcome: MailOutcome = 'next-look';
    if (own.has(address) || internal.has(address)) outcome = 'colleague';
    else if (!placed) outcome = 'not-on-record';
    else if (!placed.viaThread && account.scope !== 'ALL' && !(await works(placed.customerId))) outcome = 'not-yours';
    else if (problem && problem.attempts >= MAX_READ_ATTEMPTS) outcome = 'unreadable';
    else if (item.time < account.syncFrom || now.getTime() - item.time.getTime() > RESCAN_DAYS * 86_400_000) outcome = 'too-old';
    messages.push({ ...at, outcome, error: problem?.error ?? null });
  }

  const rows = await db.customerEmail.findMany({ where: { email: address }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { customerId: true, customer: { select: { firstName: true, lastName: true, orders: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } } } } } });
  const customers: SenderCheck['customers'] = [];
  for (const row of rows) if (await works(row.customerId)) customers.push({ name: fullName(row.customer), orderId: row.customer.orders[0]?.id ?? null });

  await db.emailAccount.update({ where: { id: account.id }, data: { scopeChangedAt: now } });
  return { address, colleague: (await staffAddresses(db, [address])).get(address) ?? null, customers, otherCustomers: rows.length - customers.length, folders, messages };
}
