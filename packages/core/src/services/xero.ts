// The invoices in the company's accounts in Xero, as far as the CRM itself is concerned: what an
// administrator chose, which invoices are to be there, and how far each has got. Talking to Xero
// is the background process's part (packages/integrations/src/xero).
//
// Nothing here waits for Xero. An invoice is made and sent to the customer whether or not Xero can
// be reached; that it is to be in Xero is noted in the same transaction, and done after it.
import type { DbOrTx, Prisma, Tx, XeroConnection, XeroInvoice } from '@bluven/db';
import { getConfig } from '../config';
import { inTx, nowOf, type Ctx } from '../context';
import {
  XERO_STATUS_LABEL,
  can,
  choiceProblems,
  choicesMade,
  xeroInvoiceLink,
  xeroStanding,
  type XeroAccount,
  type XeroArrival,
  type XeroChoices,
  type XeroLists,
  type XeroStanding,
  type XeroTaxRate,
} from '../domain';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { audit } from './audit';
import { lockOrder } from './orders';

/** The one row the connection is kept in. */
export const XERO_ROW = 'xero';

const loadConnection = (db: DbOrTx): Promise<XeroConnection | null> => db.xeroConnection.findUnique({ where: { id: XERO_ROW } });

/** Whether this server has been given access to Xero at all. */
export function xeroSetUp(): boolean {
  const { clientId, clientSecret } = getConfig().xero;
  return clientId !== '' && clientSecret !== '';
}

const listOf = <T>(value: Prisma.JsonValue): T[] => (Array.isArray(value) ? (value as unknown as T[]) : []);

/** The accounts and tax rates as they were last read. The background process writes them in this form. */
export function xeroListsOf(row: Pick<XeroConnection, 'accounts' | 'taxRates'>): XeroLists {
  return { accounts: listOf<XeroAccount>(row.accounts), taxRates: listOf<XeroTaxRate>(row.taxRates) };
}

export function xeroChoicesOf(row: Pick<XeroConnection, 'saleAccount' | 'saleTaxType' | 'rebateAccount' | 'rebateTaxType' | 'arriveAs'>): XeroChoices {
  const { saleAccount, saleTaxType, rebateAccount, rebateTaxType, arriveAs } = row;
  return { saleAccount, saleTaxType, rebateAccount, rebateTaxType, arriveAs: arriveAs === 'AUTHORISED' ? 'AUTHORISED' : 'DRAFT' };
}

// ---------------------------------------------------------------------------
// The connection, for the pages
// ---------------------------------------------------------------------------

/** Where the connection stands, for everybody who reads invoices. */
export interface XeroStand {
  /** An organisation is connected: new invoices are made there by themselves. */
  on: boolean;
  /** Its name. Empty: none was ever connected. */
  name: string;
  /** Why nothing goes over at the moment. Null: nothing is in the way, or nothing is connected and nothing waits for it. */
  hold: string | null;
}

function standOf(row: XeroConnection | null, now: Date): XeroStand {
  if (!row) return { on: false, name: '', hold: null };
  const connected = row.refreshTokenEnc !== null;
  const hold = !xeroSetUp()
    ? 'XERO_CLIENT_ID and XERO_CLIENT_SECRET are not set on the server.'
    : !connected
      ? 'Xero is not connected.'
      : row.needsReconnect
        ? 'Xero no longer accepts the CRM’s permission. An administrator has to connect it again, under Administration, “Xero”.'
        : !choicesMade(xeroChoicesOf(row), xeroListsOf(row))
          ? 'The accounts and tax rates are not chosen yet. An administrator does that under Administration, “Xero”.'
          : row.pausedUntil && row.pausedUntil > now
            ? 'Xero has asked the CRM to slow down. It goes on by itself in a while.'
            : null;
  return { on: connected && xeroSetUp(), name: row.tenantName, hold };
}

export async function xeroStand(db: DbOrTx, now: Date = new Date()): Promise<XeroStand> {
  return standOf(await loadConnection(db), now);
}

