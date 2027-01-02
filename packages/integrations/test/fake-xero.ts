// A stand-in for Xero: its sign-in, its connections, and the accounts of one organisation. It
// answers in the form Xero's developer documentation shows, and refuses what the documentation
// says Xero refuses. The tests here call it directly; the browser tests put it behind a server
// (e2e/scripts/fake-xero.ts).
import { randomUUID } from 'node:crypto';

export interface FakeTenant {
  id: string;
  name: string;
  shortCode: string;
}

interface FakeContact {
  ContactID: string;
  Name: string;
  ContactStatus: string;
  EmailAddress: string;
  Addresses: Record<string, string>[];
}

interface FakeLine {
  Description: string;
  Quantity: number;
  UnitAmount: number;
  AccountCode: string;
  TaxType: string;
}

interface FakeInvoice {
  InvoiceID: string;
  Type: string;
  InvoiceNumber: string;
  Reference: string;
  Url?: string;
  Status: string;
  Contact: { ContactID: string };
  DateString: string;
  DueDateString: string;
  CurrencyCode: string;
  LineAmountTypes: string;
  LineItems: FakeLine[];
  Total: number;
  TotalTax: number;
  AmountPaid: number;
  AmountCredited: number;
}

/** What is to go wrong with the next request whose path has `at` in it. */
interface Trouble {
  at: string;
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** The connection breaks off: before Xero has done anything, or after, so that only the answer is lost. */
  lost?: 'before' | 'after';
}

const MAIN: FakeTenant = { id: '11111111-0000-4000-8000-000000000001', name: 'Sunny Side Solar Pty Ltd', shortCode: '!abC12' };
export const OTHER_TENANT: FakeTenant = { id: '22222222-0000-4000-8000-000000000002', name: 'Another Company', shortCode: '!xyZ34' };

const invalid = (...messages: string[]) => ({ ErrorNumber: 10, Type: 'ValidationException', Message: 'A validation exception occurred', Elements: [{ ValidationErrors: messages.map((Message) => ({ Message })) }] });
const answer = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const round = (n: number): number => Math.round(n * 100) / 100;

export class FakeXero {
  clientId = 'xero-client';
  clientSecret = 'xero-secret';
  /** The organisation the person chooses at the sign-in. Null: they have none to choose. */
  choosing: FakeTenant | null = MAIN;
  /** What the sign-in hands back: a code that works once. */
  code = 'good-code';
  /** The person says no at the sign-in. Once. */
  declines = false;
  /** Whether the permission still holds: taken back in Xero by hand, or by the CRM. */
  connections: { id: string; authEventId: string; tenant: FakeTenant; at: string }[] = [];
  private tokens = { access: new Map<string, number>(), refresh: new Map<string, string>() };
  private serial = 0;

  accounts = [
    { Code: '090', Name: 'Business Bank Account', Type: 'BANK', Class: 'ASSET', TaxType: 'BASEXCLUDED', Status: 'ACTIVE' },
    { Code: '200', Name: 'Sales', Type: 'REVENUE', Class: 'REVENUE', TaxType: 'OUTPUT', Status: 'ACTIVE', SystemAccount: '' },
    { Code: '210', Name: 'STC Discounts', Type: 'REVENUE', Class: 'REVENUE', TaxType: 'EXEMPTOUTPUT', Status: 'ACTIVE' },
    { Code: '260', Name: 'Other Revenue', Type: 'OTHERINCOME', TaxType: 'OUTPUT', Status: 'ACTIVE' },
    { Code: '299', Name: 'Old Sales', Type: 'REVENUE', Class: 'REVENUE', TaxType: 'OUTPUT', Status: 'ARCHIVED' },
    { Code: '610', Name: 'Accounts Receivable', Type: 'CURRENT', Class: 'ASSET', TaxType: 'BASEXCLUDED', Status: 'ACTIVE', SystemAccount: 'DEBTORS' },
    { Code: '620', Name: 'STCs Receivable', Type: 'CURRENT', Class: 'ASSET', TaxType: 'BASEXCLUDED', Status: 'ACTIVE' },
  ];
  /** As in Xero's own examples, yes or no and numbers can come as text. */
  taxRates: Record<string, unknown>[] = [
    { Name: 'GST on Income', TaxType: 'OUTPUT', EffectiveRate: '10.0000', DisplayTaxRate: '10.0000', Status: 'ACTIVE', CanApplyToAssets: 'true', CanApplyToEquity: 'true', CanApplyToExpenses: 'false', CanApplyToLiabilities: 'true', CanApplyToRevenue: 'true' },
    { Name: 'GST on Expenses', TaxType: 'INPUT', EffectiveRate: 10, DisplayTaxRate: 10, Status: 'ACTIVE', CanApplyToAssets: true, CanApplyToEquity: true, CanApplyToExpenses: true, CanApplyToLiabilities: true, CanApplyToRevenue: false },
    { Name: 'GST Free Income', TaxType: 'EXEMPTOUTPUT', EffectiveRate: 0, DisplayTaxRate: 0, Status: 'ACTIVE', CanApplyToAssets: true, CanApplyToEquity: true, CanApplyToExpenses: false, CanApplyToLiabilities: true, CanApplyToRevenue: true },
    { Name: 'BAS Excluded', TaxType: 'BASEXCLUDED', EffectiveRate: 0, DisplayTaxRate: 0, Status: 'ACTIVE', CanApplyToAssets: true, CanApplyToEquity: true, CanApplyToExpenses: true, CanApplyToLiabilities: true, CanApplyToRevenue: true },
    { Name: 'Old rate', TaxType: 'TAX001', EffectiveRate: 10, DisplayTaxRate: 10, Status: 'DELETED', CanApplyToAssets: true, CanApplyToEquity: true, CanApplyToExpenses: true, CanApplyToLiabilities: true, CanApplyToRevenue: true },
  ];
  contacts: FakeContact[] = [];
  invoices: FakeInvoice[] = [];
  /** Every request, in order: "PUT Invoices". */
  asked: string[] = [];
  keys: string[] = [];
  troubles: Trouble[] = [];

