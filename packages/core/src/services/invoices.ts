// Invoices: finance makes one for an order, and the customer gets it by itself once the final
// payment is confirmed. The company's details stand on every one of them; an administrator fills
// them in. An invoice that was made is never changed. One that is wrong is voided and a new one
// made in its place, with a number of its own.
import { Readable } from 'node:stream';
import { Prisma, type DbOrTx, type Invoice, type Tx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, inTx, nowOf, type Ctx } from '../context';
import {
  agreedTotalCents,
  NO_COMPANY_DETAILS,
  can,
  companyDetailsComplete,
  formatAddress,
  formatCents,
  fullName,
  invoiceBalance,
  invoicePayments,
  invoiceSums,
  isAbn,
  normalizeEmailAddress,
  rebateApplies,
  seesInvoiceLists,
  seesInvoices,
  todayDateOnly,
  unprintable,
  whyNoInvoice,
  type CompanyDetails,
  type InvoiceFacts,
  type InvoicePayment,
  type OrderStage,
  type SideState,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { writeInvoicePdf } from '../invoice-pdf';
import { addActivity } from './activity';
import { audit } from './audit';
import { attachStaged, cleanupStaged, stageUpload, supersedeDocuments, type StagedFile } from './documents';
import { NO_INVOICE_MAILBOX, getOperationsSettings, noticeMailbox, queueNotice, type QueueOutcome } from './notices';
import { notifyFinance, notifyRoles } from './notify';
import { loadOrderState, lockOrder, nextYearlyNo, type OrderState } from './orders';
import { AGREED_PRICE, DOC_TYPE } from './reference';
import { queueForXero, stoppedInXero, withdrawFromXero, xeroMarks, xeroStand, type StoppedInXero, type XeroMark, type XeroStand } from './xero';

// ---------------------------------------------------------------------------
// The company's details
// ---------------------------------------------------------------------------

const COMPANY_KEY = 'company';
/** How much of each may be typed. */
const COMPANY_LIMITS: Record<keyof CompanyDetails, number> = { legalName: 120, abn: 20, address: 300, email: 200, phone: 40, accountName: 120, bsb: 10, accountNumber: 20, footer: 600 };

export async function getCompanyDetails(db: DbOrTx): Promise<CompanyDetails> {
  const row = await db.setting.findUnique({ where: { key: COMPANY_KEY } });
  const v = (typeof row?.value === 'object' && row.value !== null ? row.value : {}) as Partial<Record<keyof CompanyDetails, unknown>>;
  return Object.fromEntries(Object.keys(NO_COMPANY_DETAILS).map((k) => [k, typeof v[k as keyof CompanyDetails] === 'string' ? v[k as keyof CompanyDetails] : ''])) as unknown as CompanyDetails;
}

export async function updateCompanyDetails(ctx: Ctx, input: CompanyDetails): Promise<CompanyDetails> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'admin.settings')) throw new ForbiddenError();
  const errors = new FieldErrors();
  const typed = Object.fromEntries((Object.keys(NO_COMPANY_DETAILS) as (keyof CompanyDetails)[]).map((k) => [k, (input[k] ?? '').replace(/\r\n?/g, '\n').trim()])) as unknown as CompanyDetails;
  const next: CompanyDetails = { ...typed, abn: typed.abn.replace(/\s+/g, ''), bsb: typed.bsb.replace(/[\s-]+/g, ''), accountNumber: typed.accountNumber.replace(/[\s-]+/g, ''), email: typed.email ? (normalizeEmailAddress(typed.email) ?? '') : '' };
  for (const key of Object.keys(COMPANY_LIMITS) as (keyof CompanyDetails)[]) {
    if (typed[key].length > COMPANY_LIMITS[key]) errors.add(key, `Use at most ${COMPANY_LIMITS[key]} characters.`);
    const strange = unprintable(typed[key]);
    if (strange.length > 0) errors.add(key, `These characters cannot be printed on an invoice: ${strange.slice(0, 5).join(' ')}. Use Latin letters.`);
  }
  if (!next.legalName) errors.add('legalName', 'Enter the company’s registered name.');
  if (!isAbn(next.abn)) errors.add('abn', 'Enter the ABN: eleven digits. This number is not a valid one.');
  if (typed.email && !next.email) errors.add('email', 'Enter a valid e-mail address, or leave it empty.');
  // Half of a bank account would send money nowhere.
  if (next.bsb && !/^\d{6}$/.test(next.bsb)) errors.add('bsb', 'A BSB has six digits.');
  if (next.accountNumber && !/^\d{4,10}$/.test(next.accountNumber)) errors.add('accountNumber', 'Enter the account number: digits only.');
  if (next.bsb && !next.accountNumber) errors.add('accountNumber', 'Enter the account number as well, or clear the BSB.');
  if (next.accountNumber && !next.bsb) errors.add('bsb', 'Enter the BSB as well, or clear the account number.');
  errors.throwIfAny();
  return inTx(ctx.db, async (tx) => {
    const before = await getCompanyDetails(tx);
    const value = next as unknown as Prisma.InputJsonValue;
    await tx.setting.upsert({ where: { key: COMPANY_KEY }, create: { key: COMPANY_KEY, value, updatedById: actorId(ctx) }, update: { value, updatedById: actorId(ctx) } });
    await audit(tx, ctx, { action: 'settings.update', entityType: 'Setting', entityId: COMPANY_KEY, summary: 'Updated the company’s details for invoices', before, after: next });
    return next;
  });
}

// ---------------------------------------------------------------------------
// What is known of an order
// ---------------------------------------------------------------------------

