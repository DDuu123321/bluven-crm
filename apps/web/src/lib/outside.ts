// What the two pages that are opened without signing in have in common on the server: in whose name
// something is recorded, how often somebody may ask, and who only looks.
import 'server-only';
import { refresh } from 'next/cache';
import { AppError, INLINE_SAFE_TYPES, PAGE_ACTOR, PAGE_TOKEN, networkKey, openPageFile, openPagePaper, pageOpened, systemCtx, type Ctx, type PageKind } from '@bluven/core';
import { getDb } from '@bluven/db';
import { translatorFor } from '@/i18n/server';
import { INVALID_REQUEST, toActionError } from './action';
import type { ActionResult } from './action-types';
import { allow } from './rate-limit';
import { serveFile } from './serve-file';
import { getCurrentUserPassive, languageOf, requestMeta } from './session';

const TEN_MINUTES = 10 * 60_000;

async function outsideCtx(kind: PageKind): Promise<Ctx> {
  return { ...systemCtx(getDb(), PAGE_ACTOR[kind]), ...(await requestMeta()) };
}
const networkOf = (ctx: Ctx): string => networkKey(ctx.ip) ?? 'unknown';

/**
 * The context to read a page with. Null: this network asks too often. An address cannot be guessed;
 * the limit is for a program that loads the same page over and over.
 */
export async function toRead(kind: PageKind): Promise<Ctx | null> {
  const ctx = await outsideCtx(kind);
  return allow(`page:${networkOf(ctx)}`, 200, TEN_MINUTES) ? ctx : null;
}

/**
 * Somebody of the company who is signed in only looks at these pages: an agreement to a day or to a
 * price has to come from the customer, and never from somebody who tried a button. Returns what is
 * said about it, in their language, or null for everybody else.
 */
export async function onlyLooks(kind: PageKind): Promise<string | null> {
  const user = await getCurrentUserPassive();
  if (!user) return null;
  const { t } = translatorFor(await languageOf(user));
  return kind === 'CUSTOMER'
    ? t('You are signed in, so here you can only look. The buttons work for the customer. To try them as the customer does, open this address in a private window.')
    : t('You are signed in, so here you can only look. The buttons work for the electrician. To try them as the electrician does, open this address in a private window.');
}

/** Runs what somebody says on their page. The service checks that the address is in use and that what they name is theirs. */
export async function fromPage(kind: PageKind, token: unknown, say: (ctx: Ctx, token: string) => Promise<string>): Promise<ActionResult> {
  if (typeof token !== 'string' || !PAGE_TOKEN.test(token)) return INVALID_REQUEST;
  const looking = await onlyLooks(kind);
  if (looking) return { ok: false, error: looking };
  const ctx = await outsideCtx(kind);
  if (!allow(`page-says:${token}`, 30, TEN_MINUTES) || !allow(`page-says-from:${networkOf(ctx)}`, 60, TEN_MINUTES)) {
    return { ok: false, error: 'That was a lot at once. Please wait a few minutes and try again, or call us.' };
  }
  try {
    const message = await say(ctx, token);
    refresh();
    return { ok: true, message };
  } catch (e) {
    return toActionError(e);
  }
}

/** Notes that the page was opened, for the company to see that it arrived. Somebody of the company is not counted. */
export async function noteOpened(kind: PageKind, token: string): Promise<Response> {
  const ctx = await toRead(kind);
  if (ctx && PAGE_TOKEN.test(token) && !(await getCurrentUserPassive())) await pageOpened(ctx, kind, token);
  return new Response(null, { status: 204 });
}

async function send(kind: PageKind, request: Request, open: (ctx: Ctx) => Promise<Parameters<typeof serveFile>[1] | null>): Promise<Response> {
  const ctx = await outsideCtx(kind);
  const words = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
  if (!allow(`page-files:${networkOf(ctx)}`, 600, TEN_MINUTES)) return new Response('Too many files at once. Please try again in a few minutes.', { status: 429, headers: words });
  try {
    const file = await open(ctx);
    return file ? await serveFile(request, file) : new Response(null, { status: 404 });
  } catch (e) {
    if (e instanceof AppError) return new Response(e.message, { status: e.status, headers: words });
    console.error('[page] unexpected error', e);
    return new Response('Something went wrong on our side. Please try again.', { status: 500, headers: words });
  }
}

/** One of the order's files, from the page that lists it. ?download=1 saves it, ?thumb=1 is the small preview of a picture. */
export function sendFile(kind: PageKind, request: Request, token: string, documentId: string): Promise<Response> {
  const asked = new URL(request.url).searchParams;
  const thumb = asked.get('thumb') === '1';
  const download = asked.get('download') === '1';
  return send(kind, request, async (ctx) => {
    const doc = await openPageFile(ctx, { kind, token, documentId, purpose: thumb ? 'thumbnail' : request.method === 'HEAD' ? 'head' : download ? 'download' : 'view' });
    if (thumb) return doc.thumbKey ? { storageKey: doc.thumbKey, fileName: `${doc.fileName}.webp`, contentType: 'image/webp', inline: true, maxAge: 3600 } : null;
    // Anything a browser might try to render and that we have not verified goes out as a plain download.
    return { storageKey: doc.storageKey, fileName: doc.fileName, contentType: doc.inlineSafe || download ? doc.mimeType : 'application/octet-stream', inline: !download && doc.inlineSafe };
  });
}

/** One of the makers' papers, from the page that lists it. ?download=1 saves it. */
export function sendPaper(kind: PageKind, request: Request, token: string, fileId: string): Promise<Response> {
  const download = new URL(request.url).searchParams.get('download') === '1';
  return send(kind, request, async (ctx) => {
    const paper = await openPagePaper(ctx, { kind, token, fileId });
    const safe = INLINE_SAFE_TYPES.has(paper.mimeType);
    return { storageKey: paper.storageKey, fileName: paper.fileName, contentType: safe || download ? paper.mimeType : 'application/octet-stream', inline: safe && !download };
  });
}