  /** As `fetch`, for the client under test. */
  fetch: typeof fetch = async (input, init) => this.handle(new Request(input as string, init as RequestInit));

  /** What is asked for from here on, and forgets what was. */
  listen(): void {
    this.asked = [];
  }

  /** Something goes wrong with the next request like this one. */
  trouble(at: string, what: Omit<Trouble, 'at'>): void {
    this.troubles.push({ at, ...what });
  }

  /** Somebody typed an invoice into Xero by hand. */
  typedByHand(input: Partial<FakeInvoice> & { InvoiceNumber: string }): FakeInvoice {
    const invoice: FakeInvoice = { InvoiceID: randomUUID(), Type: 'ACCREC', Reference: '', Status: 'AUTHORISED', Contact: { ContactID: randomUUID() }, DateString: '', DueDateString: '', CurrencyCode: 'AUD', LineAmountTypes: 'Inclusive', LineItems: [], Total: 100, TotalTax: 9.09, AmountPaid: 0, AmountCredited: 0, ...input };
    this.invoices.push(invoice);
    return invoice;
  }

  contact(name: string, over: Partial<FakeContact> = {}): FakeContact {
    const contact: FakeContact = { ContactID: randomUUID(), Name: name, ContactStatus: 'ACTIVE', EmailAddress: '', Addresses: [{ AddressType: 'POBOX' }, { AddressType: 'STREET' }], ...over };
    this.contacts.push(contact);
    return contact;
  }

  /** The permission is taken back in Xero: whoever holds it finds out with the next request. */
  takeBack(): void {
    this.connections = [];
    this.tokens.refresh.clear();
  }

  /** The access token stops working before its time. */
  forgetAccess(): void {
    this.tokens.access.clear();
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const what = `${request.method} ${url.pathname.replace(/^\/(api\.xro\/2\.0|identity\/connect|connect)\//, '').replace(/^\//, '')}`;
    this.asked.push(what);
    const key = request.headers.get('idempotency-key');
    if (key) this.keys.push(key);
    const i = this.troubles.findIndex((t) => what.includes(t.at));
    const trouble = i >= 0 ? this.troubles.splice(i, 1)[0]! : null;
    if (trouble?.lost === 'before') throw new TypeError('fetch failed');
    if (trouble?.status) return answer(trouble.status, trouble.body ?? '', trouble.headers);
    const result = await this.respond(request, url);
    if (trouble?.lost === 'after') throw new TypeError('fetch failed');
    return result;
  }

  private basic(request: Request): boolean {
    return request.headers.get('authorization') === `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`;
  }

  private handOut(authEventId: string): Response {
    const n = ++this.serial;
    const access = `h.${Buffer.from(JSON.stringify({ authentication_event_id: authEventId, n })).toString('base64url')}.s`;
    const refresh = `refresh-${n}`;
    this.tokens.access.set(access, n);
    this.tokens.refresh.set(refresh, authEventId);
    return answer(200, { access_token: access, refresh_token: refresh, expires_in: 1800, token_type: 'Bearer', scope: 'offline_access accounting.invoices accounting.contacts accounting.settings.read' });
  }