interface OrderFacts extends Omit<InvoiceFacts, 'company'> {
  /** The deposit operations has confirmed. */
  deposit: { amountCents: number; receivedOn: Date | null } | null;
  /** The final payment, once it is confirmed. */
  final: { amountCents: number | null; receivedOn: Date | null } | null;
  /** The rebate as operations noted it, for whoever fills in the invoice to compare with. */
  notedRebateCents: number | null;
  live: Invoice | null;
}

/** "Supply and installation of the system …", with the goods on the job's list. */
function describeJob(address: string, title: string, goods: readonly { quantity: number; name: string }[]): string {
  const lines = goods.map((g) => `${g.quantity} x ${g.name}`);
  return [`Supply and installation at ${address}`, ...(lines.length > 0 ? lines : title ? [title] : [])].join('\n');
}

async function loadFacts(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, OrderFacts>> {
  if (orderIds.length === 0) return new Map();
  const orders = await db.order.findMany({
    where: { id: { in: [...orderIds] } },
    select: {
      id: true,
      completedAt: true,
      hasRebate: true,
      customer: { select: { firstName: true, lastName: true } },
      property: true,
      opsJob: { select: { finalAmountCents: true, finalReceivedOn: true, rebateAmountCents: true } },
      quotes: { where: { isAccepted: true }, take: 1, select: { ...AGREED_PRICE, title: true } },
      deposits: { where: { status: 'CONFIRMED' }, take: 1, select: { amountCents: true, receivedAmountCents: true, receivedOn: true } },
      equipment: { where: { kind: 'GOODS' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { quantity: true, text: true, equipment: { select: { name: true } } } },
      invoices: { where: { status: 'ISSUED' }, take: 1 },
    },
  });
  return new Map(
    orders.map((o) => {
      const address = formatAddress(o.property);
      const deposit = o.deposits[0];
      return [
        o.id,
        {
          payableCents: agreedTotalCents(o.quotes[0]),
          rebateApplies: rebateApplies(o.hasRebate),
          billToName: fullName(o.customer),
          billToAddress: address,
          description: describeJob(address, o.quotes[0]?.title ?? '', o.equipment.map((g) => ({ quantity: g.quantity, name: g.equipment?.name ?? g.text }))),
          deposit: deposit ? { amountCents: deposit.receivedAmountCents ?? deposit.amountCents, receivedOn: deposit.receivedOn } : null,
          final: o.completedAt && o.opsJob ? { amountCents: o.opsJob.finalAmountCents, receivedOn: o.opsJob.finalReceivedOn } : null,
          notedRebateCents: o.opsJob?.rebateAmountCents ?? null,
          live: o.invoices[0] ?? null,
        },
      ];
    }),
  );
}

/** What was agreed, where an invoice is for something else. */
const otherThanAgreed = (invoicedCents: number, agreedCents: number | null): number | null => (agreedCents !== null && agreedCents > 0 && agreedCents !== invoicedCents ? agreedCents : null);

/** Tells finance that the invoice of an order is for another amount than the customer has agreed to by now. Called where that amount changes. */
export async function tellInvoiceDiffers(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id' | 'orderNo'>): Promise<void> {
  const facts = (await loadFacts(tx, [order.id])).get(order.id);
  const agreed = facts?.live ? otherThanAgreed(facts.live.payableCents, facts.payableCents) : null;
  if (!facts?.live || agreed === null) return;
  await notifyRoles(tx, ctx, ['FINANCE'], {
    type: 'invoice.differs',
    title: `${order.orderNo}: the invoice no longer matches what the customer agreed to`,
    body: `${facts.live.number} is for ${formatCents(facts.live.payableCents)}, and the price is ${formatCents(agreed)} now. Make a new one in its place.`,
    href: `/finance/orders/${order.id}`,
    orderId: order.id,
  });
}

/** What will happen with an order's invoice when the final payment is confirmed. */
export interface InvoiceOutlook {
  /** The customer is to get it by itself. Off: the switch in the settings is off. */
  automatic: boolean;
  /** Its number, when it has been made. */
  number: string | null;
  /** Why the CRM cannot make one by itself. Null: it can, or one is there. */
  missing: string | null;
}

export async function invoiceOutlooks(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, InvoiceOutlook>> {
  const settings = await getOperationsSettings(db);
  const company = await getCompanyDetails(db);
  const facts = await loadFacts(db, orderIds);
  return new Map([...facts].map(([id, f]) => [id, { automatic: settings.notices.INVOICE.enabled, number: f.live?.number ?? null, missing: f.live ? null : whyNoInvoice({ company, ...f }) }]));
}

// ---------------------------------------------------------------------------
// Making one
// ---------------------------------------------------------------------------

/** The stages in which an order can have an invoice made: from the day operations accepts it. */
const INVOICE_STAGES: readonly OrderStage[] = ['IN_PROGRESS', 'INSTALLED', 'COMPLETED'];

function requireFinance(ctx: Ctx): void {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'finance.invoices')) throw new ForbiddenError('Only finance makes and sends the invoices.');
}

async function lockForInvoice(tx: Tx, orderId: string): Promise<OrderState> {
  await lockOrder(tx, orderId);
  const order = await loadOrderState(tx, orderId);
  if (!order || !order.firstPushedAt) throw new NotFoundError('Order not found.');
  if (order.sideState !== 'NONE') throw new ConflictError(`This order is ${order.sideState === 'CANCELLED' ? 'cancelled' : 'not active'}.`);
  if (!INVOICE_STAGES.includes(order.stage)) throw new ConflictError('An invoice can be made once operations has accepted the order.');
  return order;
}

/** Numbers run through a year without a gap that is not a voided invoice. */
const nextInvoiceNo = (tx: Tx, now: Date): Promise<string> => nextYearlyNo(tx, now, 'INV', 'invoiceNo');

const paymentsOf = (invoice: Pick<Invoice, 'payableCents'>, facts: Pick<OrderFacts, 'deposit' | 'final'>): InvoicePayment[] => invoicePayments({ payableCents: invoice.payableCents, deposit: facts.deposit, final: facts.final });

/**
 * Writes the file of an invoice with what has been paid by now, and files it on the order in place
 * of the one before. A file that would come out the same is left as it is. What it puts on disk is
 * added to `written`, for the caller to clear away when the transaction fails.
 */
async function writeInvoiceFile(tx: Tx, ctx: Ctx, order: OrderState, invoice: Invoice, payments: InvoicePayment[], written: StagedFile[]): Promise<Invoice> {
  const pdf = await writeInvoicePdf({
    number: invoice.number,
    orderNo: order.orderNo,
    issuedOn: invoice.issuedOn,
    seller: invoice.seller as unknown as CompanyDetails,
    billToName: invoice.billToName,
    billToAddress: invoice.billToAddress,
    description: invoice.description,
    payableCents: invoice.payableCents,
    rebateCents: invoice.rebateCents,
    payments,
    madeAt: invoice.createdAt,
  });
  const file = await stageUpload(Readable.from([pdf]), `${invoice.number}.pdf`);
  written.push(file);
  const before = invoice.documentId ? await tx.document.findUnique({ where: { id: invoice.documentId } }) : null;
  if (before && !before.deletedAt && before.sha256 === file.sha256) {
    await cleanupStaged(file);
    return invoice;
  }
  const type = await tx.documentType.findUniqueOrThrow({ where: { key: DOC_TYPE.invoice } });
  const doc = await attachStaged(tx, ctx, order, file, {
    type,
    replaces: before,
    opsSide: true,
    summary: before ? `Invoice ${invoice.number} written again with what has been paid` : `Invoice ${invoice.number} made: ${formatCents(invoice.payableCents)}`,
  });
  return tx.invoice.update({ where: { id: invoice.id }, data: { documentId: doc.id } });
}

interface NewInvoice {
  issuedOn: Date;
  billToName: string;
  billToAddress: string;
  description: string;
  payableCents: number;
  rebateCents: number;
  automatic: boolean;
}

/** `inXero`: whether it is made in Xero as well, where an organisation is connected. */
async function createInvoice(tx: Tx, ctx: Ctx, order: OrderState, company: CompanyDetails, input: NewInvoice, payments: Pick<OrderFacts, 'deposit' | 'final'>, written: StagedFile[], inXero = true): Promise<Invoice> {
  const now = nowOf(ctx);
  const { gstCents } = invoiceSums(input);
  const row = await tx.invoice.create({
    data: { id: newId('inv'), orderId: order.id, number: await nextInvoiceNo(tx, now), ...input, gstCents, seller: company as unknown as Prisma.InputJsonValue, createdById: actorId(ctx), createdAt: now },
  });
  const invoice = await writeInvoiceFile(tx, ctx, order, row, paymentsOf(row, payments), written);
  if (inXero) await queueForXero(tx, ctx, invoice.id);
  await audit(tx, ctx, {
    action: 'invoice.create',
    entityType: 'Invoice',
    entityId: invoice.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: invoice ${invoice.number} made, ${formatCents(invoice.payableCents)}`,
    after: { number: invoice.number, ...input, gstCents },
  });
  return invoice;
}

async function voidLive(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id' | 'orderNo' | 'customerId'>, invoice: Invoice, reason: string): Promise<void> {
  await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'VOID', voidedAt: nowOf(ctx), voidedById: actorId(ctx), voidReason: reason } });
  await supersedeDocuments(tx, ctx, order.id, DOC_TYPE.invoice);
  // One that is still waiting to go out does not go out any more.
  await tx.customerNotice.updateMany({
    where: { orderId: order.id, kind: 'INVOICE', status: 'PENDING', payload: { path: ['invoiceId'], equals: invoice.id } },
    data: { status: 'SKIPPED', nextAttemptAt: null, note: 'The invoice was voided before this went out.' },
  });
  await withdrawFromXero(tx, invoice.id);
  await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'DOCUMENT', summary: `Invoice ${invoice.number} voided: ${reason}`, opsSide: true });
  await audit(tx, ctx, { action: 'invoice.void', entityType: 'Invoice', entityId: invoice.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: invoice ${invoice.number} voided (${reason})`, before: { status: 'ISSUED' }, after: { status: 'VOID', reason } });
}

/** Runs a step that writes invoice files, and clears the files away when it does not go through. */
async function withFiles<T>(run: (written: StagedFile[]) => Promise<T>): Promise<T> {
  const written: StagedFile[] = [];
  try {
    return await run(written);
  } catch (e) {
    await cleanupStaged(written);
    throw e;
  }
}

export interface MakeInvoiceInput {
  orderId: string;
  /** Left out: today. */
  issuedOn?: Date | null;
  billToName: string;
  billToAddress: string;
  description: string;
  /** What the customer pays, including GST. */
  payableCents: number | null;
  /** The STC discount taken off the price. Null: not said. */
  rebateCents: number | null;
  /** Why the one there is takes the place of another. Needed when the order has an invoice already. */
  replaceReason?: string;
  /** False: it is not made in Xero, because somebody has done that there already. Otherwise it is, where an organisation is connected. */
  inXero?: boolean;
}

/** Finance makes the invoice for an order. One the order has already is voided for it, with the reason. */
export async function makeInvoice(ctx: Ctx, input: MakeInvoiceInput): Promise<{ id: string; number: string }> {
  requireFinance(ctx);
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  const errors = new FieldErrors();
  const issuedOn = input.issuedOn ?? today;
  if (issuedOn > today) errors.add('issuedOn', 'This date cannot be in the future.');
  const text = (field: 'billToName' | 'billToAddress' | 'description', limit: number, missing: string): string => {
    const value = input[field].replace(/\r\n?/g, '\n').trim();
    const strange = unprintable(value);
    if (!value) errors.add(field, missing);
    else if (value.length > limit) errors.add(field, `Use at most ${limit} characters.`);
    else if (strange.length > 0) errors.add(field, `These characters cannot be printed on an invoice: ${strange.slice(0, 5).join(' ')}. Use Latin letters.`);
    return value;
  };
  const billToName = text('billToName', 200, 'Enter who the invoice is for.');
  const billToAddress = text('billToAddress', 300, 'Enter the customer’s address.');
  const description = text('description', 2000, 'Describe what the invoice is for.');
  const most = 100_000_000;
  if (input.payableCents === null || input.payableCents <= 0 || input.payableCents > most) errors.add('payable', 'Enter what the customer pays, including GST.');
  if (input.rebateCents === null) errors.add('rebate', 'Enter the STC discount taken off the price. Enter 0 if there was none.');
  else if (input.rebateCents < 0 || input.rebateCents > most) errors.add('rebate', 'Enter an amount, or 0.');
  errors.throwIfAny();

  return withFiles((written) =>
    inTx(ctx.db, async (tx) => {
      const order = await lockForInvoice(tx, input.orderId);
      const company = await getCompanyDetails(tx);
      if (!companyDetailsComplete(company)) throw new ConflictError('The company’s details for invoices are not filled in yet. An administrator does that under Administration, “Company details”.');
      const facts = (await loadFacts(tx, [order.id])).get(order.id)!;
      if (facts.live) {
        const reason = (input.replaceReason ?? '').trim().slice(0, 300);
        if (!reason) throw new ConflictError(`This order already has the invoice ${facts.live.number}. Say why it is replaced.`);
        await voidLive(tx, ctx, order, facts.live, reason);
      }
      const invoice = await createInvoice(tx, ctx, order, company, { issuedOn, billToName, billToAddress, description, payableCents: input.payableCents!, rebateCents: input.rebateCents!, automatic: false }, facts, written, input.inXero !== false);
      // It was held back with the final payment, with a note that said to make it by hand. That is done: what is left is to send it.
      await tx.opsJob.updateMany({ where: { orderId: order.id, invoiceHeld: { not: '' } }, data: { invoiceHeld: MADE_SINCE } });
      return { id: invoice.id, number: invoice.number };
    }),
  );
}

/** Takes an invoice back without a new one in its place. Its number and its file stay on record. */
export async function voidInvoice(ctx: Ctx, input: { invoiceId: string; reason: string }): Promise<void> {
  requireFinance(ctx);
  const reason = input.reason.trim().slice(0, 300);
  const errors = new FieldErrors();
  if (!reason) errors.add('reason', 'Say why the invoice is voided.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const found = await tx.invoice.findUnique({ where: { id: input.invoiceId }, select: { orderId: true } });
    if (!found) throw new NotFoundError('Invoice not found.');
    // A cancelled order's invoice has to be voided too, so the order's own state does not matter.
    await lockOrder(tx, found.orderId);
    const order = (await loadOrderState(tx, found.orderId))!;
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: input.invoiceId } });
    if (invoice.status !== 'ISSUED') throw new ConflictError('This invoice has already been voided.');
    await voidLive(tx, ctx, order, invoice, reason);
  });
}

