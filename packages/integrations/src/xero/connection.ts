// The company's organisation in Xero: connecting it, keeping its tokens, reading what can be
// chosen, and cutting the connection.
import type { Db, Prisma, XeroConnection } from '@bluven/db';
import { ConflictError, ForbiddenError, ValidationError, XERO_ROW, audit, can, getConfig, inTx, nowOf, notifyRoles, openSecret, requireUser, sealSecret, systemCtx, type Ctx } from '@bluven/core';
import { XeroClient, XeroError, consentOf, exchangeXeroCode, listXeroTenants, refreshXeroToken, withdrawXero, type XeroApi, type XeroSettings, type XeroTokens } from './client';

const TOKEN_PURPOSE = 'xero-token';

/** The Xero app this server was given, or null when Xero is not set up. */
export function xeroSettings(): XeroSettings | null {
  const { appUrl, xero } = getConfig();
  return xero.clientId && xero.clientSecret ? { ...xero, redirectUri: `${appUrl}/api/xero/callback` } : null;
}

const NOT_SET_UP = 'Xero is not set up on this server yet: XERO_CLIENT_ID and XERO_CLIENT_SECRET have to be added to its settings.';

const seal = (value: string, settings: XeroSettings): string => sealSecret(value, settings.clientSecret, TOKEN_PURPOSE);
const open = (value: string | null, settings: XeroSettings): string | null => (value ? openSecret(value, settings.clientSecret, TOKEN_PURPOSE) : null);

export interface XeroDeps {
  fetchImpl?: typeof fetch;
}

/** Why connecting did not work, for the page to say the right thing. */
export type XeroConnectProblem = 'refused' | 'settings' | 'later' | 'none' | 'rights';

export class XeroConnectError extends ValidationError {
  constructor(
    message: string,
    readonly problem: XeroConnectProblem,
  ) {
    super(message);
  }
}

const loadRow = (db: Pick<Db, 'xeroConnection'>): Promise<XeroConnection | null> => db.xeroConnection.findUnique({ where: { id: XERO_ROW } });

const tokensOf = (tokens: XeroTokens, settings: XeroSettings, now: Date) => ({
  refreshTokenEnc: seal(tokens.refreshToken, settings),
  accessTokenEnc: seal(tokens.accessToken, settings),
  accessTokenExpiresAt: new Date(now.getTime() + tokens.expiresInSeconds * 1000),
  renewedAt: now,
});

const LOST = 'The permission that is stored for Xero can no longer be read.';

/**
 * The API for the organisation that is connected. The access token works for half an hour and is
 * kept encrypted next to the refresh token, which Xero replaces each time it is used. Two
 * processes that renewed at once would each throw away what the other was given, so it is done
 * under a lock on the connection, by the first that needs it.
 */
