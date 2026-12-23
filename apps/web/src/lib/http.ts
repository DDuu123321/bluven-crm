import 'server-only';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebStream } from 'node:stream/web';
import { AppError, ValidationError, bodyWasCutOff, getConfig, readFormBody, stageUpload, cleanupStaged, type Ctx, type SessionUser, type StagedFile } from '@bluven/core';
import { inTheirLanguage } from './action';
import { ctxFor, getCurrentUser, getCurrentUserPassive } from './session';
import type { ActionResult } from './action-types';

export function json(body: ActionResult | Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** An answer that carries a message for the person, in their language. */
export async function answer(result: ActionResult, status = 200, user?: SessionUser | null): Promise<Response> {
  return json(await inTheirLanguage(result, user === undefined ? await getCurrentUserPassive() : user), status);
}

/** Maps a thrown error to a JSON response in the ActionResult shape. */
export async function errorResponse(e: unknown): Promise<Response> {
  if (e instanceof ValidationError) return answer({ ok: false, error: e.message, fieldErrors: e.fieldErrors }, 400);
  if (e instanceof AppError) return answer({ ok: false, error: e.message }, e.status);
  // The sender went away while the body was still arriving. Nobody is left to read this answer
  // and nothing is wrong on our side, so the log gets one line and no stack trace.
  if (bodyWasCutOff(e)) {
    console.warn('[api] a request ended before all of it had arrived: the connection closed, or the upload took longer than the five minutes the server waits');
    return answer({ ok: false, error: 'The upload did not arrive completely. Please try again.' }, 400);
  }
  console.error('[api] unexpected error', e);
  return answer({ ok: false, error: 'Something went wrong on our side. Please try again.' }, 500);
}

/**
 * A browser request that changes something must come from our own pages. Together with the
 * SameSite=Lax session cookie this closes the door on cross-site request forgery.
 */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return request.headers.get('sec-fetch-site') === 'same-origin';
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  return originHost === host || origin === new URL(getConfig().appUrl).origin;
}

/**
 * Resolves the signed-in user for a route handler, or the error response to send back.
 * `passive` marks a background request of the page itself, which must not extend the session.
 */
export async function authenticate(request: Request, opts: { passive?: boolean } = {}): Promise<{ user: SessionUser; ctx: Ctx } | Response> {
  if (!['GET', 'HEAD'].includes(request.method) && !sameOrigin(request)) return answer({ ok: false, error: 'Cross-site request refused.' }, 403, null);
  const user = opts.passive ? await getCurrentUserPassive() : await getCurrentUser();
  if (!user) return answer({ ok: false, error: 'Your session has ended. Please sign in again.' }, 401, null);
  if (user.mustChangePassword) return answer({ ok: false, error: 'Choose a new password before continuing.' }, 403, user);
  return { user, ctx: await ctxFor(user) };
}

/** The request body as a Node stream, for streaming an upload to disk. */
export function bodyStream(request: Request): Readable {
  if (!request.body) throw new ValidationError('The request has no body.');
  return Readable.fromWeb(request.body as unknown as NodeWebStream<Uint8Array>);
}

/** Form endpoints with attachments (contract, deposit proof, quote) are capped well below the general upload limit. */
export const FORM_UPLOAD_LIMIT = 60 * 1024 * 1024;

/**
 * Parses a multipart form, refusing oversized requests before reading them into memory. A form
 * that arrives without its length, as a proxy may pass it on, is read up to the limit instead.
 */
export async function readForm(request: Request): Promise<FormData> {
  const form = await readFormBody(request, FORM_UPLOAD_LIMIT);
  if (form === 'empty') throw new ValidationError('The form is empty.');
  if (form === 'too-large') throw new ValidationError(`The attached files are too large. Keep them under ${FORM_UPLOAD_LIMIT / 1024 / 1024} MB in total.`);
  return form;
}

/** No form in this application needs more attachments than this. */
export const MAX_FORM_FILES = 10;

/** Parks the attached files of a form in temporary storage. On failure nothing is left behind. */
export async function stageFiles(list: File[]): Promise<StagedFile[]> {
  if (list.length > MAX_FORM_FILES) throw new ValidationError(`Attach at most ${MAX_FORM_FILES} files at a time.`, { files: `At most ${MAX_FORM_FILES} files.` });
  const staged: StagedFile[] = [];
  try {
    for (const file of list) {
      staged.push(await stageUpload(Readable.fromWeb(file.stream() as unknown as NodeWebStream<Uint8Array>), file.name, FORM_UPLOAD_LIMIT));
    }
    return staged;
  } catch (e) {
    await cleanupStaged(staged);
    throw e;
  }
}
