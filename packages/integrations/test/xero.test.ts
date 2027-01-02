// The company's accounts in Xero: connecting them, and how the invoices of the CRM get there and
// out again, whatever goes wrong on the way. Xero itself is played by fake-xero.ts.
import { beforeEach, afterAll, describe, expect, it } from 'vitest';
import {
  ForbiddenError,
  getOrderInvoices,
  getXeroConnection,
  makeInXero,
  makeInvoice,
  markJobDone,
  parseDateOnly,
  resetConfigCache,
  saveXeroChoices,
  searchAudit,
  setOrderNo,
  systemCtx,
  takeOutOfXero,
  tryXeroAgain,
  updateCompanyDetails,
  updateOpsJob,
  voidInvoice,
  type MakeInvoiceInput,
} from '@bluven/core';
import { as, goodsFromStock, makeUser, resetDb, testDb, type TestUser } from '../../core/test/helpers';
import { makeWorld, orderAt, type World } from '../../core/test/setup-order';
import { XeroClient, XeroError, connectXero, consentOf, disconnectXero, exchangeXeroCode, readXeroListsNow, refreshXeroToken, syncXeroInvoices, xeroAuthorizeUrl, xeroContactName, xeroSettings } from '../src';
import { FakeXero, OTHER_TENANT } from './fake-xero';

const db = testDb();
let w: World;
let admin: TestUser;
let xero: FakeXero;

const CHOICES = { saleAccount: '200', saleTaxType: 'OUTPUT', rebateAccount: '620', rebateTaxType: 'BASEXCLUDED', arriveAs: 'DRAFT' };

function setUp(over: Record<string, string> = {}): void {
  Object.assign(process.env, { XERO_CLIENT_ID: 'xero-client', XERO_CLIENT_SECRET: 'xero-secret', APP_URL: 'https://crm.bluven.example', ...over });
  resetConfigCache();
}

beforeEach(async () => {
  await resetDb();
  setUp();
  w = await makeWorld();
  admin = await makeUser(['ADMIN'], 'Ada Admin');
  xero = new FakeXero();
  await updateCompanyDetails(as(admin, w.clock), { legalName: 'Sunny Side Solar Pty Ltd', abn: '51824753556', address: '1 Example St, Sydney NSW 2000', email: '', phone: '', accountName: '', bsb: '', accountNumber: '', footer: '' });
});

afterAll(() => {
  for (const name of ['XERO_CLIENT_ID', 'XERO_CLIENT_SECRET', 'APP_URL']) delete process.env[name];
  resetConfigCache();
});

const deps = () => ({ fetchImpl: xero.fetch });
const adminCtx = () => as(admin, w.clock);
const fin = () => as(w.fin, w.clock);
const connect = () => connectXero(adminCtx(), { code: 'good-code' }, deps());
const choose = (over: Partial<typeof CHOICES> = {}) => saveXeroChoices(adminCtx(), { ...CHOICES, ...over });
const sync = () => syncXeroInvoices(systemCtx(db, 'Xero', w.clock.now), deps());
const row = () => db.xeroConnection.findUniqueOrThrow({ where: { id: 'xero' } });
const record = (invoiceId: string) => db.xeroInvoice.findUnique({ where: { invoiceId } });
const mark = async (orderId: string) => (await getOrderInvoices(fin(), orderId))!.live!.xero;

/** An order with operations, and its invoice: 9,000 to pay after a discount of 2,000 for the certificates. */
async function invoiced(over: Record<string, unknown> = {}, invoice: Partial<MakeInvoiceInput> = {}) {
  const { orderId } = await orderAt(w, 'ACCEPTED', over);
  return { orderId, ...(await bill(orderId, invoice)) };
}
async function bill(orderId: string, over: Partial<MakeInvoiceInput> = {}) {
  const { id, number } = await makeInvoice(fin(), { orderId, issuedOn: null, billToName: 'Jane Smith', billToAddress: '12 Sample St\nParramatta NSW 2150', description: '6.6 kW solar system', payableCents: 900_000, rebateCents: 200_000, ...over });
  return { invoiceId: id, number };
}