  private async respond(request: Request, url: URL): Promise<Response> {
    const path = url.pathname;
    // ---- signing in
    if (path === '/identity/connect/authorize') {
      const back = new URL(url.searchParams.get('redirect_uri') ?? 'http://nowhere.example/');
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      if (this.declines || url.searchParams.get('client_id') !== this.clientId) back.searchParams.set('error', 'access_denied');
      else back.searchParams.set('code', this.code);
      this.declines = false;
      return new Response(null, { status: 302, headers: { Location: back.toString() } });
    }
    if (path === '/connect/token') {
      if (!this.basic(request)) return answer(400, { error: 'invalid_client' });
      const form = new URLSearchParams(await request.text());
      if (form.get('grant_type') === 'authorization_code') {
        if (form.get('code') !== this.code || !form.get('redirect_uri')) return answer(400, { error: 'invalid_grant' });
        const authEventId = randomUUID();
        if (this.choosing) {
          const tenant = this.choosing;
          this.connections = [...this.connections.filter((c) => c.tenant.id !== tenant.id), { id: randomUUID(), authEventId, tenant, at: new Date(1_800_000_000_000 + ++this.serial * 1000).toISOString() }];
        }
        return this.handOut(authEventId);
      }
      const event = this.tokens.refresh.get(form.get('refresh_token') ?? '');
      return event === undefined ? answer(400, { error: 'invalid_grant' }) : this.handOut(event);
    }
    if (path === '/connect/revocation') {
      if (!this.basic(request)) return answer(400, { error: 'invalid_client' });
      this.tokens.refresh.delete(new URLSearchParams(await request.text()).get('token') ?? '');
      this.connections = [];
      return new Response('', { status: 200 });
    }

    if (!this.tokens.access.has((request.headers.get('authorization') ?? '').replace('Bearer ', ''))) return answer(401, { Type: null, Title: 'Unauthorized', Status: 401, Detail: 'TokenExpired: token expired' });
    if (path === '/connections') {
      const wanted = url.searchParams.get('authEventId');
      return answer(200, this.connections.filter((c) => !wanted || c.authEventId === wanted).map((c) => ({ id: c.id, authEventId: c.authEventId, tenantId: c.tenant.id, tenantType: 'ORGANISATION', tenantName: c.tenant.name, createdDateUtc: c.at, updatedDateUtc: c.at })));
    }
    if (path.startsWith('/connections/') && request.method === 'DELETE') {
      const id = decodeURIComponent(path.split('/')[2]!);
      if (!this.connections.some((c) => c.id === id)) return answer(404, '');
      this.connections = this.connections.filter((c) => c.id !== id);
      return new Response(null, { status: 204 });
    }

    // ---- the organisation
    const connection = this.connections.find((c) => c.tenant.id === request.headers.get('xero-tenant-id'));
    if (!connection) return answer(403, { Type: null, Title: 'Forbidden', Status: 403, Detail: 'AuthenticationUnsuccessful' });
    const [, name = '', id = ''] = /^\/api\.xro\/2\.0\/([A-Za-z]+)(?:\/(.+))?$/.exec(path) ?? [];
    const body = request.method === 'GET' ? null : ((await request.json()) as Record<string, Record<string, unknown>[]>);
    if (name === 'Organisation') return answer(200, { Organisations: [{ Name: connection.tenant.name, LegalName: connection.tenant.name, BaseCurrency: 'AUD', CountryCode: 'AU', IsDemoCompany: false, ShortCode: connection.tenant.shortCode }] });
    if (name === 'Accounts') return answer(200, { Accounts: this.accounts });
    if (name === 'TaxRates') return answer(200, { TaxRates: this.taxRates });
    if (name === 'Contacts') return this.ofContacts(request.method, id, url, body?.Contacts?.[0]);
    if (name === 'Invoices') return this.ofInvoices(request.method, decodeURIComponent(id), url, body?.Invoices?.[0]);
    return answer(404, 'The resource you have specified cannot be found');
  }

