// Invoices: the sums and what a tax invoice has to carry, the file, making, replacing and voiding
// one, what happens to it when the final payment is confirmed, and who reads it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import {
  DEFAULT_OPERATIONS_SETTINGS,
  NO_COMPANY_DETAILS,
  acceptHandoff,
  askForBalance,
  cancelOrder,
  companyDetailsComplete,
  confirmFinalPayment,
  correctDeposit,
  correctFinalPayment,
  deleteDocument,
  formatAbn,
  formatBsb,
  getCompanyDetails,
  getOperationsSettings,
  getOperationsView,
  getOrderDocuments,
  getOrderInvoices,
  getOrderTimeline,
  getStorage,
  invoiceBalance,
  invoiceOutlooks,
  invoicePayments,
  invoiceSums,
  invoicesToDoCount,
  isAbn,
  listInvoices,
  listInvoicesToMake,
  listNotices,
  listUndeliveredInvoices,
  makeInvoice,
  markJobDone,
  openDocument,
  parseDateOnly,
  pushOrder,
  reopenFinalPayment,
  retryNotice,
  returnHandoff,
  sendInvoice,
  setHasRebate,
  setRebateApplied,
  undoAcceptance,
  unprintable,
  updateCompanyDetails,
  updateOperationsSettings,
  uploadDocument,
  voidInvoice,
  whyNoInvoice,
  wrapText,
  writeInvoicePdf,
  type CompanyDetails,
  type InvoiceContent,
  type MakeInvoiceInput,
} from '../src';
import { as, docType, makeUser, pdf, resetDb, stream, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const day = (s: string) => parseDateOnly(s)!;
/** The number the tax office uses in its own examples. */
const ABN = '51824753556';
const COMPANY: CompanyDetails = { legalName: 'Sunny Example Pty Ltd', abn: ABN, address: '1 Example St\nSydney NSW 2000', email: 'accounts@example.com', phone: '02 5550 0000', accountName: '', bsb: '062000', accountNumber: '12345678', footer: 'Licence 000000C' };

/** What stands on the pages of a PDF, a line for each piece of text. */
async function textOf(file: Buffer): Promise<string[]> {
  const doc = await PDFDocument.load(file);
  return doc.getPages().flatMap((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFRawStream ? [contents] : (contents as unknown as { asArray(): unknown[] }).asArray().map((ref) => doc.context.lookup(ref as never) as PDFRawStream);
    return streams.flatMap((s) => [...Buffer.from(decodePDFRawStream(s).decode()).toString('latin1').matchAll(/<([0-9A-Fa-f]+)> Tj/g)].map((m) => Buffer.from(m[1]!, 'hex').toString('latin1')));
  });
}

describe('the sums of an invoice', () => {
  it('names the GST in the price before the discount for the certificates', () => {
    // The tax office's own example: installed for 7,700, less 1,000 for the certificates, the customer pays 6,700 and the GST is 700.
    expect(invoiceSums({ payableCents: 670_000, rebateCents: 100_000 })).toEqual({ priceCents: 770_000, rebateCents: 100_000, payableCents: 670_000, gstCents: 70_000 });
    expect(invoiceSums({ payableCents: 1_000_000, rebateCents: 0 })).toEqual({ priceCents: 1_000_000, rebateCents: 0, payableCents: 1_000_000, gstCents: 90_909 });
  });

  it('takes a final payment whose amount was not noted for what was still open', () => {
    const deposit = { amountCents: 90_000, receivedOn: day('2026-11-10') };
    const on = day('2026-12-01');
    expect(invoicePayments({ payableCents: 900_000, deposit: null, final: null })).toEqual([]);
    expect(invoicePayments({ payableCents: 900_000, deposit, final: { amountCents: null, receivedOn: on } })).toEqual([{ kind: 'DEPOSIT', ...deposit }, { kind: 'FINAL', amountCents: 810_000, receivedOn: on }]);
    const short = invoicePayments({ payableCents: 900_000, deposit, final: { amountCents: 800_000, receivedOn: on } });
    expect(invoiceBalance(900_000, short)).toBe(10_000);
    // The deposit covered everything: there is no second payment to list.
    expect(invoicePayments({ payableCents: 90_000, deposit, final: { amountCents: null, receivedOn: on } })).toEqual([{ kind: 'DEPOSIT', ...deposit }]);
  });

  it('knows a valid ABN, and writes numbers the way they are read', () => {
    expect(isAbn('51 824 753 556')).toBe(true);
    expect(isAbn('51 824 753 557')).toBe(false);
    expect(isAbn('5182475355')).toBe(false);
    expect(isAbn('')).toBe(false);
    expect(formatAbn(ABN)).toBe('51 824 753 556');
    expect(formatBsb('062000')).toBe('062-000');
    expect(formatBsb('')).toBe('');
    expect(companyDetailsComplete(NO_COMPANY_DETAILS)).toBe(false);
    expect(companyDetailsComplete(COMPANY)).toBe(true);
  });

  it('says why the CRM cannot make one by itself', () => {
    const facts = { company: COMPANY, payableCents: 900_000, rebateApplies: false, billToName: 'Zoë Smith', billToAddress: '12 Sample St', description: 'Supply and installation' };
    expect(whyNoInvoice(facts)).toBeNull();
    expect(whyNoInvoice({ ...facts, company: NO_COMPANY_DETAILS })).toContain('not filled in yet');
    expect(whyNoInvoice({ ...facts, payableCents: null })).toContain('not on record');
    expect(whyNoInvoice({ ...facts, rebateApplies: true })).toContain('comes with a rebate');
    expect(whyNoInvoice({ ...facts, billToName: '王伟' })).toContain('王 伟');
  });

  it('finds the characters the fonts of the file do not have', () => {
    expect(unprintable('Zoë O’Brien – 12 × 440 W, 1 €')).toEqual([]);
    expect(unprintable('王伟王 → Łódź')).toEqual(['王', '伟', '→', 'Ł', 'ź']);
    expect(unprintable('Tab\there')).toEqual(['\t']);
  });
});

describe('the file of an invoice', () => {
  const content: InvoiceContent = {
    number: 'INV-2026-00001',
    orderNo: 'BLV-2026-00001',
    issuedOn: day('2026-12-01'),
    seller: COMPANY,
    billToName: 'Jane Smith',
    billToAddress: '12 Sample St, Parramatta NSW 2150',
    description: 'Supply and installation at 12 Sample St\n10 x Helio 440 W panel',
    payableCents: 670_000,
    rebateCents: 100_000,
    payments: [{ kind: 'DEPOSIT', amountCents: 67_000, receivedOn: day('2026-11-10') }],
    madeAt: new Date('2026-12-01T01:00:00Z'),
  };

  it('carries what a tax invoice has to, the discount, what was paid and how to pay the rest', async () => {
    const file = await writeInvoicePdf(content);
    expect((await PDFDocument.load(file)).getPageCount()).toBe(1);
    const text = await textOf(file);
    for (const line of ['Tax invoice', 'Sunny Example Pty Ltd', 'ABN 51 824 753 556', '1 Example St', 'Sydney NSW 2000', 'INV-2026-00001', '1 Dec 2026', 'BLV-2026-00001', 'Jane Smith', '10 x Helio 440 W panel']) expect(text).toContain(line);
    const amountOf = (label: string) => text[text.findIndex((l) => l.startsWith(label)) - 1];
    expect(text[text.indexOf('Supply and installation at 12 Sample St') - 1]).toBe('$7,700.00');
    expect(amountOf('Less: discount for the small-scale technology certificates (STCs)')).toBe('-$1,000.00');
    expect(amountOf('Total to pay, including GST')).toBe('$6,700.00');
    expect(amountOf('GST included, worked out on the price before the STC discount')).toBe('$700.00');
    expect(amountOf('Deposit received, 10 Nov 2026')).toBe('-$670.00');
    expect(amountOf('Balance due')).toBe('$6,030.00');
    // The account is named after the company where no other name is given.
    expect(text).toEqual(expect.arrayContaining(['Bank transfer to Sunny Example Pty Ltd', 'BSB 062-000, account 12345678', 'Reference INV-2026-00001', 'Licence 000000C']));
  });

  it('says so when it is paid, and then asks for nothing', async () => {
    const text = await textOf(await writeInvoicePdf({ ...content, rebateCents: 0, payments: [...content.payments, { kind: 'FINAL', amountCents: 603_000, receivedOn: null }] }));
    expect(text).toContain('Balance: paid in full');
    expect(text).toContain('Final payment received');
    expect(text).toContain('GST included in the total');
    expect(text.some((l) => l.startsWith('Less:') || l.startsWith('BSB'))).toBe(false);
    expect(await textOf(await writeInvoicePdf({ ...content, payments: [{ kind: 'DEPOSIT', amountCents: 700_000, receivedOn: null }] }))).toContain('Paid beyond the total');
  });

  it('is the same file when nothing has changed, and goes on over more pages when it is long', async () => {
    expect((await writeInvoicePdf(content)).equals(await writeInvoicePdf(content))).toBe(true);
    expect((await writeInvoicePdf(content)).equals(await writeInvoicePdf({ ...content, payments: [] }))).toBe(false);
    const long = await writeInvoicePdf({ ...content, description: Array.from({ length: 90 }, (_, i) => `Item ${i + 1}`).join('\n') });
    const text = await textOf(long);
    expect((await PDFDocument.load(long)).getPageCount()).toBeGreaterThan(1);
    for (const line of ['Item 1', 'Item 90', 'Total to pay, including GST', 'Balance due', 'INV-2026-00001, page 1 of 3']) expect(text).toContain(line);
  });

  it('prints company details with a letter its fonts lack rather than none at all', async () => {
    expect(await textOf(await writeInvoicePdf({ ...content, seller: { ...COMPANY, legalName: 'Łucky Solar' } }))).toContain('?ucky Solar');
  });

  it('breaks a text at its spaces, and a word too wide for the line where it has to', () => {
    const letters = (s: string) => s.length;
    expect(wrapText('one two three', 7, letters)).toEqual(['one two', 'three']);
    expect(wrapText('abcdefghij kl', 4, letters)).toEqual(['abcd', 'efgh', 'ij', 'kl']);
    expect(wrapText('one\n\ntwo', 9, letters)).toEqual(['one', '', 'two']);
  });
});

describe('invoices of an order', () => {
  const db = testDb();
  let w: World;
  let admin: TestUser;
  const ops = () => as(w.ops, w.clock);
  const fin = () => as(w.fin, w.clock);
  const sam = () => as(w.sam, w.clock);
  const manager = () => as(w.manager, w.clock);
  const input = (orderId: string, over: Partial<MakeInvoiceInput> = {}): MakeInvoiceInput => ({ orderId, issuedOn: null, billToName: 'Jane Smith', billToAddress: '12 Sample St, Parramatta NSW 2150', description: 'Supply and installation of a solar system', payableCents: 900_000, rebateCents: 220_000, ...over });
  const second = { externalId: 'second', phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd', firstName: 'Bo', lastName: 'Lee' };
  const third = { externalId: 'third', phone: '0400 777 888', email: 'third@example.com', address: '3 Third Rd', firstName: 'Cy', lastName: 'Ray' };
  const company = () => updateCompanyDetails(as(admin, w.clock), COMPANY);
  const fileOf = async (documentId: string) => {
    const doc = await db.document.findUniqueOrThrow({ where: { id: documentId } });
    const chunks: Buffer[] = [];
    for await (const c of getStorage().createReadStream(doc.storageKey)) chunks.push(c as Buffer);
    return textOf(Buffer.concat(chunks));
  };
  const invoiceNotices = async (orderId: string) => (await listNotices(db, orderId)).filter((n) => n.kind === 'INVOICE');
  const held = async (orderId: string) => (await db.opsJob.findUniqueOrThrow({ where: { orderId } })).invoiceHeld;
  /** An installed job that comes without a rebate, whose invoice the CRM can make by itself. */
  const plainJob = async (over: Record<string, unknown> = {}) => {
    const { orderId } = await orderAt(w, 'ACCEPTED', over);
    await setHasRebate(ops(), { orderId, hasRebate: false });
    await markJobDone(ops(), { orderId });
    return orderId;
  };
  /** Operations has a mailbox, from which the invoices go out. */
  const mailbox = () => db.emailAccount.create({ data: { id: 'mbx_ops', userId: w.ops.id, address: 'olly@bluven.example', addresses: ['olly@bluven.example'], displayName: '', providerAccountId: 'acc', refreshTokenEnc: 'x', syncFrom: w.clock.current } });

  beforeEach(async () => {
    await resetDb();
    w = await makeWorld();
    admin = await makeUser(['ADMIN']);
  });

  it('keeps the company’s details, checked, for an administrator to change', async () => {
    expect(await getCompanyDetails(db)).toEqual(NO_COMPANY_DETAILS);
    for (const who of [w.ops, w.manager, w.fin, w.sam]) await expect(updateCompanyDetails(as(who, w.clock), COMPANY)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updateCompanyDetails(as(admin, w.clock), { ...COMPANY, legalName: ' ', abn: '51 824 753 557', email: 'nobody', bsb: '0620', accountNumber: '' })).rejects.toMatchObject({
      fieldErrors: { legalName: expect.any(String), abn: expect.any(String), email: expect.any(String), bsb: expect.any(String), accountNumber: expect.any(String) },
    });
    await expect(updateCompanyDetails(as(admin, w.clock), { ...COMPANY, bsb: '' })).rejects.toMatchObject({ fieldErrors: { bsb: expect.stringContaining('as well') } });
    await expect(updateCompanyDetails(as(admin, w.clock), { ...COMPANY, footer: '感谢' })).rejects.toMatchObject({ fieldErrors: { footer: expect.stringContaining('感 谢') } });
    await updateCompanyDetails(as(admin, w.clock), { ...COMPANY, abn: '51 824 753 556', bsb: '062-000', accountNumber: '1234 5678' });
    expect(await getCompanyDetails(db)).toEqual(COMPANY);
    expect(await db.auditLog.findFirstOrThrow({ where: { entityId: 'company' } })).toMatchObject({ action: 'settings.update', actorId: admin.id });
  });

  it('is made by finance once the company’s details are there, and is on the order for them, operations and the managers', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await expect(makeInvoice(fin(), input(orderId))).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('not filled in yet') });
    await company();
    for (const who of [w.sam, w.manager, w.ops]) await expect(makeInvoice(as(who, w.clock), input(orderId))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(makeInvoice(fin(), input(orderId, { billToName: ' ', billToAddress: '', description: '王', payableCents: null, rebateCents: null, issuedOn: day('2027-01-01') }))).rejects.toMatchObject({
      fieldErrors: { billToName: expect.any(String), billToAddress: expect.any(String), description: expect.stringContaining('王'), payable: expect.any(String), rebate: expect.stringContaining('Enter 0'), issuedOn: expect.any(String) },
    });
    const pushed = await orderAt(w, 'PUSHED', second);
    await expect(makeInvoice(fin(), input(pushed.orderId))).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('once operations has accepted') });

    // What the form starts from: the customer, the accepted proposal, what was noted about the rebate.
    await setRebateAppliedFor(orderId);
    expect(await getOrderInvoices(ops(), orderId)).toMatchObject({
      live: null,
      voided: [],
      held: '',
      companyComplete: true,
      outlook: { automatic: true, number: null, missing: expect.stringContaining('comes with a rebate') },
      prefill: { billToName: 'Jane Smith', billToAddress: expect.stringContaining('12 Sample St'), description: expect.stringContaining('6.6 kW'), payableCents: 900_000, rebateApplies: true, notedRebateCents: 200_000 },
    });
    expect(await getOrderInvoices(ops(), pushed.orderId)).toBeNull();

    const { id, number } = await makeInvoice(fin(), input(orderId));
    expect(number).toBe('INV-2026-00001');
    const live = (await getOrderInvoices(manager(), orderId))!.live!;
    expect(live).toMatchObject({ id, number, isVoid: false, billToName: 'Jane Smith', priceCents: 1_120_000, rebateCents: 220_000, payableCents: 900_000, gstCents: 101_818, balanceCents: 810_000, automatic: false, createdBy: 'Fay Finance', sentAt: null, sending: false, problem: '' });
    expect(live.payments).toMatchObject([{ kind: 'DEPOSIT', amountCents: 90_000 }]);
    expect(await fileOf(live.documentId!)).toEqual(expect.arrayContaining(['Tax invoice', 'INV-2026-00001', 'Balance due']));

    // A file of the CRM's own: nobody adds one to its folder, moves it or takes it away.
    const folder = await docType('invoice');
    expect(folder).toMatchObject({ isSystem: true, neverAutoDelete: true });
    await expect(uploadDocument(ops(), { orderId, typeId: folder.id, fileName: 'mine.pdf', body: stream(pdf('mine')) })).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('Finance makes the invoices') });
    await expect(deleteDocument(ops(), { documentId: live.documentId! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('finance voids it') });

    // Read by finance, operations and the managers. The salesperson does not follow what happens after the handover.
    for (const ctx of [ops(), manager(), fin()]) expect(await openDocument(ctx, { documentId: live.documentId!, purpose: 'view' })).toMatchObject({ fileName: 'INV-2026-00001.pdf', mimeType: 'application/pdf' });
    await expect(openDocument(sam(), { documentId: live.documentId!, purpose: 'view' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(getOrderInvoices(sam(), orderId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(listInvoices(sam())).rejects.toMatchObject({ code: 'forbidden' });
    await expect(listInvoicesToMake(sam())).rejects.toMatchObject({ code: 'forbidden' });
    expect((await getOrderDocuments(sam(), orderId)).documents.map((d) => d.fileName)).not.toContain('INV-2026-00001.pdf');
    expect((await getOrderTimeline(sam(), orderId)).some((a) => a.summary.includes('INV-'))).toBe(false);
    expect((await getOrderTimeline(ops(), orderId)).some((a) => a.summary === 'Invoice INV-2026-00001 made: $9,000.00')).toBe(true);
    expect((await listInvoices(fin())).rows).toHaveLength(1);
  });

  /** The rebate noted before the job is done, straight to the table: it is only a hint here. */
  async function setRebateAppliedFor(orderId: string) {
    await db.opsJob.update({ where: { orderId }, data: { rebateAmountCents: 200_000 } });
  }

  it('is never changed: one that is wrong is voided, with a reason, and the new one has a number of its own', async () => {
    await company();
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const first = await makeInvoice(fin(), input(orderId));
    await expect(makeInvoice(fin(), input(orderId, { billToName: 'Jane Smyth' }))).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('INV-2026-00001') });
    const next = await makeInvoice(fin(), input(orderId, { billToName: 'Jane Smyth', replaceReason: 'The name was misspelt' }));
    expect(next.number).toBe('INV-2026-00002');
    const both = (await getOrderInvoices(ops(), orderId))!;
    expect(both.live).toMatchObject({ number: 'INV-2026-00002', billToName: 'Jane Smyth' });
    expect(both.voided).toMatchObject([{ id: first.id, number: 'INV-2026-00001', isVoid: true, voidReason: 'The name was misspelt', billToName: 'Jane Smith', payments: [] }]);
    // The voided one's file stays on record and can be opened. Only the new one is among the current files.
    expect(await openDocument(ops(), { documentId: both.voided[0]!.documentId!, purpose: 'view' })).toMatchObject({ fileName: 'INV-2026-00001.pdf' });
    expect((await getOrderDocuments(ops(), orderId)).documents.filter((d) => d.fileName.startsWith('INV-')).map((d) => d.fileName)).toEqual(['INV-2026-00002.pdf']);

    await expect(voidInvoice(fin(), { invoiceId: next.id, reason: ' ' })).rejects.toMatchObject({ fieldErrors: { reason: expect.any(String) } });
    for (const who of [w.sam, w.manager, w.ops]) await expect(voidInvoice(as(who, w.clock), { invoiceId: next.id, reason: 'No' })).rejects.toMatchObject({ code: 'forbidden' });
    await voidInvoice(fin(), { invoiceId: next.id, reason: 'Sold as something else' });
    await expect(voidInvoice(fin(), { invoiceId: next.id, reason: 'Again' })).rejects.toMatchObject({ code: 'conflict' });
    await expect(sendInvoice(fin(), { invoiceId: next.id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('voided') });
    expect((await getOrderInvoices(ops(), orderId))!.live).toBeNull();
    expect((await makeInvoice(fin(), input(orderId))).number).toBe('INV-2026-00003');
    expect(await db.auditLog.count({ where: { orderId, action: { in: ['invoice.create', 'invoice.void'] } } })).toBe(5);
  });

  it('has one that counts per order, also when two are made at the same moment', async () => {
    await company();
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const results = await Promise.allSettled([makeInvoice(fin(), input(orderId)), makeInvoice(fin(), input(orderId))]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await db.invoice.count({ where: { orderId, status: 'ISSUED' } })).toBe(1);
    expect((await db.invoice.findMany()).map((i) => i.number)).toEqual(['INV-2026-00001']);
  });

  it('can be voided on an order that was cancelled, where no new one can be made', async () => {
    await company();
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const { id } = await makeInvoice(fin(), input(orderId));
    await cancelOrder(manager(), { orderId, note: 'Customer moved away.', refundStatus: 'PENDING' });
    // Finance hears of the refund to pay, and that an invoice still stands. The deposit is part of the refund: no third line.
    expect((await db.notification.findMany({ where: { userId: w.fin.id, orderId, type: { in: ['payment.invoice_stands', 'refund.pending', 'deposit.order_cancelled'] } }, orderBy: { type: 'asc' } })).map((n) => [n.type, n.title, n.href])).toEqual([
      ['payment.invoice_stands', 'BLV-2026-00001 was cancelled and still has the invoice INV-2026-00001', `/finance/orders/${orderId}`],
      ['refund.pending', 'Refund needed for BLV-2026-00001', '/finance?tab=refunds'],
    ]);
    await expect(sendInvoice(fin(), { invoiceId: id })).rejects.toMatchObject({ code: 'conflict', message: 'This order is cancelled.' });
    await expect(makeInvoice(fin(), input(orderId, { replaceReason: 'x' }))).rejects.toMatchObject({ code: 'conflict' });
    expect((await listInvoices(ops())).rows).toMatchObject([{ number: 'INV-2026-00001', isVoid: false, sideState: 'CANCELLED' }]);
    await voidInvoice(fin(), { invoiceId: id, reason: 'The order was cancelled' });
    expect((await listInvoices(ops())).rows).toMatchObject([{ isVoid: true }]);
  });

  it('tells finance of a deposit that stays on record when an order is cancelled without a refund to pay', async () => {
    const told = async (orderId: string) => (await db.notification.findMany({ where: { type: 'deposit.order_cancelled', orderId } })).map((n) => [n.userId, n.title, n.body, n.href]);
    // Confirmed, and kept: no refund is due.
    const kept = await orderAt(w, 'ACCEPTED');
    await cancelOrder(manager(), { orderId: kept.orderId, note: 'Customer changed their mind after the site visit.', refundStatus: 'NOT_REQUIRED' });
    expect(await told(kept.orderId)).toEqual([[w.fin.id, 'BLV-2026-00001 was cancelled with a deposit of $900.00 on record', 'It was marked as needing no refund.\nCustomer changed their mind after the site visit.', `/finance/deposits/${kept.depositId}`]]);
    // Never confirmed, and said to be paid back already: whether it arrived at all is for finance to check.
    const unseen = await orderAt(w, 'DEPOSIT_PAID', second);
    await cancelOrder(sam(), { orderId: unseen.orderId, note: 'Paid back on the spot.', refundStatus: 'REFUNDED' });
    expect(await told(unseen.orderId)).toEqual([[w.fin.id, 'BLV-2026-00002 was cancelled with a deposit of $900.00 on record', 'It was marked as refunded already.\nNobody had confirmed that the deposit arrived.\nPaid back on the spot.', `/finance/deposits/${unseen.depositId}`]]);
    // A refund to pay says it all by itself, and an order without a deposit has nothing to say.
    const owed = await orderAt(w, 'DEPOSIT_PAID', third);
    await cancelOrder(sam(), { orderId: owed.orderId, note: 'No roof space.', refundStatus: 'PENDING' });
    expect(await told(owed.orderId)).toEqual([]);
    expect(await db.notification.count({ where: { type: 'refund.pending', orderId: owed.orderId, userId: w.fin.id } })).toBe(1);
  });

  it('stands on the acceptance that confirmed the deposit it counts: that one is not taken back until the invoice is voided', async () => {
    await company();
    const { orderId, depositId } = await orderAt(w, 'ACCEPTED');
    const deposit = () => db.deposit.findUniqueOrThrow({ where: { id: depositId! } });
    const { id } = await makeInvoice(fin(), input(orderId));
    w.clock.advanceMinutes(1);
    await expect(undoAcceptance(ops(), { orderId })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Finance voids the invoice first.') });
    expect(await deposit()).toMatchObject({ status: 'CONFIRMED' });
    expect(await db.handoffPackage.findFirstOrThrow({ where: { orderId } })).toMatchObject({ decision: 'ACCEPTED' });
    await voidInvoice(fin(), { invoiceId: id, reason: 'The order was accepted by mistake' });
    expect(await undoAcceptance(ops(), { orderId })).toMatchObject({ depositUnconfirmed: true });
    expect(await deposit()).toMatchObject({ status: 'PENDING' });

    // An acceptance that confirmed nothing is taken back with the invoice standing: the deposit on it stays received.
    w.clock.advanceMinutes(1);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    const next = await makeInvoice(fin(), input(orderId));
    w.clock.advanceDays(1);
    await returnHandoff(ops(), { orderId, reason: 'The customer wants a bigger battery.' });
    // The invoice stands on what was accepted before, and nothing changes it by itself: finance is told.
    expect(await db.notification.findMany({ where: { orderId, type: 'payment.invoice_stands' } })).toMatchObject([
      { userId: w.fin.id, title: expect.stringMatching(/^BLV-\d{4}-\d+ went back to sales and still has the invoice INV-\d{4}-\d+$/), body: expect.stringContaining('void the invoice and make a new one') },
    ]);
    await pushOrder(sam(), { orderId });
    w.clock.advanceMinutes(5);
    await acceptHandoff(ops(), { orderId, depositReceived: true });
    w.clock.advanceMinutes(1);
    expect(await undoAcceptance(ops(), { orderId })).toMatchObject({ depositUnconfirmed: false });
    expect(await deposit()).toMatchObject({ status: 'CONFIRMED' });
    expect(await db.invoice.findUniqueOrThrow({ where: { id: next.id } })).toMatchObject({ status: 'ISSUED' });
  });

  it('goes to the customer with the final payment on it once that is confirmed, also by finance', async () => {
    await company();
    const { orderId } = await orderAt(w, 'INSTALLED');
    const { id } = await makeInvoice(fin(), input(orderId));
    const before = (await getOrderInvoices(ops(), orderId))!.live!;
    expect((await invoiceOutlooks(db, [orderId])).get(orderId)).toEqual({ automatic: true, number: 'INV-2026-00001', missing: null });

    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000, receivedOn: day('2026-11-10') });
    const { live, held: why } = (await getOrderInvoices(ops(), orderId))!;
    expect(why).toBe('');
    expect(live).toMatchObject({ id, balanceCents: 0, sending: true, payments: [{ kind: 'DEPOSIT', amountCents: 90_000 }, { kind: 'FINAL', amountCents: 810_000, receivedOn: day('2026-11-10') }] });
    // The file is written again, in place of the one before.
    expect(live!.documentId).not.toBe(before.documentId);
    expect(await fileOf(live!.documentId!)).toEqual(expect.arrayContaining(['Final payment received, 10 Nov 2026', 'Balance: paid in full']));
    expect(await db.document.count({ where: { orderId, type: { key: 'invoice' }, supersededAt: null, replacedBy: { is: null } } })).toBe(1);

    const [notice] = await invoiceNotices(orderId);
    expect(notice).toMatchObject({ kind: 'INVOICE', kindLabel: 'Invoice', status: 'PENDING', toAddress: 'jane@example.com', subject: 'Your Bluven tax invoice INV-2026-00001', payload: { invoiceId: id } });
    expect(notice!.body).toContain('The total is $9,000.00, including GST. It is paid in full. Thank you.');
    // Finance has no mailbox in operations: it goes out from that of whoever took the order on.
    expect(await db.customerNotice.findUniqueOrThrow({ where: { id: notice!.id } })).toMatchObject({ createdById: w.ops.id });
    expect(await invoicesToDoCount(db)).toBe(0);
  });

  it('is made by the CRM itself with the final payment where nothing about it is in doubt', async () => {
    await company();
    const orderId = await plainJob();
    expect((await invoiceOutlooks(db, [orderId])).get(orderId)).toEqual({ automatic: true, number: null, missing: null });
    expect((await listInvoicesToMake(fin())).rows).toMatchObject([{ orderId, missing: null }]);
    expect(await invoicesToDoCount(db)).toBe(0);
    await confirmFinalPayment(ops(), { orderId, amountCents: 810_000 });
    const { live } = (await getOrderInvoices(ops(), orderId))!;
    expect(live).toMatchObject({ number: 'INV-2026-00001', automatic: true, payableCents: 900_000, rebateCents: 0, gstCents: 81_818, balanceCents: 0, sending: true });
    expect(live!.payments).toMatchObject([{ kind: 'DEPOSIT', amountCents: 90_000 }, { kind: 'FINAL', amountCents: 810_000 }]);
    expect(await invoiceNotices(orderId)).toMatchObject([{ status: 'PENDING' }]);
    expect((await listInvoicesToMake(ops())).rows).toEqual([]);
  });

  it('does not go out while something about it is in doubt: finance is told what, and the payment is confirmed all the same', async () => {
    await company();
    await mailbox();
    // The job comes with a rebate and nobody has made the invoice.
    const { orderId } = await orderAt(w, 'INSTALLED');
    expect((await listInvoicesToMake(fin())).rows).toMatchObject([{ orderId, missing: expect.stringContaining('comes with a rebate') }]);
    expect(await invoicesToDoCount(db)).toBe(1);
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).stage).toBe('COMPLETED');
    expect(await held(orderId)).toContain('comes with a rebate');
    expect(await invoiceNotices(orderId)).toEqual([]);
    // Finance hears it, also when it was they who confirmed the payment. Operations has no part in it.
    const told = await db.notification.findMany({ where: { type: 'payment.invoice_held' } });
    expect(told).toMatchObject([{ userId: w.fin.id, title: 'BLV-2026-00001: the invoice did not go out by itself', href: `/finance/orders/${orderId}` }]);
    expect((await listInvoicesToMake(ops())).rows).toMatchObject([{ orderId, stage: 'COMPLETED', missing: expect.stringContaining('comes with a rebate') }]);
    expect(await invoicesToDoCount(db)).toBe(1);

    // Finance makes it afterwards, looks at it and sends it. Until then it waits for them.
    const { id } = await makeInvoice(fin(), input(orderId));
    // What it says now is what is left to do: it no longer asks for an invoice that is there.
    expect(await listUndeliveredInvoices(fin())).toEqual([{ orderId, orderNo: 'BLV-2026-00001', number: 'INV-2026-00001', reason: expect.stringContaining('It has been made since: send it') }]);
    expect((await getOrderInvoices(fin(), orderId))!.live!.problem).not.toContain('Make the invoice by hand');
    expect(await invoicesToDoCount(db)).toBe(1);
    expect(await sendInvoice(fin(), { invoiceId: id })).toBe('queued');
    expect(await listUndeliveredInvoices(fin())).toEqual([]);
    expect(await invoicesToDoCount(db)).toBe(0);
    await expect(sendInvoice(fin(), { invoiceId: id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('already waiting') });
    expect(await held(orderId)).toBe('');
    expect(await invoiceNotices(orderId)).toMatchObject([{ status: 'PENDING', body: expect.stringContaining('It is paid in full.') }]);
    // It goes out from the mailbox of whoever in operations took the order on: finance has none here.
    expect(await db.customerNotice.findFirstOrThrow({ where: { orderId, kind: 'INVOICE' } })).toMatchObject({ createdById: w.ops.id });
  });

  it('is the managers’ to hear about while nobody is in finance', async () => {
    await company();
    const { orderId } = await orderAt(w, 'INSTALLED');
    await db.user.update({ where: { id: w.fin.id }, data: { isActive: false } });
    await confirmFinalPayment(ops(), { orderId, amountCents: 810_000 });
    expect((await db.notification.findMany({ where: { type: 'payment.invoice_held' } })).map((n) => n.userId)).toEqual([w.manager.id]);
  });

  it('is held back when the payments do not come to what it is for', async () => {
    await company();
    const { orderId } = await orderAt(w, 'INSTALLED');
    await makeInvoice(fin(), input(orderId));
    await confirmFinalPayment(ops(), { orderId, amountCents: 800_000 });
    expect(await held(orderId)).toBe('The payments on record come to $8,900.00, and the invoice is for $9,000.00. Check both, then send the invoice from the order.');
    expect(await invoiceNotices(orderId)).toEqual([]);
    // Its file says what was paid all the same.
    const { live } = (await getOrderInvoices(ops(), orderId))!;
    expect(live).toMatchObject({ balanceCents: 10_000 });
    expect(await fileOf(live!.documentId!)).toContain('Balance due');

    // The same for one the CRM would have made itself: no number is used up on it.
    const plain = await plainJob(second);
    await confirmFinalPayment(ops(), { orderId: plain, amountCents: 820_000 });
    expect(await held(plain)).toContain('$9,100.00');
    expect((await getOrderInvoices(ops(), plain))!.live).toBeNull();
    expect(await db.invoice.count()).toBe(1);
  });

  it('needs the amount that arrived and a day that can be, and nothing is recorded without them', async () => {
    await company();
    const orderId = await plainJob();
    // Without the amount the invoice would have to guess: it would say "paid in full" whatever came in.
    await expect(confirmFinalPayment(ops(), { orderId, amountCents: null })).rejects.toMatchObject({ fieldErrors: { amount: 'Enter the amount that arrived.' } });
    await expect(confirmFinalPayment(ops(), { orderId, amountCents: 0 })).rejects.toMatchObject({ fieldErrors: { amount: expect.any(String) } });
    await expect(confirmFinalPayment(ops(), { orderId, amountCents: 810_000, receivedOn: day('2025-11-10') })).rejects.toMatchObject({ fieldErrors: { receivedOn: expect.stringContaining('before the order came in') } });
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { opsJob: true } })).toMatchObject({ stage: 'INSTALLED', completedAt: null, opsJob: { finalAmountCents: null, finalReceivedOn: null } });
    expect(await db.invoice.count()).toBe(0);
  });

  it('never undoes a payment: when its file cannot be written, the payment stands and finance is told', async () => {
    await company();
    const orderId = await plainJob();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = vi.spyOn(getStorage(), 'writeTemp').mockRejectedValueOnce(new Error('disk full'));
    await confirmFinalPayment(ops(), { orderId, amountCents: 810_000 });
    expect(broken).toHaveBeenCalledTimes(1);
    broken.mockRestore();
    quiet.mockRestore();
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { opsJob: true } })).toMatchObject({ stage: 'COMPLETED', opsJob: { finalAmountCents: 810_000 } });
    expect(await held(orderId)).toBe('The invoice could not be written when the final payment was confirmed. Make or send it from the order.');
    // No invoice was half made, and no number was used up on it.
    expect(await db.invoice.count()).toBe(0);
    expect(await invoiceNotices(orderId)).toEqual([]);
    expect((await db.notification.findMany({ where: { type: 'payment.invoice_held' } })).map((n) => n.userId)).toEqual([w.fin.id]);
    // Finance makes it by hand, with the payment on it.
    await makeInvoice(fin(), input(orderId, { rebateCents: 0 }));
    expect((await getOrderInvoices(fin(), orderId))!.live).toMatchObject({ number: 'INV-2026-00001', balanceCents: 0 });
  });

  it('can be taken back when the payment was confirmed by mistake: the job is open again as it stood', async () => {
    await company();
    const orderId = await plainJob();
    // The balance was with the salesperson, and their task was open.
    await askForBalance(ops(), { orderId });
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect((await getOrderInvoices(ops(), orderId))!.live).toMatchObject({ number: 'INV-2026-00001', automatic: true, balanceCents: 0 });
    expect(await invoiceNotices(orderId)).toMatchObject([{ status: 'PENDING' }]);
    expect(await db.task.count({ where: { orderId, kind: 'BALANCE', status: 'DONE' } })).toBe(1);

    await expect(reopenFinalPayment(sam(), { orderId, reason: 'Wrong order.' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reopenFinalPayment(fin(), { orderId, reason: ' ' })).rejects.toMatchObject({ fieldErrors: { reason: expect.any(String) } });
    w.clock.advanceMinutes(5);
    await reopenFinalPayment(ops(), { orderId, reason: 'Confirmed for the wrong order.' });
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { opsJob: true } });
    expect(order).toMatchObject({ stage: 'INSTALLED', completedAt: null, completedById: null, opsJob: { finalAmountCents: null, finalReceivedOn: null, finalNote: '', invoiceHeld: '' } });
    // The salesperson has the balance as before, and their task is open again.
    expect(order.opsJob!.balanceChaseAskedAt).not.toBeNull();
    expect(await db.task.count({ where: { orderId, kind: 'BALANCE', status: 'OPEN' } })).toBe(1);
    // The invoice the CRM made for this payment is void, and its e-mail does not go out.
    expect((await getOrderInvoices(ops(), orderId))!.live).toBeNull();
    expect((await listInvoices(ops())).rows).toMatchObject([{ number: 'INV-2026-00001', isVoid: true }]);
    expect(await invoiceNotices(orderId)).toMatchObject([{ status: 'SKIPPED', note: 'The final payment was taken back before this went out.' }]);
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Final payment taken back: the job is open again' } })).toMatchObject({ body: 'Confirmed for the wrong order.' });
    // Finance, the salesperson and the managers hear of it. Nobody has to write to the customer: nothing had gone out.
    const told = await db.notification.findMany({ where: { orderId, title: { contains: 'the final payment was taken back' } } });
    expect(told.map((n) => n.userId).sort()).toEqual([w.fin.id, w.manager.id, w.sam.id].sort());
    expect(told.find((n) => n.userId === w.fin.id)).toMatchObject({ body: 'Confirmed for the wrong order.', href: '/finance?tab=final' });
    await expect(reopenFinalPayment(ops(), { orderId, reason: 'Again.' })).rejects.toMatchObject({ code: 'conflict' });

    // Confirmed again when the money is there: a new invoice, with a number of its own.
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    expect((await getOrderInvoices(ops(), orderId))!.live).toMatchObject({ number: 'INV-2026-00002', balanceCents: 0 });
    expect(await db.task.count({ where: { orderId, kind: 'BALANCE', status: 'OPEN' } })).toBe(0);
  });

  it('says so when an invoice with the payment on it had gone out before the payment was taken back, and keeps an invoice finance made', async () => {
    await company();
    const { orderId } = await orderAt(w, 'INSTALLED');
    const { id } = await makeInvoice(fin(), input(orderId));
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000 });
    const [mail] = await invoiceNotices(orderId);
    await db.customerNotice.update({ where: { id: mail!.id }, data: { status: 'SENT', sentAt: w.clock.current, nextAttemptAt: null } });
    w.clock.advanceMinutes(30);
    await reopenFinalPayment(ops(), { orderId, reason: 'The transfer was for another job.' });
    // What has gone cannot be recalled: finance is told to write to the customer.
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.fin.id, title: 'BLV-2026-00001: the final payment was taken back' } })).toMatchObject({ body: expect.stringContaining('The customer has already been sent an invoice that counts this payment: write to them.') });
    // The invoice was not made for the payment: it stays, and its file says again what is open.
    const { live } = (await getOrderInvoices(ops(), orderId))!;
    expect(live).toMatchObject({ id, balanceCents: 810_000, payments: [{ kind: 'DEPOSIT', amountCents: 90_000 }] });
    expect(await fileOf(live!.documentId!)).toContain('Balance due');
  });

  it('lets whoever sees the account correct a confirmed deposit: what sales recorded stays, and the balance, the invoice and the people follow', async () => {
    await company();
    const { orderId, depositId } = await orderAt(w, 'INSTALLED');
    const id = depositId!;
    const deposit = () => db.deposit.findUniqueOrThrow({ where: { id } });
    const job = () => db.opsJob.findUniqueOrThrow({ where: { orderId } });
    const told = async () => (await db.notification.findMany({ where: { type: 'deposit.corrected' } })).map((n) => [n.userId, n.href, n.body]);
    const first = await makeInvoice(fin(), input(orderId));
    const before = (await getOrderInvoices(fin(), orderId))!.live!;
    expect(await job()).toMatchObject({ balanceAskedCents: 810_000 });
    w.clock.advanceDays(3); // Friday 13 November

    // Sales does not see the account. What is entered has to be an amount, and a day that can be.
    await expect(correctDeposit(sam(), { depositId: id, amountCents: 95_000, receivedOn: day('2026-11-12') })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(correctDeposit(fin(), { depositId: id, amountCents: 0, receivedOn: null })).rejects.toMatchObject({ fieldErrors: { amount: expect.any(String), receivedOn: expect.any(String) } });
    await expect(correctDeposit(fin(), { depositId: id, amountCents: 95_000, receivedOn: day('2026-11-14') })).rejects.toMatchObject({ fieldErrors: { receivedOn: 'This date cannot be in the future.' } });
    await expect(correctDeposit(fin(), { depositId: id, amountCents: 95_000, receivedOn: day('2025-11-12') })).rejects.toMatchObject({ fieldErrors: { receivedOn: expect.stringContaining('before the order came in') } });
    await expect(correctDeposit(fin(), { depositId: 'nothing', amountCents: 95_000, receivedOn: day('2026-11-12') })).rejects.toMatchObject({ code: 'not_found' });
    expect(await deposit()).toMatchObject({ receivedAmountCents: 90_000, correctedAt: null });

    await correctDeposit(fin(), { depositId: id, amountCents: 95_000, receivedOn: day('2026-11-12'), bankReference: ' NAB 5512 ', note: 'The transfer was for 950.' });
    expect(await deposit()).toMatchObject({ status: 'CONFIRMED', amountCents: 90_000, receivedAmountCents: 95_000, receivedOn: day('2026-11-12'), bankReference: 'NAB 5512', correctedAt: w.clock.current, correctedById: w.fin.id });
    expect((await getOperationsView(ops(), orderId))!.deposit).toMatchObject({ id, confirmed: true, recordedCents: 90_000, receivedCents: 95_000, bankReference: 'NAB 5512', correctedAt: w.clock.current });
    // The customer was asked for the balance as it stood: the amount follows.
    expect(await job()).toMatchObject({ balanceAskedCents: 805_000 });
    // The invoice is the one there was, with its file written again. No e-mail was waiting, and none is written.
    const { live } = (await getOrderInvoices(fin(), orderId))!;
    expect(live).toMatchObject({ id: first.id, balanceCents: 805_000, payments: [{ kind: 'DEPOSIT', amountCents: 95_000, receivedOn: day('2026-11-12') }] });
    expect(live!.documentId).not.toBe(before.documentId);
    expect(await fileOf(live!.documentId!)).toEqual(expect.arrayContaining(['Deposit received, 12 Nov 2026']));
    expect(await invoiceNotices(orderId)).toEqual([]);
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Deposit corrected: $950.00 received on 12 Nov 2026' } })).toMatchObject({ type: 'DEPOSIT', body: 'It had said $900.00 on 10 Nov 2026.\nThe transfer was for 950.' });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'deposit.correct', orderId } })).toMatchObject({ summary: 'BLV-2026-00001: deposit corrected: $950.00 received on 12 Nov 2026', before: { amountCents: 90_000 }, after: { amountCents: 95_000 } });
    // Each is told once, where they work. Whoever corrected it is not told of their own step.
    const whole = 'It had said $900.00 on 10 Nov 2026.\nThe balance to collect is $8,050.00 now. The customer was asked for $8,100.00: tell them the right amount.\nThe file of the invoice INV-2026-00001 is written again with the deposit as corrected.\nThe transfer was for 950.';
    expect((await told()).sort()).toEqual([[w.ops.id, `/ops/orders/${orderId}`, whole], [w.sam.id, `/orders/${orderId}`, 'It had said $900.00 on 10 Nov 2026.\nThe transfer was for 950.']].sort());
    expect((await db.notification.findFirstOrThrow({ where: { type: 'deposit.corrected' } })).title).toBe('BLV-2026-00001: the deposit was corrected to $950.00');

    // The same again changes nothing and leaves no trace.
    const lines = await db.activity.count({ where: { orderId } });
    await correctDeposit(fin(), { depositId: id, amountCents: 95_000, receivedOn: day('2026-11-12'), bankReference: 'NAB 5512', note: 'Again' });
    expect(await db.activity.count({ where: { orderId } })).toBe(lines);

    // Operations may as well. Only the bank's reference: the invoice and the amount asked stand as they are, and finance hears of it.
    await db.notification.deleteMany();
    await correctDeposit(ops(), { depositId: id, amountCents: 95_000, receivedOn: day('2026-11-12'), bankReference: 'NAB 5513' });
    expect(await deposit()).toMatchObject({ bankReference: 'NAB 5513', correctedById: w.ops.id });
    expect((await getOrderInvoices(fin(), orderId))!.live!.documentId).toBe(live!.documentId);
    expect(await job()).toMatchObject({ balanceAskedCents: 805_000 });
    expect((await told()).map(([userId, href]) => [userId, href]).sort()).toEqual([[w.fin.id, `/finance/deposits/${id}`], [w.sam.id, `/orders/${orderId}`]].sort());
  });

  it('sends the invoice of a closed job once the corrected deposit makes it add up', async () => {
    await company();
    const { orderId, depositId } = await orderAt(w, 'INSTALLED');
    await makeInvoice(fin(), input(orderId));
    w.clock.advanceDays(3);
    // The customer paid what was really left, and the deposit on record is 50 short: the invoice is held back.
    await confirmFinalPayment(ops(), { orderId, amountCents: 805_000 });
    expect(await held(orderId)).toContain('$8,950.00');
    expect(await invoiceNotices(orderId)).toEqual([]);
    await db.notification.deleteMany();

    await correctDeposit(ops(), { depositId: depositId!, amountCents: 95_000, receivedOn: day('2026-11-10') });
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { opsJob: true } })).toMatchObject({ stage: 'COMPLETED', opsJob: { invoiceHeld: '', finalAmountCents: 805_000 } });
    const { live } = (await getOrderInvoices(ops(), orderId))!;
    expect(live).toMatchObject({ balanceCents: 0, payments: [{ kind: 'DEPOSIT', amountCents: 95_000 }, { kind: 'FINAL', amountCents: 805_000 }] });
    expect(await invoiceNotices(orderId)).toMatchObject([{ status: 'PENDING', body: expect.stringContaining('It is paid in full.') }]);
    // The job is closed: operations has no part in it any more, finance reads it on the order's invoice.
    const told = await db.notification.findMany({ where: { type: 'deposit.corrected' } });
    expect(told.map((n) => [n.userId, n.href]).sort()).toEqual([[w.fin.id, `/finance/orders/${orderId}`], [w.sam.id, `/orders/${orderId}`]].sort());
    expect(told.find((n) => n.userId === w.fin.id)!.body).toBe('It had said $900.00 on 10 Nov 2026.\nThe invoice INV-2026-00001 goes to the customer with the deposit as corrected.');

    // It went out, and the day turns out to be wrong as well: the corrected one goes out too.
    const [mail] = await invoiceNotices(orderId);
    await db.customerNotice.update({ where: { id: mail!.id }, data: { status: 'SENT', sentAt: w.clock.current, nextAttemptAt: null } });
    w.clock.advanceMinutes(5);
    await db.notification.deleteMany();
    await correctDeposit(fin(), { depositId: depositId!, amountCents: 95_000, receivedOn: day('2026-11-11') });
    expect((await invoiceNotices(orderId)).map((n) => n.status)).toEqual(['PENDING', 'SENT']);
    expect((await db.notification.findFirstOrThrow({ where: { type: 'deposit.corrected', userId: w.ops.id } }).catch(() => null))).toBeNull();
    expect((await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Deposit corrected: $950.00 received on 11 Nov 2026' } })).body).toBe('It had said $950.00 on 10 Nov 2026.');
  });

  it('corrects only a deposit that is confirmed, and one that was corrected stays confirmed when the acceptance is taken back', async () => {
    const waiting = await orderAt(w, 'DEPOSIT_PAID');
    await expect(correctDeposit(fin(), { depositId: waiting.depositId!, amountCents: 95_000, receivedOn: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Nobody has confirmed this deposit yet') });

    const { orderId, depositId } = await orderAt(w, 'ACCEPTED', second);
    w.clock.advanceMinutes(10);
    await correctDeposit(ops(), { depositId: depositId!, amountCents: 95_000, receivedOn: day('2026-11-10') });
    // The order is not installed: nobody was asked for a balance, the notification only names the new one.
    expect((await db.notification.findFirstOrThrow({ where: { type: 'deposit.corrected', userId: w.fin.id } })).body).toBe('It had said $900.00 on 10 Nov 2026.\nThe balance to collect is $8,050.00 now.');
    // Somebody has looked at the account since the acceptance: taking that back does not unconfirm the deposit.
    w.clock.advanceMinutes(1);
    expect(await undoAcceptance(ops(), { orderId })).toMatchObject({ depositUnconfirmed: false });
    expect(await db.deposit.findUniqueOrThrow({ where: { id: depositId! } })).toMatchObject({ status: 'CONFIRMED', receivedAmountCents: 95_000 });
  });

  it('can be corrected after the job is closed: the invoice follows the amount and the day', async () => {
    await company();
    const { orderId } = await orderAt(w, 'INSTALLED');
    await makeInvoice(fin(), input(orderId));
    w.clock.advanceDays(3); // Friday 13 November
    // Typed a hundred dollars short: the invoice is held back, as it does not add up.
    await confirmFinalPayment(ops(), { orderId, amountCents: 800_000 });
    expect(await held(orderId)).toContain('$8,900.00');
    expect(await invoiceNotices(orderId)).toEqual([]);

    await expect(correctFinalPayment(sam(), { orderId, amountCents: 810_000 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(correctFinalPayment(fin(), { orderId, amountCents: null })).rejects.toMatchObject({ fieldErrors: { amount: expect.any(String) } });
    await correctFinalPayment(fin(), { orderId, amountCents: 810_000, receivedOn: day('2026-11-12'), note: 'Typed wrongly the first time.' });
    // The job stays closed. The invoice adds up now, so it goes to the customer as it would have.
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { opsJob: true } })).toMatchObject({ stage: 'COMPLETED', opsJob: { finalAmountCents: 810_000, finalReceivedOn: day('2026-11-12'), finalNote: 'Typed wrongly the first time.', invoiceHeld: '' } });
    const { live } = (await getOrderInvoices(ops(), orderId))!;
    expect(live).toMatchObject({ balanceCents: 0, payments: [{ kind: 'DEPOSIT' }, { kind: 'FINAL', amountCents: 810_000, receivedOn: day('2026-11-12') }] });
    expect(await fileOf(live!.documentId!)).toEqual(expect.arrayContaining(['Final payment received, 12 Nov 2026', 'Balance: paid in full']));
    expect(await invoiceNotices(orderId)).toMatchObject([{ status: 'PENDING', body: expect.stringContaining('It is paid in full.') }]);
    expect(await db.activity.count({ where: { orderId, summary: 'Final payment corrected: $8,100.00 received on 12 Nov 2026' } })).toBe(1);

    // Only the note: nothing about the invoice changes, and no second e-mail is written.
    await correctFinalPayment(fin(), { orderId, amountCents: 810_000, receivedOn: day('2026-11-12'), note: 'NAB 998877' });
    expect(await invoiceNotices(orderId)).toHaveLength(1);
    expect((await getOrderInvoices(ops(), orderId))!.live!.documentId).toBe(live!.documentId);
    // The same again changes nothing and leaves no trace.
    const lines = await db.activity.count({ where: { orderId } });
    await correctFinalPayment(fin(), { orderId, amountCents: 810_000, receivedOn: day('2026-11-12'), note: 'NAB 998877' });
    expect(await db.activity.count({ where: { orderId } })).toBe(lines);

    // The invoice went out, and then the day turns out to be wrong: the corrected one goes out as well, and finance is told.
    const [mail] = await invoiceNotices(orderId);
    await db.customerNotice.update({ where: { id: mail!.id }, data: { status: 'SENT', sentAt: w.clock.current, nextAttemptAt: null } });
    await correctFinalPayment(ops(), { orderId, amountCents: 810_000, receivedOn: day('2026-11-11'), note: 'NAB 998877' });
    expect((await invoiceNotices(orderId)).map((n) => n.status)).toEqual(['PENDING', 'SENT']);
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.fin.id, type: 'payment.final', title: { contains: 'was corrected' } }, orderBy: { createdAt: 'desc' } })).toMatchObject({ body: 'The customer had been sent the invoice as it was. The corrected one goes to them as well.' });
  });

  it('stays with finance when it is not to go out by itself, and can be sent by hand all the same', async () => {
    await company();
    await mailbox();
    const settings = await getOperationsSettings(db);
    await updateOperationsSettings(as(admin, w.clock), { ...settings, notices: { ...settings.notices, INVOICE: { ...settings.notices.INVOICE, enabled: false } } });
    const plain = await plainJob();
    const { orderId } = await orderAt(w, 'INSTALLED', second);
    const { id } = await makeInvoice(fin(), input(orderId));
    expect((await invoiceOutlooks(db, [plain])).get(plain)).toMatchObject({ automatic: false });
    // Without the CRM making any, each job without one is waiting for somebody.
    expect((await listInvoicesToMake(ops())).rows).toMatchObject([{ orderId: plain, missing: 'Not made yet.' }]);
    expect(await invoicesToDoCount(db)).toBe(1);
    await confirmFinalPayment(ops(), { orderId: plain, amountCents: 810_000 });
    await confirmFinalPayment(ops(), { orderId, amountCents: 810_000 });
    expect([await held(plain), await held(orderId)]).toEqual(['', '']);
    expect((await getOrderInvoices(ops(), plain))!.live).toBeNull();
    expect((await getOrderInvoices(ops(), orderId))!.live).toMatchObject({ balanceCents: 0, sending: false });
    expect(await db.customerNotice.count({ where: { kind: 'INVOICE' } })).toBe(0);
    expect(await sendInvoice(fin(), { invoiceId: id })).toBe('queued');
  });

  it('can be sent before the final payment, saying what is still open, and says why when it cannot be', async () => {
    await company();
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const { id } = await makeInvoice(fin(), input(orderId));
    await expect(sendInvoice(fin(), { invoiceId: id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('no mailbox to send it from') });
    await mailbox();
    for (const who of [w.sam, w.manager, w.ops]) await expect(sendInvoice(as(who, w.clock), { invoiceId: id })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await sendInvoice(fin(), { invoiceId: id })).toBe('queued');
    expect((await invoiceNotices(orderId))[0]!.body).toContain('The amount still open is $8,100.00.');
    // Nothing on it has changed: it is the same file.
    expect(await db.document.count({ where: { orderId, type: { key: 'invoice' } } })).toBe(1);

    // Voided before it went out: it does not, and cannot be sent again. The one in its place can.
    const next = await makeInvoice(fin(), input(orderId, { payableCents: 880_000, replaceReason: 'Agreed on less' }));
    const [stopped] = await invoiceNotices(orderId);
    expect(stopped).toMatchObject({ status: 'SKIPPED', note: 'The invoice was voided before this went out.' });
    await expect(retryNotice(ops(), { noticeId: stopped!.id })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Finance sends the invoice again') });
    // The voided one's e-mail is nobody's to look after any more.
    expect(await listUndeliveredInvoices(fin())).toEqual([]);

    await db.customerEmail.deleteMany({ where: { customer: { orders: { some: { id: orderId } } } } });
    expect(await sendInvoice(fin(), { invoiceId: next.id })).toBe('no_address');
    expect((await invoiceNotices(orderId))[0]).toMatchObject({ status: 'SKIPPED', note: expect.stringContaining('no e-mail address on record') });
    // The log says what happened, not what was meant to.
    expect((await db.auditLog.findMany({ where: { action: 'invoice.send', orderId } })).map((a) => a.summary).sort()).toEqual([
      'BLV-2026-00001: queued the invoice INV-2026-00001 for the customer',
      `BLV-2026-00001: the invoice ${next.number} could not be sent to the customer`,
    ]);
    // That is for finance to put right, and not on the list of operations.
    expect(await listUndeliveredInvoices(fin())).toMatchObject([{ orderId, number: next.number, reason: expect.stringContaining('no e-mail address on record') }]);
    expect(await invoicesToDoCount(db)).toBe(1);
    expect((await getOperationsView(ops(), orderId))!.todo.map((i) => i.key)).not.toContain('notice');
    await expect(listUndeliveredInvoices(sam())).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('lists the jobs without one and the invoices made', async () => {
    await company();
    const a = await orderAt(w, 'INSTALLED');
    const b = await plainJob(second);
    await orderAt(w, 'ACCEPTED', third);
    expect((await listInvoicesToMake(manager())).rows.map((r) => [r.customerName, r.payableCents, r.missing === null])).toEqual([['Jane Smith', 900_000, false], ['Bo Lee', 900_000, true]]);
    const first = await makeInvoice(fin(), input(a.orderId));
    await makeInvoice(fin(), input(a.orderId, { replaceReason: 'Wrong date' }));
    await makeInvoice(fin(), input(b, { billToName: 'Bo Lee', rebateCents: 0 }));
    expect((await listInvoicesToMake(ops())).rows).toEqual([]);
    const { rows, more } = await listInvoices(ops());
    expect(more).toBe(false);
    expect(rows.map((r) => [r.number, r.orderNo, r.isVoid])).toEqual([
      ['INV-2026-00003', 'BLV-2026-00002', false],
      ['INV-2026-00002', 'BLV-2026-00001', false],
      ['INV-2026-00001', 'BLV-2026-00001', true],
    ]);
    expect(rows[2]).toMatchObject({ id: first.id, voidReason: 'Wrong date' });
  });

  it('has fields of its own in its e-mail, which the other e-mails cannot use', async () => {
    const settings = await getOperationsSettings(db);
    expect(settings.notices.INVOICE).toEqual(DEFAULT_OPERATIONS_SETTINGS.notices.INVOICE);
    const thanks = { ...settings.notices.JOB_DONE, subject: 'Invoice {{invoice_no}}', body: 'You paid {{invoice_total}}.' };
    await expect(updateOperationsSettings(as(admin), { ...settings, notices: { ...settings.notices, JOB_DONE: thanks }, welcomeByState: { NSW: { subject: 'Hi', body: '{{invoice_balance}}' } } })).rejects.toMatchObject({
      fieldErrors: { 'JOB_DONE.subject': expect.stringContaining('only be used in the invoice'), 'JOB_DONE.body': expect.stringContaining('invoice_total'), 'WELCOME.NSW.body': expect.stringContaining('invoice_balance') },
    });
  });

  it('says what the rebate was noted at only as a hint, whether or not it has been applied for', async () => {
    await company();
    const { orderId } = await orderAt(w, 'INSTALLED');
    await setRebateApplied(ops(), { orderId, applied: true, amountCents: 230_000 });
    expect((await getOrderInvoices(ops(), orderId))!.prefill).toMatchObject({ rebateApplies: true, notedRebateCents: 230_000 });
    await expect(makeInvoice(fin(), input(orderId, { rebateCents: null }))).rejects.toMatchObject({ fieldErrors: { rebate: expect.any(String) } });
  });
});