describe('talking to Xero', () => {
  const settings = () => ({ ...xeroSettings()! });
  const client = (accessToken: (refused?: string) => Promise<string>) => new XeroClient({ apiUrl: settings().apiUrl, tenantId: 'org-1', accessToken, fetchImpl: xero.fetch });
  const answering = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new XeroClient({ apiUrl: 'https://api.xero.com', tenantId: 'org-1', accessToken: async () => 'token', fetchImpl: (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })) as typeof fetch });

  it('sends the administrator to Xero with what the CRM asks for, and nothing else', () => {
    const url = new URL(xeroAuthorizeUrl(settings(), 'state-1'));
    expect(`${url.origin}${url.pathname}`).toBe('https://login.xero.com/identity/connect/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'xero-client',
      redirect_uri: 'https://crm.bluven.example/api/xero/callback',
      scope: 'offline_access accounting.invoices accounting.contacts accounting.settings.read',
      state: 'state-1',
    });
    expect(url.search).toContain('scope=offline_access%20accounting.invoices%20');
  });

  it('tells a code that is used up from a server with the wrong client id or secret', async () => {
    expect(await exchangeXeroCode(settings(), 'good-code', xero.fetch)).toMatchObject({ expiresInSeconds: 1800 });
    await expect(exchangeXeroCode(settings(), 'old-code', xero.fetch)).rejects.toMatchObject({ trouble: 'permission' });
    await expect(exchangeXeroCode({ ...settings(), clientSecret: 'wrong' }, 'good-code', xero.fetch)).rejects.toMatchObject({ trouble: 'settings', message: 'Xero refused the sign-in (invalid_client). Check XERO_CLIENT_ID and XERO_CLIENT_SECRET on the server.' });
    await expect(refreshXeroToken(settings(), 'unknown', xero.fetch)).rejects.toMatchObject({ trouble: 'permission' });
    xero.trouble('token', { status: 503 });
    await expect(refreshXeroToken(settings(), 'unknown', xero.fetch)).rejects.toMatchObject({ trouble: 'away' });
  });

  it('reads which sign-in a token came from, and makes nothing of one it cannot read', () => {
    expect(consentOf(`x.${Buffer.from(JSON.stringify({ authentication_event_id: 'event-1' })).toString('base64url')}.y`)).toBe('event-1');
    expect(consentOf('not a token')).toBe('');
  });

  it('says what Xero says, in the forms Xero says it', async () => {
    await expect(answering(400, { ErrorNumber: 10, Message: 'A validation exception occurred', Elements: [{ ValidationErrors: [{ Message: 'Invoice # must be unique.' }, { Message: 'Due Date cannot be empty.' }], Contact: { ValidationErrors: [] } }] }).invoice('1')).rejects.toMatchObject({ trouble: 'refused', message: 'Invoice # must be unique. Due Date cannot be empty.' });
    await expect(answering(400, { Type: 'BadRequest', Title: 'Bad Request', Status: 400, Detail: 'The key was used before.' }).accounts()).rejects.toMatchObject({ trouble: 'refused', message: 'The key was used before.' });
    await expect(answering(429, '', { 'retry-after': '17' }).accounts()).rejects.toMatchObject({ trouble: 'wait', waitSeconds: 17 });
    await expect(answering(429, '').accounts()).rejects.toMatchObject({ trouble: 'wait', waitSeconds: 60 });
    await expect(answering(503, 'The Organisation for this access token is not active or is offline').accounts()).rejects.toMatchObject({ trouble: 'away', message: 'Xero has trouble of its own at the moment: The Organisation for this access token is not active or is offline' });
    await expect(answering(500, '<html>oops</html>').accounts()).rejects.toMatchObject({ trouble: 'away', message: 'Xero has trouble of its own at the moment (status 500).' });
    await expect(answering(403, { Title: 'Forbidden', Detail: 'AuthenticationUnsuccessful' }).accounts()).rejects.toMatchObject({ trouble: 'permission', status: 403, message: 'The CRM no longer has access to this organisation in Xero.' });
    await expect(answering(403, { Title: 'Forbidden', Detail: 'Not permitted' }).accounts()).rejects.toMatchObject({ trouble: 'permission', status: 403, message: 'Xero does not allow this to the person who connected it: Not permitted' });
    await expect(answering(404, 'not there').invoice('1')).resolves.toBeNull();
    // An answer that says all is well, with a mistake in it, or with nothing in it.
    const make = (body: unknown) => answering(200, body).createContact({ name: 'A', email: '', address: { lines: [], city: '', region: '', postcode: '' } }, 'key');
    await expect(make({ Contacts: [{ ContactID: '0', HasErrors: true, ValidationErrors: [{ Message: 'Name is required.' }] }] })).rejects.toMatchObject({ trouble: 'refused', message: 'Name is required.' });
    await expect(make({ Contacts: [] })).rejects.toMatchObject({ trouble: 'away' });
  });

  it('asks for a new token once when the one it has is refused, and then gives up', async () => {
    const asked: (string | undefined)[] = [];
    const api = client(async (refused) => {
      asked.push(refused);
      return refused ? 'second' : 'first';
    });
    await expect(api.accounts()).rejects.toMatchObject({ trouble: 'permission', status: 401 });
    expect(asked).toEqual([undefined, 'first']);
  });

  it('takes names as Xero does', () => {
    expect(xeroContactName('  Jane  "Jay"  <Smith> ')).toBe('Jane Jay Smith');
    expect(xeroContactName('""')).toBe('Customer');
    expect(xeroContactName('x'.repeat(300))).toHaveLength(200);
  });
});

