import Link from 'next/link';
import { NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL, getDailySummary, isCustomerNews, listNotifications, notificationEmailRoute, notificationKindCounts, type NotificationKind } from '@bluven/core';
import { retell, t } from '#i18n';
import { ActionButton, ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { DesktopNotices } from '@/components/news';
import { Badge, Card, CardBody, CardHeader, Checkbox, EmptyState, PageHeader, cx } from '@/components/ui';
import { fmtDateTime, relativeTime } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { dailySummaryAction, markAllReadAction } from './actions';

export const generateMetadata = pageTitle('Notifications');

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx } = await requireSession();
  const sp = await searchParams;
  const asked = one(sp.kind);
  const kind = (NOTIFICATION_KINDS as readonly string[]).includes(asked ?? '') ? (asked as NotificationKind) : null;
  const unreadOnly = one(sp.show) === 'unread';
  const [items, counts, dailySummary] = await Promise.all([listNotifications(ctx, { take: 150, kind, unreadOnly }), notificationKindCounts(ctx), getDailySummary(ctx)]);
  const unread = counts.reduce((sum, c) => sum + c.unread, 0);
  const total = counts.reduce((sum, c) => sum + c.total, 0);
  const now = new Date();
  const emailSetUp = notificationEmailRoute() !== null;
  const href = (next: { kind?: NotificationKind | null; unread?: boolean }) => {
    const k = next.kind === undefined ? kind : next.kind;
    const u = next.unread === undefined ? unreadOnly : next.unread;
    const query = new URLSearchParams({ ...(k ? { kind: k } : {}), ...(u ? { show: 'unread' } : {}) }).toString();
    return query ? `/notifications?${query}` : '/notifications';
  };
  const chip = (active: boolean) => cx('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset', active ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-slate-600 ring-slate-300 hover:bg-slate-50');

  return (
    <>
      <PageHeader
        title={t('Notifications')}
        description={unread > 0 ? t('{unread} unread', { unread }) : t('You are all caught up.')}
        actions={unread > 0 ? <ActionButton action={markAllReadAction}>{t('Mark all as read')}</ActionButton> : undefined}
      />
      {total > 0 && (
        <nav aria-label={t('Filter')} className="mb-3 flex flex-wrap items-center gap-2">
          <Link href={href({ kind: null })} aria-current={!kind ? 'true' : undefined} className={chip(!kind)}>
            {t('All')}
          </Link>
          {counts.map((c) => (
            <Link key={c.kind} href={href({ kind: c.kind })} aria-current={kind === c.kind ? 'true' : undefined} className={chip(kind === c.kind)}>
              {t(NOTIFICATION_KIND_LABEL[c.kind])}
              {c.unread > 0 && <span className={cx('rounded-full px-1.5 tabular-nums', kind === c.kind ? 'bg-white/20' : 'bg-brand-50 text-brand-700')}>{c.unread}</span>}
            </Link>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" aria-hidden />
          <Link href={href({ unread: !unreadOnly })} aria-current={unreadOnly ? 'true' : undefined} className={chip(unreadOnly)}>
            {t('Unread only')}
          </Link>
        </nav>
      )}
      <Card>
        {items.length === 0 ? (
          <EmptyState title={total === 0 ? t('Nothing here yet') : t('Nothing matches')}>
            {total === 0 ? t('Assignments, reminders and decisions from finance and operations will show up here.') : t('No notification of this kind. Choose “All” to see everything.')}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((n) => {
              const body = (
                <>
                  {!n.readAt && isCustomerNews(n.type) && (
                    <span className="mb-0.5 block">
                      <Badge tone="blue">{t('From a customer')}</Badge>
                    </span>
                  )}
                  <p className={cx('text-sm', n.readAt ? 'text-slate-600' : 'font-medium text-slate-900')}>{retell(n.title)}</p>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-sm text-slate-500">{retell(n.body)}</p>}
                  <p className="mt-0.5 text-xs text-slate-400" title={fmtDateTime(n.createdAt)}>
                    {relativeTime(n.createdAt, now)}
                  </p>
                </>
              );
              return (
                <li key={n.id} className="flex gap-3 px-5 py-3">
                  <span aria-hidden className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand-500')} />
                  <div className="min-w-0 flex-1">
                    {n.href ? (
                      /* A plain link: the answer is a redirect, and the browser keeps the place on the page it points to. */
                      <a href={`/notifications/${n.id}`} className="block hover:opacity-80">
                        {body}
                      </a>
                    ) : (
                      body
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="mt-4 max-w-2xl">
        <CardHeader
          title={t('On this computer')}
          description={t('Whatever arrives shows at the bell at the top of every page and pops up at the bottom right while the CRM is open. The browser can also show a notice on the desktop while you are in another tab or program.')}
        />
        <CardBody>
          <DesktopNotices />
        </CardBody>
      </Card>

      {emailSetUp ? (
        <Card className="mt-4 max-w-2xl">
          <CardHeader title={t('E-mail')} description={t('Notifications are also sent to your e-mail address, unless you have already read them here.')} />
          <CardBody>
            <ActionForm action={dailySummaryAction} keepValues stayOpen className="space-y-3">
              <Checkbox name="dailySummary" defaultChecked={dailySummary} label={t('Send me one summary each morning instead of an e-mail for every notification')} />
              <p className="text-xs text-slate-500">{t('The summary goes out after 7 am and lists what is still unread. Everything keeps arriving here at once, whichever you choose.')}</p>
              <FormMessage />
              <SubmitButton variant="secondary">{t('Save')}</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      ) : (
        <Card className="mt-4 max-w-2xl">
          {/* A switch for e-mails this server cannot send would promise something that never arrives. */}
          <CardHeader title={t('E-mail')} description={t('Notification e-mail is not set up on this server, so notifications appear here only. An administrator can switch it on in the server settings.')} />
        </Card>
      )}
    </>
  );
}
