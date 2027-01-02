import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { can, getConfig } from '@bluven/core';
import { xeroAuthorizeUrl, xeroSettings } from '@bluven/integrations';
import { getCurrentUser } from '@/lib/session';

const XERO_STATE_COOKIE = 'bluven_xero_state';

/**
 * Starts connecting the company's organisation in Xero: sends the administrator to Xero's own
 * sign-in. As with a mailbox, a random value travels there and back and is kept in a cookie
 * meanwhile, so that the answer can only complete what this same browser asked for.
 */
export async function GET(): Promise<Response> {
  const base = getConfig().appUrl;
  const user = await getCurrentUser();
  if (!user) return Response.redirect(`${base}/login`, 303);
  const settings = xeroSettings();
  // Whoever may not do this has no such page either: the settings answer with "not found".
  if (!settings || !can(user, 'admin.settings')) return Response.redirect(`${base}/settings/xero`, 303);

  const state = randomBytes(24).toString('base64url');
  (await cookies()).set(XERO_STATE_COOKIE, `${state}.${user.id}`, {
    httpOnly: true,
    // Lax, not Strict: the cookie has to come back on the redirect from Xero.
    sameSite: 'lax',
    secure: base.startsWith('https://'),
    path: '/api/xero',
    maxAge: 600,
  });
  return Response.redirect(xeroAuthorizeUrl(settings, state), 303);
}
