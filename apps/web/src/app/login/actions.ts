'use server';

import { cookies } from 'next/headers';
import { changeOwnPassword, login, logout, networkKey, setOwnLanguage, userCtx, type SessionUser } from '@bluven/core';
import { parseLanguage, type Language } from '@bluven/core/i18n';
import { getDb } from '@bluven/db';
import { INVALID_REQUEST, inTheirLanguage, toActionError, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { allow, retryAfter } from '@/lib/rate-limit';
import { LANGUAGE_COOKIE, SESSION_COOKIE, ctxFor, getCurrentUser, requestMeta, sessionCookieOptions } from '@/lib/session';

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