// ---------------------------------------------------------------------------
// Sending it
// ---------------------------------------------------------------------------

/** Queues the invoice's e-mail, with the file as it is now. */
function queueInvoice(tx: Tx, ctx: Ctx, invoice: Invoice, payments: InvoicePayment[], senderId: string | null, byHand: boolean): Promise<QueueOutcome> {
  const balance = invoiceBalance(invoice.payableCents, payments);
  return queueNotice(tx, ctx, invoice.orderId, 'INVOICE', {
    byHand,
    senderId,
    payload: { invoiceId: invoice.id },
    values: {
      invoice_no: invoice.number,
      invoice_total: formatCents(invoice.payableCents),
      invoice_balance: balance > 0 ? `The amount still open is ${formatCents(balance)}.` : 'It is paid in full. Thank you.',
    },
  });
}

/** Finance sends the customer the invoice, with what has been paid by now. Works whether or not it goes out by itself. */
export async function sendInvoice(ctx: Ctx, input: { invoiceId: string }): Promise<QueueOutcome> {
  requireFinance(ctx);
  return withFiles((written) =>
    inTx(ctx.db, async (tx) => {
      const found = await tx.invoice.findUnique({ where: { id: input.invoiceId }, select: { orderId: true } });
      if (!found) throw new NotFoundError('Invoice not found.');
      const order = await lockForInvoice(tx, found.orderId);
      const facts = (await loadFacts(tx, [order.id])).get(order.id)!;
      if (facts.live?.id !== input.invoiceId) throw new ConflictError('This invoice has already been voided.');
      if (await tx.customerNotice.findFirst({ where: { orderId: order.id, kind: 'INVOICE', status: 'PENDING' }, select: { id: true } })) throw new ConflictError('This e-mail is already waiting to be sent.');
      const senderId = await senderFor(tx, ctx, order.id);
      if (!(await noticeMailbox(tx, senderId))) throw new ConflictError(NO_INVOICE_MAILBOX);
      const payments = paymentsOf(facts.live, facts);
      const invoice = await writeInvoiceFile(tx, ctx, order, facts.live, payments, written);
      const outcome = await queueInvoice(tx, ctx, invoice, payments, senderId, true);
      // When it cannot go out, the e-mail itself says why from here on.
      await tx.opsJob.updateMany({ where: { orderId: order.id }, data: { invoiceHeld: '' } });
      await audit(tx, ctx, { action: 'invoice.send', entityType: 'Invoice', entityId: invoice.id, orderId: order.id, customerId: order.customerId, summary: outcome === 'queued' ? `${order.orderNo}: queued the invoice ${invoice.number} for the customer` : `${order.orderNo}: the invoice ${invoice.number} could not be sent to the customer`, after: { outcome } });
      return outcome;
    }),
  );
}

