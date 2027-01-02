// Making the CRM's invoices in Xero, and taking out those that were voided here. Which ones are to
// be there is noted by the steps finance takes (packages/core/src/services/xero.ts); this does it.
//
// Three rules hold whatever goes wrong. An invoice is never in Xero twice: before one is made, its
// number is looked up there. What somebody typed in Xero is never changed or removed: only an
// invoice that is recognisably ours is. And nothing is given up in silence: what cannot be done
// waits and is tried again, or stops with the reason, and finance is told.
import { randomUUID } from 'node:crypto';
import type { Prisma, XeroConnection } from '@bluven/db';
import {
  XERO_ROW,
  addWorkingDays,
  balanceDueOn,
  choicesMade,
  financeHref,
  formatAddress,
  getConfig,
  getOperationsSettings,
  goneInXero,
  nowOf,
  notifyFinance,
  sumsDiffer,
  systemCtx,
  withJobLock,
  xeroChoicesOf,
  xeroLines,
  xeroListsOf,
  type CompanyDetails,
  type Ctx,
} from '@bluven/core';
import { XeroError, type NewXeroContact, type XeroApi, type InvoiceInXero } from './client';
import { noteXeroTrouble, refreshXeroLists, xeroApiFor, xeroSettings, type XeroDeps } from './connection';

const LOCK_KEY = 760701;
/**
 * How many are dealt with in one go. Making one takes about four requests, and Xero takes sixty a
 * minute: what is left over goes a minute later.
 */
const AT_ONCE = 10;
/** How long to wait before each further try, when Xero could not be reached. After the last one it goes on every hour. */
const RETRY_MINUTES = [1, 2, 5, 15, 60];
/** How often the accounts and tax rates are read again. It also keeps the permission alive, which ends when it is not used for sixty days. */
const LISTS_EVERY_MS = 24 * 3_600_000;
/** How often it is asked what has become of the invoices: approved, paid, or removed there. */
const STATUSES_EVERY_MS = 30 * 60_000;
/** How many are asked about in one request, and how many requests in one go. */
const STATUSES_AT_ONCE = 40;
const STATUS_REQUESTS = 5;
/** How many that an answer leaves out are asked about one by one. */
const SINGLE_REQUESTS = 5;

export interface XeroRun {
  made: number;
  takenOut: number;
  /** Not done this time; tried again by itself. */
  waiting: number;
  /** Cannot be done until somebody has seen to it. Finance is told. */
  stopped: number;
  /** What is wrong with the connection as a whole. */
  trouble: string | null;
}

const WITH_ALL = {
  invoice: {
    include: {
      order: {
        select: {
          id: true, orderNo: true, customerId: true, jobDoneAt: true, property: true,
          formerNos: { select: { orderNo: true } },
          opsJob: { select: { installDate: true } },
          customer: { select: { emails: { select: { email: true, isPrimary: true, unconfirmed: true }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } } },
        },
      },
    },
  },
} satisfies Prisma.XeroInvoiceInclude;
type Due = Prisma.XeroInvoiceGetPayload<{ include: typeof WITH_ALL }>;

/** Something only a person can put right. The message goes onto the invoice's page. */
class Stop extends Error {}