export function xeroApiFor(db: Db, connection: Pick<XeroConnection, 'tenantId'>, deps: XeroDeps = {}, now: () => Date = () => new Date()): XeroApi {
  const settings = xeroSettings();
  if (!settings) throw new ValidationError(NOT_SET_UP);
  const fresh = (row: XeroConnection | null, refused: string | undefined): string | null => {
    const token = row?.accessTokenExpiresAt && row.accessTokenExpiresAt.getTime() - now().getTime() > 60_000 ? open(row.accessTokenEnc, settings) : null;
    return token && token !== refused ? token : null;
  };
  return new XeroClient({
    apiUrl: settings.apiUrl,
    tenantId: connection.tenantId,
    fetchImpl: deps.fetchImpl,
    accessToken: async (refused) => {
      const have = fresh(await loadRow(db), refused);
      if (have) return have;
      return inTx(db, async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "XeroConnection" WHERE "id" = ${XERO_ROW} FOR UPDATE`;
        const row = await tx.xeroConnection.findUnique({ where: { id: XERO_ROW } });
        const meanwhile = fresh(row, refused);
        if (meanwhile) return meanwhile;
        const refresh = open(row?.refreshTokenEnc ?? null, settings);
        // Sealed with a client secret that has since been replaced, or disconnected a moment ago: only connecting again helps.
        if (!refresh) throw new XeroError('permission', LOST);
        const tokens = await refreshXeroToken(settings, refresh, deps.fetchImpl);
        await tx.xeroConnection.update({ where: { id: XERO_ROW }, data: tokensOf(tokens, settings, now()) });
        return tokens.accessToken;
      });
    },
  });
}

/** Everything about the organisation that is kept for the page and for making invoices. */
async function readOrganisation(api: XeroApi, now: Date) {
  const organisation = await api.organisation();
  const [accounts, taxRates] = [await api.accounts(), await api.taxRates()];
  return {
    ...(organisation.name ? { tenantName: organisation.name } : {}),
    shortCode: organisation.shortCode,
    currency: organisation.currency,
    isDemo: organisation.isDemo,
    accounts: accounts as unknown as Prisma.InputJsonValue,
    taxRates: taxRates as unknown as Prisma.InputJsonValue,
    listsReadAt: now,
  };
}

function requireAdmin(ctx: Ctx): { id: string; name: string } {
  const actor = requireUser(ctx);
  if (!can(actor, 'admin.settings')) throw new ForbiddenError();
  return actor;
}

/** What went wrong while connecting, in the words of the page. Anything unforeseen is thrown on. */
function whyNotConnected(e: unknown): never {
  if (!(e instanceof XeroError)) throw e;
  switch (e.trouble) {
    case 'settings':
      throw new XeroConnectError(e.message, 'settings');
    case 'wait':
    case 'away':
      throw new XeroConnectError(`${e.message} Connect again in a few minutes.`, 'later');
    case 'permission':
      throw e.status === 403 ? new XeroConnectError(e.message, 'rights') : new XeroConnectError('Xero did not accept the sign-in. Connect again.', 'refused');
    case 'refused':
      throw new XeroConnectError(e.message, 'refused');
  }
}

const NO_CHOICES = { saleAccount: '', saleTaxType: '', rebateAccount: '', rebateTaxType: '', arriveAs: 'DRAFT' } as const;

/**
 * Finishes connecting: the code Xero passed back becomes tokens, and the organisation that was
 * allowed is looked up and stored with its accounts and tax rates. The same organisation again
 * keeps what was chosen for it. Another one starts without, as its accounts are others.
 */
export async function connectXero(ctx: Ctx, input: { code: string }, deps: XeroDeps = {}): Promise<{ name: string }> {
  const actor = requireAdmin(ctx);
  const settings = xeroSettings();
  if (!settings) throw new XeroConnectError(NOT_SET_UP, 'settings');
  const now = nowOf(ctx);
  const { tokens, tenant, details } = await (async () => {
    const tokens = await exchangeXeroCode(settings, input.code, deps.fetchImpl);
    const consent = consentOf(tokens.accessToken);
    // The one that was chosen a moment ago. Without a trace of the choice, the one allowed last.
    const tenant = (consent ? (await listXeroTenants(settings, tokens.accessToken, consent, deps.fetchImpl))[0] : undefined) ?? (await listXeroTenants(settings, tokens.accessToken, '', deps.fetchImpl))[0];
    if (!tenant) return { tokens, tenant: null, details: null };
    const api = new XeroClient({ apiUrl: settings.apiUrl, tenantId: tenant.tenantId, fetchImpl: deps.fetchImpl, accessToken: async () => tokens.accessToken });
    return { tokens, tenant, details: await readOrganisation(api, now) };
  })().catch(whyNotConnected);
  if (!tenant) throw new XeroConnectError('No organisation was chosen in Xero. Connect again and choose the company’s organisation.', 'none');

  return inTx(ctx.db, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "XeroConnection" WHERE "id" = ${XERO_ROW} FOR UPDATE`;
    const before = await tx.xeroConnection.findUnique({ where: { id: XERO_ROW } });
    const same = before?.tenantId === tenant.tenantId;
    const data = {
      tenantId: tenant.tenantId,
      tenantName: tenant.name || details.tenantName || 'Xero',
      ...details,
      connectionId: tenant.connectionId || null,
      ...tokensOf(tokens, settings, now),
      connectedAt: now,
      connectedById: actor.id,
      needsReconnect: false,
      lastOkAt: now,
      lastError: null,
      pausedUntil: null,
      ...(same ? {} : { ...NO_CHOICES, statusesReadAt: null }),
    };
    const row = await tx.xeroConnection.upsert({ where: { id: XERO_ROW }, create: { id: XERO_ROW, ...data }, update: data });
    // What was waiting for the connection is looked at right away.
    await tx.xeroInvoice.updateMany({ where: { state: 'WAITING' }, data: { nextAttemptAt: null, attempts: 0 } });
    await audit(tx, ctx, { action: 'xero.connect', entityType: 'Setting', entityId: XERO_ROW, summary: `${actor.name} connected the organisation “${row.tenantName}” in Xero`, before: before ? { organisation: before.tenantName } : undefined, after: { organisation: row.tenantName, again: same } });
    return { name: row.tenantName };
  });
}

/**
 * Cuts the connection: the CRM forgets its tokens and takes the permission back at Xero. The
 * invoices that are there stay, and so does what was chosen, for when it is connected again.
 * `withdrawn` is false when Xero did not confirm it. The CRM has no access any more either way, and
 * the app can be removed in Xero as well, to be sure.
 */
export async function disconnectXero(ctx: Ctx, deps: XeroDeps = {}): Promise<{ withdrawn: boolean }> {
  const actor = requireAdmin(ctx);
  const before = await inTx(ctx.db, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "XeroConnection" WHERE "id" = ${XERO_ROW} FOR UPDATE`;
    const row = await tx.xeroConnection.findUnique({ where: { id: XERO_ROW } });
    if (!row?.refreshTokenEnc) return null;
    await tx.xeroConnection.update({ where: { id: XERO_ROW }, data: { refreshTokenEnc: null, accessTokenEnc: null, accessTokenExpiresAt: null, needsReconnect: false, lastError: null, pausedUntil: null } });
    await audit(tx, ctx, { action: 'xero.disconnect', entityType: 'Setting', entityId: XERO_ROW, summary: `${actor.name} disconnected the organisation “${row.tenantName}” in Xero`, before: { organisation: row.tenantName } });
    return row;
  });
  const settings = xeroSettings();
  const refreshToken = before && settings ? open(before.refreshTokenEnc, settings) : null;
  if (!before || !settings || !refreshToken) return { withdrawn: !before };
  return { withdrawn: await withdrawXero(settings, { refreshToken, accessToken: open(before.accessTokenEnc, settings), connectionId: before.connectionId }, deps.fetchImpl) };
}

/** Reads the accounts and the tax rates again, and the organisation's own facts. */
export async function refreshXeroLists(db: Db, connection: Pick<XeroConnection, 'tenantId'>, api: XeroApi, now: Date): Promise<void> {
  const details = await readOrganisation(api, now);
  // Only while it is still the same organisation.
  await db.xeroConnection.updateMany({ where: { id: XERO_ROW, tenantId: connection.tenantId }, data: { ...details, lastOkAt: now, lastError: null } });
}

/** An administrator has the lists read again, after something was changed in Xero. */
export async function readXeroListsNow(ctx: Ctx, deps: XeroDeps = {}): Promise<void> {
  requireAdmin(ctx);
  const row = await loadRow(ctx.db);
  if (!xeroSettings() || !row?.refreshTokenEnc) throw new ConflictError('Xero is not connected.');
  try {
    await refreshXeroLists(ctx.db, row, xeroApiFor(ctx.db, row, deps, () => nowOf(ctx)), nowOf(ctx));
  } catch (e) {
    if (!(e instanceof XeroError)) throw e;
    await noteXeroTrouble(ctx, e);
    throw new ConflictError(e.message);
  }
}

/**
 * Keeps what is wrong with the connection as a whole. When Xero does not accept the permission any
 * more, nothing goes on until somebody connects again: the administrators are told of it once.
 */
export async function noteXeroTrouble(base: Ctx, e: XeroError): Promise<void> {
  const ctx = systemCtx(base.db, 'Xero', base.now);
  const now = nowOf(ctx);
  const lastError = e.message.slice(0, 500);
  if (e.trouble === 'permission') {
    const first = await ctx.db.xeroConnection.updateMany({ where: { id: XERO_ROW, needsReconnect: false, refreshTokenEnc: { not: null } }, data: { needsReconnect: true, lastError } });
    if (first.count > 0) await notifyRoles(ctx.db, ctx, ['ADMIN'], { type: 'xero.reconnect', title: 'Xero has to be connected again', body: `${lastError} Until then no invoice goes to Xero. The customers get theirs as before.`, href: '/settings/xero' });
    return;
  }
  const seconds = e.trouble === 'wait' ? (e.waitSeconds ?? 60) : e.trouble === 'settings' ? 15 * 60 : 0;
  await ctx.db.xeroConnection.updateMany({ where: { id: XERO_ROW }, data: { lastError, ...(seconds > 0 ? { pausedUntil: new Date(now.getTime() + seconds * 1000) } : {}) } });
}