/**
 * The part of the final payment that concerns the invoice, inside its transaction. The invoice is
 * written again with what has been paid, or made if it is not there and nothing about it is in
 * doubt, and goes to the customer. Where something is in doubt nothing goes out: the reason stays
 * on the order and finance is told, whoever of them confirmed the payment included. The payment is
 * confirmed either way.
 */
export async function settleInvoice(tx: Tx, ctx: Ctx, order: OrderState, written: StagedFile[]): Promise<void> {
  const settings = await getOperationsSettings(tx);
  const automatic = settings.notices.INVOICE.enabled;
  const facts = (await loadFacts(tx, [order.id])).get(order.id)!;
  const company = await getCompanyDetails(tx);
  if (!facts.live && !automatic) return;
  const missing = facts.live ? null : whyNoInvoice({ company, ...facts });
  const payableCents = facts.live?.payableCents ?? facts.payableCents ?? 0;
  const payments = paymentsOf({ payableCents }, facts);
  const balance = invoiceBalance(payableCents, payments);
  const paid = formatCents(payableCents - balance);
  const held = missing ?? (balance !== 0 ? `The payments on record come to ${paid}, and the invoice is for ${formatCents(payableCents)}. Check both, then send the invoice from the order.` : null);
  let invoice = facts.live;
  if (invoice) invoice = await writeInvoiceFile(tx, ctx, order, invoice, payments, written);
  else if (!held) {
    const issuedOn = todayDateOnly(nowOf(ctx), getConfig().timeZone);
    invoice = await createInvoice(tx, ctx, order, company, { issuedOn, billToName: facts.billToName, billToAddress: facts.billToAddress, description: facts.description, payableCents, rebateCents: 0, automatic: true }, facts, written);
  }
  if (!automatic) return;
  if (!held) {
    // One that is still waiting says what was open before this payment: it would contradict the file it carries.
    await tx.customerNotice.updateMany({ where: { orderId: order.id, kind: 'INVOICE', status: 'PENDING' }, data: { status: 'SKIPPED', nextAttemptAt: null, note: 'The final payment arrived before this went out. The invoice is sent anew with it.' } });
    const outcome = await queueInvoice(tx, ctx, invoice!, payments, await senderFor(tx, ctx, order.id), false);
    // The e-mail's own row says why it could not go out. Finance has to hear of it, or nobody sends the invoice.
    if (outcome === 'no_address' || outcome === 'incomplete') {
      await notifyFinance(tx, ctx, {
        type: 'payment.invoice_held',
        title: `${order.orderNo}: the invoice could not be sent to the customer`,
        body: outcome === 'no_address' ? 'The customer has no confirmed e-mail address on record. Add one, then send the invoice from the order.' : 'The text of the invoice e-mail needs something that is not on record. See the e-mail on the order, then send the invoice from there.',
        href: financeHref(order.id),
        orderId: order.id,
        includeActor: true,
      });
    }
    return;
  }
  await tx.opsJob.update({ where: { orderId: order.id }, data: { invoiceHeld: held } });
  await notifyFinance(tx, ctx, { type: 'payment.invoice_held', title: `${order.orderNo}: the invoice did not go out by itself`, body: held, href: financeHref(order.id), orderId: order.id, includeActor: true });
}