  private ofContacts(method: string, id: string, url: URL, given: Record<string, unknown> | undefined): Response {
    if (method === 'GET') {
      if (id) {
        const found = this.contacts.find((c) => c.ContactID === id);
        return found ? answer(200, { Contacts: [found] }) : answer(404, 'The resource you have specified cannot be found');
      }
      const name = /^Name="([^"]*)"$/.exec(url.searchParams.get('where') ?? '')?.[1]?.toLowerCase();
      return answer(200, { Contacts: this.contacts.filter((c) => c.Name.toLowerCase() === name && (c.ContactStatus === 'ACTIVE' || url.searchParams.get('includeArchived') === 'true')) });
    }
    const name = String(given?.Name ?? '');
    if (!name || name !== name.trim() || /[<>]|\s{2}/.test(name)) return answer(400, invalid('The contact name is not valid'));
    if (this.contacts.some((c) => c.Name.toLowerCase() === name.toLowerCase())) return answer(400, invalid(`The contact name ${name} is already assigned to another contact. The contact name must be unique across all active contacts.`));
    return answer(200, { Contacts: [this.contact(name, { EmailAddress: String(given?.EmailAddress ?? ''), ...(given?.Addresses ? { Addresses: given.Addresses as Record<string, string>[] } : {}) })] });
  }

  private ofInvoices(method: string, id: string, url: URL, given: Record<string, unknown> | undefined): Response {
    if (method === 'GET') {
      if (id) {
        const found = this.invoices.find((i) => i.InvoiceID === id || i.InvoiceNumber === id);
        return found ? answer(200, { Invoices: [found] }) : answer(404, 'The resource you have specified cannot be found');
      }
      const numbers = url.searchParams.get('InvoiceNumbers')?.split(',');
      const ids = url.searchParams.get('IDs')?.split(',');
      return answer(200, { Invoices: this.invoices.filter((i) => (numbers ? numbers.includes(i.InvoiceNumber) : true) && (ids ? ids.includes(i.InvoiceID) : true)) });
    }
    if (method === 'POST') {
      const found = this.invoices.find((i) => i.InvoiceID === id);
      if (!found) return answer(404, 'The resource you have specified cannot be found');
      const to = String(given?.Status);
      const allowed = to === 'DELETED' ? ['DRAFT', 'SUBMITTED'].includes(found.Status) : to === 'VOIDED' ? found.Status === 'AUTHORISED' && found.AmountPaid + found.AmountCredited === 0 : false;
      if (!allowed) return answer(400, invalid('Invoice not of valid status for modification'));
      found.Status = to;
      return answer(200, { Invoices: [found] });
    }
    const lines = (given?.LineItems ?? []) as FakeLine[];
    const wrong: string[] = [];
    const number = String(given?.InvoiceNumber ?? '');
    // Xero keeps the numbers of those that were voided or deleted.
    if (this.invoices.some((i) => i.InvoiceNumber === number)) wrong.push('Invoice # must be unique.');
    const contact = this.contacts.find((c) => c.ContactID === (given?.Contact as { ContactID?: string } | undefined)?.ContactID);
    if (!contact) wrong.push('A Contact must be specified for this type of transaction');
    else if (contact.ContactStatus !== 'ACTIVE') wrong.push('The contact is archived.');
    if (given?.Status === 'AUTHORISED' && !given.DueDate) wrong.push('Due Date cannot be empty.');
    if (lines.length === 0) wrong.push('One or more line items must be specified');
    let total = 0;
    let tax = 0;
    for (const line of lines) {
      const account = this.accounts.find((a) => a.Code === line.AccountCode);
      const rate = this.taxRates.find((r) => r.TaxType === line.TaxType && r.Status === 'ACTIVE');
      if (!account || account.Status !== 'ACTIVE') wrong.push(`Account code '${line.AccountCode}' is not a valid code for this document.`);
      if (!rate) wrong.push(`The TaxType code '${line.TaxType}' does not exist or cannot be used for this type of transaction.`);
      const percent = Number(rate?.EffectiveRate ?? 0);
      total += line.Quantity * line.UnitAmount;
      tax += round((line.Quantity * line.UnitAmount * percent) / (100 + percent));
    }
    if (round(total) < 0) wrong.push('The document total cannot be negative.');
    if (wrong.length > 0) return answer(400, invalid(...wrong));
    const made: FakeInvoice = {
      InvoiceID: randomUUID(),
      Type: String(given?.Type),
      InvoiceNumber: number,
      Reference: String(given?.Reference ?? ''),
      ...(given?.Url ? { Url: String(given.Url) } : {}),
      Status: String(given?.Status ?? 'DRAFT'),
      Contact: { ContactID: contact!.ContactID },
      DateString: String(given?.Date),
      DueDateString: String(given?.DueDate ?? ''),
      CurrencyCode: String(given?.CurrencyCode),
      LineAmountTypes: String(given?.LineAmountTypes),
      LineItems: lines,
      Total: round(total),
      TotalTax: round(tax),
      AmountPaid: 0,
      AmountCredited: 0,
    };
    this.invoices.push(made);
    return answer(200, { Invoices: [made] });
  }
}
