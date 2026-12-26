// What somebody has not looked at yet: for the bell at the top of every page, for what pops up
// when something arrives, and for the mark on an order or a request whose customer was heard from.
import { ForbiddenError } from '../errors';
import type { Ctx, UserActor } from '../context';
import { ORDER_NEWS_TYPES, REQUEST_NEWS_TYPES } from '../domain';
import { requestHref } from './requests';

function user(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user') throw new ForbiddenError();
  return ctx.actor;
}

export interface NewsItem {
  id: string;
  type: string;
  title: string;
  body: string;
  href: string;
  orderId: string | null;
  createdAt: Date;
}

const newsSelect = { id: true, type: true, title: true, body: true, href: true, orderId: true, createdAt: true } as const;

/** The actor's unread notifications, the newest first, and how many there are in all. */
export async function unreadNews(ctx: Ctx, take = 20): Promise<{ unread: number; items: NewsItem[] }> {
  const where = { userId: user(ctx).id, readAt: null };
  const [unread, items] = await Promise.all([
    ctx.db.notification.count({ where }),
    ctx.db.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take, select: newsSelect }),
  ]);
  return { unread, items };
}

/** What a customer did that the actor has been told about and has not looked at yet. */
export interface CustomerNews {
  /** The notifications that say so, the newest first. Looking at the order or the request reads them. */
  ids: string[];
  /** The newest of them, to say what it is. */
  title: string;
  body: string;
  at: Date;
  /** How many of them are e-mails. */
  mail: number;
}

function gather<K extends string>(rows: NewsItem[], keyOf: (row: NewsItem) => K | null): Map<K, CustomerNews> {
  const out = new Map<K, CustomerNews>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    const news = out.get(key) ?? { ids: [], title: row.title, body: row.body, at: row.createdAt, mail: 0 };
    news.ids.push(row.id);
    if (row.type.startsWith('mail.')) news.mail++;
    out.set(key, news);
  }
  return out;
}

/** Which of these orders have news from their customer for the actor, by order. Orders without any are left out. */
export async function orderNews(ctx: Ctx, orderIds: string[]): Promise<Map<string, CustomerNews>> {
  if (orderIds.length === 0) return new Map();
  const rows = await ctx.db.notification.findMany({
    where: { userId: user(ctx).id, readAt: null, orderId: { in: orderIds }, type: { in: [...ORDER_NEWS_TYPES] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 500,
    select: newsSelect,
  });
  return gather(rows, (row) => row.orderId);
}

/**
 * The same for requests. A notification about a request leads to its page, which is how the two
 * are told apart: it also names the order the request is about, and that order has not been
 * written to.
 */
export async function requestNews(ctx: Ctx, requestIds: string[]): Promise<Map<string, CustomerNews>> {
  if (requestIds.length === 0) return new Map();
  const byHref = new Map(requestIds.map((id) => [requestHref(id), id]));
  const rows = await ctx.db.notification.findMany({
    where: { userId: user(ctx).id, readAt: null, href: { in: [...byHref.keys()] }, type: { in: [...REQUEST_NEWS_TYPES] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 500,
    select: newsSelect,
  });
  return gather(rows, (row) => byHref.get(row.href) ?? null);
}

/**
 * How many of the jobs in each list of the Operations page have news from their customer for the
 * actor, so that the tab of a list can say so while another list is open.
 */
export async function jobNewsCounts(ctx: Ctx): Promise<{ inProgress: number; installed: number; closed: number }> {
  const rows = await ctx.db.notification.findMany({
    where: { userId: user(ctx).id, readAt: null, orderId: { not: null }, type: { in: [...ORDER_NEWS_TYPES] } },
    distinct: ['orderId'],
    select: { orderId: true },
    take: 500,
  });
  const ids = rows.map((row) => row.orderId).filter((id): id is string => !!id);
  if (ids.length === 0) return { inProgress: 0, installed: 0, closed: 0 };
  const groups = await ctx.db.order.groupBy({ by: ['stage'], where: { id: { in: ids }, sideState: 'NONE', opsJob: { isNot: null } }, _count: { _all: true } });
  const of = (stage: string) => groups.find((group) => group.stage === stage)?._count._all ?? 0;
  return { inProgress: of('IN_PROGRESS'), installed: of('INSTALLED'), closed: of('COMPLETED') };
}
