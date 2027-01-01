// Reading connected mailboxes: what is exchanged with known customers goes onto their timeline, and
// what anybody sends to after-sales, or writes to it on the website, opens a request. A new enquiry
// that the website's chat hands over becomes a lead. Everything else is left where it is and never
// stored.
import { Prisma, type Db, type EmailAccount, type EmailDirection, type Tx } from '@bluven/db';
import {
  ICON_SIDE,
  SOURCE_KEY,
  addActivity,
  announceRequestMail,
  baseSubject,
  can,
  cleanFileName,
  dataClearedAt,
  detectContentType,
  emailSnippet,
  fullName,
  getConfig,
  getStorage,
  htmlToText,
  imageSize,
  inTx,
  isActiveOrder,
  isIgnoredSender,
  isManager,
  isOrderStaff,
  lockOrder,
  managerIds,
  newId,
  normalizeEmailAddress,
  notifyUsers,
  nowOf,
  offSalesSide,
  orderHref,
  parseMessageIds,
  pickOrder,
  pictureWorth,
  requestForMail,
  safeExtension,
  stripQuotedReply,
  syncOrderStage,
  systemCtx,
  userCtx,
  userIdsWithRoles,
  withExtension,
  withJobLock,
  type Ctx,
  type Mailbox,
  type PictureFacts,
  type Role,
  type TempFile,
} from '@bluven/core';
import { takeChatEnquiry } from '../bluven/chat';
import { MailApiError, type MailApi, type MailAttachmentInfo, type MailFolder, type MailListItem } from '../zoho/client';
import { FIRST_SYNC_DAYS, MAX_READ_ATTEMPTS, problemsOf, removeOrphanedMailboxes, supportAddressOf, type MailDeps, type ProblemMessage } from './accounts';
import { lacksPicture, matchPictures, namedInText, picturesOf, textOfLetter, type PictureFile, type PictureInLetter } from './pictures';
import { answerTo, isChatEnquiry, readWebsiteMail, websiteMailKind, type WebsiteMail } from './website';

export interface MailFolderRef {
  id: string;
  name: string;
  /** "filed": a folder of the owner's own that their rules move incoming mail into. */
  kind: 'inbox' | 'sent' | 'filed';
}

/** What one look at a folder asks for when it is up to date, and when it has a stretch to catch up on. */
const STEADY_PAGE = 50;
const CATCHUP_PAGE = 200;
/** A look that has not reached its starting point after this many messages stops there. */
const MAX_MESSAGES_PER_PASS = 5000;
/** A message can show up in a folder a little after the time it carries. */
const OVERLAP_MS = 5 * 60_000;
const FOLDERS_TTL_MS = 60 * 60_000;
const MAX_FILED_FOLDERS = 20;
/** After a customer address or a customer of the owner's appears, recent mail is looked through again, per folder at most this often. */
const RESCAN_EVERY_MS = 5 * 60_000;
export const RESCAN_DAYS = 14;
/** How far back a reply's subject is looked for among the messages held, before its headers are asked for. */
const ANSWER_WINDOW_DAYS = 180;
const MAX_ATTACHMENTS = 25;
const MAX_TEXT = 200_000;
const MAX_HTML = 1_000_000;
/** The most requests one mailbox gets in one round, so a mailbox with a backlog cannot keep the others waiting. */
const MAX_CALLS_PER_MAILBOX = 30;
/** What storing one message costs at least: its headers, its content, its list of attachments. */
const CALLS_PER_MESSAGE = 3;
/** One sender cannot fill the disk: beyond this much in a day, attachments are left in the mailbox. */
const MAX_STORED_PER_CUSTOMER_PER_DAY = 250 * 1024 * 1024;
/** An attachment that could not be fetched is tried again this long after the message arrived. The pictures of a letter that could not be listed wait as long between two tries. */
const FETCH_RETRY_AFTER_MS = [5 * 60_000, 30 * 60_000, 3 * 3_600_000];
/** After this many tries the pictures of a letter are left in the mailbox. A letter says so with this number, also when the mailbox does not have them. */
export const PICTURES_GIVEN_UP = FETCH_RETRY_AFTER_MS.length + 1;
/** No new mailbox is started once a round has taken this long; the rest are first in the next round. */
const ROUND_BUDGET_MS = 8 * 60_000;
/** A message that keeps failing in a way that could be the service's doing is given up on after this long. */
const SUSPECT_GIVE_UP_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;

export function classifyFolders(listed: MailFolder[]): MailFolderRef[] {
  const out: MailFolderRef[] = [];
  let filed = 0;
  for (const f of listed) {
    const type = f.type.toLowerCase();
    if (type === 'sent') out.push({ id: f.id, name: f.name, kind: 'sent' });
    else if (type === 'inbox') {
      // Zoho gives folders the user created the type "Inbox" as well; the real one is at /Inbox.
      const real = f.path.toLowerCase() === '/inbox' || (!f.path && f.name.toLowerCase() === 'inbox');
      if (real) out.push({ id: f.id, name: f.name, kind: 'inbox' });
      else if (filed++ < MAX_FILED_FOLDERS) out.push({ id: f.id, name: f.name, kind: 'filed' });
    }
  }
  return out;
}

export const foldersOf = (account: EmailAccount): MailFolderRef[] =>
  (Array.isArray(account.folders) ? (account.folders as unknown[]) : []).filter((f): f is MailFolderRef => typeof f === 'object' && f !== null && typeof (f as MailFolderRef).id === 'string') as MailFolderRef[];

/** How far one folder has been read. */
interface FolderProgress {
  /** The time of the newest message dealt with, when the last look reached its starting point. */
  at?: string;
  /** The state of the customer records (see relationWatermark) that recent mail was last looked through for. */
  matched?: string;
  rescannedAt?: string;
}

interface Progress {
  folders: Record<string, FolderProgress>;
  /** Which of the owner's own folders is read next: one a round, in turn. */
  filedTurn: number;
}

function progressOf(account: EmailAccount): Progress {
  const raw = typeof account.cursors === 'object' && account.cursors !== null && !Array.isArray(account.cursors) ? (account.cursors as Record<string, unknown>) : {};
  const folders: Record<string, FolderProgress> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith('__')) continue;
    // Until November 2026 a folder's entry was the time alone.
    if (typeof value === 'string') folders[key] = { at: value };
    else if (typeof value === 'object' && value !== null) folders[key] = value as FolderProgress;
  }
  return { folders, filedTurn: typeof raw.__filedTurn === 'number' ? raw.__filedTurn : 0 };
}

const stored = (p: Progress): Prisma.InputJsonValue => ({ ...p.folders, __filedTurn: p.filedTurn }) as unknown as Prisma.InputJsonValue;

interface StagedAttachment extends PictureFile {
  size: number;
  mimeType: string;
  temp: TempFile | null;
  skippedReason: string | null;
  /** Kept when fetching failed in a way that may pass, so it can be tried again. */
  providerAttachmentId: string | null;
}

/** What became of the files of a letter. */
interface Staged {
  files: StagedAttachment[];
  /** Pictures in the text that are not worth keeping: icons, and a logo that came before. */
  left: PictureFile[];
  /** The text has a picture that the mailbox does not list. */
  missing: boolean;
}

/** Who a letter is from, as far as it is known. */
interface Sender {
  customerId: string | null;
  address: string;
}

export interface MailSyncResult {
  stored: number;
  /** Messages that were looked at and are not with a customer of this mailbox's owner, or were stored before. */
  passedOver: number;
  attachments: number;
  /** Enquiries from the website's chat that became leads, or joined one. */
  leads: number;
}

export type SyncAccount = EmailAccount & { user: { id: string; name: string; email: string; roles: string[] } };

/** Addresses that are the company's own: staff accounts, connected mailboxes, after-sales, and the one the CRM sends its notices from. */
export async function internalAddresses(db: Db): Promise<Set<string>> {
  const [users, mailboxes] = await Promise.all([db.user.findMany({ select: { email: true } }), db.emailAccount.findMany({ select: { addresses: true, supportAddress: true } })]);
  const others = [...mailboxes.map((m) => m.supportAddress), normalizeEmailAddress(getConfig().mailFrom)].filter((a): a is string => !!a);
  return new Set([...users.map((u) => u.email.toLowerCase()), ...mailboxes.flatMap((m) => m.addresses), ...others]);
}

/** Whether the mailbox belongs to somebody in operations. */
const inOperations = (user: { id: string; roles: string[] }): boolean => can({ id: user.id, roles: user.roles as Role[] }, 'ops.handoffs');

/**
 * Whether mail in this mailbox is operations' correspondence with the customer, which the
 * salesperson does not read: the owner is in operations and is not selling the order it is on, or
 * in after-sales and the order has been with operations. Mail on no order goes by whether the
 * owner sells at all.
 */
function onOpsSide(user: { id: string; roles: string[] }, order: { ownerId: string | null; firstPushedAt: Date | null } | null): boolean {
  const who = { id: user.id, roles: user.roles as Role[] };
  if (!inOperations(user) && !who.roles.includes('SUPPORT')) return false;
  if (!order) return !isManager(who) && !who.roles.includes('SALES');
  return !isOrderStaff(who, order) && (inOperations(user) || !!order.firstPushedAt);
}

/** What a mailbox is to after-sales: the address customers write to, and whether everything that arrives here counts as sent to it. */
export interface SupportMail {
  address: string;
  all: boolean;
}

export function supportMailOf(account: SyncAccount): SupportMail | null {
  const address = supportAddressOf(account);
  return address ? { address, all: address === account.address } : null;
}

export const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1);

/** Whether a message's headers say that no person wrote it: an out-of-office notice, a report, a mailing to many. */
export function isAutomatic(headers: Record<string, string[]>): boolean {
  const first = (name: string) => headers[name]?.[0]?.trim().toLowerCase() ?? '';
  const submitted = first('auto-submitted');
  return (!!submitted && submitted !== 'no') || /^(bulk|junk|auto_reply)/.test(first('precedence')) || !!first('x-autoreply') || !!first('x-autorespond');
}

