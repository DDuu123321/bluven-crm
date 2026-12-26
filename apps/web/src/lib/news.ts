import 'server-only';
import { isCustomerNews, notificationKind, nowOf, relativeTime, unreadNews, type Ctx, type NotificationKind } from '@bluven/core';
import type { Language } from '@bluven/core/i18n';
import { translatorFor } from '@/i18n/server';

/** One unread notification, as the browser shows it: in the bell's list, and as the notice that pops up. */
export interface NewsEntry {
  id: string;
  title: string;
  body: string;
  /** How long ago, in words. */
  when: string;
  /** When it was written, by the server's clock. */
  at: string;
  kind: NotificationKind;
  /** A customer did something. Such a notice stays in view until somebody closes or opens it. */
  customer: boolean;
  /** What it is about, so that a page showing that very thing can bring itself up to date. */
  orderId: string | null;
  path: string;
}

export interface News {
  /** How many are unread in all; `items` holds the newest of them. */
  unread: number;
  items: NewsEntry[];
  /** The server's clock when it looked. A browser compares the times above with this one, never with its own clock. */
  asOf: string;
}

/** The unread notifications of whoever is asking, in their language. */
export async function newsFor(ctx: Ctx, language: Language): Promise<News> {
  const { retell } = translatorFor(language);
  // Before looking, so that nothing written while looking counts as older than this answer.
  const now = nowOf(ctx);
  const { unread, items } = await unreadNews(ctx);
  return {
    unread,
    asOf: now.toISOString(),
    items: items.map((n) => ({
      id: n.id,
      title: retell(n.title),
      body: retell(n.body),
      when: retell(relativeTime(n.createdAt, now)),
      at: n.createdAt.toISOString(),
      kind: notificationKind(n.type),
      customer: isCustomerNews(n.type),
      orderId: n.orderId,
      path: n.href.split(/[?#]/)[0] ?? '',
    })),
  };
}
