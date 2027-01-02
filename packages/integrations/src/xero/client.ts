// Xero: OAuth 2.0 and the Accounting API, as far as the CRM needs them.
// Written from Xero's developer documentation. It has not been exercised against a live
// organisation yet, so every field of an answer is read defensively.
import type { XeroAccount, XeroTaxRate } from '@bluven/core';

export interface XeroSettings {
  clientId: string;
  clientSecret: string;
  /** Where the browser signs in: https://login.xero.com */
  loginUrl: string;
  /** Where codes become tokens: https://identity.xero.com */
  identityUrl: string;
  /** https://api.xero.com */
  apiUrl: string;
  /** Where Xero sends the browser back to: <APP_URL>/api/xero/callback. */
  redirectUri: string;
}

/** Invoices, the contacts they are made out to, and reading the accounts and tax rates. Nothing else. */
export const XERO_SCOPES = ['offline_access', 'accounting.invoices', 'accounting.contacts', 'accounting.settings.read'] as const;

/**
 * Why Xero did not do what it was asked.
 *  - away: it cannot be reached, or has trouble of its own. Worth trying again later.
 *  - wait: we ask too often. Everything waits.
 *  - permission: it does not accept the permission it gave, or what the person who gave it may do. Somebody has to connect again.
 *  - settings: it does not accept the client id and secret of this server.
 *  - refused: it understood and says no, for the reason in the message.
 */
export type XeroTrouble = 'away' | 'wait' | 'permission' | 'settings' | 'refused';

