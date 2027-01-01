import 'server-only';
import { refresh } from 'next/cache';
import { AppError, DuplicateLeadError, ValidationError, type Ctx, type SessionUser } from '@bluven/core';
import { translatorFor } from '@/i18n/server';
import { ctxFor, getCurrentUser, languageOf } from './session';
import type { ActionResult } from './action-types';

type Outcome = void | { message?: string; redirectTo?: string; data?: Record<string, unknown> };

/**
 * Server Action arguments come straight off the network. TypeScript's types describe what our own
 * pages send, not what a hand-made request can send, so every action checks its arguments first:
 * ids must be short plain strings (never an object that a query could read as a filter) and a
 * form must really be a form.
 */
export function validArgs(...values: unknown[]): boolean {
  return values.every((v) => (typeof v === 'string' ? /^[A-Za-z0-9_-]{1,64}$/.test(v) : v instanceof FormData));
}

/** For an argument that is no id but words the page showed and says back, such as an address: a string, and not an endless one. */
export function validWords(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1000;
}

export const INVALID_REQUEST: Extract<ActionResult, { ok: false }> = { ok: false, error: 'This request could not be understood. Reload the page and try again.' };

/** Turns a thrown error into the result shape forms understand. Unknown errors are logged, not leaked. */
export function toActionError(e: unknown): Extract<ActionResult, { ok: false }> {
  if (e instanceof ValidationError) return { ok: false, error: e.message, fieldErrors: e.fieldErrors };
  if (e instanceof DuplicateLeadError) return { ok: false, error: e.message, data: e.orderId ? { orderId: e.orderId } : undefined };
  if (e instanceof AppError) return { ok: false, error: e.message };
  console.error('[action] unexpected error', e);
  return { ok: false, error: 'Something went wrong on our side. Please try again.' };
}

/**
 * What an action answers, in the language of the person who asked. The services and the actions
 * speak English; this is the one place where their messages are put into the other language.
 */
export async function inTheirLanguage(result: ActionResult, user: SessionUser | null): Promise<ActionResult> {
  const { retell } = translatorFor(await languageOf(user));
  if (result.ok) return result.message ? { ...result, message: retell(result.message) } : result;
  return {
    ...result,
    error: retell(result.error),
    ...(result.fieldErrors ? { fieldErrors: Object.fromEntries(Object.entries(result.fieldErrors).map(([field, message]) => [field, retell(message)])) } : {}),
  };
}

/**
 * Wraps the body of a Server Action: resolves the signed-in user, runs the service call, maps
 * errors, and refreshes the page the user is looking at.
 * Authorisation itself lives in the services; this only establishes who is asking.
 */
export async function runAction(fn: (ctx: Ctx, user: SessionUser) => Promise<Outcome>, opts: { refresh?: boolean } = {}): Promise<ActionResult> {
  const user = await getCurrentUser();
  return inTheirLanguage(await carryOut(user, fn, opts), user);
}

async function carryOut(user: SessionUser | null, fn: (ctx: Ctx, user: SessionUser) => Promise<Outcome>, opts: { refresh?: boolean }): Promise<ActionResult> {
  if (!user) return { ok: false, error: 'Your session has ended. Please sign in again.', data: { signedOut: true } };
  if (user.mustChangePassword) return { ok: false, error: 'Choose a new password before continuing.' };
  try {
    const out = await fn(await ctxFor(user), user);
    // An action that only hands something back to the form (a draft, say) changes nothing on the page.
    if (opts.refresh !== false) refresh();
    return { ok: true, ...(out ?? {}) };
  } catch (e) {
    return toActionError(e);
  }
}