/** A report that something we sent did not arrive. A machine writes it, and somebody has to see to it all the same. */
const isFailureReport = (item: MailListItem, headers: Record<string, string[]>): boolean => /^(mailer-daemon|postmaster)@/.test(item.from?.address ?? '') || /report-type="?delivery-status/i.test(headers['content-type']?.[0] ?? '');

const NO_REPLY = /(^|[._+-])(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([._+-]|@)/;

/**
 * Whether what a stranger sent to after-sales is a newsletter, a notice or another machine's mail,
 * which nobody has to see to. A group puts list headers of its own on what it passes on to its
 * members: those that name the company's domain say nothing about who wrote.
 */
export function isMachineMail(item: MailListItem, headers: Record<string, string[]>, supportAddress: string): boolean {
  const lists = [...(headers['list-id'] ?? []), ...(headers['list-unsubscribe'] ?? [])];
  const foreign = lists.filter((value) => !value.toLowerCase().includes(domainOf(supportAddress)));
  const passedOn = lists.length > 0 && foreign.length === 0;
  return NO_REPLY.test(item.from?.address ?? '') || isAutomatic(headers) || foreign.length > 0 || (!passedOn && /^list/i.test(headers['precedence']?.[0]?.trim() ?? ''));
}

/**
 * The customers a mailbox's owner works with or worked with: they own or owned one of the
 * customer's orders, or wrote to the customer from the CRM. Operations works the accepted
 * orders as a team, so for somebody in operations these are the customers whose order
 * operations has accepted. Only mail with these customers is kept from the owner's mailbox,
 * unless the owner chose to share all of it. Without this rule anyone able to put an address on
 * a customer's record could have a colleague's mail with that address filed where they can read
 * it. Once operations has an order, sales no longer changes the customer's addresses.
 */
export const involvedWith = (user: { id: string; roles: string[] }): Prisma.CustomerWhereInput => ({
  OR: [
    { orders: { some: { ownerId: user.id } } },
    { activities: { some: { type: 'ASSIGNMENT', payload: { path: ['to'], equals: user.id } } } },
    { emailMessages: { some: { sentById: user.id } } },
    ...(inOperations(user) ? [{ orders: { some: { handedOverAt: { not: null } } } }] : []),
  ],
});

/**
 * Changes whenever recent mail in this mailbox may newly belong to someone: an address was added
 * to a customer the mailbox is read for, the owner was given an order, operations accepted one
 * (for a mailbox in operations), the owner changed how much of the mailbox is kept, or another
 * look was asked for (see refreshMailbox and checkSender). Folders remember the value they were
 * last looked through for.
 */
async function relationWatermark(db: Db, account: SyncAccount): Promise<string> {
  let newest = account.scopeChangedAt?.getTime() ?? 0;
  if (account.scope === 'ALL') {
    const address = await db.customerEmail.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    newest = Math.max(newest, address?.createdAt.getTime() ?? 0);
  } else {
    // From the owner's orders outwards, which is a short way in however many customers there are.
    const [row] = await db.$queryRaw<{ address: Date | null; assigned: Date | null }[]>(
      Prisma.sql`SELECT max(e."createdAt") AS "address", max(o."assignedAt") AS "assigned" FROM "Order" o LEFT JOIN "CustomerEmail" e ON e."customerId" = o."customerId" WHERE o."ownerId" = ${account.userId}`,
    );
    newest = Math.max(newest, row?.address?.getTime() ?? 0, row?.assigned?.getTime() ?? 0);
    if (inOperations(account.user)) {
      const [accepted] = await db.$queryRaw<{ address: Date | null; accepted: Date | null }[]>(
        Prisma.sql`SELECT max(e."createdAt") AS "address", max(o."handedOverAt") AS "accepted" FROM "Order" o LEFT JOIN "CustomerEmail" e ON e."customerId" = o."customerId" WHERE o."handedOverAt" IS NOT NULL`,
      );
      newest = Math.max(newest, accepted?.address?.getTime() ?? 0, accepted?.accepted?.getTime() ?? 0);
    }
  }
  return newest ? new Date(newest).toISOString() : '';
}

/** PostgreSQL does not take a NUL character in text, and one in a subject would stop the message from ever being stored. */
const clean = (text: string): string => text.replaceAll('\u0000', '');

/** Where a message's files are kept. Those of a request stay where they were put when it is matched to a customer. */
const attachmentKey = (m: { id: string; customerId: string | null }, attachmentId: string, fileName: string): string => `mail/${m.customerId ?? 'unmatched'}/${m.id}/${attachmentId}${safeExtension(fileName)}`;

/** The messages that came from one sender. Somebody who is on no record is told by their address. */
const receivedFrom = (sender: Sender): Prisma.EmailMessageWhereInput => ({ direction: 'IN', ...(sender.customerId ? { customerId: sender.customerId } : { customerId: null, fromAddress: sender.address }) });

/**
 * What a picture from the text of a letter is worth. One in the conversation they quote came with
 * an earlier letter, or is ours, unless the customer answers between our lines: there only a
 * photograph counts, and only when they have not sent it before.
 */
function worthOf(picture: PictureFacts, quoted: boolean): ReturnType<typeof pictureWorth> {
  const worth = pictureWorth(picture);
  return !quoted ? worth : worth === 'keep' ? 'once' : 'leave';
}

/** What the text calls a file by, as it is recorded: nothing for one that turns out not to be a picture. Some programs put a PDF into the text. */
const pictureId = (contentId: string | null, mimeType: string): string | null => (mimeType.startsWith('image/') ? contentId : null);

/** Whether a picture that has been fetched is kept. `others` are the files of the same letter. */
async function worthKeeping(ctx: Ctx, sender: Sender, picture: { temp: TempFile; mimeType: string; shownSide: number | null; quoted: boolean }, others: readonly StagedAttachment[] = []): Promise<boolean> {
  const { temp, mimeType, shownSide, quoted } = picture;
  if (!mimeType.startsWith('image/')) return true;
  if (others.some((o) => o.temp?.sha256 === temp.sha256)) return false;
  const size = await imageSize(temp.tempPath, mimeType);
  const worth = worthOf({ bytes: temp.sizeBytes, width: size?.width ?? null, height: size?.height ?? null, shownSide }, quoted);
  if (worth !== 'once') return worth === 'keep';
  return !(await ctx.db.emailAttachment.findFirst({ where: { sha256: temp.sha256, message: receivedFrom(sender) }, select: { id: true } }));
}

/** Fetches the files of a letter: what is attached, and the pictures in the text that are worth keeping. */
async function stageAttachments(ctx: Ctx, api: MailApi, account: EmailAccount, item: Pick<MailListItem, 'folderId' | 'messageId'>, sender: Sender, listed: MailAttachmentInfo[], pictures: PictureInLetter[], opts: { picturesOnly?: boolean } = {}): Promise<Staged> {
  const files: StagedAttachment[] = [];
  const left: PictureFile[] = [];
  const match = matchPictures(pictures, listed);
  // What is attached first, then the sender's own pictures, then those in what they quote.
  const wanted = listed
    .filter((info) => info.contentId !== null || !opts.picturesOnly)
    .map((info) => ({ info, places: pictures.filter((_, at) => match[at] === info) }))
    .map(({ info, places }) => ({ info, places, quoted: info.contentId !== null && places.length > 0 && !places.some((p) => p.own) }))
    .sort((a, b) => Number(a.quoted) - Number(b.quoted));
  const max = getConfig().maxUploadBytes;
  // People who are not on record share one allowance: an address costs nothing to make up.
  const today = wanted.length ? await ctx.db.emailAttachment.aggregate({ _sum: { sizeBytes: true }, where: { storageKey: { not: null }, createdAt: { gte: new Date(nowOf(ctx).getTime() - DAY_MS) }, message: { customerId: sender.customerId, direction: 'IN' } } }) : null;
  let room = MAX_STORED_PER_CUSTOMER_PER_DAY - (today?._sum.sizeBytes ?? 0);
  let looked = 0;
  let missing = lacksPicture(pictures, match);
  for (const { info, places, quoted } of wanted) {
    const inText = info.contentId !== null;
    const name = cleanFileName(clean(info.name));
    const contentId = inText ? clean(info.contentId!) : places.some((p) => p.own) ? '' : null;
    const shownSide = places.length && places.every((p) => p.shownSide !== null) ? Math.max(...places.map((p) => p.shownSide!)) : null;
    // In what they quote, the size that the mailbox lists tells an icon and a photograph that came
    // before. What the sender put in themselves is fetched and looked at, whatever size is listed,
    // unless the text shows it as an icon too.
    const toldBySize = inText && info.size > 0 && (quoted || (shownSide !== null && shownSide < ICON_SIDE));
    if (toldBySize && (worthOf({ bytes: info.size, width: null, height: null, shownSide }, quoted) === 'leave' || (quoted && (await ctx.db.emailAttachment.findFirst({ where: { sizeBytes: info.size, storageKey: { not: null }, message: receivedFrom(sender) }, select: { id: true } }))))) {
      left.push({ name, contentId });
      continue;
    }
    if (looked++ >= MAX_ATTACHMENTS) break;
    const skip = (skippedReason: string, again = false) => files.push({ name, size: info.size, mimeType: 'application/octet-stream', temp: null, skippedReason, providerAttachmentId: again ? info.attachmentId : null, contentId });
    if (info.size > max) {
      skip(`Larger than the ${Math.round(max / 1024 / 1024)} MB limit; open it in the mailbox.`);
      continue;
    }
    if (info.size > room) {
      const mb = Math.round(MAX_STORED_PER_CUSTOMER_PER_DAY / 1024 / 1024);
      skip(sender.customerId ? `This customer has sent more than ${mb} MB of attachments within a day; open it in the mailbox.` : `People who are not on record have sent more than ${mb} MB of attachments within a day; open it in the mailbox.`);
      continue;
    }
    try {
      const temp = await getStorage().writeTemp(await api.downloadAttachment(account.providerAccountId, item.folderId, item.messageId, info), max);
      const mimeType = detectContentType(name, temp.head);
      if (inText && !(await worthKeeping(ctx, sender, { temp, mimeType, shownSide, quoted }, files))) {
        await getStorage().discard(temp.tempPath);
        left.push({ name, contentId });
        continue;
      }
      room -= temp.sizeBytes;
      files.push({ name: contentId === null ? name : withExtension(name, mimeType), size: temp.sizeBytes, mimeType, temp, skippedReason: null, providerAttachmentId: null, contentId: pictureId(contentId, mimeType) });
    } catch (e) {
      // An attachment that will not download must not cost us the message itself.
      if (aboutTheService(e)) throw e;
      if (!info.attachmentId && e instanceof MailApiError && !e.retryable) {
        // Neither listed nor handed out: nothing is known of it but that the text has it.
        missing = true;
        continue;
      }
      skip('Could not be fetched from the mailbox yet. The CRM will try again; until then, open it in the mailbox.', true);
    }
  }
  return { files, left, missing };
}

/**
 * The files of a letter, with the pictures in its text when those are given: what the mailbox
 * lists, and the sender's own pictures that only the text names. When the mailbox cannot list them
 * just now, the letter does not wait for it: `later` says that its pictures are still to be fetched.
 */
async function filesOf(api: MailApi, account: EmailAccount, item: Pick<MailListItem, 'folderId' | 'messageId' | 'hasAttachment'>, pictures: PictureInLetter[] | null): Promise<{ listed: MailAttachmentInfo[]; later: boolean }> {
  const list = (opts?: { pictures: boolean }) => api.listAttachments(account.providerAccountId, item.folderId, item.messageId, opts);
  if (!pictures) return { listed: item.hasAttachment ? await list() : [], later: false };
  let listed: MailAttachmentInfo[];
  try {
    listed = await list({ pictures: true });
  } catch (e) {
    if (!(e instanceof MailApiError) || aboutTheService(e)) throw e;
    listed = item.hasAttachment ? await list() : [];
    if (e.retryable) return { listed, later: true };
  }
  return { listed: [...listed, ...namedInText(pictures, listed).map((p) => ({ attachmentId: '', size: 0, ...p }))], later: false };
}

/** Puts the files of a letter where they are kept, and records them. `committed` takes what has to go again when the rest fails. */
async function recordFiles(tx: Tx, ctx: Ctx, letter: { id: string; customerId: string | null }, files: readonly StagedAttachment[], committed: string[]): Promise<void> {
  for (const f of files) {
    const id = newId('ema');
    let storageKey: string | null = null;
    if (f.temp) {
      storageKey = attachmentKey(letter, id, f.name);
      await getStorage().commit(f.temp.tempPath, storageKey);
      committed.push(storageKey);
    }
    await tx.emailAttachment.create({
      data: { id, messageId: letter.id, fileName: f.name, mimeType: f.mimeType, sizeBytes: f.size, storageKey, sha256: f.temp?.sha256 ?? null, contentId: f.contentId, skippedReason: f.skippedReason, providerAttachmentId: f.providerAttachmentId, createdAt: nowOf(ctx) },
    });
  }
}

async function discard(staged: StagedAttachment[], committed: string[] = []): Promise<void> {
  for (const s of staged) if (s.temp) await getStorage().discard(s.temp.tempPath).catch(() => undefined);
  for (const key of committed) await getStorage().remove(key).catch(() => undefined);
}

interface OnRecord {
  customerId: string;
  unconfirmed: boolean;
}

/** What the customer records say about the addresses on one page of messages. */
export interface PageFacts {
  /** By provider message id: the message is stored already. */
  known: Map<string, { id: string; providerThreadId: string | null; messageIdHeader: string | null; sentById: string | null; requestId: string | null; viaWebsite: boolean }>;
  /** By address: the customers who have it on record, the one who has had it longest first. */
  byAddress: Map<string, OnRecord[]>;
  /** By the provider's conversation id: the newest stored message of that conversation in this mailbox. */
  threads: Map<string, HeldMessage>;
}

/**
 * Messages whose headers were asked for and named nothing held here, so that one sitting near the
 * point a folder was read to is not asked again every round. Kept for the life of the process.
 */
const headersChecked = new Set<string>();
function rememberChecked(key: string): void {
  if (headersChecked.size >= 20_000) headersChecked.clear();
  headersChecked.add(key);
}

/** A message held in this mailbox that another one belongs with. Without a customer it is in a request that nobody has matched to one yet. */
interface HeldMessage {
  customerId: string | null;
  orderId: string | null;
  requestId: string | null;
}

/**
 * The customers who have an address on record. The same address on two records goes to the one that
 * had it first, as it does for leads, unless the message belongs to a conversation with one of the
 * others.
 */
async function recordsOf(db: Db, addresses: string[]): Promise<Map<string, OnRecord[]>> {
  const out = new Map<string, OnRecord[]>();
  if (addresses.length === 0) return out;
  for (const row of await db.customerEmail.findMany({ where: { email: { in: addresses } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { email: true, customerId: true, unconfirmed: true } })) {
    out.set(row.email, [...(out.get(row.email) ?? []), { customerId: row.customerId, unconfirmed: row.unconfirmed }]);
  }
  return out;
}

export async function factsFor(db: Db, account: SyncAccount, items: MailListItem[]): Promise<PageFacts> {
  const facts: PageFacts = { known: new Map(), byAddress: new Map(), threads: new Map() };
  if (items.length === 0) return facts;
  for (const row of await db.emailMessage.findMany({ where: { accountId: account.id, providerMessageId: { in: items.map((i) => i.messageId) } }, select: { id: true, providerMessageId: true, providerThreadId: true, messageIdHeader: true, sentById: true, requestId: true, viaWebsite: true } })) {
    facts.known.set(row.providerMessageId!, row);
  }
  // In an after-sales mailbox a message that is stored already can still turn out to belong to a request.
  const support = !!supportMailOf(account);
  const fresh = items.filter((i) => !facts.known.has(i.messageId) || (support && !facts.known.get(i.messageId)!.requestId));
  facts.byAddress = await recordsOf(db, [...new Set(fresh.flatMap((i) => [...(i.from ? [i.from.address] : []), ...i.to.map((m) => m.address), ...i.cc.map((m) => m.address)]))]);
  const threadIds = [...new Set(fresh.map((i) => i.threadId).filter((t): t is string => !!t))];
  if (threadIds.length) {
    // Zoho gives a conversation the id of its first message, and gives it only once there is a
    // second one: the first is found by its own id.
    const rows = await db.emailMessage.findMany({
      where: { accountId: account.id, OR: [{ providerThreadId: { in: threadIds } }, { providerMessageId: { in: threadIds } }] },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      select: { customerId: true, orderId: true, requestId: true, providerThreadId: true, providerMessageId: true },
    });
    for (const row of rows) {
      for (const key of new Set([row.providerThreadId, row.providerMessageId])) {
        if (!key || !threadIds.includes(key)) continue;
        // A conversation is a request's when any message of it is.
        const before = facts.threads.get(key);
        facts.threads.set(key, { customerId: row.customerId, orderId: row.orderId, requestId: row.requestId ?? (before?.customerId === row.customerId ? before.requestId : null) });
      }
    }
  }
  return facts;
}

interface Placement {
  /** Null for somebody who is not on record: only what they send to after-sales is taken in. */
  customerId: string | null;
  direction: EmailDirection;
  /** A sender whose address is not, or not confirmed to be, the customer's. */
  unknownSender: string | null;
  threadOrderId: string | null;
  /** Placed only because its conversation is followed: the addresses alone would not have matched. */
  viaThread: boolean;
  /** Mail to or from after-sales, by its addresses or because its conversation is a request's. */
  support: boolean;
  /** The request its conversation belongs to. */
  requestId: string | null;
}

/**
 * "Sent" is what the provider put in the sent folder, or what the owner moved from there into a
 * folder of their own. A message in the inbox that claims to be from the owner is not proof of
 * anything: anybody can write that name into a message.
 */
function directionOf(item: MailListItem, folder: MailFolderRef, own: Set<string>): EmailDirection {
  const fromOwn = !!item.from && own.has(item.from.address);
  return folder.kind === 'sent' || (folder.kind === 'filed' && fromOwn) ? 'OUT' : 'IN';
}

/** Received mail from a colleague, or a copy of one's own message: never a customer's. */
function betweenColleagues(item: MailListItem, folder: MailFolderRef, own: Set<string>, internal: Set<string>): boolean {
  return directionOf(item, folder, own) === 'IN' && (!item.from || own.has(item.from.address) || internal.has(item.from.address));
}

/** Whether a message was sent to after-sales, or by it. */
const addressedToSupport = (item: MailListItem, direction: EmailDirection, support: SupportMail): boolean =>
  support.all || (direction === 'OUT' ? item.from?.address === support.address : [...item.to, ...item.cc].some((m) => m.address === support.address));

/**
 * Whose mail this is, going by what the list shows. Null for mail that is neither with a customer
 * nor sent to after-sales. `answered` is the message held in this mailbox that the message's own
 * headers say it answers, for when the provider has not put the two in one conversation.
 */
export function placeMessage(
  item: MailListItem,
  folder: MailFolderRef,
  own: Set<string>,
  internal: Set<string>,
  facts: Pick<PageFacts, 'byAddress' | 'threads'> & { answered?: HeldMessage | null },
  support: SupportMail | null = null,
): Placement | null {
  const direction = directionOf(item, folder, own);
  if (betweenColleagues(item, folder, own, internal)) return null;
  const earlier = (item.threadId ? facts.threads.get(item.threadId) : undefined) ?? facts.answered ?? undefined;
  // An address several customers have is, in a conversation we follow, the one's it is with.
  const recordOf = (address: string): OnRecord | undefined => {
    const having = facts.byAddress.get(address);
    return having?.find((c) => c.customerId === earlier?.customerId) ?? having?.[0];
  };
  const outside = (list: { address: string }[]) => list.filter((m) => !own.has(m.address) && !internal.has(m.address));
  const onRecord = (list: { address: string }[]) => outside(list).map((m) => recordOf(m.address)).find((hit) => !!hit);

  let customerId: string | null = null;
  let unknownSender: string | null = null;
  if (direction === 'OUT') {
    customerId = onRecord([...item.to, ...item.cc])?.customerId ?? null;
  } else {
    const sender = recordOf(item.from!.address);
    if (sender) {
      customerId = sender.customerId;
      if (sender.unconfirmed) unknownSender = item.from!.address;
    } else {
      // Someone we do not know wrote and addressed a customer as well: it concerns that customer, but it is not from them.
      const named = onRecord([...item.to, ...item.cc]);
      if (named) {
        customerId = named.customerId;
        unknownSender = item.from!.address;
      }
    }
  }
  let viaThread = false;
  if (earlier && !customerId) {
    // A reply in a conversation we follow, from or to an address that is not on the customer's record.
    customerId = earlier.customerId;
    viaThread = true;
    if (direction === 'IN') unknownSender = item.from!.address;
  }
  // A request that nobody has matched to a customer yet keeps its conversation, whoever is found to be writing.
  const requestId = earlier && (!earlier.customerId || earlier.customerId === customerId) ? earlier.requestId : null;
  const toSupport = !!requestId || (!!support && addressedToSupport(item, direction, support));
  if (!customerId && !viaThread) {
    // Somebody who is not on record. The company's own domain is a colleague without an account, or one of its systems.
    if (direction === 'OUT' || !toSupport || domainOf(item.from!.address) === domainOf(support!.address)) return null;
    unknownSender = item.from!.address;
  }
  return { customerId, direction, unknownSender, threadOrderId: earlier && earlier.customerId === customerId ? earlier.orderId : null, viaThread, support: toSupport, requestId };
}

/** Whether an address is the company's: a colleague's, a mailbox's, the CRM's own, or any other of the domain of `one`, which is. */
const isOurs = (address: string, own: Set<string>, internal: Set<string>, one: string): boolean => own.has(address) || internal.has(address) || domainOf(address) === domainOf(one);

/** Received mail to after-sales that comes from an address of the company itself. */
export const fromTheCompany = (item: MailListItem, folder: MailFolderRef, own: Set<string>, internal: Set<string>, support: SupportMail): boolean =>
  folder.kind !== 'sent' && !!item.from && isOurs(item.from.address, own, internal, support.address) && addressedToSupport(item, 'IN', support);

/**
 * Who is behind such a message. Mostly nobody else: it is a colleague's, or a notice of one of the
 * company's systems. But the website writes for the customers who use its form or its chat, and a
 * group may put its own address in the place of the sender's; such a message says whom to answer.
 * `writer` is null for somebody who left the website's chat a telephone number only.
 */
export function writerBehind(item: MailListItem, headers: Record<string, string[]>, own: Set<string>, internal: Set<string>, support: SupportMail): { website: boolean; writer: Mailbox | null } | null {
  const kind = websiteMailKind(item.subject);
  if (kind === 'lead' || (kind === 'other' && ![...item.to, ...item.cc].some((m) => m.address === support.address))) return null;
  const writer = answerTo(headers, (address) => isOurs(address, own, internal, support.address));
  if (kind) return { website: true, writer };
  // "Jane Smith via Support" is how a group names the sender whose place it takes.
  return writer && { website: false, writer: { address: writer.address, name: writer.name || (/^['"]?(.*?\S)['"]?\s+via\s/i.exec(item.from!.name)?.[1] ?? '') } };
}

/** The website's message as the customer's own, with the original it was read from. */
type FromWebsite = WebsiteMail & { html: string };

/** Whose it is, going by the address they gave there. Every message sent from the website stands for itself, whatever the provider files it with. */
function placeFromWebsite(address: string, facts: Pick<PageFacts, 'byAddress'>): Placement {
  const theirs = facts.byAddress.get(address)?.[0];
  return { customerId: theirs?.customerId ?? null, direction: 'IN', unknownSender: theirs && !theirs.unconfirmed ? null : address || null, threadOrderId: null, viaThread: false, support: true, requestId: null };
}

/** What after-sales is told about at once. Older mail that is read in later goes to the list without a notice. */
const isRecent = (ctx: Ctx, at: Date): boolean => nowOf(ctx).getTime() - at.getTime() < 2 * DAY_MS;

/**
 * Puts a message that is stored already into a request: it reached a colleague's mailbox first, or
 * it was read before this mailbox took in after-sales mail. It stays on the order it is on. What
 * we sent only goes into the request its conversation has already.
 */
async function fileUnderRequest(ctx: Ctx, emailId: string, placed: Placement, automatic: boolean): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const m = await tx.emailMessage.findUniqueOrThrow({ where: { id: emailId }, select: { customerId: true, orderId: true, requestId: true, direction: true, fromName: true, fromAddress: true, subject: true, bodyText: true, sentAt: true, unknownSender: true, activityId: true } });
    if (m.requestId || m.direction !== placed.direction) return;
    const theirs = placed.requestId ? await tx.serviceRequest.count({ where: { id: placed.requestId, customerId: m.customerId } }) : 0;
    const found = await requestForMail(tx, ctx, { direction: m.direction, at: m.sentAt, customerId: m.customerId, orderId: m.orderId, requestId: theirs ? placed.requestId : null, name: m.fromName, address: m.fromAddress, subject: m.subject, automatic });
    if (!found) return;
    await tx.emailMessage.update({ where: { id: emailId }, data: { requestId: found.request.id } });
    if (m.activityId) await tx.activity.updateMany({ where: { id: m.activityId }, data: { requestId: found.request.id } });
    if (m.direction !== 'IN' || automatic || !isRecent(ctx, m.sentAt)) return;
    const who = m.unknownSender && m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromName || m.fromAddress;
    await announceRequestMail(tx, systemCtx(ctx.db, who, ctx.now), found.request, { isNew: found.isNew, who, subject: m.subject || '(no subject)', snippet: emailSnippet(stripQuotedReply(m.bodyText), 200) });
  });
}

/** Stores one message that belongs to a customer or to a request. Returns whether it was new. */
async function storeMessage(ctx: Ctx, api: MailApi, account: SyncAccount, item: MailListItem, placed: Placement, headersRead?: Record<string, string[]>, web?: FromWebsite): Promise<{ stored: boolean; attachments: number }> {
  const db = ctx.db;
  const none = { stored: false, attachments: 0 };
  const { direction } = placed;
  const own = new Set(account.addresses);

  const headers = headersRead ?? (await api.getHeaders(account.providerAccountId, item.folderId, item.messageId));
  const messageIdHeader = parseMessageIds(headers['message-id']?.join(' '))[0] ?? null;
  const inReplyTo = parseMessageIds(headers['in-reply-to']?.join(' '))[0] ?? null;
  const references = parseMessageIds(headers['references']?.join(' '));
  const answers = [...new Set([...(inReplyTo ? [inReplyTo] : []), ...references])];
  const automatic = !web && isAutomatic(headers) && !isFailureReport(item, headers);
  /** A machine wrote it: an automatic reply, or a report that something we sent did not arrive. The customer has not answered with either. */
  const byMachine = direction === 'IN' && !web && (automatic || isFailureReport(item, headers));
  const provider = { providerMessageId: item.messageId, providerThreadId: item.threadId ?? item.messageId, providerFolderId: item.folderId };
  if (messageIdHeader) {
    // The same message reached us before: through a colleague's mailbox, or it was written in the CRM.
    const same = await db.emailMessage.findUnique({ where: { messageIdHeader }, select: { id: true, accountId: true, providerMessageId: true, providerThreadId: true, sentById: true, opsSide: true, activityId: true, requestId: true, order: { select: { ownerId: true, firstPushedAt: true } } } });
    if (same) {
      if (same.accountId === account.id && !same.providerMessageId) await db.emailMessage.update({ where: { id: same.id }, data: provider });
      else if (same.accountId === account.id && same.sentById && direction === 'OUT' && same.providerMessageId !== item.messageId) {
        // Written in the CRM, and the provider reported another id at sending than the copy in the
        // sent folder has. The copy's id is the one the provider numbers the conversation by.
        const ownThread = !same.providerThreadId || same.providerThreadId === same.providerMessageId;
        await db.emailMessage.update({ where: { id: same.id }, data: { providerMessageId: item.messageId, providerFolderId: item.folderId, ...(item.threadId ? { providerThreadId: item.threadId } : ownThread ? { providerThreadId: item.messageId } : {}) } });
      }
      // It was filed as operations' mail and now turns up in a mailbox on the sales side too: the
      // customer wrote to both, so the salesperson has it anyway.
      if (same.opsSide && same.accountId !== account.id && !placed.support && !onOpsSide(account.user, same.order)) {
        await db.emailMessage.update({ where: { id: same.id }, data: { opsSide: false } });
        if (same.activityId) await db.activity.updateMany({ where: { id: same.activityId }, data: { opsSide: false } });
      }
      // Written to a colleague and to after-sales at once, and the colleague's mailbox was read first.
      if (placed.support && !same.requestId) await fileUnderRequest(ctx, same.id, placed, automatic);
      return none;
    }
  }
  if (direction === 'OUT') {
    // A message written in the CRM whose id the provider did not report when it was sent, or
    // reported as another than the copy in the sent folder has, with no Message-ID to tell by.
    const pending = await db.emailMessage.findFirst({
      where: {
        accountId: account.id,
        direction: 'OUT',
        sentById: { not: null },
        OR: [{ providerMessageId: null }, { messageIdHeader: null }],
        subject: item.subject,
        sentAt: { gte: new Date(item.time.getTime() - 10 * 60_000), lte: new Date(item.time.getTime() + 10 * 60_000) },
        ...(item.to.length ? { toAddresses: { hasSome: item.to.map((m) => m.address) } } : {}),
      },
      orderBy: { sentAt: 'asc' },
      select: { id: true },
    });
    if (pending) {
      await db.emailMessage.update({ where: { id: pending.id }, data: { ...provider, messageIdHeader, inReplyTo, references } });
      return none;
    }
  }

  // Where the provider's conversation id does not lead, the message's own headers may: it answers something we hold.
  let threadOrderId = placed.threadOrderId;
  if (!threadOrderId && placed.customerId && answers.length) {
    const answered = await db.emailMessage.findFirst({ where: { customerId: placed.customerId, orderId: { not: null }, messageIdHeader: { in: answers } }, orderBy: { sentAt: 'desc' }, select: { orderId: true } });
    threadOrderId = answered?.orderId ?? null;
  }
  let requestId = placed.requestId;
  if (!requestId && placed.support && answers.length) {
    const answered = await db.emailMessage.findFirst({ where: { customerId: placed.customerId, requestId: { not: null }, messageIdHeader: { in: answers } }, orderBy: { sentAt: 'desc' }, select: { requestId: true } });
    requestId = answered?.requestId ?? null;
  }

  const html = (web?.html ?? (await api.getContent(account.providerAccountId, item.folderId, item.messageId))).slice(0, MAX_HTML);
  const subject = clean(item.subject).slice(0, 500);
  // A photo pasted into the text is as much a file as one attached. What the website passes on has its own pictures only, and what we send has our signature.
  const pictures = direction === 'IN' && !web ? picturesOf({ subject, html }) : [];
  const lookForPictures = pictures.some((p) => p.came) || (direction === 'IN' && !web && !!item.hasInline);
  const { listed, later } = await filesOf(api, account, item, lookForPictures ? pictures : null);
  const { files: staged, left, missing } = await stageAttachments(ctx, api, account, item, { customerId: placed.customerId, address: item.from?.address ?? '' }, listed, pictures);
  const textOf = () => (lookForPictures ? textOfLetter({ subject, html }, [...staged, ...left], { shown: (f) => !left.includes(f), unknown: true }) : htmlToText(html));
  const bodyText = clean(web?.text ?? (html ? textOf() : item.summary)).slice(0, MAX_TEXT);
  const id = newId('eml');
  const committed: string[] = [];

  try {
    await inTx(db, async (tx) => {
      const others = (direction === 'OUT' ? [...item.to, ...item.cc] : [item.from!, ...item.to, ...item.cc]).filter((m) => !own.has(m.address));
      const counterpart = direction === 'IN' ? item.from! : (others[0] ?? item.to[0] ?? { name: '', address: '' });
      const found = placed.support
        ? await requestForMail(tx, ctx, { direction, at: item.time, customerId: placed.customerId, orderId: threadOrderId, requestId, name: clean(counterpart.name), address: counterpart.address, phone: clean(web?.phone ?? ''), viaWebsite: !!web, subject, automatic })
        : null;
      const request = found?.request ?? null;
      // What is in a request goes where the request is, which somebody may have said since the message was placed.
      const customerId = request ? request.customerId : placed.customerId;
      const orderId = request ? request.orderId : customerId ? await pickOrder(tx, customerId, threadOrderId) : null;
      if (orderId && !request) await lockOrder(tx, orderId);
      const unknownSender = direction === 'IN' && !customerId ? counterpart.address || null : placed.unknownSender;
      const customer = customerId ? await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { firstName: true, lastName: true } }) : null;
      const customerName = customer ? fullName(customer) : counterpart.name || counterpart.address || (web?.phone ?? '');
      /** After-sales sees to it. What its people write to a customer without being asked is their mail like anybody else's. */
      const afterSales = !!request || (placed.support && direction === 'IN');
      const mailOrder = orderId ? await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { ownerId: true, firstPushedAt: true } }) : null;
      const opsSide = afterSales ? offSalesSide(mailOrder) : onOpsSide(account.user, mailOrder);
      // A name is whatever its sender typed: for someone who is not confirmed to be the customer the address goes with it.
      const who = clean(direction === 'OUT' ? customerName : unknownSender ? (counterpart.name ? `${counterpart.name} <${counterpart.address}>` : counterpart.address) : counterpart.name || customerName);
      // Sent mail is the mailbox owner's doing; received mail is nobody's in the CRM.
      const actor = direction === 'OUT' ? userCtx(db, { id: account.user.id, name: account.user.name, email: account.user.email, roles: account.user.roles as never }, { now: ctx.now }) : systemCtx(db, who || counterpart.address || customerName, ctx.now);
      const shown = stripQuotedReply(bodyText);
      const activityId = await addActivity(tx, actor, {
        customerId,
        orderId,
        requestId: request?.id ?? null,
        type: direction === 'IN' ? 'EMAIL_IN' : 'EMAIL_OUT',
        summary: `${web ? 'Website message from' : direction === 'IN' ? 'Email from' : 'Email to'} ${who}: ${subject || '(no subject)'}`,
        body: shown.slice(0, 4000),
        occurredAt: item.time,
        payload: { emailId: id, attachments: staged.length, unknownSender, ...(byMachine ? { automatic: true } : {}) },
        opsSide,
      });
      await tx.emailMessage.create({
        data: {
          id,
          accountId: account.id,
          customerId,
          orderId,
          requestId: request?.id ?? null,
          direction,
          ...provider,
          messageIdHeader,
          inReplyTo,
          references,
          fromAddress: item.from?.address ?? account.address,
          fromName: clean(item.from?.name ?? ''),
          toAddresses: item.to.map((m) => m.address),
          ccAddresses: item.cc.map((m) => m.address),
          subject,
          bodyText,
          bodyHtml: html ? clean(html) : null,
          picturesDueAt: later ? new Date(nowOf(ctx).getTime() + FETCH_RETRY_AFTER_MS[0]!) : null,
          picturesTries: later ? 1 : lookForPictures && missing ? PICTURES_GIVEN_UP : 0,
          sentAt: item.time,
          unknownSender,
          viaWebsite: !!web,
          activityId,
          opsSide,
          createdAt: nowOf(ctx),
        },
      });
      await recordFiles(tx, ctx, { id, customerId }, staged, committed);

      const recent = isRecent(ctx, item.time);
      if (afterSales) {
        if (found && direction === 'IN' && recent && !automatic) await announceRequestMail(tx, actor, found.request, { isNew: found.isNew, who, subject: subject || '(no subject)', snippet: emailSnippet(shown, 200) });
        return;
      }
      if (!orderId) {
        // The customer has several open orders and nobody has said which one this is about. The
        // people who could say are told; until then it is on no order's timeline. What was written
        // to operations is not sales' to read, so there the managers are the ones who place it.
        if (direction === 'IN' && recent) {
          const open = (await tx.order.findMany({ where: { customerId: customerId! }, orderBy: { createdAt: 'desc' }, select: { id: true, stage: true, sideState: true, ownerId: true } })).filter(isActiveOrder);
          const owners = opsSide ? [] : [...new Set(open.map((o) => o.ownerId).filter((o): o is string => !!o))];
          for (const ownerId of owners.length ? owners : await managerIds(tx)) {
            const theirs = open.find((o) => o.ownerId === ownerId) ?? open[0];
            await notifyUsers(tx, actor, [ownerId], {
              type: 'mail.unplaced',
              title: `Email from ${who}: choose the order it is about`,
              body: `${customerName} has more than one open order.\n${subject}\n${emailSnippet(shown, 200)}`,
              href: theirs ? `${orderHref(theirs.id)}?tab=email` : undefined,
              orderId: theirs?.id ?? null,
              inAppOnly: true,
            });
          }
        }
        return;
      }
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { id: true, orderNo: true, ownerId: true, stage: true, sideState: true, leadCreatedAt: true, firstContactedAt: true, lastStaffActivityAt: true, owner: { select: { isActive: true } } },
      });
      if (direction === 'OUT') {
        // Writing to the customer is contact, and it is work on the deal: counted from when the
        // message was sent, so that old mail read in later earns nobody a fresh idle clock.
        const data: Prisma.OrderUpdateInput = {};
        // Mail from before this enquiry came in (an earlier sale to the same customer) is not contact about it.
        if (!order.firstContactedAt && item.time >= order.leadCreatedAt) data.firstContactedAt = item.time;
        if (isOrderStaff({ id: account.user.id, roles: account.user.roles as never }, order) && item.time > order.lastStaffActivityAt) {
          data.lastStaffActivityAt = item.time > nowOf(ctx) ? nowOf(ctx) : item.time;
          data.idleLevel = 0;
          await tx.task.updateMany({ where: { orderId, kind: 'IDLE', status: 'OPEN', createdAt: { lte: item.time } }, data: { status: 'DONE', completedAt: nowOf(ctx), completedById: account.user.id } });
        }
        if (Object.keys(data).length) await tx.order.update({ where: { id: orderId }, data });
        await syncOrderStage(tx, actor, orderId);
      } else if (recent) {
        // Shown in the CRM only: whoever has the mailbox has the customer's e-mail itself.
        const news = { type: 'mail.received', title: `${order.orderNo}: email from ${who}`, body: `${subject}\n${emailSnippet(shown, 200)}`, orderId, inAppOnly: true };
        const forSales = `${orderHref(orderId)}?tab=email`;
        const told = new Set<string>();
        const tell = async (people: (string | null)[], href: string) => {
          const fresh = people.filter((id): id is string => !!id && !told.has(id));
          await notifyUsers(tx, actor, fresh, { ...news, href });
          for (const id of fresh) told.add(id);
        };
        // Whoever sells the order hears it; while nobody does, the managers, who hand it out. What
        // the customer wrote to operations is not passed on to sales.
        if (!opsSide) await tell(order.owner?.isActive ? [order.ownerId] : await managerIds(tx), forSales);
        // While operations arranges the job they are the ones dealing with the customer, whoever
        // the customer wrote to. What was written to one of them is theirs to hear at any time.
        const toOperations = opsSide && inOperations(account.user);
        if (toOperations || (order.sideState === 'NONE' && (order.stage === 'IN_PROGRESS' || order.stage === 'INSTALLED'))) {
          await tell(await userIdsWithRoles(tx, ['OPS']), `/ops/orders/${orderId}?tab=email#mail`);
        }
        // Written to somebody in after-sales at their own address, not to the one customers are given: it is theirs.
        if (opsSide && !toOperations) await tell([account.user.id], `/support/orders/${orderId}?tab=email`);
        // A customer's message never arrives without anybody hearing of it.
        if (told.size === 0) await tell(await managerIds(tx), forSales);
      }
    });
  } catch (e) {
    await discard(staged, committed);
    // Two readers of the same message (two mailboxes it reached) raced: one of them stored it.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return none;
    throw e;
  }
  return { stored: true, attachments: staged.filter((s) => s.temp).length };
}

