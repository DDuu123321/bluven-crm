import { takeInListFiles } from '@bluven/core';
import { files } from '@/lib/form';
import { authenticate, errorResponse, json, readForm } from '@/lib/http';
import { listsTakenWords } from '@/lib/lists';

/** Takes the official lists in from files somebody saved from the regulator's site: for when the server cannot reach it. */
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  try {
    const chosen = files(await readForm(request), 'files');
    const taken = await takeInListFiles(auth.ctx, await Promise.all(chosen.slice(0, 10).map(async (f) => ({ name: f.name, text: await f.text() }))));
    return json({ ok: true, message: listsTakenWords(taken) });
  } catch (e) {
    return errorResponse(e);
  }
}