/** All of it, for the page on which an administrator sets it up. */
export interface XeroConnectionView extends XeroStand {
  connected: boolean;
  needsReconnect: boolean;
  isDemo: boolean;
  currency: string;
  connectedAt: Date;
  connectedBy: string | null;
  lastOkAt: Date | null;
  lastError: string | null;
  lists: XeroLists;
  listsReadAt: Date | null;
  choices: XeroChoices;
  /** Whether an invoice can be booked with them. */
  ready: boolean;
  /** How many invoices are there, wait to go over or to be taken out, and cannot be dealt with until somebody looks at them. */
  counts: { there: number; waiting: number; stopped: number };
}

function requireSettings(ctx: Ctx): void {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'admin.settings')) throw new ForbiddenError();
}

export async function getXeroConnection(ctx: Ctx): Promise<XeroConnectionView | null> {
  requireSettings(ctx);
  const row = await loadConnection(ctx.db);
  if (!row) return null;
  const by = row.connectedById ? await ctx.db.user.findUnique({ where: { id: row.connectedById }, select: { name: true } }) : null;
  const lists = xeroListsOf(row);
  const choices = xeroChoicesOf(row);
  const [there, waiting, stopped] = await Promise.all([
    ctx.db.xeroInvoice.count({ where: { want: 'PRESENT', state: 'DONE', tenantId: row.tenantId, xeroStatus: { notIn: ['VOIDED', 'DELETED'] } } }),
    ctx.db.xeroInvoice.count({ where: { state: 'WAITING' } }),
    ctx.db.xeroInvoice.count({ where: { state: 'STOPPED' } }),
  ]);
  return {
    ...standOf(row, nowOf(ctx)),
    connected: row.refreshTokenEnc !== null,
    needsReconnect: row.needsReconnect,
    isDemo: row.isDemo,
    currency: row.currency,
    connectedAt: row.connectedAt,
    connectedBy: by?.name ?? null,
    lastOkAt: row.lastOkAt,
    lastError: row.lastError,
    lists,
    listsReadAt: row.listsReadAt,
    choices,
    ready: choicesMade(choices, lists),
    counts: { there, waiting, stopped },
  };
}