/** A name as Xero takes it: no angle brackets or quotation marks, no double spaces, and room for an order number after it. */
export function xeroContactName(name: string): string {
  return name.replace(/[<>"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200).trim() || 'Customer';
}

/** Whether an invoice in Xero is the one the CRM made: it links to the order, or carries its number as the reference. */
function isOurs(inXero: InvoiceInXero, invoice: Due['invoice']): boolean {
  const { order } = invoice;
  return inXero.url.endsWith(financeHref(order.id)) || [order.orderNo, ...order.formerNos.map((f) => f.orderNo)].includes(inXero.reference);
}

/** How often one invoice can be made in Xero, having been taken out again each time. */
const MOST_TIMES = 9;

/**
 * The invoice as it is in Xero now, or the number it can be made with. Xero keeps the number of an
 * invoice that was deleted or voided there, so one that is made again gets "-2" after it.
 */
async function lookUp(api: XeroApi, connection: XeroConnection, record: Due): Promise<{ inXero: InvoiceInXero } | { inXero: null; free: string | null }> {
  const { number } = record.invoice;
  const known = record.xeroInvoiceId && record.tenantId === connection.tenantId ? await api.invoice(record.xeroInvoiceId) : null;
  if (known && !goneInXero(known.status)) return { inXero: known };
  // The answer to an earlier try may have been lost on its way, so what is there is looked up by the number.
  const numbers = [number, ...Array.from({ length: MOST_TIMES - 1 }, (_, i) => `${number}-${i + 2}`)];
  const there = await api.invoicesNumbered(numbers);
  const ours = there.find((b) => !goneInXero(b.status) && isOurs(b, record.invoice));
  if (ours) return { inXero: ours };
  if (record.want === 'PRESENT' && there.some((b) => b.number === number && !goneInXero(b.status))) throw new Stop(`Xero already has another invoice with the number ${number}. Look at it there, then try again.`);
  const taken = new Set([...there.map((b) => b.number), ...(known ? [known.number] : [])]);
  return { inXero: null, free: numbers.find((n) => !taken.has(n)) ?? null };
}

/** The address as Xero keeps one. Finance may have typed another than the order's: that one goes over as it stands. */
function addressOf(invoice: Due['invoice']): NewXeroContact['address'] {
  const p = invoice.order.property;
  const lines = invoice.billToAddress.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  if (p && lines.join(', ') === formatAddress(p)) return { lines: [p.addressLine1, p.addressLine2].filter((line) => line !== ''), city: p.suburb, region: p.state, postcode: p.postcode };
  return { lines, city: '', region: '', postcode: '' };
}

/** The postcodes that say where the customer is: the order's, and the one at the end of the address on the invoice. */
function postcodesOf(invoice: Due['invoice']): string[] {
  return [invoice.order.property?.postcode ?? '', invoice.billToAddress.match(/\b\d{4}\b/g)?.at(-1) ?? ''].filter((p) => p !== '');
}

/**
 * Whose invoice it is in Xero. The contact of an earlier invoice to the same customer, or one with
 * the same name that is not somebody else: a different e-mail address says that it is, and where
 * none is on record there, a different postcode. Names are unique in Xero, so that a second
 * customer of the same name gets the order's number after it.
 */
async function contactFor(ctx: Ctx, api: XeroApi, connection: XeroConnection, record: Due): Promise<string> {
  const { invoice } = record;
  const { order } = invoice;
  const earlier = await ctx.db.xeroInvoice.findFirst({
    where: { tenantId: connection.tenantId, contactId: { not: null }, invoice: { billToName: invoice.billToName, order: { customerId: order.customerId } } },
    orderBy: [{ createdAt: 'desc' }, { invoiceId: 'desc' }],
    select: { contactId: true },
  });
  const before = earlier?.contactId ? await api.contact(earlier.contactId) : null;
  if (before?.status === 'ACTIVE') return before.id;

  const name = xeroContactName(invoice.billToName);
  const emails = order.customer.emails.map((e) => e.email.toLowerCase());
  const here = postcodesOf(invoice);
  const same = await api.contactsNamed(name);
  const them = same.find((c) => c.status === 'ACTIVE' && (c.email ? emails.includes(c.email) : c.postcodes.length === 0 || here.length === 0 || c.postcodes.some((p) => here.includes(p))));
  if (them) return them.id;
  const free = same.length === 0 ? name : `${name} (${order.orderNo})`;
  const taken = same.length === 0 ? undefined : (await api.contactsNamed(free)).find((c) => c.status === 'ACTIVE');
  if (taken) return taken.id;
  const email = order.customer.emails.find((e) => !e.unconfirmed)?.email ?? '';
  return (await api.createContact({ name: free, email, address: addressOf(invoice) }, randomUUID())).id;
}

/**
 * The day it is to be paid by, which Xero needs of an approved invoice and goes by when it lists
 * what is overdue. The customer is asked for the balance once the job is done and has the working
 * days of the settings from there. Before that they are counted from the day it is planned for, or
 * from the invoice.
 */
async function dueOn(ctx: Ctx, invoice: Due['invoice']): Promise<Date> {
  const settings = await getOperationsSettings(ctx.db);
  const { jobDoneAt, opsJob } = invoice.order;
  const planned = opsJob?.installDate && opsJob.installDate > invoice.issuedOn ? opsJob.installDate : invoice.issuedOn;
  const due = balanceDueOn(jobDoneAt, settings, getConfig().timeZone) ?? addWorkingDays(planned, settings.balanceDays);
  return due > invoice.issuedOn ? due : invoice.issuedOn;
}

/** Makes the invoice there, under the number that is free. */
async function create(ctx: Ctx, api: XeroApi, connection: XeroConnection, record: Due, number: string | null): Promise<InvoiceInXero> {
  if (!number) throw new Stop('This invoice was made in Xero and taken out again too often. Make a new one in its place.');
  const { invoice } = record;
  const choices = xeroChoicesOf(connection);
  const contactId = await contactFor(ctx, api, connection, record);
  const link = `${getConfig().appUrl}${financeHref(invoice.orderId)}`;
  const inXero = await api.createInvoice(
    {
      number,
      contactId,
      reference: invoice.order.orderNo,
      url: link.startsWith('https://') ? link : null,
      issuedOn: invoice.issuedOn,
      dueOn: await dueOn(ctx, invoice),
      status: choices.arriveAs,
      lines: xeroLines(invoice, (invoice.seller as unknown as CompanyDetails).legalName, choices),
    },
    randomUUID(),
  );
  return { ...inXero, contactId: inXero.contactId || contactId };
}

/** Makes sure the invoice is there, as it is here. */
async function make(ctx: Ctx, api: XeroApi, connection: XeroConnection, record: Due): Promise<void> {
  const there = await lookUp(api, connection, record);
  const inXero = there.inXero ? there.inXero : await create(ctx, api, connection, record, there.free);
  await keep(ctx, connection, record, inXero);
  const differ = sumsDiffer(record.invoice, inXero);
  if (differ) throw new Stop(differ);
}

/** Makes sure the invoice is not there any more. */
async function takeOut(ctx: Ctx, api: XeroApi, connection: XeroConnection, record: Due): Promise<void> {
  if (record.xeroInvoiceId && record.tenantId !== connection.tenantId) throw new Stop('This invoice was made in another organisation than the one that is connected now. Void it there by hand.');
  const { inXero } = await lookUp(api, connection, record);
  if (!inXero) return;
  if (inXero.status === 'PAID' || inXero.settledCents > 0) throw new Stop('The invoice has payments or credits on it in Xero, so it cannot be voided. Remove them there first, then try again.');
  const closed = await api.closeInvoice(inXero.id, inXero.status === 'DRAFT' || inXero.status === 'SUBMITTED' ? 'DELETED' : 'VOIDED', randomUUID());
  await keep(ctx, connection, record, { ...closed, contactId: closed.contactId || inXero.contactId });
}

/** What is known of it in Xero, kept whatever has been asked of it in the meantime. */
async function keep(ctx: Ctx, connection: XeroConnection, record: Due, inXero: InvoiceInXero): Promise<void> {
  await ctx.db.xeroInvoice.updateMany({ where: { invoiceId: record.invoiceId }, data: { tenantId: connection.tenantId, xeroInvoiceId: inXero.id, xeroNumber: inXero.number, xeroStatus: inXero.status, ...(inXero.contactId ? { contactId: inXero.contactId } : {}) } });
}

/** Deals with one. Says how it went, and passes on what concerns the connection as a whole. */
async function dealWith(ctx: Ctx, api: XeroApi, connection: XeroConnection, record: Due): Promise<'done' | 'stopped' | 'passed'> {
  const now = nowOf(ctx);
  const again = new Date(now.getTime() + RETRY_MINUTES[Math.min(record.attempts, RETRY_MINUTES.length - 1)]! * 60_000);
  // Noted before Xero is asked. Should this process stop half way, the next one knows that something
  // may be there, and somebody who voids the invoice right now has it taken out again.
  const mine = { invoiceId: record.invoiceId, want: record.want, state: 'WAITING' };
  const taken = await ctx.db.xeroInvoice.updateMany({ where: { ...mine, updatedAt: record.updatedAt }, data: { attempts: { increment: 1 }, calledAt: record.calledAt ?? now, nextAttemptAt: again } });
  if (taken.count === 0) return 'passed';
  const present = record.want === 'PRESENT';
  try {
    await (present ? make : takeOut)(ctx, api, connection, record);
    await ctx.db.xeroInvoice.updateMany({ where: mine, data: { state: 'DONE', problem: '', attempts: 0, nextAttemptAt: null, doneAt: now } });
    return 'done';
  } catch (e) {
    if (e instanceof XeroError && e.trouble !== 'refused') {
      // It is not this invoice that is at fault.
      await ctx.db.xeroInvoice.updateMany({ where: mine, data: { problem: e.message.slice(0, 500), ...(e.trouble === 'away' ? {} : { attempts: record.attempts, nextAttemptAt: null }) } });
      throw e;
    }
    if (!(e instanceof Stop) && !(e instanceof XeroError)) {
      // Unforeseen. Thrown on, it would hold up every invoice after this one.
      console.error(`[xero] invoice ${record.invoice.number} could not be dealt with`, e);
      await ctx.db.xeroInvoice.updateMany({ where: mine, data: { problem: 'Something went wrong in the CRM. It is tried again by itself.' } });
      return 'passed';
    }
    const problem = (e instanceof Stop ? e.message : `Xero did not accept it: ${e.message}`).slice(0, 500);
    const stopped = await ctx.db.xeroInvoice.updateMany({ where: mine, data: { state: 'STOPPED', problem, nextAttemptAt: null } });
    if (stopped.count === 0) return 'passed';
    const { number, order } = record.invoice;
    await notifyFinance(ctx.db, ctx, {
      type: 'payment.xero_stopped',
      title: present ? `${order.orderNo}: invoice ${number} could not be made in Xero` : `${order.orderNo}: invoice ${number} could not be taken out of Xero`,
      body: problem,
      href: financeHref(order.id),
      orderId: order.id,
    });
    return 'stopped';
  }
}

/** What has become of the invoices in Xero since: approved or paid, or deleted by somebody there. */
async function readStatuses(ctx: Ctx, api: XeroApi, connection: XeroConnection): Promise<void> {
  const open = await ctx.db.xeroInvoice.findMany({
    where: { tenantId: connection.tenantId, want: 'PRESENT', state: 'DONE', xeroInvoiceId: { not: null }, xeroStatus: { in: ['DRAFT', 'SUBMITTED', 'AUTHORISED'] } },
    orderBy: [{ createdAt: 'desc' }, { invoiceId: 'desc' }],
    take: STATUSES_AT_ONCE * STATUS_REQUESTS,
    select: { invoiceId: true, xeroInvoiceId: true, xeroStatus: true },
  });
  let singles = SINGLE_REQUESTS;
  for (let i = 0; i < open.length; i += STATUSES_AT_ONCE) {
    const some = open.slice(i, i + STATUSES_AT_ONCE);
    const now = await api.statuses(some.map((r) => r.xeroInvoiceId!));
    for (const r of some) {
      let status = now.get(r.xeroInvoiceId!);
      // Left out of the list, it may have been deleted. That is only believed of an answer about itself.
      if (!status && singles-- > 0) status = (await api.invoice(r.xeroInvoiceId!))?.status || 'DELETED';
      if (status && status !== r.xeroStatus) await ctx.db.xeroInvoice.updateMany({ where: { invoiceId: r.invoiceId, xeroInvoiceId: r.xeroInvoiceId, xeroStatus: r.xeroStatus }, data: { xeroStatus: status } });
    }
  }
  await ctx.db.xeroConnection.updateMany({ where: { id: XERO_ROW }, data: { statusesReadAt: nowOf(ctx) } });
}

const isDue = (last: Date | null, everyMs: number, now: Date): boolean => !last || now.getTime() - last.getTime() >= everyMs;

/**
 * One round of what there is to do in Xero. Invoices wait for the accounts to be chosen; taking one
 * out does not. Returns null when another process is already at it.
 */
export async function syncXeroInvoices(base: Ctx, deps: XeroDeps = {}): Promise<XeroRun | null> {
  const ctx = base.actor.kind === 'system' ? base : systemCtx(base.db, 'Xero', base.now);
  return withJobLock(ctx.db, LOCK_KEY, async () => {
    const run: XeroRun = { made: 0, takenOut: 0, waiting: 0, stopped: 0, trouble: null };
    const load = () => ctx.db.xeroConnection.findUnique({ where: { id: XERO_ROW } });
    let connection = await load();
    const now = nowOf(ctx);
    if (!xeroSettings() || !connection?.refreshTokenEnc || connection.needsReconnect || (connection.pausedUntil && connection.pausedUntil > now)) return run;
    const api = xeroApiFor(ctx.db, connection, deps, () => nowOf(ctx));
    try {
      if (isDue(connection.listsReadAt, LISTS_EVERY_MS, now)) {
        await refreshXeroLists(ctx.db, connection, api, now);
        connection = (await load()) ?? connection;
      }
      const ready = choicesMade(xeroChoicesOf(connection), xeroListsOf(connection));
      const due = await ctx.db.xeroInvoice.findMany({
        where: { state: 'WAITING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }], ...(ready ? {} : { want: 'ABSENT' }) },
        // The voided ones first: the invoice that takes their place may be right behind them.
        orderBy: [{ want: 'asc' }, { createdAt: 'asc' }, { invoiceId: 'asc' }],
        take: AT_ONCE,
        include: WITH_ALL,
      });
      for (const record of due) {
        const how = await dealWith(ctx, api, connection, record);
        if (how === 'stopped') run.stopped++;
        else if (how === 'passed') run.waiting++;
        else if (record.want === 'PRESENT') run.made++;
        else run.takenOut++;
      }
      if (isDue(connection.statusesReadAt, STATUSES_EVERY_MS, now)) await readStatuses(ctx, api, connection);
      await ctx.db.xeroConnection.updateMany({ where: { id: XERO_ROW }, data: { lastOkAt: now, lastError: null, pausedUntil: null } });
    } catch (e) {
      if (!(e instanceof XeroError)) throw e;
      await noteXeroTrouble(ctx, e);
      run.trouble = e.message;
    }
    return run;
  });
}