/**
 * The invoice could not be dealt with when the final payment was confirmed, because something
 * broke: the payment stands, and finance is told to see to the invoice by hand.
 */
export async function holdInvoiceAfterFailure(ctx: Ctx, order: Pick<OrderState, 'id' | 'orderNo'>): Promise<void> {
  const held = 'The invoice could not be written when the final payment was confirmed. Make or send it from the order.';
  await inTx(ctx.db, async (tx) => {
    await tx.opsJob.updateMany({ where: { orderId: order.id }, data: { invoiceHeld: held } });
    await notifyFinance(tx, ctx, { type: 'payment.invoice_held', title: `${order.orderNo}: the invoice did not go out by itself`, body: held, href: financeHref(order.id), orderId: order.id, includeActor: true });
  });
}

/**
 * The invoice's part of a final payment that is corrected or taken back, inside that transaction.
 * The order's payments have changed by now. An invoice e-mail that has not gone out is held back
 * in both cases, as it speaks of the payment as it was. Taken back: an invoice the CRM made for
 * the payment is voided, as it would not exist without it, and one that was there before is
 * written again without the payment. Corrected: the invoice is dealt with as it is when a payment
 * is confirmed, with the payment as it now stands. `sent` says whether an invoice e-mail went out
 * since `since`, which cannot be recalled; `resent` whether one is on its way again.
 */
