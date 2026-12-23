import 'server-only';
import type { Metadata } from 'next';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { clientAddress, getConfig, getSessionUser, userCtx, type Ctx, type SessionUser } from '@bluven/core';
import { parseLanguage, type Language } from '@bluven/core/i18n';
import { getDb } from '@bluven/db';
import { setPageLanguage, translatorFor } from '@/i18n/server';

export const SESSION_COOKIE = 'bluven_session';

/** Cookie attributes for the session. Secure whenever the site is served over HTTPS. */
export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: getConfig().appUrl.startsWith('https://'),
    path: '/',
    expires,
  };
}

/** The signed-in user, resolved once per request. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return getSessionUser(getDb(), token);
});

/**
 * The language chosen on this browser. It decides before anyone has signed in, and for people who
 * have never chosen one for their account.
 */
export const LANGUAGE_COOKIE = 'language';

/** Somebody's language: the one on their account, or else the one chosen on this browser. */
export async function languageOf(user: SessionUser | null): Promise<Language> {
  return user?.language ?? parseLanguage((await cookies()).get(LANGUAGE_COOKIE)?.value) ?? 'en';
}

/** The language of the person asking, resolved once per request. */
export const currentLanguage = cache(async (): Promise<Language> => languageOf(await getCurrentUser()));

/** For pages that do without requireSession: settles the language before anything is drawn. */
export async function settleLanguage(): Promise<Language> {
  const language = await currentLanguage();
  setPageLanguage(language);
  return language;
}

/** A page's title in the language of the person: `export const generateMetadata = pageTitle('Orders')`. */
export function pageTitle(title: string): () => Promise<Metadata> {
  return async () => ({ title: translatorFor(await currentLanguage()).t(title) });
}

/**
 * The signed-in user for requests the page makes by itself in the background. Such a request
 * shows that a tab is open, not that a person is there, so it does not keep the session alive.
 */
export async function getCurrentUserPassive(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return getSessionUser(getDb(), token, new Date(), { passive: true });
}

/** Client address and browser, for the audit log and the sign-in limits. */
export async function requestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  const h = await headers();
  return { ip: clientAddress(h), userAgent: h.get('user-agent') };
}

export async function ctxFor(user: SessionUser): Promise<Ctx> {
  return userCtx(getDb(), { id: user.id, name: user.name, email: user.email, roles: user.roles }, await requestMeta());
}

/**
 * For pages: the signed-in user and a service context, or a redirect to the sign-in page. Every page
 * calls it before it draws anything, so it is also where the language of the page is settled.
 */
export async function requireSession(opts: { allowPasswordChange?: boolean } = {}): Promise<{ user: SessionUser; ctx: Ctx }> {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  if (user.mustChangePassword && !opts.allowPasswordChange) redirect('/account/password');
  await settleLanguage();
  return { user, ctx: await ctxFor(user) };
}