/** Counts the requests made through an API, so one mailbox's share of a round can be limited. */
function counted(api: MailApi): { api: MailApi; calls: () => number } {
  let calls = 0;
  const proxy = new Proxy(api, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls++;
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { api: proxy, calls: () => calls };
}

/** Whether the failure says something about the service or the mailbox as a whole, not about one message. */
const aboutTheService = (e: unknown): boolean => e instanceof MailApiError && (e.authFailed || e.throttled || e.setupFailed);

/**
 * Tries again to fetch attachments that could not be fetched when their message was stored.
 * Three tries, spread over a few hours; after that the file stays in the mailbox only.
 */
async function retryAttachments(ctx: Ctx, api: MailApi, account: SyncAccount, callsLeft: () => number): Promise<number> {
  const now = nowOf(ctx);
  const waiting = await ctx.db.emailAttachment.findMany({
    where: { storageKey: null, providerAttachmentId: { not: null }, fetchAttempts: { lt: FETCH_RETRY_AFTER_MS.length }, message: { accountId: account.id, providerMessageId: { not: null }, providerFolderId: { not: null } } },
    include: { message: { select: { id: true, customerId: true, fromAddress: true, providerMessageId: true, providerFolderId: true, createdAt: true } } },
    orderBy: { createdAt: 'asc' },
    take: 10,
  });
  let fetched = 0;
  for (const a of waiting) {
    if (callsLeft() < 1) break;
    if (now.getTime() - a.message.createdAt.getTime() < FETCH_RETRY_AFTER_MS[a.fetchAttempts]!) continue;
    let temp: TempFile | null = null;
    try {
      temp = await getStorage().writeTemp(await api.downloadAttachment(account.providerAccountId, a.message.providerFolderId!, a.message.providerMessageId!, { attachmentId: a.providerAttachmentId!, contentId: a.contentId }), getConfig().maxUploadBytes);
      const mimeType = detectContentType(a.fileName, temp.head);
      if (a.contentId !== null && !(await worthKeeping(ctx, { customerId: a.message.customerId, address: a.message.fromAddress }, { temp, mimeType, shownSide: null, quoted: false }))) {
        // Now that it is here, it is an icon.
        await getStorage().discard(temp.tempPath);
        await ctx.db.emailAttachment.deleteMany({ where: { id: a.id, storageKey: null } });
        continue;
      }
      const fileName = a.contentId === null ? a.fileName : withExtension(a.fileName, mimeType);
      const storageKey = attachmentKey(a.message, a.id, fileName);
      await getStorage().commit(temp.tempPath, storageKey);
      // The assistant set it aside as a file it could not see: now it can.
      await ctx.db.emailAttachment.update({
        where: { id: a.id },
        data: { fileName, storageKey, sha256: temp.sha256, sizeBytes: temp.sizeBytes, mimeType, contentId: pictureId(a.contentId, mimeType), skippedReason: null, providerAttachmentId: null, aiReadAt: null, aiKind: null, aiConfidence: null, aiNote: null },
      });
      fetched++;
    } catch (e) {
      if (temp) await getStorage().discard(temp.tempPath).catch(() => undefined);
      if (aboutTheService(e)) throw e;
      const last = a.fetchAttempts + 1 >= FETCH_RETRY_AFTER_MS.length;
      await ctx.db.emailAttachment.update({
        where: { id: a.id },
        data: { fetchAttempts: { increment: 1 }, ...(last ? { providerAttachmentId: null, skippedReason: 'Could not be fetched from the mailbox; open it there.' } : {}) },
      });
    }
  }
  return fetched;
}

/**
 * Fetches the pictures of letters that were stored without them: the mail service did not list
 * them at the time, or the letter was read before the CRM looked for pictures at all. Nobody is
 * told again. The letter was announced when it came.
 */
async function fetchDuePictures(ctx: Ctx, api: MailApi, account: SyncAccount, callsLeft: () => number): Promise<number> {
  const now = nowOf(ctx);
  const due = await ctx.db.emailMessage.findMany({
    where: { accountId: account.id, picturesDueAt: { lte: now } },
    orderBy: { picturesDueAt: 'asc' },
    take: 10,
    select: { id: true, customerId: true, fromAddress: true, subject: true, bodyHtml: true, providerMessageId: true, providerFolderId: true, picturesDueAt: true, picturesTries: true, _count: { select: { attachments: true } } },
  });
  let fetched = 0;
  for (const m of due) {
    // Whoever settles it first has dealt with it.
    const stillDue = { id: m.id, picturesDueAt: m.picturesDueAt };
    const pictures = picturesOf({ subject: m.subject, html: m.bodyHtml ?? '' });
    // A letter from before is due because it has a picture, which may be one from the web.
    if (!m.providerMessageId || !m.providerFolderId || (m.picturesTries === 0 && !pictures.some((p) => p.came))) {
      await ctx.db.emailMessage.updateMany({ where: stillDue, data: { picturesDueAt: null, picturesTries: 0 } });
      continue;
    }
    if (callsLeft() < 2) break;
    const item = { messageId: m.providerMessageId, folderId: m.providerFolderId, hasAttachment: false };
    const notYet = async () => {
      const tries = m.picturesTries + 1;
      const wait = FETCH_RETRY_AFTER_MS[tries - 1];
      await ctx.db.emailMessage.updateMany({ where: stillDue, data: { picturesTries: tries, picturesDueAt: wait ? new Date(now.getTime() + wait) : null } });
    };
    let staged: StagedAttachment[] = [];
    const committed: string[] = [];
    try {
      const { listed, later } = await filesOf(api, account, item, pictures);
      if (later) {
        await notYet();
        continue;
      }
      // What is attached was fetched with the letter, unless the mailbox said that nothing was.
      const { files, missing } = await stageAttachments(ctx, api, account, item, { customerId: m.customerId, address: m.fromAddress }, listed, pictures, { picturesOnly: m._count.attachments > 0 });
      staged = files;
      const recorded = await inTx(ctx.db, async (tx) => {
        const { count } = await tx.emailMessage.updateMany({ where: stillDue, data: { picturesDueAt: null, picturesTries: missing ? PICTURES_GIVEN_UP : 0 } });
        if (count > 0) await recordFiles(tx, ctx, m, files, committed);
        return count > 0;
      });
      if (recorded) fetched += files.filter((f) => f.temp).length;
      else await discard(files);
    } catch (e) {
      await discard(staged, committed);
      if (aboutTheService(e)) throw e;
      if (!(e instanceof MailApiError)) console.error(`[mail] the pictures of a message in ${account.address} could not be stored`, e);
      await notYet();
    }
  }
  return fetched;
}

const withUser = { user: { select: { id: true, name: true, email: true, roles: true } } } as const;

/**
 * Asks the provider which folders and which addresses the mailbox has. When its addresses are
 * others than we had, mail was judged by the wrong ones: recent mail is looked through again.
 */
export async function refreshMailbox(db: Db, account: SyncAccount, api: MailApi, now: Date): Promise<SyncAccount> {
  const folders = classifyFolders(await api.listFolders(account.providerAccountId));
  const addresses = (await api.listAccounts()).find((a) => a.accountId === account.providerAccountId)?.addresses ?? account.addresses;
  const changed = addresses.length !== account.addresses.length || addresses.some((a) => !account.addresses.includes(a));
  return db.emailAccount.update({
    where: { id: account.id },
    data: { folders: folders as unknown as Prisma.InputJsonValue, foldersCheckedAt: now, ...(changed ? { addresses, scopeChangedAt: now } : {}) },
    include: withUser,
  });
}

/**
 * Nothing older than this is read from the mailbox: from some days before it was connected, or from
 * when the CRM's data was cleared. What was written before that belonged to what is gone, and an
 * address that is entered again must not bring it back.
 */
export async function mailReadFrom(db: Db, account: Pick<SyncAccount, 'syncFrom'>): Promise<Date> {
  const clearedAt = await dataClearedAt(db);
  return clearedAt && clearedAt > account.syncFrom ? clearedAt : account.syncFrom;
}

/**
 * Reads what is new in one mailbox, within `maxCalls` requests. Folder by folder, newest message
 * first, back to the point reached last time. A folder's progress moves on only when a look at it
 * got all the way there; one that ran out of requests starts from the top again next time, and
 * what it already stored is recognised without asking the provider again.
 */
export async function syncMailbox(ctx: Ctx, accountId: string, api: MailApi, opts: { maxCalls?: number } = {}): Promise<MailSyncResult> {
  const db = ctx.db;
  const now = nowOf(ctx);
  let account: SyncAccount = await db.emailAccount.findUniqueOrThrow({ where: { id: accountId }, include: withUser });
  const result: MailSyncResult = { stored: 0, passedOver: 0, attachments: 0, leads: 0 };
  const budget = opts.maxCalls ?? MAX_CALLS_PER_MAILBOX;
  const meter = counted(api);
  const callsLeft = () => budget - meter.calls();

  if (!foldersOf(account).length || !account.foldersCheckedAt || now.getTime() - account.foldersCheckedAt.getTime() > FOLDERS_TTL_MS) account = await refreshMailbox(db, account, meter.api, now);
  const folders = foldersOf(account);
  const progress = progressOf(account);
  const problems = problemsOf(account);
  const watermark = await relationWatermark(db, account);
  const readFrom = await mailReadFrom(db, account);
  const rescanFrom = new Date(Math.max(readFrom.getTime(), now.getTime() - RESCAN_DAYS * DAY_MS));
  const internal = await internalAddresses(db);
  const own = new Set(account.addresses);
  const support = supportMailOf(account);
  // As for the website's other leads, what was there before the mailbox was connected is history.
  // While leads from the website are switched off, those from its chat stay where they are.
  const website = await db.leadSource.findUnique({ where: { key: SOURCE_KEY.bluven }, select: { isActive: true } });
  const enquiriesFrom = website?.isActive ? new Date(account.syncFrom.getTime() + FIRST_SYNC_DAYS * DAY_MS) : null;
  const involved = new Map<string, boolean>();
  const isInvolved = async (customerId: string): Promise<boolean> => {
    if (account.scope === 'ALL') return true;
    if (!involved.has(customerId)) involved.set(customerId, (await db.customer.count({ where: { id: customerId, ...involvedWith(account.user) } })) > 0);
    return involved.get(customerId)!;
  };
  /** Whether a message looks like an answer to one held in this mailbox: a reply or forward of a subject held here. */
  const mayAnswerHeld = async (item: MailListItem, folder: MailFolderRef): Promise<boolean> => {
    if (betweenColleagues(item, folder, own, internal)) return false;
    const base = baseSubject(item.subject);
    if (base.length < 4 || base === item.subject.trim()) return false;
    const held = await db.emailMessage.findFirst({
      where: { accountId: account.id, messageIdHeader: { not: null }, sentAt: { gte: new Date(item.time.getTime() - ANSWER_WINDOW_DAYS * DAY_MS), lte: item.time }, subject: { endsWith: base, mode: 'insensitive' } },
      select: { id: true },
    });
    return !!held;
  };
  /** The message held in this mailbox that In-Reply-To or References names, the most recent first. For after-sales, one of a request in whichever mailbox. */
  const heldAnswered = async (headers: Record<string, string[]>): Promise<HeldMessage | null> => {
    const ids = [...new Set([...parseMessageIds(headers['in-reply-to']?.join(' ')), ...parseMessageIds(headers['references']?.join(' '))])];
    if (!ids.length) return null;
    return db.emailMessage.findFirst({ where: { messageIdHeader: { in: ids }, OR: [{ accountId: account.id }, ...(support ? [{ requestId: { not: null } }] : [])] }, orderBy: { sentAt: 'desc' }, select: { customerId: true, orderId: true, requestId: true } });
  };
  const saveProblems = () => {
    // Old entries go, so the list cannot grow for ever.
    const kept = Object.entries(problems)
      .filter(([, p]) => !p.at || now.getTime() - Date.parse(p.at) < 30 * DAY_MS)
      .slice(-100);
    return Object.fromEntries(kept) as unknown as Prisma.InputJsonValue;
  };

  // The inbox and the sent folder every time; the owner's own folders one a round, in turn.
  const filed = folders.filter((f) => f.kind === 'filed');
  const turn = filed.length ? filed[progress.filedTurn % filed.length] : undefined;
  progress.filedTurn = filed.length ? (progress.filedTurn + 1) % filed.length : 0;
  // What we received comes first: an answer of ours then finds the request it belongs to.
  const toRead = folders.filter((f) => f.kind !== 'filed' || f === turn).sort((a, b) => Number(a.kind === 'sent') - Number(b.kind === 'sent'));

  for (const folder of toRead) {
    if (callsLeft() < 1) break;
    const state = (progress.folders[folder.id] ??= {});
    const cursor = state.at ? new Date(state.at) : null;
    const rescan = watermark !== (state.matched ?? '') && (!state.rescannedAt || now.getTime() - Date.parse(state.rescannedAt) >= RESCAN_EVERY_MS);
    const since = !cursor ? readFrom : rescan ? rescanFrom : new Date(Math.max(readFrom.getTime(), cursor.getTime() - OVERLAP_MS));
    const pageSize = now.getTime() - since.getTime() > DAY_MS ? CATCHUP_PAGE : STEADY_PAGE;
    let newest = cursor;
    let looked = 0;
    /** The look got back to where it started from, with nothing left undone on the way. */
    let complete = false;
    let unfinished = false;
    /** Messages that failed in a way that may be the service's doing; settled once another message has gone through. */
    const suspects: { item: MailListItem; error: string }[] = [];
    /**
     * Notes a failed attempt. One that is plainly about the message counts at once; one that may
     * be the service's doing counts only after it has gone on for hours, so that an outage does
     * not make the CRM give up on mail that was fine.
     */
    const note = (item: MailListItem, error: string, aboutTheMessage: boolean) => {
      const before = problems[item.messageId];
      const since = before?.since ?? now.toISOString();
      const attempts = aboutTheMessage ? (before?.attempts ?? 0) + 1 : now.getTime() - Date.parse(since) > SUSPECT_GIVE_UP_MS ? MAX_READ_ATTEMPTS : (before?.attempts ?? 0);
      problems[item.messageId] = { attempts, error: error.slice(0, 300), subject: clean(item.subject).slice(0, 200), at: item.time.toISOString(), since } satisfies ProblemMessage;
    };

    pages: for (let start = 1; looked < MAX_MESSAGES_PER_PASS; start += pageSize) {
      const page = await meter.api.listMessages(account.providerAccountId, folder.id, { start, limit: pageSize, sent: folder.kind === 'sent' });
      // An entry that cannot be made out is left out of the list. When that is all of them, it is the CRM that reads them wrongly.
      if (page.received > 0 && page.items.length === 0) console.error(`[mail] ${account.address}: none of the ${page.received} messages listed in ${folder.name} could be made out`);
      const items = page.items.filter((i) => i.time >= since);
      const facts = await factsFor(db, account, items);
      for (const listed of items) {
        /** The message as it counts: one that the website or a group passed on is that of whoever wrote it. */
        let item = listed;
        looked++;
        if (!newest || item.time > newest) newest = item.time;
        const known = facts.known.get(item.messageId);
        if (known) {
          // Stored before. Its conversation id may only have been given since, and a message written
          // in the CRM gets its Message-ID here, so that the customer's answer finds it.
          const thread = item.threadId ?? item.messageId;
          const data: Prisma.EmailMessageUpdateInput = {};
          if (!known.viaWebsite && known.providerThreadId !== thread && (item.threadId || !known.providerThreadId)) data.providerThreadId = thread;
          if (!known.messageIdHeader && known.sentById && callsLeft() >= 1) {
            const header = parseMessageIds((await meter.api.getHeaders(account.providerAccountId, item.folderId, item.messageId))['message-id']?.join(' '))[0];
            if (header && !(await db.emailMessage.findUnique({ where: { messageIdHeader: header }, select: { id: true } }))) data.messageIdHeader = header;
          }
          if (Object.keys(data).length) await db.emailMessage.update({ where: { id: known.id }, data: { ...data, providerFolderId: item.folderId } });
          const settled = `${account.id}:${item.messageId}:no-request`;
          const placed = support && !known.requestId && !headersChecked.has(settled) ? placeMessage(item, folder, own, internal, facts, support) : null;
          if (placed?.support) {
            // Read before the mailbox took in after-sales mail. An automatic answer that was stored without a request is one of these too, and stays so.
            if (placed.direction === 'IN' && callsLeft() < 1) {
              unfinished = true;
              break pages;
            }
            const automatic = placed.direction === 'IN' && isAutomatic(await meter.api.getHeaders(account.providerAccountId, item.folderId, item.messageId));
            await fileUnderRequest(ctx, known.id, placed, automatic);
            if (placed.direction === 'IN') rememberChecked(settled);
          }
          result.passedOver++;
          continue;
        }
        if ((problems[item.messageId]?.attempts ?? 0) >= MAX_READ_ATTEMPTS) {
          result.passedOver++;
          continue;
        }
        try {
          const enquiry = `${account.id}:${item.messageId}:chat-enquiry`;
          if (enquiriesFrom && item.time >= enquiriesFrom && isChatEnquiry(item.subject) && !headersChecked.has(enquiry) && !!item.from && isOurs(item.from.address, own, internal, account.address)) {
            if (callsLeft() < 1) {
              unfinished = true;
              break pages;
            }
            const html = await meter.api.getContent(account.providerAccountId, item.folderId, item.messageId);
            if (await takeChatEnquiry(ctx, { subject: item.subject, html: html.slice(0, MAX_HTML), at: item.time })) result.leads++;
            rememberChecked(enquiry);
          }
          let headers: Record<string, string[]> | undefined;
          let web: FromWebsite | undefined;
          const ownMail = `${account.id}:${item.messageId}:own-mail`;
          if (support && !headersChecked.has(ownMail) && fromTheCompany(item, folder, own, internal, support)) {
            if (callsLeft() < 1 + CALLS_PER_MESSAGE) {
              unfinished = true;
              break pages;
            }
            headers = await meter.api.getHeaders(account.providerAccountId, item.folderId, item.messageId);
            const behind = writerBehind(item, headers, own, internal, support);
            if (!behind) rememberChecked(ownMail);
            else {
              if (behind.website) {
                const html = await meter.api.getContent(account.providerAccountId, item.folderId, item.messageId);
                web = { ...readWebsiteMail(item.subject, html.slice(0, MAX_HTML), behind.writer), html };
                item = { ...item, from: { name: web.name, address: web.address }, subject: web.subject, threadId: null };
              } else item = { ...item, from: behind.writer };
              for (const [address, having] of await recordsOf(db, [item.from!.address])) facts.byAddress.set(address, having);
            }
          }
          let placed = web ? placeFromWebsite(web.address, facts) : placeMessage(item, folder, own, internal, facts, support);
          let kept = !!placed && (placed.support || placed.viaThread || (await isInvolved(placed.customerId!)));
          if (placed && !placed.customerId && !placed.viaThread) {
            // Somebody who is not on record wrote to after-sales. The headers say whether they answer
            // something of ours after all, from another address, and whether a person wrote it.
            const leftOut = `${account.id}:${item.messageId}:left-out`;
            if (headersChecked.has(leftOut) || (await isIgnoredSender(db, item.from!.address))) {
              result.passedOver++;
              continue;
            }
            if (!web) {
              if (callsLeft() < 1 + CALLS_PER_MESSAGE) {
                unfinished = true;
                break pages;
              }
              headers ??= await meter.api.getHeaders(account.providerAccountId, item.folderId, item.messageId);
              const answered = await heldAnswered(headers);
              if (answered) placed = placeMessage(item, folder, own, internal, { byAddress: new Map(), threads: new Map(), answered }, support);
              else if (isMachineMail(item, headers, support!.address)) {
                rememberChecked(leftOut);
                result.passedOver++;
                continue;
              }
            }
          }
          // A reply from an address nobody has on record, or only on the record of a customer this
          // mailbox is not read for, which the provider did not put in a conversation we follow: its
          // own headers may say what it answers. Asked once of mail not looked at before, whose
          // subject is that of a message held here.
          const lookedAtBefore = !!cursor && item.time.getTime() < cursor.getTime() - OVERLAP_MS;
          const checkKey = `${account.id}:${item.messageId}`;
          // An address several customers have does not say which of them this is with either.
          const shared = !web && !!placed && placed.direction === 'IN' && !placed.threadOrderId && (facts.byAddress.get(item.from!.address)?.length ?? 0) > 1;
          if ((!kept || shared) && (shared || !lookedAtBefore) && !headersChecked.has(checkKey) && (await mayAnswerHeld(item, folder))) {
            if (callsLeft() < 1 + CALLS_PER_MESSAGE) {
              unfinished = true;
              break pages;
            }
            headers = await meter.api.getHeaders(account.providerAccountId, item.folderId, item.messageId);
            const answered = await heldAnswered(headers);
            if (answered) {
              // It goes with the conversation it answers, as a message in a followed conversation does.
              const theirs = new Map([...facts.byAddress].map(([address, having]) => [address, having.filter((c) => c.customerId === answered.customerId)]));
              placed = placeMessage(item, folder, own, internal, { byAddress: theirs, threads: new Map(), answered }, support);
              kept = !!placed;
            } else rememberChecked(checkKey);
          }
          if (!placed || !kept) {
            result.passedOver++;
            continue;
          }
          if (callsLeft() < CALLS_PER_MESSAGE) {
            unfinished = true;
            break pages;
          }
          const handled = await storeMessage(ctx, meter.api, account, item, placed, headers, web);
          if (handled.stored) result.stored++;
          else result.passedOver++;
          result.attachments += handled.attachments;
          delete problems[item.messageId];
          // The service works, so what failed before this was about those messages themselves.
          for (const s of suspects.splice(0)) note(s.item, s.error, true);
        } catch (e) {
          if (aboutTheService(e)) throw e;
          const message = e instanceof Error ? e.message : String(e);
          unfinished = true;
          if (e instanceof MailApiError && e.retryable) {
            // Twice in a row without a success in between: the service is having trouble, and no message is to blame.
            if (suspects.length) throw e;
            suspects.push({ item: listed, error: message });
          } else {
            note(listed, message, true);
            if (!(e instanceof MailApiError)) console.error(`[mail] a message in ${account.address} could not be stored`, e);
          }
        }
      }
      // The end of the folder, or everything from here on is older than where the look began.
      if (page.received < pageSize || items.length < page.items.length) {
        complete = !unfinished;
        break;
      }
    }
    if (looked >= MAX_MESSAGES_PER_PASS && !unfinished) complete = true; // more mail than the CRM reads back: carry on from the newest
    for (const s of suspects) note(s.item, s.error, false);
    if (complete) {
      if (newest) state.at = newest.toISOString();
      if (rescan || !cursor) {
        state.matched = watermark;
        state.rescannedAt = now.toISOString();
      }
    }
    await db.emailAccount.update({ where: { id: accountId }, data: { cursors: stored(progress), problemMessages: saveProblems() } });
  }

  result.attachments += await retryAttachments(ctx, meter.api, account, callsLeft);
  result.attachments += await fetchDuePictures(ctx, meter.api, account, callsLeft);
  await db.emailAccount.update({ where: { id: accountId }, data: { cursors: stored(progress), problemMessages: saveProblems() } });
  return result;
}

export interface MailSyncSummary {
  mailboxes: number;
  stored: number;
  leads: number;
  failed: number;
  /** Mailboxes removed because their owner may no longer have one. */
  removed: number;
  /** Set while reading is paused because the provider asked us to slow down, or does not accept the server's settings. */
  pausedUntil: Date | null;
}

const PAUSE_KEY = 'mailPause';
/** How long reading stops after the provider says we ask too often; longer each time it happens again. */
const PAUSE_MINUTES = [10, 20, 40, 60];

export interface MailPause {
  until: Date;
  strikes: number;
  reason: string;
}

/** The pause reading is in, if any. For the job, and for the page that tells managers why nothing arrives. */
export async function getMailPause(db: Pick<Db, 'setting'>): Promise<MailPause | null> {
  const row = await db.setting.findUnique({ where: { key: PAUSE_KEY } });
  const v = (typeof row?.value === 'object' && row.value !== null ? row.value : {}) as { until?: unknown; strikes?: unknown; reason?: unknown };
  const until = typeof v.until === 'string' ? new Date(v.until) : null;
  if (!until || Number.isNaN(until.getTime())) return null;
  return { until, strikes: typeof v.strikes === 'number' ? v.strikes : 1, reason: typeof v.reason === 'string' ? v.reason : '' };
}

async function pause(db: Db, now: Date, reason: string): Promise<Date> {
  const before = await getMailPause(db);
  const strikes = (before?.strikes ?? 0) + 1;
  const until = new Date(now.getTime() + PAUSE_MINUTES[Math.min(strikes, PAUSE_MINUTES.length) - 1]! * 60_000);
  const value = { until: until.toISOString(), strikes, reason: reason.slice(0, 300) };
  await db.setting.upsert({ where: { key: PAUSE_KEY }, create: { key: PAUSE_KEY, value }, update: { value } });
  return until;
}

/** After this many rounds in a row in which a mailbox could not be read, its owner and the managers are told. */
const ALERT_AFTER_FAILURES = 30;

/**
 * Reads every connected mailbox in turn. A mailbox that fails is noted and does not hold up the
 * others; one whose permission was withdrawn is switched off and its owner is asked to connect
 * again. When the provider says we ask too often, everything stops for a while.
 */
export async function syncAllMailboxes(ctx: Ctx, apiFor: (account: EmailAccount) => MailApi, deps: MailDeps = {}): Promise<MailSyncSummary> {
  const summary: MailSyncSummary = { mailboxes: 0, stored: 0, leads: 0, failed: 0, removed: 0, pausedUntil: null };
  await withJobLock(ctx.db, 760601, async () => {
    const paused = await getMailPause(ctx.db);
    if (paused && paused.until > nowOf(ctx)) {
      summary.pausedUntil = paused.until;
      return true;
    }
    summary.removed = await removeOrphanedMailboxes(ctx, deps);
    const started = Date.now();
    const accounts = await ctx.db.emailAccount.findMany({ where: { needsReconnect: false }, orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } } });
    let clean = true;
    for (const account of accounts) {
      if (Date.now() - started > ROUND_BUDGET_MS) break;
      summary.mailboxes++;
      const now = nowOf(ctx);
      try {
        const r = await syncMailbox(ctx, account.id, apiFor(account));
        summary.stored += r.stored;
        summary.leads += r.leads;
        await ctx.db.emailAccount.update({ where: { id: account.id }, data: { lastSyncAt: now, lastOkAt: now, lastError: null, consecutiveFailures: 0 } });
      } catch (e) {
        summary.failed++;
        clean = false;
        const message = e instanceof Error ? e.message : String(e);
        if (e instanceof MailApiError && (e.throttled || e.setupFailed)) {
          // Not this mailbox's fault, and the next one would fare no better: wait.
          summary.pausedUntil = await pause(ctx.db, now, e.throttled ? `Zoho asked the CRM to slow down (${message})` : message);
          await ctx.db.emailAccount.update({ where: { id: account.id }, data: { lastSyncAt: now, lastError: message.slice(0, 500) } });
          if (e.setupFailed) console.error(`[mail] ${message}`);
          break;
        }
        const lost = e instanceof MailApiError && e.authFailed;
        const after = await ctx.db.emailAccount.update({ where: { id: account.id }, data: { lastSyncAt: now, lastError: message.slice(0, 500), consecutiveFailures: { increment: 1 }, needsReconnect: lost } });
        if (lost) {
          await notifyUsers(ctx.db, ctx, [account.userId], {
            type: 'mail.reconnect',
            title: 'Your mailbox needs to be connected again',
            body: `The CRM can no longer read ${account.address}. Customer e-mails are not reaching the timeline until you connect it again under your account.`,
            href: '/account/email',
          });
        } else if (after.consecutiveFailures >= ALERT_AFTER_FAILURES && (!after.alertedAt || now.getTime() - after.alertedAt.getTime() > DAY_MS)) {
          // Nobody is asked to connect again, because that would not help: but someone has to know.
          await ctx.db.emailAccount.update({ where: { id: account.id }, data: { alertedAt: now } });
          await notifyUsers(ctx.db, ctx, [account.userId, ...(await managerIds(ctx.db))], {
            type: 'mail.unreadable',
            title: `The CRM has not been able to read ${account.address} for a while`,
            body: `Customer e-mails from this mailbox are not reaching the timeline. What the mail service says: ${message.slice(0, 300)}`,
            href: '/account/email',
          });
        }
        if (!(e instanceof MailApiError)) console.error(`[mail] reading ${account.address} failed`, e);
      }
    }
    // A round without trouble ends the count of how often we were told to slow down.
    if (clean && paused) await ctx.db.setting.deleteMany({ where: { key: PAUSE_KEY } });
    return true;
  });
  return summary;
}