export async function resettleInvoice(tx: Tx, ctx: Ctx, order: OrderState, since: Date, how: 'TAKEN_BACK' | 'CORRECTED' | 'DEPOSIT_CORRECTED', written: StagedFile[]): Promise<{ sent: boolean; resent: boolean; held: string }> {
  const why = how === 'TAKEN_BACK' ? 'The final payment was taken back before this went out.' : how === 'CORRECTED' ? 'The final payment was corrected before this went out.' : DEPOSIT_CORRECTED;
  await tx.customerNotice.updateMany({ where: { orderId: order.id, kind: 'INVOICE', status: 'PENDING' }, data: { status: 'SKIPPED', nextAttemptAt: null, note: why } });
  const sent = !!(await tx.customerNotice.findFirst({ where: { orderId: order.id, kind: 'INVOICE', status: 'SENT', sentAt: { gte: since } }, select: { id: true } }));
  await tx.opsJob.updateMany({ where: { orderId: order.id }, data: { invoiceHeld: '' } });
  if (how !== 'TAKEN_BACK') {
    await settleInvoice(tx, ctx, order, written);
    const { invoiceHeld } = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { invoiceHeld: true } });
    const resent = !!(await tx.customerNotice.findFirst({ where: { orderId: order.id, kind: 'INVOICE', status: 'PENDING' }, select: { id: true } }));
    return { sent, resent, held: invoiceHeld };
  }
  const facts = (await loadFacts(tx, [order.id])).get(order.id)!;
  if (facts.live?.automatic) await voidLive(tx, ctx, order, facts.live, 'The final payment was taken back.');
  else if (facts.live) await writeInvoiceFile(tx, ctx, order, facts.live, paymentsOf(facts.live, facts), written);
  return { sent, resent: false, held: '' };
}

/** Why an invoice e-mail that was waiting did not go out: it spoke of the deposit as it was. */
/** What an invoice says that was held back with the final payment and has been made by hand since. */
const MADE_SINCE = 'It did not go out by itself when the final payment was confirmed. It has been made since: send it to the customer.';
const DEPOSIT_CORRECTED = 'The deposit was corrected before this went out.';

export interface InvoiceAfterDeposit {
  /** The invoice the order has now. Null: none. */
  number: string | null;
  /** An invoice e-mail went out since the deposit was confirmed. It cannot be recalled. */
  sent: boolean;
  /** One is on its way again, with the deposit as it now stands. */
  resent: boolean;
  /** One that was waiting was held back, and nothing goes in its place by itself. */
  stopped: boolean;
  /** Why the invoice of a closed job does not go out by itself now. Empty: nothing holds it. */
  held: string;
}

/**
 * The invoice's part of a deposit whose amount or day is corrected, inside that transaction. The
 * deposit as it now stands is on record by now. An invoice e-mail that has not gone out speaks of
 * the deposit as it was, and is held back. On a closed job the invoice is then dealt with as it is
 * when the final payment is confirmed, with the payments as they now stand. On any other order the
 * file of the invoice it has is written again, and finance sends it when it is time.
 */
export async function invoiceAfterDepositCorrection(tx: Tx, ctx: Ctx, order: OrderState, since: Date, written: StagedFile[]): Promise<InvoiceAfterDeposit> {
  const waiting = (await tx.customerNotice.count({ where: { orderId: order.id, kind: 'INVOICE', status: 'PENDING' } })) > 0;
  if (order.sideState === 'NONE' && order.stage === 'COMPLETED') {
    const settled = await resettleInvoice(tx, ctx, order, since, 'DEPOSIT_CORRECTED', written);
    const live = await tx.invoice.findFirst({ where: { orderId: order.id, status: 'ISSUED' }, select: { number: true } });
    return { number: live?.number ?? null, ...settled, stopped: waiting && !settled.resent };
  }
  const facts = (await loadFacts(tx, [order.id])).get(order.id)!;
  if (!facts.live) return { number: null, sent: false, resent: false, stopped: false, held: '' };
  await tx.customerNotice.updateMany({ where: { orderId: order.id, kind: 'INVOICE', status: 'PENDING' }, data: { status: 'SKIPPED', nextAttemptAt: null, note: DEPOSIT_CORRECTED } });
  const sent = !!(await tx.customerNotice.findFirst({ where: { orderId: order.id, kind: 'INVOICE', status: 'SENT', sentAt: { gte: since } }, select: { id: true } }));
  await writeInvoiceFile(tx, ctx, order, facts.live, paymentsOf(facts.live, facts), written);
  return { number: facts.live.number, sent, resent: false, stopped: waiting, held: '' };
}

/** Finance's page of an order: its invoice and what it costs. */
export function financeHref(orderId: string): string {
  return `/finance/orders/${orderId}`;
}

/**
 * Whose mailbox the invoice goes out from when no mailbox is chosen in the settings: that of
 * whoever takes the step if they are operations, otherwise of whoever took the order on. Finance
 * has none here.
 */
