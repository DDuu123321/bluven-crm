import { authenticate } from '@/lib/http';
import { newsFor } from '@/lib/news';
import { languageOf } from '@/lib/session';

/** What is unread, for the bell and for the notices that pop up. Asked for by every open tab, so it does not count as using the application. */
export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request, { passive: true });
  if (auth instanceof Response) return auth;
  return Response.json(await newsFor(auth.ctx, await languageOf(auth.user)), { headers: { 'Cache-Control': 'no-store' } });
}
