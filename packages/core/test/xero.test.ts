// The company's accounts in Xero, as far as the CRM itself is concerned: what an invoice looks like
// there, which invoices are to be there, and who sees and does what about them. Talking to Xero is
// tested with the code that does it (packages/integrations/test/xero.test.ts).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Prisma } from '@bluven/db';
import {
  XERO_ROW,
  accountsFor,
  cancelOrder,
  choiceProblems,
  confirmFinalPayment,
  financeWorkbench,
  getOrderInvoices,
  getXeroConnection,
  invoiceSums,
  invoicesToDoCount,
  listInvoices,
  listStoppedInXero,
  makeInXero,
  makeInvoice,
  markJobDone,
  parseDateOnly,
  rateToStartWith,
  ratesFor,
  resetConfigCache,
  saveXeroChoices,
  setHasRebate,
  sumsDiffer,
  takeOutOfXero,
  tryXeroAgain,
  updateCompanyDetails,
  voidInvoice,
  xeroInvoiceLink,
  xeroLines,
  xeroStanding,
  type MakeInvoiceInput,
  type XeroChoices,
  type XeroLists,
} from '../src';
import { as, makeUser, resetDb, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const account = (code: string, name: string, kind: string, taxType: string) => ({ code, name, class: kind, taxType });
const LISTS: XeroLists = {
  accounts: [account('200', 'Sales', 'REVENUE', 'OUTPUT'), account('210', 'STC Discounts', 'REVENUE', 'EXEMPTOUTPUT'), account('310', 'Cost of Goods Sold', 'EXPENSE', 'INPUT'), account('620', 'STCs Receivable', 'ASSET', 'BASEXCLUDED')],
  taxRates: [
    { taxType: 'OUTPUT', name: 'GST on Income', rate: 10, classes: ['REVENUE', 'ASSET'] },
    { taxType: 'INPUT', name: 'GST on Expenses', rate: 10, classes: ['EXPENSE', 'ASSET'] },
    { taxType: 'EXEMPTOUTPUT', name: 'GST Free Income', rate: 0, classes: ['REVENUE'] },
    { taxType: 'BASEXCLUDED', name: 'BAS Excluded', rate: 0, classes: ['REVENUE', 'EXPENSE', 'ASSET'] },
  ],
};
const CHOICES: XeroChoices = { saleAccount: '200', saleTaxType: 'OUTPUT', rebateAccount: '210', rebateTaxType: 'EXEMPTOUTPUT', arriveAs: 'DRAFT' };

describe('what an invoice looks like in Xero', () => {
  it('can only be booked in ways that leave its sums as they are', () => {
    const codes = (kind: 'sale' | 'rebate') => accountsFor(kind, LISTS).map((a) => a.code);
    const rates = (kind: 'sale' | 'rebate', code: string) => ratesFor(kind, code, LISTS).map((r) => r.taxType);
    // The price is income. Where the discount is booked is the accountant's choice.
    expect(codes('sale')).toEqual(['200', '210']);
    expect(codes('rebate')).toEqual(['200', '210', '310', '620']);
    // A tenth on top of the price, nothing on the discount, and only rates the account takes.
    expect(rates('sale', '200')).toEqual(['OUTPUT']);
    expect(rates('rebate', '200')).toEqual(['EXEMPTOUTPUT', 'BASEXCLUDED']);
    expect(rates('rebate', '620')).toEqual(['BASEXCLUDED']);
    expect(rates('sale', '999')).toEqual([]);
  });

  it('fills in the tax rate with the account where there is no doubt about it', () => {
    expect(rateToStartWith('rebate', '210', LISTS)).toBe('EXEMPTOUTPUT');
    // Its own rate does not fit here, and one other does.
    expect(rateToStartWith('sale', '210', LISTS)).toBe('OUTPUT');
    // Its own rate does not fit, and two others do: that is for a person to say.
    expect(rateToStartWith('rebate', '200', LISTS)).toBe('');
    expect(rateToStartWith('sale', '999', LISTS)).toBe('');
  });

  it('says of each choice what is wrong with it', () => {
    const problems = (over: Partial<XeroChoices>) => choiceProblems({ ...CHOICES, ...over }, LISTS);
    expect(problems({})).toEqual({});
    expect(problems({ saleAccount: '', saleTaxType: '', rebateAccount: '', rebateTaxType: '' })).toEqual({ saleAccount: 'Choose an account.', rebateAccount: 'Choose an account.' });
    expect(problems({ saleAccount: '310', rebateTaxType: '' })).toEqual({ saleAccount: expect.stringContaining('cannot be used any more'), rebateTaxType: 'Choose a tax rate.' });
    expect(problems({ saleTaxType: 'EXEMPTOUTPUT', arriveAs: 'PAID' as XeroChoices['arriveAs'] })).toEqual({ saleTaxType: expect.stringContaining('cannot be used with the account'), arriveAs: 'Choose one of the two.' });
  });

  it('has the lines of the invoice the customer gets, and comes to the same', () => {
    const invoice = { description: 'Supply and installation', payableCents: 670_000, rebateCents: 100_000 };
    const lines = xeroLines(invoice, 'Sunny Example Pty Ltd', CHOICES);
    expect(lines).toEqual([
      { description: 'Supply and installation', amountCents: 770_000, accountCode: '200', taxType: 'OUTPUT' },
      { description: 'Less: discount for the small-scale technology certificates (STCs) assigned to Sunny Example Pty Ltd', amountCents: -100_000, accountCode: '210', taxType: 'EXEMPTOUTPUT' },
    ]);
    expect(lines.reduce((sum, l) => sum + l.amountCents, 0)).toBe(invoice.payableCents);
    expect(xeroLines({ ...invoice, rebateCents: 0 }, 'Sunny Example Pty Ltd', CHOICES)).toHaveLength(1);

    const { gstCents } = invoiceSums(invoice);
    expect(sumsDiffer({ payableCents: 670_000, gstCents }, { totalCents: 670_000, taxCents: 70_000 })).toBeNull();
    expect(sumsDiffer({ payableCents: 670_000, gstCents }, { totalCents: 670_000, taxCents: 60_909 })).toContain('$6,700.00 with $609.09 GST, here to $6,700.00 with $700.00');
  });

  it('names how far it has got, and where to look at it', () => {
    const at = (want: string, state: string, xeroStatus = '') => xeroStanding({ want, state, xeroStatus });
    expect([at('PRESENT', 'WAITING'), at('PRESENT', 'DONE', 'DRAFT'), at('PRESENT', 'DONE', 'PAID'), at('PRESENT', 'STOPPED')]).toEqual(['WAITING', 'MADE', 'MADE', 'STOPPED']);
    expect([at('PRESENT', 'DONE', 'VOIDED'), at('PRESENT', 'DONE', 'DELETED')]).toEqual(['REMOVED_THERE', 'REMOVED_THERE']);
    expect([at('ABSENT', 'WAITING', 'DRAFT'), at('ABSENT', 'STOPPED', 'PAID'), at('ABSENT', 'DONE', 'VOIDED')]).toEqual(['LEAVING', 'STUCK', 'OUT']);
    expect(xeroInvoiceLink('!abC12', 'id-1')).toBe('https://go.xero.com/organisationlogin/default.aspx?shortcode=!abC12&redirecturl=/AccountsReceivable/View.aspx?InvoiceID=id-1');
    expect(xeroInvoiceLink('', 'id-1')).toBe('https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=id-1');
  });
});

describe('which invoices are to be in Xero', () => {
  const db = testDb();
  let w: World;
  let admin: TestUser;
  let orderId: string;
  const fin = () => as(w.fin, w.clock);
  const ops = () => as(w.ops, w.clock);
  const manager = () => as(w.manager, w.clock);
  const access = (given: boolean) => {
    for (const name of ['XERO_CLIENT_ID', 'XERO_CLIENT_SECRET']) {
      if (given) process.env[name] = 'for-the-tests';
      else delete process.env[name];
    }
    resetConfigCache();
  };
  const connect = (over: Partial<Prisma.XeroConnectionUncheckedCreateInput> = {}) =>
    db.xeroConnection.create({
      data: {
        id: XERO_ROW,
        tenantId: 'the-company',
        tenantName: 'Sunny Side Solar Pty Ltd',
        shortCode: '!abC12',
        currency: 'AUD',
        refreshTokenEnc: 'secret',
        connectedAt: w.clock.current,
        connectedById: admin.id,
        accounts: LISTS.accounts as unknown as Prisma.InputJsonValue,
        taxRates: LISTS.taxRates as unknown as Prisma.InputJsonValue,
        ...CHOICES,
        ...over,
      },
    });
  const connection = (data: Prisma.XeroConnectionUncheckedUpdateInput) => db.xeroConnection.update({ where: { id: XERO_ROW }, data });
  const make = (over: Partial<MakeInvoiceInput> = {}) =>
    makeInvoice(fin(), { orderId, issuedOn: null, billToName: 'Jane Smith', billToAddress: '12 Sample St, Parramatta NSW 2150', description: 'Supply and installation', payableCents: 900_000, rebateCents: 220_000, ...over });
  /** What the background process writes down about an invoice. */
  const inXero = (invoiceId: string, data: Prisma.XeroInvoiceUncheckedUpdateInput) => db.xeroInvoice.update({ where: { invoiceId }, data });
  const made = (invoiceId: string) => inXero(invoiceId, { state: 'DONE', calledAt: w.clock.current, doneAt: w.clock.current, tenantId: 'the-company', xeroInvoiceId: `there-${invoiceId}`, xeroStatus: 'DRAFT' });
  const live = async () => (await getOrderInvoices(fin(), orderId))!.live!;
  const voided = async () => (await getOrderInvoices(fin(), orderId))!.voided;

  beforeEach(async () => {
    await resetDb();
    w = await makeWorld();
    admin = await makeUser(['ADMIN']);
    access(true);
    await updateCompanyDetails(as(admin, w.clock), { legalName: 'Sunny Example Pty Ltd', abn: '51824753556', address: '1 Example St\nSydney NSW 2000', email: 'accounts@example.com', phone: '', accountName: '', bsb: '062000', accountNumber: '12345678', footer: '' });
    ({ orderId } = await orderAt(w, 'ACCEPTED'));
  });
  afterAll(() => access(false));

  it('is every new one once an organisation is connected, also while its permission has lapsed', async () => {
    // Nothing is connected: an invoice is what it was before there was Xero.
    await make();
    expect((await live()).xero).toBeNull();
    expect((await getOrderInvoices(fin(), orderId))!.xero).toEqual({ on: false, name: '', hold: null });
    await voidInvoice(fin(), { invoiceId: (await live()).id, reason: 'Made too early' });

    await connect();
    const first = await make();
    expect((await live()).xero).toEqual({ standing: 'WAITING', status: '', paid: false, number: '', problem: '', nextTryAt: null, href: null });
    // Finance can keep one out that somebody has typed there already.
    await voidInvoice(fin(), { invoiceId: first.id, reason: 'Typed in Xero by hand' });
    const kept = await make({ inXero: false });
    expect((await live()).xero).toBeNull();
    await voidInvoice(fin(), { invoiceId: kept.id, reason: 'Once more' });

    await connection({ needsReconnect: true });
    const noted = await make();
    expect((await live()).xero).toMatchObject({ standing: 'WAITING', problem: expect.stringContaining('has to connect it again') });
    await voidInvoice(fin(), { invoiceId: noted.id, reason: 'Once more' });

    // Disconnected on purpose, or the server has lost its access: nobody expects them there.
    for (const off of [async () => void (await connection({ needsReconnect: false, refreshTokenEnc: null })), async () => (await connection({ refreshTokenEnc: 'secret' }), access(false))]) {
      await off();
      const { id } = await make();
      expect((await live()).xero).toBeNull();
      await voidInvoice(fin(), { invoiceId: id, reason: 'Once more' });
    }
    expect(await db.xeroInvoice.count()).toBe(0);
  });

  it('is the one the CRM makes with the final payment as well', async () => {
    await connect();
    await setHasRebate(ops(), { orderId, hasRebate: false });
    await markJobDone(ops(), { orderId });
    await confirmFinalPayment(fin(), { orderId, amountCents: 810_000, receivedOn: parseDateOnly('2026-11-10')! });
    expect(await live()).toMatchObject({ automatic: true, xero: { standing: 'WAITING' } });
  });

  it('is not one that was voided: Xero is not asked for it, or has to take it out again', async () => {
    await connect();
    const early = await make();
    await voidInvoice(fin(), { invoiceId: early.id, reason: 'Before Xero heard of it' });
    expect((await voided())[0]!.xero).toBeNull();

    const late = await make();
    await made(late.id);
    expect((await live()).xero).toMatchObject({ standing: 'MADE', status: 'Draft', href: expect.stringContaining(`InvoiceID=there-${late.id}`) });
    await voidInvoice(fin(), { invoiceId: late.id, reason: 'After Xero heard of it' });
    expect((await voided())[0]!.xero).toMatchObject({ standing: 'LEAVING', status: '', href: null });
    await inXero(late.id, { state: 'DONE', xeroStatus: 'DELETED' });
    expect((await voided())[0]!.xero).toMatchObject({ standing: 'OUT', problem: '' });
  });

  it('is for finance to change: make one there, take it out, try again', async () => {
    const before = await make();
    const invoiceId = before.id;
    await expect(makeInXero(fin(), { invoiceId })).rejects.toMatchObject({ code: 'conflict', message: 'Xero is not connected.' });
    await connect();
    for (const who of [w.ops, w.manager, w.sam, admin]) {
      for (const step of [makeInXero, takeOutOfXero, tryXeroAgain]) await expect(step(as(who, w.clock), { invoiceId })).rejects.toMatchObject({ code: 'forbidden' });
    }
    await expect(takeOutOfXero(fin(), { invoiceId })).rejects.toMatchObject({ code: 'conflict', message: 'This invoice is not in Xero.' });
    await expect(tryXeroAgain(fin(), { invoiceId })).rejects.toMatchObject({ code: 'conflict' });

    // One from before the connection goes over when finance asks for it.
    await makeInXero(fin(), { invoiceId });
    expect((await live()).xero).toMatchObject({ standing: 'WAITING' });
    await expect(makeInXero(fin(), { invoiceId })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('already') });

    // Something was in the way, and is not any more.
    await inXero(invoiceId, { state: 'STOPPED', calledAt: w.clock.current, problem: 'The name is missing.', attempts: 3 });
    expect((await live()).xero).toMatchObject({ standing: 'STOPPED', problem: 'The name is missing.' });
    await tryXeroAgain(fin(), { invoiceId });
    expect(await db.xeroInvoice.findUniqueOrThrow({ where: { invoiceId } })).toMatchObject({ want: 'PRESENT', state: 'WAITING', problem: '', attempts: 0 });

    await made(invoiceId);
    await takeOutOfXero(fin(), { invoiceId });
    expect(await live()).toMatchObject({ isVoid: false, xero: { standing: 'LEAVING' } });
    await inXero(invoiceId, { state: 'DONE', xeroStatus: 'DELETED' });
    await makeInXero(fin(), { invoiceId });
    await voidInvoice(fin(), { invoiceId, reason: 'The wrong customer' });
    await expect(makeInXero(fin(), { invoiceId })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('voided') });

    const said = (await db.auditLog.findMany({ where: { action: { startsWith: 'xero.' }, orderId }, orderBy: { at: 'asc' } })).map((a) => [a.action, a.actorId]);
    expect(said).toEqual(['xero.make', 'xero.again', 'xero.take_out', 'xero.make'].map((action) => [action, w.fin.id]));
  });

  it('says why one waits: for a person, for the next try, or for Xero', async () => {
    await connect({ saleAccount: '' });
    const { id } = await make();
    const mark = async () => (await live()).xero!;
    expect((await mark()).problem).toContain('not chosen yet');
    await connection({ saleAccount: '200' });
    expect((await mark()).problem).toBe('');

    const next = new Date(w.clock.current.getTime() + 5 * 60_000);
    await inXero(id, { calledAt: w.clock.current, problem: 'Xero could not be reached.', attempts: 2, nextAttemptAt: next });
    expect(await mark()).toMatchObject({ standing: 'WAITING', problem: 'Xero could not be reached.', nextTryAt: next });
    await connection({ pausedUntil: next });
    expect(await mark()).toMatchObject({ problem: expect.stringContaining('slow down'), nextTryAt: null });
    w.clock.advanceMinutes(6);
    expect(await mark()).toMatchObject({ problem: 'Xero could not be reached.', nextTryAt: null });

    // Paid there, where nothing that is paid can be voided; and in an organisation that is not the one connected now.
    await made(id);
    await inXero(id, { xeroStatus: 'PAID', problem: '' });
    expect(await mark()).toMatchObject({ standing: 'MADE', status: 'Paid', paid: true });
    await connection({ tenantId: 'another' });
    expect((await mark()).href).toBeNull();
  });

  it('puts one that is stuck on the list, in the count and on the workbench of finance, on a cancelled order too', async () => {
    await connect();
    const { id, number } = await make();
    const waiting = await invoicesToDoCount(db);
    await inXero(id, { state: 'STOPPED', calledAt: w.clock.current, problem: 'The name is missing.' });
    expect(await invoicesToDoCount(db)).toBe(waiting + 1);
    const { orderNo } = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    for (const who of [w.fin, w.ops, w.manager]) expect((await listStoppedInXero(as(who, w.clock))).rows).toEqual([{ orderId, orderNo, number, leaving: false, reason: 'The name is missing.' }]);
    await expect(listStoppedInXero(as(w.sam, w.clock))).rejects.toMatchObject({ code: 'forbidden' });
    expect((await listInvoices(fin())).rows.map((i) => [i.number, i.xero?.standing])).toEqual([[number, 'STOPPED']]);
    const todo = async () => (await financeWorkbench(fin())).todo.find((r) => r.orderId === orderId)?.actions.map((a) => [a.title, a.detail]);
    expect(await todo()).toContainEqual(['Get the invoice into Xero', 'The name is missing.']);

    await cancelOrder(manager(), { orderId, note: 'The customer moved away.', refundStatus: 'NOT_REQUIRED' });
    await made(id);
    expect(await todo()).toBeUndefined();
    await voidInvoice(fin(), { invoiceId: id, reason: 'The order was cancelled' });
    await inXero(id, { state: 'STOPPED', problem: 'It has a payment.' });
    expect(await todo()).toEqual([['Take the invoice out of Xero', 'It has a payment.']]);
    expect((await listStoppedInXero(fin())).rows).toMatchObject([{ number, leaving: true }]);
  });

  it('is booked where an administrator says, and nobody else sees or changes that', async () => {
    const save = (over: Partial<Record<keyof XeroChoices, string>> = {}) => saveXeroChoices(as(admin, w.clock), { ...CHOICES, ...over });
    expect(await getXeroConnection(as(admin, w.clock))).toBeNull();
    await expect(save()).rejects.toMatchObject({ code: 'conflict', message: 'Xero is not connected.' });
    await connect({ saleAccount: '', saleTaxType: '', rebateAccount: '', rebateTaxType: '' });
    for (const who of [w.manager, w.fin, w.ops, w.sam]) {
      await expect(getXeroConnection(as(who, w.clock))).rejects.toMatchObject({ code: 'forbidden' });
      await expect(saveXeroChoices(as(who, w.clock), CHOICES)).rejects.toMatchObject({ code: 'forbidden' });
    }
    expect(await getXeroConnection(as(admin, w.clock))).toMatchObject({ on: true, connected: true, ready: false, name: 'Sunny Side Solar Pty Ltd', connectedBy: admin.name, hold: expect.stringContaining('not chosen yet'), counts: { there: 0, waiting: 0, stopped: 0 } });

    await expect(save({ saleTaxType: 'INPUT', arriveAs: 'PAID' })).rejects.toMatchObject({ fieldErrors: { saleTaxType: expect.any(String), arriveAs: expect.any(String) } });
    await save({ arriveAs: 'AUTHORISED' });
    const { id } = await make();
    expect(await getXeroConnection(as(admin, w.clock))).toMatchObject({ ready: true, hold: null, choices: { ...CHOICES, arriveAs: 'AUTHORISED' }, counts: { there: 0, waiting: 1, stopped: 0 } });
    await made(id);
    expect((await getXeroConnection(as(admin, w.clock)))!.counts).toEqual({ there: 1, waiting: 0, stopped: 0 });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'xero.settings' } })).toMatchObject({ actorId: admin.id, entityId: XERO_ROW });
  });
});