/** An administrator says where the invoices are booked, and how they arrive. */
export async function saveXeroChoices(ctx: Ctx, input: Record<keyof XeroChoices, string>): Promise<void> {
  requireSettings(ctx);
  await inTx(ctx.db, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "XeroConnection" WHERE "id" = ${XERO_ROW} FOR UPDATE`;
    const row = await loadConnection(tx);
    if (!row) throw new ConflictError('Xero is not connected.');
    const before = xeroChoicesOf(row);
    // An arrival that is none of the two is said of the field, like an account that does not exist.
    const next: XeroChoices = { saleAccount: input.saleAccount, saleTaxType: input.saleTaxType, rebateAccount: input.rebateAccount, rebateTaxType: input.rebateTaxType, arriveAs: input.arriveAs as XeroArrival };
    const problems = choiceProblems(next, xeroListsOf(row));
    if (Object.keys(problems).length > 0) throw new ValidationError('Nothing was saved. Look at the fields that are marked.', problems as Record<string, string>);
    await tx.xeroConnection.update({ where: { id: XERO_ROW }, data: next });
    await audit(tx, ctx, { action: 'xero.settings', entityType: 'Setting', entityId: XERO_ROW, summary: 'Changed how invoices are booked in Xero', before, after: next });
  });
}

// ---------------------------------------------------------------------------
// Which invoices are to be there
// ---------------------------------------------------------------------------

/** What is noted of an invoice when it is asked for anew. */
const ASKED = { state: 'WAITING', problem: '', attempts: 0, nextAttemptAt: null, doneAt: null } as const;

/**
 * A new invoice goes to Xero by itself once an organisation is connected. Called in the
 * transaction that makes it. While the permission has lapsed it is noted as well: it goes over as
 * soon as somebody connects again. After somebody has disconnected Xero on purpose it is not.
 */
export async function queueForXero(tx: Tx, ctx: Ctx, invoiceId: string): Promise<void> {
  if (!(await xeroStand(tx, nowOf(ctx))).on) return;
  await tx.xeroInvoice.create({ data: { invoiceId, createdAt: nowOf(ctx) } });
}

/**
 * An invoice is not to be in Xero any more: it was voided here, or finance takes it out. One that
 * Xero was never asked about is simply not asked for. Called in the transaction that voids it.
 */
export async function withdrawFromXero(tx: Tx, invoiceId: string): Promise<void> {
  const unasked = await tx.xeroInvoice.deleteMany({ where: { invoiceId, calledAt: null } });
  if (unasked.count > 0) return;
  await tx.xeroInvoice.updateMany({ where: { invoiceId, NOT: { want: 'ABSENT', state: 'DONE' } }, data: { want: 'ABSENT', ...ASKED } });
}

async function forFinance<T>(ctx: Ctx, invoiceId: string, step: (tx: Tx, invoice: { number: string; status: string; orderId: string; orderNo: string; customerId: string; xero: XeroInvoice | null }) => Promise<T>): Promise<T> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'finance.invoices')) throw new ForbiddenError('Only finance makes and sends the invoices.');
  return inTx(ctx.db, async (tx) => {
    const found = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { orderId: true } });
    if (!found) throw new NotFoundError('Invoice not found.');
    // The order is locked first, as it is wherever its invoice changes.
    await lockOrder(tx, found.orderId);
    const row = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { xero: true, order: { select: { orderNo: true, customerId: true } } } });
    return step(tx, { number: row.number, status: row.status, orderId: row.orderId, orderNo: row.order.orderNo, customerId: row.order.customerId, xero: row.xero });
  });
}

/** Finance has an invoice made in Xero that is not there: one from before Xero was connected, or one that was taken out. */
export async function makeInXero(ctx: Ctx, input: { invoiceId: string }): Promise<void> {
  await forFinance(ctx, input.invoiceId, async (tx, invoice) => {
    if (invoice.status !== 'ISSUED') throw new ConflictError('This invoice has already been voided.');
    if (!(await xeroStand(tx, nowOf(ctx))).on) throw new ConflictError('Xero is not connected.');
    const standing = invoice.xero ? xeroStanding(invoice.xero) : null;
    if (standing === 'MADE' || standing === 'WAITING' || standing === 'STOPPED') throw new ConflictError('This invoice is in Xero already, or on its way there.');
    await tx.xeroInvoice.upsert({ where: { invoiceId: input.invoiceId }, create: { invoiceId: input.invoiceId, createdAt: nowOf(ctx) }, update: { want: 'PRESENT', ...ASKED } });
    await audit(tx, ctx, { action: 'xero.make', entityType: 'Invoice', entityId: input.invoiceId, orderId: invoice.orderId, customerId: invoice.customerId, summary: `${invoice.orderNo}: asked for invoice ${invoice.number} to be made in Xero` });
  });
}

/** Finance takes an invoice out of Xero that stays valid here, for example because somebody typed it there already. */
export async function takeOutOfXero(ctx: Ctx, input: { invoiceId: string }): Promise<void> {
  await forFinance(ctx, input.invoiceId, async (tx, invoice) => {
    const standing = invoice.xero ? xeroStanding(invoice.xero) : null;
    if (standing !== 'MADE' && standing !== 'WAITING' && standing !== 'STOPPED') throw new ConflictError('This invoice is not in Xero.');
    await withdrawFromXero(tx, input.invoiceId);
    await audit(tx, ctx, { action: 'xero.take_out', entityType: 'Invoice', entityId: input.invoiceId, orderId: invoice.orderId, customerId: invoice.customerId, summary: `${invoice.orderNo}: asked for invoice ${invoice.number} to be taken out of Xero` });
  });
}

/** Finance has put right what was in the way, or does not want to wait for the next try. */
export async function tryXeroAgain(ctx: Ctx, input: { invoiceId: string }): Promise<void> {
  await forFinance(ctx, input.invoiceId, async (tx, invoice) => {
    if (!invoice.xero || invoice.xero.state === 'DONE') throw new ConflictError('Nothing about this invoice is waiting for Xero.');
    await tx.xeroInvoice.update({ where: { invoiceId: input.invoiceId }, data: ASKED });
    await audit(tx, ctx, { action: 'xero.again', entityType: 'Invoice', entityId: input.invoiceId, orderId: invoice.orderId, customerId: invoice.customerId, summary: `${invoice.orderNo}: asked Xero again about invoice ${invoice.number}` });
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** How an invoice stands in Xero, for the pages. */
export interface XeroMark {
  standing: XeroStanding;
  /** Xero's own word for it: a draft, approved, paid. Empty when it is not there. */
  status: string;
  /** It is paid there, and Xero voids nothing that is. */
  paid: boolean;
  /** Its number in Xero where that is not the one here. Empty: it is the same. */
  number: string;
  /** Why it has not gone through yet. Empty: nothing is in the way. */
  problem: string;
  /** When it is tried again by itself. Null: within a minute, or not at all. */
  nextTryAt: Date | null;
  /** Its page in Xero. Null: not there, or in another organisation than the one connected now. */
  href: string | null;
}

/** How the invoices of a list stand in Xero, by the id of the invoice. Those nobody wanted there have no entry. */
export async function xeroMarks(db: DbOrTx, invoiceIds: readonly string[], now: Date): Promise<Map<string, XeroMark>> {
  if (invoiceIds.length === 0) return new Map();
  const records = await db.xeroInvoice.findMany({ where: { invoiceId: { in: [...invoiceIds] } }, include: { invoice: { select: { number: true } } } });
  if (records.length === 0) return new Map();
  const connection = await loadConnection(db);
  const { hold } = standOf(connection, now);
  return new Map(
    records.map((r) => {
      const standing = xeroStanding(r);
      const waits = standing === 'WAITING' || standing === 'LEAVING';
      const there = standing === 'MADE' || standing === 'STOPPED' || standing === 'STUCK';
      return [
        r.invoiceId,
        {
          standing,
          status: standing === 'MADE' ? (XERO_STATUS_LABEL[r.xeroStatus] ?? r.xeroStatus) : '',
          paid: r.xeroStatus === 'PAID',
          number: there && r.xeroNumber && r.xeroNumber !== r.invoice.number ? r.xeroNumber : '',
          problem: waits ? (hold ?? r.problem) : r.problem,
          nextTryAt: waits && !hold && r.problem && r.nextAttemptAt && r.nextAttemptAt > now ? r.nextAttemptAt : null,
          href: there && r.xeroInvoiceId && connection && r.tenantId === connection.tenantId ? xeroInvoiceLink(connection.shortCode, r.xeroInvoiceId) : null,
        },
      ];
    }),
  );
}

/** An invoice that Xero and the CRM do not agree on until somebody has looked at it. */
export interface StoppedInXero {
  orderId: string;
  orderNo: string;
  number: string;
  /** It was voided or taken out here, and is still there. */
  leaving: boolean;
  reason: string;
}

export async function stoppedInXero(db: DbOrTx): Promise<StoppedInXero[]> {
  const rows = await db.xeroInvoice.findMany({ where: { state: 'STOPPED' }, include: { invoice: { select: { number: true, orderId: true, order: { select: { orderNo: true } } } } }, orderBy: [{ createdAt: 'asc' }, { invoiceId: 'asc' }] });
  return rows.map((r) => ({ orderId: r.invoice.orderId, orderNo: r.invoice.order.orderNo, number: r.invoice.number, leaving: r.want === 'ABSENT', reason: r.problem }));
}