describe('connecting the organisation', () => {
  it('is for administrators, and keeps the tokens so that nobody can read them', async () => {
    await expect(connectXero(as(w.manager, w.clock), { code: 'good-code' }, deps())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(connectXero(fin(), { code: 'good-code' }, deps())).rejects.toBeInstanceOf(ForbiddenError);
    expect(await getXeroConnection(adminCtx())).toBeNull();

    expect(await connect()).toEqual({ name: 'Sunny Side Solar Pty Ltd' });
    const stored = JSON.stringify(await row());
    expect(stored).not.toContain('refresh-');
    expect(stored).not.toContain('.s"');
    const view = (await getXeroConnection(adminCtx()))!;
    expect(view).toMatchObject({ on: true, connected: true, name: 'Sunny Side Solar Pty Ltd', currency: 'AUD', isDemo: false, connectedBy: 'Ada Admin', ready: false, hold: 'The accounts and tax rates are not chosen yet. An administrator does that under Administration, “Xero”.', counts: { there: 0, waiting: 0, stopped: 0 } });
    // No bank account, none that Xero keeps for itself, none that was archived.
    expect(view.lists.accounts.map((a) => `${a.code} ${a.class}`)).toEqual(['200 REVENUE', '210 REVENUE', '260 REVENUE', '620 ASSET']);
    expect(view.lists.taxRates.map((r) => `${r.taxType} ${r.rate}`)).toEqual(['OUTPUT 10', 'INPUT 10', 'EXEMPTOUTPUT 0', 'BASEXCLUDED 0']);
    expect(view.lists.taxRates.find((r) => r.taxType === 'INPUT')!.classes).not.toContain('REVENUE');
    expect((await searchAudit(adminCtx(), { action: 'xero.connect' })).rows[0]).toMatchObject({ summary: 'Ada Admin connected the organisation “Sunny Side Solar Pty Ltd” in Xero' });
  });

  it('says what went wrong, and leaves nothing behind', async () => {
    await expect(connectXero(adminCtx(), { code: 'old-code' }, deps())).rejects.toMatchObject({ problem: 'refused' });
    xero.choosing = null;
    await expect(connect()).rejects.toMatchObject({ problem: 'none' });
    xero = new FakeXero();
    xero.trouble('connections', { status: 503 });
    await expect(connect()).rejects.toMatchObject({ problem: 'later' });
    xero.trouble('Accounts', { lost: 'before' });
    await expect(connect()).rejects.toMatchObject({ problem: 'later' });
    xero.trouble('Organisation', { status: 403, body: { Title: 'Forbidden', Detail: 'AuthenticationUnsuccessful' } });
    await expect(connect()).rejects.toMatchObject({ problem: 'rights' });
    setUp({ XERO_CLIENT_SECRET: 'wrong' });
    await expect(connect()).rejects.toMatchObject({ problem: 'settings' });
    setUp({ XERO_CLIENT_SECRET: '' });
    await expect(connect()).rejects.toMatchObject({ problem: 'settings' });
    expect(await db.xeroConnection.count()).toBe(0);
  });

  it('takes the organisation that was chosen this time, and keeps what was chosen for the same one', async () => {
    await connect();
    await choose();
    await connect();
    expect(await row()).toMatchObject({ tenantName: 'Sunny Side Solar Pty Ltd', saleAccount: '200', rebateTaxType: 'BASEXCLUDED' });
    // Another one has other accounts. The first is still allowed in Xero, and is not taken for it.
    xero.choosing = OTHER_TENANT;
    await connect();
    expect(xero.connections).toHaveLength(2);
    expect(await row()).toMatchObject({ tenantName: 'Another Company', shortCode: '!xyZ34', saleAccount: '', saleTaxType: '', rebateAccount: '', rebateTaxType: '', arriveAs: 'DRAFT' });
  });

  it('reads the accounts again when asked to, and says so when it cannot', async () => {
    await expect(readXeroListsNow(adminCtx(), deps())).rejects.toThrow('Xero is not connected.');
    await connect();
    xero.accounts.push({ Code: '205', Name: 'Battery Sales', Type: 'REVENUE', Class: 'REVENUE', TaxType: 'OUTPUT', Status: 'ACTIVE' });
    await readXeroListsNow(adminCtx(), deps());
    expect((await getXeroConnection(adminCtx()))!.lists.accounts.map((a) => a.code)).toContain('205');
    xero.trouble('Accounts', { status: 500 });
    await expect(readXeroListsNow(adminCtx(), deps())).rejects.toThrow('Xero has trouble of its own at the moment (status 500).');
    expect((await getXeroConnection(adminCtx()))!.lastError).toBe('Xero has trouble of its own at the moment (status 500).');
    await expect(readXeroListsNow(fin(), deps())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('only accepts accounts and tax rates with which the sums stay those of the invoice', async () => {
    await expect(choose()).rejects.toThrow('Xero is not connected.');
    await connect();
    await expect(saveXeroChoices(fin(), CHOICES)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(choose({ saleAccount: '620' })).rejects.toMatchObject({ fieldErrors: { saleAccount: 'This account cannot be used any more. Choose another.' } });
    await expect(choose({ saleTaxType: 'EXEMPTOUTPUT' })).rejects.toMatchObject({ fieldErrors: { saleTaxType: 'This tax rate cannot be used with the account. Choose another.' } });
    await expect(choose({ rebateAccount: '200', rebateTaxType: 'OUTPUT' })).rejects.toMatchObject({ fieldErrors: { rebateTaxType: 'This tax rate cannot be used with the account. Choose another.' } });
    await expect(choose({ rebateAccount: '', arriveAs: 'PAID' })).rejects.toMatchObject({ fieldErrors: { rebateAccount: 'Choose an account.', arriveAs: 'Choose one of the two.' } });
    await choose();
    expect(await getXeroConnection(adminCtx())).toMatchObject({ ready: true, hold: null, choices: CHOICES });
  });

  it('is cut on both sides, and what waits goes over once somebody connects again', async () => {
    await connect();
    await choose();
    const { orderId, invoiceId } = await invoiced();
    expect(await disconnectXero(adminCtx(), deps())).toEqual({ withdrawn: true });
    expect(xero.connections).toEqual([]);
    expect(await row()).toMatchObject({ refreshTokenEnc: null, accessTokenEnc: null, tenantName: 'Sunny Side Solar Pty Ltd', saleAccount: '200' });
    xero.listen();
    expect(await sync()).toMatchObject({ made: 0, waiting: 0 });
    expect(xero.asked).toEqual([]);
    expect(await mark(orderId)).toMatchObject({ standing: 'WAITING', problem: 'Xero is not connected.' });
    // While it is disconnected on purpose, a new invoice is not meant for it.
    const other = await invoiced({ email: 'kim@example.com', phone: '0412 000 111', firstName: 'Kim' });
    expect(await record(other.invoiceId)).toBeNull();

    await connect();
    expect(await sync()).toMatchObject({ made: 1 });
    expect(await record(invoiceId)).toMatchObject({ state: 'DONE', xeroStatus: 'DRAFT' });
    expect(xero.invoices).toHaveLength(1);
    // Disconnecting twice does nothing the second time, and Xero being away does not stop it.
    xero.trouble('connections', { lost: 'before' });
    xero.trouble('revocation', { lost: 'before' });
    expect(await disconnectXero(adminCtx(), deps())).toEqual({ withdrawn: false });
    expect(await disconnectXero(adminCtx(), deps())).toEqual({ withdrawn: true });
  });
});

describe('an invoice on its way to Xero', () => {
  beforeEach(async () => {
    await connect();
    await choose();
    xero.listen();
  });

  it('arrives as it is here: the same number, day and sums, with a way back to the order', async () => {
    const { orderId, number } = await invoiced();
    expect(await mark(orderId)).toMatchObject({ standing: 'WAITING', problem: '', href: null });
    expect(await sync()).toMatchObject({ made: 1, takenOut: 0, waiting: 0, stopped: 0, trouble: null });
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    const [there] = xero.invoices;
    expect(there).toMatchObject({
      Type: 'ACCREC', InvoiceNumber: number, Reference: order.orderNo, Url: `https://crm.bluven.example/finance/orders/${orderId}`, Status: 'DRAFT', CurrencyCode: 'AUD', LineAmountTypes: 'Inclusive',
      DateString: '2026-11-10', Total: 9000, TotalTax: 1000,
      LineItems: [
        { Description: '6.6 kW solar system', Quantity: 1, UnitAmount: 11000, AccountCode: '200', TaxType: 'OUTPUT' },
        { Description: 'Less: discount for the small-scale technology certificates (STCs) assigned to Sunny Side Solar Pty Ltd', Quantity: 1, UnitAmount: -2000, AccountCode: '620', TaxType: 'BASEXCLUDED' },
      ],
    });
    // The customer is found or made there with the address as Xero keeps one, and no telephone number.
    expect(xero.contacts).toMatchObject([{ Name: 'Jane Smith', EmailAddress: 'jane@example.com', Addresses: [{ AddressType: 'POBOX', AddressLine1: '12 Sample St', City: 'Parramatta', Region: 'NSW', PostalCode: '2150' }] }]);
    expect(await mark(orderId)).toMatchObject({ standing: 'MADE', status: 'Draft', number: '', problem: '', href: `https://go.xero.com/organisationlogin/default.aspx?shortcode=!abC12&redirecturl=/AccountsReceivable/View.aspx?InvoiceID=${there!.InvoiceID}` });
    // Each request that makes something has a key of its own.
    expect(new Set(xero.keys).size).toBe(2);
    xero.listen();
    expect(await sync()).toMatchObject({ made: 0 });
    expect(xero.asked).toEqual([]);
  });

  it('has one line without a discount, arrives approved when that is chosen, and leaves out a link Xero would not take', async () => {
    await choose({ arriveAs: 'AUTHORISED' });
    setUp({ APP_URL: 'http://127.0.0.1:3100' });
    const { orderId } = await invoiced({}, { rebateCents: 0, billToAddress: 'PO Box 7\nParramatta NSW 2124' });
    await sync();
    expect(xero.invoices[0]).toMatchObject({ Status: 'AUTHORISED', Total: 9000, TotalTax: 818.18 });
    expect(xero.invoices[0]!.LineItems).toHaveLength(1);
    expect(xero.invoices[0]!.Url).toBeUndefined();
    // Finance typed another address than the order's: it goes over as it stands.
    expect(xero.contacts[0]!.Addresses).toEqual([{ AddressType: 'POBOX', AddressLine1: 'PO Box 7', AddressLine2: 'Parramatta NSW 2124' }]);
    expect(await mark(orderId)).toMatchObject({ standing: 'MADE', status: 'Approved' });
  });

  it('is due when the balance is', async () => {
    // Nothing planned: the five working days of the settings from the invoice, a Tuesday.
    const { orderId, invoiceId } = await invoiced();
    await sync();
    expect(xero.invoices[0]!.DueDateString).toBe('2026-11-17');
    await takeOutOfXero(fin(), { invoiceId });
    await sync();
    // Planned: from the day of the installation.
    await goodsFromStock(orderId);
    await updateOpsJob(as(w.ops, w.clock), { orderId, installDate: parseDateOnly('2026-11-23')! } as never);
    await makeInXero(fin(), { invoiceId });
    await sync();
    expect(xero.invoices[1]!.DueDateString).toBe('2026-11-30');
  });

  it('waits for the accounts to be chosen', async () => {
    await db.xeroConnection.update({ where: { id: 'xero' }, data: { rebateAccount: '' } });
    const { orderId } = await invoiced();
    expect(await sync()).toMatchObject({ made: 0 });
    expect(await mark(orderId)).toMatchObject({ standing: 'WAITING', problem: 'The accounts and tax rates are not chosen yet. An administrator does that under Administration, “Xero”.' });
    await choose();
    expect(await sync()).toMatchObject({ made: 1 });
  });

  it('goes to the same contact for the same customer, and never to somebody else with the same name', async () => {
    const first = await invoiced();
    await sync();
    const jane = xero.contacts[0]!;
    // A second order of the same customer.
    const again = await invoiced({ address: '99 Other Rd' });
    await sync();
    expect(xero.invoices.at(-1)!.Contact.ContactID).toBe(jane.ContactID);
    expect(again.orderId).not.toBe(first.orderId);
    // Another Jane Smith, with another e-mail address. Names are unique in Xero.
    const other = await invoiced({ email: 'jane.smith@example.org', phone: '0499 000 111', address: '5 Far Ave', suburb: 'Fremantle', state: 'WA', postcode: '6160' });
    const orderNo = (await db.order.findUniqueOrThrow({ where: { id: other.orderId } })).orderNo;
    await sync();
    expect(xero.contacts.map((c) => c.Name)).toEqual(['Jane Smith', `Jane Smith (${orderNo})`]);
    expect(xero.invoices.at(-1)!.Contact.ContactID).toBe(xero.contacts[1]!.ContactID);
  });

  it('takes a contact that is there already, unless it is somebody else or was archived', async () => {
    const same = xero.contact('jane smith', { Addresses: [{ AddressType: 'POBOX', PostalCode: '2150' }] });
    await invoiced();
    await sync();
    expect(xero.invoices[0]!.Contact.ContactID).toBe(same.ContactID);
    expect(xero.contacts).toHaveLength(1);

    const elsewhere = xero.contact('Kim Lee', { Addresses: [{ AddressType: 'POBOX', PostalCode: '4000' }] });
    const kim = await invoiced({ firstName: 'Kim', lastName: 'Lee', email: 'kim@example.com', phone: '0412 000 111' }, { billToName: 'Kim Lee' });
    await sync();
    const kimNo = (await db.order.findUniqueOrThrow({ where: { id: kim.orderId } })).orderNo;
    expect(xero.contacts.at(-1)!.Name).toBe(`Kim Lee (${kimNo})`);
    expect(xero.invoices.at(-1)!.Contact.ContactID).not.toBe(elsewhere.ContactID);

    xero.contact('Lou Park', { ContactStatus: 'ARCHIVED', EmailAddress: 'lou@example.com' });
    await invoiced({ firstName: 'Lou', lastName: 'Park', email: 'lou@example.com', phone: '0412 000 222' }, { billToName: 'Lou Park' });
    expect(await sync()).toMatchObject({ made: 1 });
    expect(xero.contacts.at(-1)!.Name).toMatch(/^Lou Park \(NSW-\d{4}\)$/);
  });

  it('is never made twice, when the answer is lost on its way or the program stops in the middle', async () => {
    const { orderId, invoiceId } = await invoiced();
    xero.trouble('PUT Invoices', { lost: 'after' });
    expect(await sync()).toMatchObject({ made: 0, trouble: 'Xero could not be reached (network error).' });
    expect(xero.invoices).toHaveLength(1);
    expect(await mark(orderId)).toMatchObject({ standing: 'WAITING', problem: 'Xero could not be reached (network error).' });
    // Not before its time: a minute after the first try.
    expect(await sync()).toMatchObject({ made: 0 });
    // The order has got another number since. It is still recognised by the link.
    await setOrderNo(fin(), { orderId, orderNo: 'NSW-0500' });
    w.clock.advanceMinutes(1);
    expect(await sync()).toMatchObject({ made: 1 });
    expect(xero.invoices).toHaveLength(1);
    expect(await record(invoiceId)).toMatchObject({ state: 'DONE', attempts: 0, problem: '', xeroInvoiceId: xero.invoices[0]!.InvoiceID });
  });

  it('is recognised by an earlier number of the order where Xero was given no link', async () => {
    setUp({ APP_URL: 'http://127.0.0.1:3100' });
    const { orderId } = await invoiced();
    xero.trouble('PUT Invoices', { lost: 'after' });
    await sync();
    await setOrderNo(fin(), { orderId, orderNo: 'NSW-0500' });
    w.clock.advanceMinutes(1);
    expect(await sync()).toMatchObject({ made: 1 });
    expect(xero.invoices).toHaveLength(1);
  });

  it('leaves an invoice alone that somebody typed in Xero with the same number, and says so', async () => {
    const { orderId, number } = await invoiced();
    const typed = xero.typedByHand({ InvoiceNumber: number, Reference: 'Roof repair' });
    expect(await sync()).toMatchObject({ made: 0, stopped: 1 });
    const problem = `Xero already has another invoice with the number ${number}. Look at it there, then try again.`;
    expect(await mark(orderId)).toMatchObject({ standing: 'STOPPED', problem, href: null });
    const orderNo = (await db.order.findUniqueOrThrow({ where: { id: orderId } })).orderNo;
    expect(await db.notification.findMany({ where: { type: 'payment.xero_stopped' } })).toMatchObject([{ userId: w.fin.id, title: `${orderNo}: invoice ${number} could not be made in Xero`, body: problem, href: `/finance/orders/${orderId}` }]);
    // It stays as it is until somebody has seen to it.
    w.clock.advanceDays(1);
    await sync();
    expect(await db.notification.count({ where: { type: 'payment.xero_stopped' } })).toBe(1);
    // Voided here, the other one is not touched.
    typed.InvoiceNumber = 'typed-by-hand';
    await tryXeroAgain(fin(), { invoiceId: (await getOrderInvoices(fin(), orderId))!.live!.id });
    expect(await sync()).toMatchObject({ made: 1 });
    expect(typed.Status).toBe('AUTHORISED');
  });

  it('is there but held up when Xero comes to another sum', async () => {
    xero.taxRates.find((r) => r.TaxType === 'OUTPUT')!.EffectiveRate = 12;
    const { orderId, invoiceId } = await invoiced();
    expect(await sync()).toMatchObject({ stopped: 1 });
    expect(await mark(orderId)).toMatchObject({ standing: 'STOPPED', problem: 'In Xero it comes to $9,000.00 with $1,178.57 GST, here to $9,000.00 with $1,000.00. Correct it in Xero, then try again.' });
    expect((await mark(orderId))!.href).toContain(xero.invoices[0]!.InvoiceID);
    xero.invoices[0]!.TotalTax = 1000;
    await tryXeroAgain(fin(), { invoiceId });
    await sync();
    expect(await mark(orderId)).toMatchObject({ standing: 'MADE', problem: '' });
    expect(xero.invoices).toHaveLength(1);
  });

  it('says what Xero does not accept', async () => {
    const { orderId, invoiceId } = await invoiced();
    xero.trouble('PUT Invoices', { status: 400, body: { Message: 'A validation exception occurred', Elements: [{ ValidationErrors: [{ Message: 'The document date cannot be before the end of year lock date' }] }] } });
    expect(await sync()).toMatchObject({ stopped: 1 });
    expect(await mark(orderId)).toMatchObject({ standing: 'STOPPED', problem: 'Xero did not accept it: The document date cannot be before the end of year lock date' });
    await tryXeroAgain(fin(), { invoiceId });
    expect(await sync()).toMatchObject({ made: 1 });
  });

  it('is kept out when finance says it is there already, and can be made there later', async () => {
    const { orderId, invoiceId } = await invoiced({}, { inXero: false });
    expect(await sync()).toMatchObject({ made: 0 });
    expect(await mark(orderId)).toBeNull();
    await expect(tryXeroAgain(fin(), { invoiceId })).rejects.toThrow('Nothing about this invoice is waiting for Xero.');
    await expect(takeOutOfXero(fin(), { invoiceId })).rejects.toThrow('This invoice is not in Xero.');
    await expect(makeInXero(as(w.ops, w.clock), { invoiceId })).rejects.toBeInstanceOf(ForbiddenError);
    await makeInXero(fin(), { invoiceId });
    await expect(makeInXero(fin(), { invoiceId })).rejects.toThrow('This invoice is in Xero already, or on its way there.');
    expect(await sync()).toMatchObject({ made: 1 });
  });
});

describe('an invoice that is not to be in Xero any more', () => {
  beforeEach(async () => {
    await connect();
    await choose();
  });

  it('is deleted there as a draft, and the one in its place is made', async () => {
    const { orderId, invoiceId, number } = await invoiced();
    await sync();
    const next = await bill(orderId, { payableCents: 950_000, replaceReason: 'Another inverter' });
    expect(await sync()).toMatchObject({ made: 1, takenOut: 1 });
    expect(xero.invoices.map((i) => `${i.InvoiceNumber} ${i.Status} ${i.Total}`)).toEqual([`${number} DELETED 9000`, `${next.number} DRAFT 9500`]);
    expect(xero.contacts).toHaveLength(1);
    expect(await record(invoiceId)).toMatchObject({ want: 'ABSENT', state: 'DONE', xeroStatus: 'DELETED' });
  });

  it('is voided there once it was approved', async () => {
    const { invoiceId } = await invoiced();
    await sync();
    xero.invoices[0]!.Status = 'AUTHORISED';
    await voidInvoice(fin(), { invoiceId, reason: 'Made by mistake' });
    expect(await sync()).toMatchObject({ takenOut: 1 });
    expect(xero.invoices[0]!.Status).toBe('VOIDED');
  });

  it('is never asked about when Xero had not heard of it yet', async () => {
    const { invoiceId } = await invoiced();
    await voidInvoice(fin(), { invoiceId, reason: 'Made by mistake' });
    expect(await record(invoiceId)).toBeNull();
    xero.listen();
    await sync();
    expect(xero.asked).toEqual([]);
  });

  it('is taken out again when it was voided here while it was being made there', async () => {
    const { invoiceId } = await invoiced();
    const real = xero.fetch;
    xero.fetch = async (input, init) => {
      const answer = await real(input, init);
      if (init?.method === 'PUT' && String(input).endsWith('/Invoices')) await voidInvoice(fin(), { invoiceId, reason: 'Made by mistake' });
      return answer;
    };
    await sync();
    xero.fetch = real;
    expect(await record(invoiceId)).toMatchObject({ want: 'ABSENT', state: 'WAITING', xeroInvoiceId: xero.invoices[0]!.InvoiceID });
    expect(await sync()).toMatchObject({ takenOut: 1 });
    expect(xero.invoices[0]!.Status).toBe('DELETED');
  });

  it('stays with its payments until somebody has removed them there', async () => {
    const { orderId, invoiceId, number } = await invoiced();
    await sync();
    Object.assign(xero.invoices[0]!, { Status: 'AUTHORISED', AmountPaid: 900 });
    await voidInvoice(fin(), { invoiceId, reason: 'Made by mistake' });
    expect(await sync()).toMatchObject({ takenOut: 0, stopped: 1 });
    const problem = 'The invoice has payments or credits on it in Xero, so it cannot be voided. Remove them there first, then try again.';
    expect(await record(invoiceId)).toMatchObject({ state: 'STOPPED', problem });
    expect((await getOrderInvoices(fin(), orderId))!.voided[0]!.xero).toMatchObject({ standing: 'STUCK', problem });
    expect(await db.notification.findFirst({ where: { type: 'payment.xero_stopped' } })).toMatchObject({ title: expect.stringContaining(`invoice ${number} could not be taken out of Xero`) });
    xero.invoices[0]!.AmountPaid = 0;
    await tryXeroAgain(fin(), { invoiceId });
    expect(await sync()).toMatchObject({ takenOut: 1 });
  });

  it('goes even when no accounts are chosen, and is done when it is gone already', async () => {
    const { invoiceId } = await invoiced();
    await sync();
    await db.xeroConnection.update({ where: { id: 'xero' }, data: { saleAccount: '' } });
    xero.invoices[0]!.Status = 'DELETED';
    await voidInvoice(fin(), { invoiceId, reason: 'Made by mistake' });
    expect(await sync()).toMatchObject({ takenOut: 1, stopped: 0 });
  });

  it('has to be voided by hand in an organisation that is not connected any more', async () => {
    const { invoiceId } = await invoiced();
    await sync();
    xero.choosing = OTHER_TENANT;
    await connect();
    await voidInvoice(fin(), { invoiceId, reason: 'Made by mistake' });
    expect(await sync()).toMatchObject({ stopped: 1 });
    expect(await record(invoiceId)).toMatchObject({ state: 'STOPPED', problem: 'This invoice was made in another organisation than the one that is connected now. Void it there by hand.' });
  });

  it('can be taken out while it stays valid here, and made again under a number that is still free', async () => {
    const { orderId, invoiceId, number } = await invoiced();
    await sync();
    await takeOutOfXero(fin(), { invoiceId });
    expect(await mark(orderId)).toMatchObject({ standing: 'LEAVING' });
    await sync();
    expect(await mark(orderId)).toMatchObject({ standing: 'OUT', href: null });
    await makeInXero(fin(), { invoiceId });
    expect(await sync()).toMatchObject({ made: 1 });
    // Xero keeps the number of the one that was deleted.
    expect(xero.invoices.map((i) => `${i.InvoiceNumber} ${i.Status}`)).toEqual([`${number} DELETED`, `${number}-2 DRAFT`]);
    expect(await mark(orderId)).toMatchObject({ standing: 'MADE', number: `${number}-2` });
    // And it is that one which goes when the invoice is voided.
    await voidInvoice(fin(), { invoiceId, reason: 'Made by mistake' });
    await sync();
    expect(xero.invoices.map((i) => i.Status)).toEqual(['DELETED', 'DELETED']);
  });
});

describe('when Xero is not as it should be', () => {
  beforeEach(async () => {
    await connect();
    await choose();
  });
  /** The access token runs out after half an hour. */
  const later = () => w.clock.advanceMinutes(40);

  it('renews its token by itself, also when the one it has stops working early', async () => {
    const before = await row();
    later();
    await invoiced();
    expect(await sync()).toMatchObject({ made: 1 });
    const after = await row();
    expect(after.refreshTokenEnc).not.toBe(before.refreshTokenEnc);
    expect(after.renewedAt).toEqual(w.clock.current);
    xero.forgetAccess();
    await invoiced({ email: 'kim@example.com', phone: '0412 000 111' }, { billToName: 'Kim Lee' });
    expect(await sync()).toMatchObject({ made: 1 });
  });

  it('goes on trying while Xero is away, at longer and longer distances', async () => {
    const { orderId, invoiceId } = await invoiced();
    const tries: number[] = [];
    for (let minute = 0; minute <= 90; minute++) {
      xero.listen();
      xero.trouble('GET Invoices', { status: 503 });
      await sync();
      if (xero.asked.some((a) => a === 'GET Invoices')) tries.push(minute);
      else xero.troubles = [];
      w.clock.advanceMinutes(1);
    }
    expect(tries).toEqual([0, 1, 3, 8, 23, 83]);
    expect(await row()).toMatchObject({ needsReconnect: false });
    expect(await mark(orderId)).toMatchObject({ standing: 'WAITING', problem: 'Xero has trouble of its own at the moment (status 503).' });
    expect((await mark(orderId))!.nextTryAt).not.toBeNull();
    // Finance does not want to wait for that.
    xero.troubles = [];
    await tryXeroAgain(fin(), { invoiceId });
    expect(await sync()).toMatchObject({ made: 1, trouble: null });
    expect(await row()).toMatchObject({ lastError: null });
  });

  it('stays quiet for as long as Xero asks it to', async () => {
    const { orderId } = await invoiced();
    xero.trouble('GET Invoices', { status: 429, headers: { 'Retry-After': '120' } });
    expect(await sync()).toMatchObject({ trouble: 'Xero has asked the CRM to slow down.' });
    expect(await mark(orderId)).toMatchObject({ problem: 'Xero has asked the CRM to slow down. It goes on by itself in a while.' });
    xero.listen();
    w.clock.advanceMinutes(1);
    await sync();
    expect(xero.asked).toEqual([]);
    w.clock.advanceMinutes(1);
    expect(await sync()).toMatchObject({ made: 1 });
  });

  it('tells the administrators once when the permission is gone, notes new invoices, and goes on after connecting again', async () => {
    await invoiced();
    xero.takeBack();
    later();
    expect(await sync()).toMatchObject({ made: 0, trouble: 'Xero refused the sign-in (invalid_grant).' });
    expect(await row()).toMatchObject({ needsReconnect: true });
    const second = await invoiced({ email: 'kim@example.com', phone: '0412 000 111' }, { billToName: 'Kim Lee' });
    expect(await mark(second.orderId)).toMatchObject({ standing: 'WAITING', problem: 'Xero no longer accepts the CRM’s permission. An administrator has to connect it again, under Administration, “Xero”.' });
    xero.listen();
    await sync();
    expect(xero.asked).toEqual([]);
    expect(await db.notification.findMany({ where: { type: 'xero.reconnect' } })).toMatchObject([{ userId: admin.id, title: 'Xero has to be connected again', href: '/settings/xero' }]);
    await connect();
    expect(await sync()).toMatchObject({ made: 2, trouble: null });
  });

  it('does nothing while the server has no access to Xero', async () => {
    await invoiced();
    setUp({ XERO_CLIENT_ID: '' });
    xero.listen();
    expect(await sync()).toMatchObject({ made: 0, trouble: null });
    expect(xero.asked).toEqual([]);
    expect((await getXeroConnection(adminCtx()))!.hold).toBe('XERO_CLIENT_ID and XERO_CLIENT_SECRET are not set on the server.');
  });

  it('passes over an invoice something unforeseen happens to, and goes on with the next', async () => {
    const first = await invoiced();
    await invoiced({ email: 'kim@example.com', phone: '0412 000 111' }, { billToName: 'Kim Lee' });
    await db.$executeRaw`UPDATE "Invoice" SET "seller" = 'null'::jsonb WHERE "id" = ${first.invoiceId}`;
    expect(await sync()).toMatchObject({ made: 1, waiting: 1 });
    expect(await mark(first.orderId)).toMatchObject({ standing: 'WAITING', problem: 'Something went wrong in the CRM. It is tried again by itself.' });
  });

  it('reads the accounts once a day, and finds out what has become of the invoices', async () => {
    const { orderId, invoiceId } = await invoiced();
    const other = await invoiced({ email: 'kim@example.com', phone: '0412 000 111' }, { billToName: 'Kim Lee' });
    await sync();
    xero.listen();
    w.clock.advanceMinutes(5);
    await sync();
    expect(xero.asked).toEqual([]);

    xero.invoices.find((i) => i.Url!.endsWith(orderId))!.Status = 'PAID';
    xero.invoices = xero.invoices.filter((i) => !i.Url!.endsWith(other.orderId));
    w.clock.advanceMinutes(30);
    await sync();
    expect(await mark(orderId)).toMatchObject({ standing: 'MADE', status: 'Paid' });
    expect(await mark(other.orderId)).toMatchObject({ standing: 'REMOVED_THERE' });
    expect(xero.asked).not.toContain('GET Accounts');
    // One that is paid cannot be taken out.
    await takeOutOfXero(fin(), { invoiceId });
    expect(await sync()).toMatchObject({ stopped: 1 });

    w.clock.advanceDays(1);
    xero.accounts = xero.accounts.filter((a) => a.Code !== '620');
    xero.listen();
    await sync();
    expect(xero.asked).toContain('GET Accounts');
    expect(await getXeroConnection(adminCtx())).toMatchObject({ ready: false });
    expect((await row()).lastOkAt).toEqual(w.clock.current);
  });

  it('is done by one process at a time', async () => {
    await invoiced();
    const [a, b] = await Promise.all([sync(), sync()]);
    expect([a, b].filter((r) => r === null)).toHaveLength(1);
    expect(xero.invoices).toHaveLength(1);
  });

  it('is an error of its own kind', () => {
    expect(new XeroError('away', 'x')).toMatchObject({ name: 'XeroError', trouble: 'away', status: null });
  });

  it('keeps an installed job’s due date', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED', {});
    await markJobDone(as(w.ops, w.clock), { orderId });
    w.clock.advanceDays(1);
    await bill(orderId);
    await sync();
    // Done on Tuesday the tenth: five working days from there, not from the invoice.
    expect(xero.invoices[0]).toMatchObject({ DateString: '2026-11-11', DueDateString: '2026-11-17' });
  });
});