async function senderFor(tx: Tx, ctx: Ctx, orderId: string): Promise<string | null> {
  if (ctx.actor.kind === 'user' && can(ctx.actor, 'ops.handoffs')) return ctx.actor.id;
  const accepted = await tx.handoffPackage.findFirst({ where: { orderId, decision: 'ACCEPTED' }, orderBy: { decidedAt: 'desc' }, select: { decidedById: true } });
  return accepted?.decidedById ?? null;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface InvoiceView {
  id: string;
  orderId: string;
  orderNo: string;
  customerName: string;
  /** Where the order stands: a cancelled one's invoice is there to be voided. */
  stage: OrderStage;
  sideState: SideState;
  number: string;
  isVoid: boolean;
  issuedOn: Date;
  billToName: string;
  billToAddress: string;
  description: string;
  priceCents: number;
  rebateCents: number;
  payableCents: number;
  gstCents: number;
  payments: InvoicePayment[];
  /** What is still to pay. Below nothing: more has come in than it is for. */
  balanceCents: number;
  documentId: string | null;
  automatic: boolean;
  createdAt: Date;
  createdBy: string | null;
  voidedAt: Date | null;
  voidReason: string;
  /** When it last went to the customer. Null: never. */
  sentAt: Date | null;
  /** An e-mail with it is on its way. */
  sending: boolean;
  /** Why it did not reach the customer when it last should have. Empty: nothing went wrong. */
  problem: string;
  /** What the customer has agreed to pay, where the invoice says something else. Null: they match, or what was agreed is not known. */
  agreedCents: number | null;
  /** How it stands in Xero. Null: it was never meant to be there. */
  xero: XeroMark | null;
}

const INVOICE_WITH_ORDER = { order: { select: { id: true, orderNo: true, stage: true, sideState: true, customer: { select: { firstName: true, lastName: true } }, opsJob: { select: { invoiceHeld: true } } } } } satisfies Prisma.InvoiceInclude;

/** Why an invoice did not reach the customer: its last e-mail did not go out, or it was held back with the final payment. */
function problemOf(last: { status: string; note: string } | undefined, held: string): string {
  return last && (last.status === 'FAILED' || last.status === 'SKIPPED') ? last.note : held;
}

async function invoiceViews(db: DbOrTx, rows: Prisma.InvoiceGetPayload<{ include: typeof INVOICE_WITH_ORDER }>[], now: Date): Promise<InvoiceView[]> {
  const orderIds = [...new Set(rows.map((r) => r.orderId))];
  const facts = await loadFacts(db, orderIds);
  const notices = orderIds.length === 0 ? [] : await db.customerNotice.findMany({ where: { orderId: { in: orderIds }, kind: 'INVOICE' }, select: { status: true, sentAt: true, payload: true, note: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => (r.createdById ? [r.createdById] : [])))] } }, select: { id: true, name: true } });
  const marks = await xeroMarks(db, rows.map((r) => r.id), now);
  return rows.map((r) => {
    const mine = notices.filter((n) => (n.payload as { invoiceId?: string } | null)?.invoiceId === r.id);
    const sums = invoiceSums(r);
    const payments = r.status === 'ISSUED' ? paymentsOf(r, facts.get(r.orderId)!) : [];
    return {
      id: r.id,
      orderId: r.orderId,
      orderNo: r.order.orderNo,
      customerName: fullName(r.order.customer),
      stage: r.order.stage,
      sideState: r.order.sideState,
      number: r.number,
      isVoid: r.status !== 'ISSUED',
      issuedOn: r.issuedOn,
      billToName: r.billToName,
      billToAddress: r.billToAddress,
      description: r.description,
      priceCents: sums.priceCents,
      rebateCents: r.rebateCents,
      payableCents: r.payableCents,
      gstCents: r.gstCents,
      payments,
      balanceCents: invoiceBalance(r.payableCents, payments),
      documentId: r.documentId,
      automatic: r.automatic,
      createdAt: r.createdAt,
      createdBy: users.find((u) => u.id === r.createdById)?.name ?? null,
      voidedAt: r.voidedAt,
      voidReason: r.voidReason,
      sentAt: mine.reduce<Date | null>((latest, n) => (n.sentAt && (!latest || n.sentAt > latest) ? n.sentAt : latest), null),
      sending: mine.some((n) => n.status === 'PENDING'),
      agreedCents: r.status === 'ISSUED' ? otherThanAgreed(r.payableCents, facts.get(r.orderId)!.payableCents) : null,
      problem: r.status !== 'ISSUED' ? '' : problemOf(mine[0], r.order.opsJob?.invoiceHeld ?? ''),
      xero: marks.get(r.id) ?? null,
    };
  });
}

export interface OrderInvoices {
  /** The deposit operations has confirmed, and the final payment once it is. */
  deposit: OrderFacts['deposit'];
  final: OrderFacts['final'];
  live: InvoiceView | null;
  /** Voided ones, newest first. */
  voided: InvoiceView[];
  outlook: InvoiceOutlook;
  companyComplete: boolean;
  /** Why it did not go out by itself with the final payment. Empty: it did, or it is not that far. */
  held: string;
  /** Whether invoices are made in Xero as well at the moment. */
  xero: XeroStand;
  /** What the form starts from. */
  prefill: { billToName: string; billToAddress: string; description: string; payableCents: number | null; rebateApplies: boolean; notedRebateCents: number | null };
}

