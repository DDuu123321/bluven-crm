import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { AppError, getConfig } from '@bluven/core';
import { XeroConnectError, connectXero } from '@bluven/integrations';
import { ctxFor, getCurrentUser } from '@/lib/session';

const STATE_COOKIE = 'bluven_xero_state';

/** Compared as bytes: two strings of the same length can be different lengths once encoded, and the comparison refuses those. */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Where Xero sends the browser back to after the administrator has chosen an organisation, or refused. */
export async function GET(request: Request): Promise<Response> {
  const base = getConfig().appUrl;
  const back = (query: string) => Response.redirect(`${base}/settings/xero?${query}`, 303);
  const user = await getCurrentUser();
  if (!user) return Response.redirect(`${base}/login`, 303);

  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value ?? '';
  jar.delete({ name: STATE_COOKIE, path: '/api/xero' });
  const params = new URL(request.url).searchParams;
  const state = params.get('state') ?? '';
  const code = params.get('code') ?? '';
  // The answer must belong to a request this browser made, for this person.
  if (!state || !same(expected, `${state}.${user.id}`)) return back('problem=state');
  if (params.get('error') || !code) return back('problem=declined');

  try {
    await connectXero(await ctxFor(user), { code });
    return back('connected=1');
  } catch (e) {
    if (e instanceof XeroConnectError) {
      // The page has a sentence for each kind. What Xero itself said is for whoever looks after the server.
      console.error(`[xero] connecting failed: ${e.message}`);
      return back(`problem=${e.problem}`);
    }
    if (!(e instanceof AppError)) console.error('[xero] connecting failed', e);
    return back('problem=failed');
  }
}
