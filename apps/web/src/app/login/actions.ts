'use server';

import { cookies } from 'next/headers';
import { after } from 'next/server';
import { changeOwnPassword, login, logout, networkKey, normalizeEmail, redeemPasswordReset, requestPasswordReset, setOwnLanguage, userCtx, type SessionUser } from '@bluven/core';
import { parseLanguage, type Language } from '@bluven/core/i18n';
import { getDb } from '@bluven/db';
import { passwordLinkMailbox, sendPasswordLink } from '@bluven/integrations';
import { INVALID_REQUEST, inTheirLanguage, toActionError, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { allow, retryAfter } from '@/lib/rate-limit';
import { LANGUAGE_COOKIE, SESSION_COOKIE, ctxFor, getCurrentUser, languageOf, requestMeta, sessionCookieOptions } from '@/lib/session';

const WINDOW_MS = 10 * 60_000;
// The cookie outlives the server-side session, which is what actually decides (14 days, sliding).
const COOKIE_LIFETIME_MS = 90 * 24 * 60 * 60_000;
const LANGUAGE_LIFETIME_MS = 365 * 24 * 60 * 60_000;

/** Keeps the chosen language on this browser, for the sign-in page and for people who have not chosen one yet. */
async function rememberLanguage(language: Language): Promise<void> {
  (await cookies()).set(LANGUAGE_COOKIE, language, { ...sessionCookieOptions(new Date(Date.now() + LANGUAGE_LIFETIME_MS)) });
}

/** Switches the language of the CRM. Someone who is signed in takes the choice along to every computer. */
export async function chooseLanguageAction(choice: string): Promise<ActionResult> {
  const language = parseLanguage(choice);
  if (!language) return INVALID_REQUEST;
  const user = await getCurrentUser();
  if (user) await setOwnLanguage(await ctxFor(user), language);
  await rememberLanguage(language);
  return { ok: true };
}

export async function loginAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return inTheirLanguage(await signIn(formData), null);
}

async function signIn(formData: FormData): Promise<ActionResult> {
  const meta = await requestMeta();
  // Per network rather than per address: an IPv6 connection has a whole /64 to draw addresses
  // from. Without a client address (no proxy in front) there is nothing to tell clients apart
  // by, and the per-account limits in the sign-in service are what applies.
  const network = networkKey(meta.ip);
  if (network) {
    const key = `login:${network}`;
    if (!allow(key, 20, WINDOW_MS)) {
      return { ok: false, error: `Too many sign-in attempts from this network. Try again in ${Math.ceil(retryAfter(key, WINDOW_MS) / 60)} minutes.` };
    }
  }
  const email = String(formData.get('email') ?? '');
  const password = String(formData.get('password') ?? '');
  if (!email.trim() || !password) return { ok: false, error: 'Enter your email and password.' };
  try {
    const session = await login(getDb(), { email, password, ...meta });
    const jar = await cookies();
    jar.set(SESSION_COOKIE, session.token, sessionCookieOptions(new Date(Date.now() + COOKIE_LIFETIME_MS)));
    // The language on the account counts. Someone who has none yet takes over the one they signed in with.
    const chosenHere = parseLanguage(jar.get(LANGUAGE_COOKIE)?.value);
    if (session.user.language) await rememberLanguage(session.user.language);
    else if (chosenHere) await setOwnLanguage(userCtx(getDb(), session.user, meta), chosenHere);
    return { ok: true, redirectTo: session.user.mustChangePassword ? '/account/password' : '/' };
  } catch (e) {
    return toActionError(e);
  }
}

/** How often somebody may try from one network within ten minutes, or null when they have to wait: the minutes. */
function waitFor(what: string, network: string | null, limit: number): number | null {
  if (!network) return null;
  const key = `${what}:${network}`;
  return allow(key, limit, WINDOW_MS) ? null : Math.ceil(retryAfter(key, WINDOW_MS) / 60);
}

/** Somebody forgot their password and asks for a link to their address. */
export async function askForPasswordLinkAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return inTheirLanguage(await askForPasswordLink(formData), null);
}

async function askForPasswordLink(formData: FormData): Promise<ActionResult> {
  const meta = await requestMeta();
  const minutes = waitFor('forgot', networkKey(meta.ip), 5);
  if (minutes !== null) return { ok: false, error: `Too many requests from this network. Try again in ${minutes} minutes.` };
  const email = normalizeEmail(String(formData.get('email') ?? ''));
  if (!email) return { ok: false, error: 'Enter the email address you sign in with.' };
  const db = getDb();
  if (!(await passwordLinkMailbox(db))) return { ok: false, error: 'The CRM cannot send the link at the moment. Ask an administrator to reset your password.' };
  const language = await languageOf(null);
  // Looked up and sent once the answer is on its way: how long that takes says nothing about whether the address is an account.
  after(async () => {
    try {
      const link = await requestPasswordReset(db, { email, ip: meta.ip });
      if (link) await sendPasswordLink(db, link, { language, ...meta });
    } catch (e) {
      console.error('[auth] a password link could not be made', e);
    }
  });
  return { ok: true, redirectTo: '/login/forgot?sent' };
}

/** Somebody came by the link in the e-mail and sets their new password. */
export async function chooseNewPasswordAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  return inTheirLanguage(await chooseNewPassword(formData), null);
}

async function chooseNewPassword(formData: FormData): Promise<ActionResult> {
  const meta = await requestMeta();
  const minutes = waitFor('reset', networkKey(meta.ip), 20);
  if (minutes !== null) return { ok: false, error: `Too many requests from this network. Try again in ${minutes} minutes.` };
  const next = String(formData.get('next') ?? '');
  if (next !== String(formData.get('confirm') ?? '')) {
    return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: { confirm: 'The two new passwords do not match.' } };
  }
  try {
    await redeemPasswordReset(getDb(), { token: String(formData.get('token') ?? ''), password: next, ...meta });
    return { ok: true, redirectTo: '/login?changed' };
  } catch (e) {
    return toActionError(e);
  }
}

export async function logoutAction(): Promise<ActionResult> {
  const jar = await cookies();
  await logout(getDb(), jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  return { ok: true, redirectTo: '/login' };
}

export async function changePasswordAction(formData: FormData): Promise<ActionResult> {
  if (!validArgs(formData)) return INVALID_REQUEST;
  const user = await getCurrentUser();
  return inTheirLanguage(await changePassword(user, formData), user);
}

async function changePassword(user: SessionUser | null, formData: FormData): Promise<ActionResult> {
  if (!user) return { ok: false, error: 'Your session has ended. Please sign in again.', data: { signedOut: true } };
  const next = String(formData.get('next') ?? '');
  if (next !== String(formData.get('confirm') ?? '')) {
    return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: { confirm: 'The two new passwords do not match.' } };
  }
  try {
    await changeOwnPassword(await ctxFor(user), {
      current: String(formData.get('current') ?? ''),
      next,
      keepToken: (await cookies()).get(SESSION_COOKIE)?.value,
    });
    return { ok: true, redirectTo: '/' };
  } catch (e) {
    return toActionError(e);
  }
}