export class XeroError extends Error {
  constructor(
    readonly trouble: XeroTrouble,
    message: string,
    readonly status: number | null = null,
    /** With 'wait': how long Xero asks us to. */
    readonly waitSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'XeroError';
  }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
/** Xero's examples give numbers and yes or no as text in some places. */
const num = (v: unknown): number => (v === null || v === undefined || v === '' ? NaN : Number(v));
const yes = (v: unknown): boolean => v === true || v === 'true';
const cents = (v: unknown): number => (Number.isFinite(num(v)) ? Math.round(num(v) * 100) : 0);

/** What Xero says is wrong: the messages about each part, otherwise the one about the whole. */
function saidBy(body: unknown, raw: string): string {
  const found = new Set<string>();
  const walk = (v: unknown, depth: number): void => {
    if (depth > 6) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    for (const [key, value] of Object.entries(obj(v))) {
      if (key === 'ValidationErrors') arr(value).forEach((e) => found.add(text(obj(e).Message)));
      else if (typeof value === 'object') walk(value, depth + 1);
    }
  };
  walk(body, 0);
  found.delete('');
  const b = obj(body);
  const said = found.size > 0 ? [...found].join(' ') : text(b.Detail) || text(b.Message) || text(b.Title) || text(b.detail) || text(b.title) || (/^[\x20-\x7e\s]{1,300}$/.test(raw) && !raw.includes('<') ? raw.trim() : '');
  return said.slice(0, 400);
}

const reachError = (e: unknown): XeroError => new XeroError('away', `Xero could not be reached (${e instanceof Error && e.name === 'TimeoutError' ? 'it did not answer in time' : 'network error'}).`);

/** How long to wait after being told that we ask too often, when Xero does not say. */
const WAIT_SECONDS = 60;

/** How long Xero asks us to wait: a number of seconds. */
function waitOf(res: Response): number {
  const seconds = num(res.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(86_400, Math.ceil(seconds)) : WAIT_SECONDS;
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

/** The page an administrator is sent to in order to let the CRM into the company's accounts. */
export function xeroAuthorizeUrl(settings: XeroSettings, state: string): string {
  const params = new URLSearchParams({ response_type: 'code', client_id: settings.clientId, redirect_uri: settings.redirectUri, scope: XERO_SCOPES.join(' '), state });
  // The list of what is asked for is separated by spaces, which Xero shows written as %20.
  return `${settings.loginUrl}/identity/connect/authorize?${params.toString().replaceAll('+', '%20')}`;
}

export interface XeroTokens {
  accessToken: string;
  /** A new one with every renewal. The one before works for half an hour longer. */
  refreshToken: string;
  expiresInSeconds: number;
}

const basic = (settings: XeroSettings): string => `Basic ${Buffer.from(`${settings.clientId}:${settings.clientSecret}`).toString('base64')}`;

async function tokenRequest(settings: XeroSettings, params: Record<string, string>, fetchImpl: typeof fetch): Promise<XeroTokens> {
  let res: Response;
  try {
    res = await fetchImpl(`${settings.identityUrl}/connect/token`, {
      method: 'POST',
      headers: { Authorization: basic(settings), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    });
  } catch (e) {
    throw reachError(e);
  }
  const body = obj(await res.json().catch(() => null));
  const error = text(body.error);
  const accessToken = text(body.access_token);
  const refreshToken = text(body.refresh_token);
  if (!res.ok || error || !accessToken || !refreshToken) {
    const said = `Xero refused the sign-in (${error || `status ${res.status}`}).`;
    if (res.status === 429) throw new XeroError('wait', said, res.status, waitOf(res));
    // The code was used or has run out, or the permission was withdrawn.
    if (error === 'invalid_grant') throw new XeroError('permission', said, res.status);
    if (error === 'invalid_client' || error === 'unauthorized_client' || error === 'invalid_scope' || res.status === 401) {
      throw new XeroError('settings', `${said} Check XERO_CLIENT_ID and XERO_CLIENT_SECRET on the server.`, res.status);
    }
    throw new XeroError(res.status >= 500 ? 'away' : 'refused', said, res.status);
  }
  const expires = num(body.expires_in);
  return { accessToken, refreshToken, expiresInSeconds: Number.isFinite(expires) && expires > 0 ? Math.min(3600, Math.max(60, expires)) : 1800 };
}

/** Turns the code Xero passes back after consent into tokens. It is valid for five minutes, once. */
export function exchangeXeroCode(settings: XeroSettings, code: string, fetchImpl: typeof fetch = fetch): Promise<XeroTokens> {
  return tokenRequest(settings, { grant_type: 'authorization_code', code, redirect_uri: settings.redirectUri }, fetchImpl);
}

export function refreshXeroToken(settings: XeroSettings, refreshToken: string, fetchImpl: typeof fetch = fetch): Promise<XeroTokens> {
  return tokenRequest(settings, { grant_type: 'refresh_token', refresh_token: refreshToken }, fetchImpl);
}

/** Which consent a token came from, so that the organisation chosen just now can be told from earlier ones. */
export function consentOf(accessToken: string): string {
  try {
    return text(obj(JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'))).authentication_event_id);
  } catch {
    return '';
  }
}

/** An organisation this server has been let into. */
export interface XeroTenant {
  connectionId: string;
  tenantId: string;
  name: string;
  updatedAt: string;
}

/** The organisations, the one that was allowed last first. With `consent` only those of that sign-in. */
export async function listXeroTenants(settings: XeroSettings, accessToken: string, consent: string, fetchImpl: typeof fetch = fetch): Promise<XeroTenant[]> {
  let res: Response;
  try {
    res = await fetchImpl(`${settings.apiUrl}/connections${consent ? `?authEventId=${encodeURIComponent(consent)}` : ''}`, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000), redirect: 'error' });
  } catch (e) {
    throw reachError(e);
  }
  if (!res.ok) throw new XeroError(res.status === 429 ? 'wait' : res.status >= 500 ? 'away' : 'refused', `Xero did not say which organisation it is (status ${res.status}).`, res.status, res.status === 429 ? waitOf(res) : null);
  return arr(await res.json().catch(() => null))
    .map(obj)
    // An accountant's practice is a tenant of another kind, with no invoices of its own.
    .filter((t) => text(t.tenantType) === 'ORGANISATION' && text(t.tenantId) !== '')
    .map((t) => ({ connectionId: text(t.id), tenantId: text(t.tenantId), name: text(t.tenantName), updatedAt: text(t.updatedDateUtc) || text(t.createdDateUtc) }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Takes the permission back at Xero: the organisation's connection, and the tokens with it. Says
 * whether Xero confirmed the first. A failure must not stop a disconnect, so nothing is thrown.
 */
export async function withdrawXero(settings: XeroSettings, given: { accessToken: string | null; refreshToken: string; connectionId: string | null }, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const signal = () => AbortSignal.timeout(15_000);
  let gone = false;
  try {
    if (given.accessToken && given.connectionId) {
      const res = await fetchImpl(`${settings.apiUrl}/connections/${encodeURIComponent(given.connectionId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${given.accessToken}`, Accept: 'application/json' }, signal: signal(), redirect: 'error' });
      // 404: somebody has removed it in Xero already.
      gone = res.ok || res.status === 404;
    }
  } catch {
    /* said by the answer */
  }
  try {
    const res = await fetchImpl(`${settings.identityUrl}/connect/revocation`, { method: 'POST', headers: { Authorization: basic(settings), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: given.refreshToken }).toString(), signal: signal(), redirect: 'error' });
    // Xero removes the connections of a refresh token along with it.
    gone ||= res.ok;
  } catch {
    /* said by the answer */
  }
  return gone;
}

// ---------------------------------------------------------------------------
// The organisation
// ---------------------------------------------------------------------------

export interface XeroOrganisation {
  name: string;
  shortCode: string;
  currency: string;
  isDemo: boolean;
}

export interface XeroContact {
  id: string;
  name: string;
  /** "ACTIVE" or "ARCHIVED". An archived one takes no invoice. */
  status: string;
  /** Lower-cased. Empty: none on record there. */
  email: string;
  postcodes: string[];
}

export interface NewXeroContact {
  name: string;
  email: string;
  address: { lines: string[]; city: string; region: string; postcode: string };
}

/** An invoice as it stands in Xero. */
export interface InvoiceInXero {
  id: string;
  number: string;
  /** "DRAFT", "SUBMITTED", "AUTHORISED", "PAID", "VOIDED" or "DELETED". */
  status: string;
  reference: string;
  /** The link to its source: the order in the CRM. */
  url: string;
  totalCents: number;
  taxCents: number;
  /** Payments and credits on it. With any, it cannot be voided. */
  settledCents: number;
  contactId: string;
}

export interface NewInvoiceInXero {
  number: string;
  contactId: string;
  reference: string;
  /** Left out when it is no secure address: Xero takes no other. */
  url: string | null;
  issuedOn: Date;
  dueOn: Date;
  status: 'DRAFT' | 'AUTHORISED';
  lines: { description: string; amountCents: number; accountCode: string; taxType: string }[];
}

/** The organisation's accounts, as the CRM's own logic sees them. */
export interface XeroApi {
  organisation(): Promise<XeroOrganisation>;
  /** The accounts an invoice can be booked to. */
  accounts(): Promise<XeroAccount[]>;
  taxRates(): Promise<XeroTaxRate[]>;
  contact(id: string): Promise<XeroContact | null>;
  /** Those with exactly this name, archived ones included. Xero does not tell capital letters apart. */
  contactsNamed(name: string): Promise<XeroContact[]>;
  createContact(input: NewXeroContact, key: string): Promise<XeroContact>;
  invoice(id: string): Promise<InvoiceInXero | null>;
  /** The sales invoices with any of these numbers, voided and deleted ones included. */
  invoicesNumbered(numbers: string[]): Promise<InvoiceInXero[]>;
  /** The statuses of several, by id. */
  statuses(ids: string[]): Promise<Map<string, string>>;
  createInvoice(input: NewInvoiceInXero, key: string): Promise<InvoiceInXero>;
  /** Deletes a draft, or voids an approved one. */
  closeInvoice(id: string, status: 'DELETED' | 'VOIDED', key: string): Promise<InvoiceInXero>;
}

/** The class of an account whose answer only names its type. */
const CLASS_OF_TYPE: Record<string, string> = {
  REVENUE: 'REVENUE', SALES: 'REVENUE', OTHERINCOME: 'REVENUE',
  EXPENSE: 'EXPENSE', DIRECTCOSTS: 'EXPENSE', OVERHEADS: 'EXPENSE', DEPRECIATN: 'EXPENSE',
  CURRENT: 'ASSET', FIXED: 'ASSET', INVENTORY: 'ASSET', NONCURRENT: 'ASSET', PREPAYMENT: 'ASSET',
  CURRLIAB: 'LIABILITY', LIABILITY: 'LIABILITY', TERMLIAB: 'LIABILITY',
  EQUITY: 'EQUITY',
};

const dateOf = (day: Date): string => day.toISOString().slice(0, 10);

function contactFrom(v: unknown): XeroContact {
  const c = obj(v);
  return {
    id: text(c.ContactID),
    name: text(c.Name),
    status: text(c.ContactStatus) || 'ACTIVE',
    email: text(c.EmailAddress).toLowerCase(),
    postcodes: [...new Set(arr(c.Addresses).map((a) => text(obj(a).PostalCode)).filter((p) => p !== ''))],
  };
}

function invoiceFrom(v: unknown): InvoiceInXero {
  const i = obj(v);
  return {
    id: text(i.InvoiceID),
    number: text(i.InvoiceNumber),
    status: text(i.Status),
    reference: text(i.Reference),
    url: text(i.Url),
    totalCents: cents(i.Total),
    taxCents: cents(i.TotalTax),
    settledCents: cents(i.AmountPaid) + cents(i.AmountCredited),
    contactId: text(obj(i.Contact).ContactID),
  };
}

export interface XeroClientOptions {
  apiUrl: string;
  tenantId: string;
  /** The token to use. Called again with the one that was refused, when Xero refuses it. */
  accessToken: (refused?: string) => Promise<string>;
  fetchImpl?: typeof fetch;
}

export class XeroClient implements XeroApi {
  constructor(private readonly options: XeroClientOptions) {}

  private async send(method: string, path: string, token: string, body: unknown, key: string | undefined): Promise<Response> {
    try {
      return await (this.options.fetchImpl ?? fetch)(`${this.options.apiUrl}/api.xro/2.0/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'xero-tenant-id': this.options.tenantId,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          // The same request sent twice on its way makes one invoice, not two.
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      });
    } catch (e) {
      throw reachError(e);
    }
  }

  /** The answer, or null for something that is not there. */
  private async ask(method: string, path: string, body?: unknown, key?: string): Promise<Json | null> {
    let token = await this.options.accessToken();
    let res = await this.send(method, path, token, body, key);
    if (res.status === 401) {
      // It may only have run out. A new one is asked for once.
      token = await this.options.accessToken(token);
      res = await this.send(method, path, token, body, key);
    }
    const raw = await res.text().catch(() => '');
    let answer: unknown = null;
    try {
      answer = JSON.parse(raw);
    } catch {
      /* a plain sentence, or nothing */
    }
    if (res.ok) return obj(answer);
    const said = saidBy(answer, raw);
    if (res.status === 404 && method === 'GET') return null;
    if (res.status === 429) throw new XeroError('wait', 'Xero has asked the CRM to slow down.', 429, waitOf(res));
    if (res.status === 401) throw new XeroError('permission', `Xero no longer accepts the permission${said ? `: ${said}` : '.'}`, 401);
    // Xero's word for an organisation that is no longer connected to this app.
    if (res.status === 403 && said === 'AuthenticationUnsuccessful') throw new XeroError('permission', 'The CRM no longer has access to this organisation in Xero.', 403);
    if (res.status === 403) throw new XeroError('permission', `Xero does not allow this to the person who connected it${said ? `: ${said}` : '.'}`, 403);
    if (res.status >= 500) throw new XeroError('away', `Xero has trouble of its own at the moment${said ? `: ${said}` : ` (status ${res.status}).`}`, res.status);
    throw new XeroError('refused', said || `Xero did not accept the request (status ${res.status}).`, res.status);
  }

  /** The one thing an answer is about. An answer without it is as good as none. */
  private async one<T extends { id: string }>(read: (v: unknown) => T, list: string, method: string, path: string, body: unknown, key: string): Promise<T> {
    const answer = await this.ask(method, path, body, key);
    const first = arr(obj(answer)[list])[0];
    // A mistake can also come with an answer that says all is well.
    if (yes(obj(first).HasErrors) || text(obj(first).StatusAttributeString) === 'ERROR') throw new XeroError('refused', saidBy(first, '') || 'Xero did not accept the request.', 200);
    const found = read(first);
    if (!found.id) throw new XeroError('away', 'Xero answered without saying what it did.', 200);
    return found;
  }

  async organisation(): Promise<XeroOrganisation> {
    const o = obj(arr(obj(await this.ask('GET', 'Organisation')).Organisations)[0]);
    return { name: text(o.Name) || text(o.LegalName), shortCode: text(o.ShortCode), currency: text(o.BaseCurrency), isDemo: yes(o.IsDemoCompany) };
  }

  async accounts(): Promise<XeroAccount[]> {
    return arr(obj(await this.ask('GET', 'Accounts')).Accounts)
      .map(obj)
      .filter((a) => text(a.Code) !== '' && text(a.Type) !== 'BANK' && text(a.SystemAccount) === '' && (text(a.Status) || 'ACTIVE') === 'ACTIVE')
      .map((a) => ({ code: text(a.Code), name: text(a.Name), class: text(a.Class) || CLASS_OF_TYPE[text(a.Type)] || '', taxType: text(a.TaxType) }))
      .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
  }

  async taxRates(): Promise<XeroTaxRate[]> {
    return arr(obj(await this.ask('GET', 'TaxRates')).TaxRates)
      .map(obj)
      .filter((r) => text(r.TaxType) !== '' && (text(r.Status) || 'ACTIVE') === 'ACTIVE' && Number.isFinite(num(r.EffectiveRate ?? r.DisplayTaxRate)))
      .map((r) => ({
        taxType: text(r.TaxType),
        name: text(r.Name),
        rate: num(r.EffectiveRate ?? r.DisplayTaxRate),
        classes: ([['CanApplyToAssets', 'ASSET'], ['CanApplyToEquity', 'EQUITY'], ['CanApplyToExpenses', 'EXPENSE'], ['CanApplyToLiabilities', 'LIABILITY'], ['CanApplyToRevenue', 'REVENUE']] as const).flatMap(([field, name]) => (yes(r[field]) ? [name] : [])),
      }));
  }

  async contact(id: string): Promise<XeroContact | null> {
    const answer = await this.ask('GET', `Contacts/${encodeURIComponent(id)}`);
    const found = answer ? contactFrom(arr(answer.Contacts)[0]) : null;
    return found?.id ? found : null;
  }

  async contactsNamed(name: string): Promise<XeroContact[]> {
    // The name stands between quotation marks in the question, so it can hold none of its own.
    const answer = await this.ask('GET', `Contacts?where=${encodeURIComponent(`Name="${name.replaceAll('"', '')}"`)}&includeArchived=true`);
    return arr(obj(answer).Contacts).map(contactFrom).filter((c) => c.id !== '');
  }

  createContact(input: NewXeroContact, key: string): Promise<XeroContact> {
    const { lines, city, region, postcode } = input.address;
    const address = { AddressType: 'POBOX', ...Object.fromEntries(lines.slice(0, 4).map((line, i) => [`AddressLine${i + 1}`, line])), ...(city ? { City: city } : {}), ...(region ? { Region: region } : {}), ...(postcode ? { PostalCode: postcode } : {}) };
    return this.one(contactFrom, 'Contacts', 'PUT', 'Contacts', { Contacts: [{ Name: input.name, ...(input.email ? { EmailAddress: input.email } : {}), ...(lines.length > 0 ? { Addresses: [address] } : {}) }] }, key);
  }

  async invoice(id: string): Promise<InvoiceInXero | null> {
    const answer = await this.ask('GET', `Invoices/${encodeURIComponent(id)}`);
    const found = answer ? invoiceFrom(arr(answer.Invoices)[0]) : null;
    return found?.id ? found : null;
  }

  async invoicesNumbered(numbers: string[]): Promise<InvoiceInXero[]> {
    const answer = await this.ask('GET', `Invoices?InvoiceNumbers=${numbers.map(encodeURIComponent).join(',')}`);
    return arr(obj(answer).Invoices)
      .filter((i) => (text(obj(i).Type) || 'ACCREC') === 'ACCREC')
      .map(invoiceFrom)
      .filter((i) => i.id !== '' && numbers.includes(i.number));
  }

  async statuses(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const answer = await this.ask('GET', `Invoices?IDs=${ids.map(encodeURIComponent).join(',')}&summaryOnly=true&page=1`);
    return new Map(arr(obj(answer).Invoices).map(invoiceFrom).filter((i) => i.id !== '' && i.status !== '').map((i) => [i.id, i.status]));
  }

  createInvoice(input: NewInvoiceInXero, key: string): Promise<InvoiceInXero> {
    // PUT only ever makes a new one. POST would change an invoice that has the number already.
    return this.one(invoiceFrom, 'Invoices', 'PUT', 'Invoices', {
      Invoices: [
        {
          Type: 'ACCREC',
          Contact: { ContactID: input.contactId },
          InvoiceNumber: input.number,
          Reference: input.reference,
          ...(input.url ? { Url: input.url } : {}),
          Date: dateOf(input.issuedOn),
          DueDate: dateOf(input.dueOn),
          CurrencyCode: 'AUD',
          LineAmountTypes: 'Inclusive',
          Status: input.status,
          LineItems: input.lines.map((l) => ({ Description: l.description, Quantity: 1, UnitAmount: l.amountCents / 100, AccountCode: l.accountCode, TaxType: l.taxType })),
        },
      ],
    }, key);
  }

  closeInvoice(id: string, status: 'DELETED' | 'VOIDED', key: string): Promise<InvoiceInXero> {
    return this.one(invoiceFrom, 'Invoices', 'POST', `Invoices/${encodeURIComponent(id)}`, { Invoices: [{ InvoiceID: id, Status: status }] }, key);
  }
}