/** The invoices of one order, for finance, operations, after-sales and the managers. Null before operations has accepted it. */
export async function getOrderInvoices(ctx: Ctx, orderId: string): Promise<OrderInvoices | null> {
  if (ctx.actor.kind !== 'user' || !seesInvoices(ctx.actor)) throw new ForbiddenError();
  const job = await ctx.db.opsJob.findUnique({ where: { orderId }, select: { invoiceHeld: true } });
  const facts = (await loadFacts(ctx.db, [orderId])).get(orderId);
  if (!job || !facts) return null;
  const rows = await ctx.db.invoice.findMany({ where: { orderId }, include: INVOICE_WITH_ORDER, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const views = await invoiceViews(ctx.db, rows, nowOf(ctx));
  return {
    deposit: facts.deposit,
    final: facts.final,
    live: views.find((v) => !v.isVoid) ?? null,
    voided: views.filter((v) => v.isVoid),
    outlook: (await invoiceOutlooks(ctx.db, [orderId])).get(orderId)!,
    companyComplete: companyDetailsComplete(await getCompanyDetails(ctx.db)),
    held: job.invoiceHeld,
    xero: await xeroStand(ctx.db, nowOf(ctx)),
    prefill: { billToName: facts.billToName, billToAddress: facts.billToAddress, description: facts.description, payableCents: facts.payableCents, rebateApplies: facts.rebateApplies, notedRebateCents: facts.notedRebateCents },
  };
}

/** As many invoices as the list shows. */
export const INVOICE_PAGE = 200;

/** The invoices that were made, newest first, the voided ones included. For finance, operations and the managers. */
export async function listInvoices(ctx: Ctx): Promise<{ rows: InvoiceView[]; more: boolean }> {
  if (ctx.actor.kind !== 'user' || !seesInvoiceLists(ctx.actor)) throw new ForbiddenError();
  const rows = await ctx.db.invoice.findMany({ include: INVOICE_WITH_ORDER, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: INVOICE_PAGE + 1 });
  return { rows: await invoiceViews(ctx.db, rows.slice(0, INVOICE_PAGE), nowOf(ctx)), more: rows.length > INVOICE_PAGE };
}

export interface InvoiceToMake {
  orderId: string;
  orderNo: string;
  customerName: string;
  stage: OrderStage;
  jobDoneAt: Date | null;
  payableCents: number | null;
  /** Why the CRM does not make it by itself. Null: it does, with the final payment. */
  missing: string | null;
}

const WITHOUT_INVOICE = { sideState: 'NONE', stage: { in: ['INSTALLED', 'COMPLETED'] }, opsJob: { isNot: null }, invoices: { none: { status: 'ISSUED' } } } satisfies Prisma.OrderWhereInput;

/** The jobs that are done and have no invoice, the one done longest ago first. */
export async function listInvoicesToMake(ctx: Ctx): Promise<{ rows: InvoiceToMake[]; more: boolean }> {
  if (ctx.actor.kind !== 'user' || !seesInvoiceLists(ctx.actor)) throw new ForbiddenError();
  const orders = await ctx.db.order.findMany({
    where: WITHOUT_INVOICE,
    select: { id: true, orderNo: true, stage: true, jobDoneAt: true, customer: { select: { firstName: true, lastName: true } }, quotes: { where: { isAccepted: true }, take: 1, select: AGREED_PRICE } },
    orderBy: [{ jobDoneAt: 'asc' }, { id: 'asc' }],
    take: INVOICE_PAGE + 1,
  });
  const shown = orders.slice(0, INVOICE_PAGE);
  const outlooks = await invoiceOutlooks(ctx.db, shown.map((o) => o.id));
  return {
    more: orders.length > shown.length,
    rows: shown.map((o) => {
      const outlook = outlooks.get(o.id)!;
      const by = !outlook.automatic || o.stage === 'COMPLETED' ? (outlook.missing ?? 'Not made yet.') : outlook.missing;
      return { orderId: o.id, orderNo: o.orderNo, customerName: fullName(o.customer), stage: o.stage, jobDoneAt: o.jobDoneAt, payableCents: agreedTotalCents(o.quotes[0]), missing: by };
    }),
  };
}

/** An invoice that is made and should have reached the customer, and did not. */
export interface UndeliveredInvoice {
  orderId: string;
  orderNo: string;
  number: string;
  reason: string;
}

async function loadUndelivered(db: DbOrTx): Promise<UndeliveredInvoice[]> {
  const live = { status: 'ISSUED', order: { sideState: 'NONE' } } satisfies Prisma.InvoiceWhereInput;
  const failed = await db.customerNotice.findMany({ where: { kind: 'INVOICE', status: { in: ['FAILED', 'SKIPPED'] }, order: { sideState: 'NONE' } }, select: { orderId: true } });
  const invoices = await db.invoice.findMany({
    where: { ...live, OR: [{ orderId: { in: [...new Set(failed.map((n) => n.orderId))] } }, { order: { ...live.order, opsJob: { invoiceHeld: { not: '' } } } }] },
    select: { id: true, number: true, orderId: true, order: { select: { orderNo: true, opsJob: { select: { invoiceHeld: true } } } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const letters = invoices.length === 0 ? [] : await db.customerNotice.findMany({ where: { kind: 'INVOICE', orderId: { in: invoices.map((i) => i.orderId) } }, select: { status: true, note: true, payload: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return invoices.flatMap((i) => {
    const reason = problemOf(letters.find((n) => (n.payload as { invoiceId?: string } | null)?.invoiceId === i.id), i.order.opsJob?.invoiceHeld ?? '');
    return reason ? [{ orderId: i.orderId, orderNo: i.order.orderNo, number: i.number, reason }] : [];
  });
}

/** The invoices the customer should have and does not: held back with the final payment, or their e-mail did not go out. */
export async function listUndeliveredInvoices(ctx: Ctx): Promise<UndeliveredInvoice[]> {
  if (ctx.actor.kind !== 'user' || !seesInvoiceLists(ctx.actor)) throw new ForbiddenError();
  return loadUndelivered(ctx.db);
}

/** The invoices Xero and the CRM do not agree on until somebody has looked at them, and how the connection stands. */
export async function listStoppedInXero(ctx: Ctx): Promise<{ stand: XeroStand; rows: StoppedInXero[] }> {
  if (ctx.actor.kind !== 'user' || !seesInvoiceLists(ctx.actor)) throw new ForbiddenError();
  return { stand: await xeroStand(ctx.db, nowOf(ctx)), rows: await stoppedInXero(ctx.db) };
}

/**
 * How many invoices wait for finance, for the menu: jobs that are done and need one made by hand,
 * invoices that did not reach the customer, and those that somebody has to see to in Xero. The ones
 * the CRM makes by itself with the final payment do not count.
 */
export async function invoicesToDoCount(db: DbOrTx): Promise<number> {
  const settings = await getOperationsSettings(db);
  const byItself = settings.notices.INVOICE.enabled && companyDetailsComplete(await getCompanyDetails(db));
  const toMake = await db.order.count({
    where: byItself ? { ...WITHOUT_INVOICE, OR: [{ stage: 'COMPLETED' }, { hasRebate: true }, { hasRebate: null }, { quotes: { none: { isAccepted: true, totalCents: { gt: 0 } } } }] } : WITHOUT_INVOICE,
  });
  return toMake + (await loadUndelivered(db)).length + (await db.xeroInvoice.count({ where: { state: 'STOPPED' } }));
}
