import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, fullName, getConfig, listMyTasks, localDateString } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { Card, CardHeader, EmptyState, PageHeader, cx } from '@/components/ui';
import { fmtDateTime, taskWords } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { balancePaidTaskAction } from '../orders/[id]/actions';
import { completeTaskAction } from './actions';

export const generateMetadata = pageTitle('Tasks');

export default async function TasksPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'orders.work')) notFound();
  const tasks = await listMyTasks(ctx);
  const now = new Date();
  const today = localDateString(now, getConfig().timeZone);
  const groups = [
    { title: t('Overdue'), tone: 'text-red-700', items: tasks.filter((task) => task.dueAt <= now) },
    { title: t('Later today'), tone: 'text-slate-900', items: tasks.filter((task) => task.dueAt > now && localDateString(task.dueAt, getConfig().timeZone) === today) },
    { title: t('Coming up'), tone: 'text-slate-900', items: tasks.filter((task) => task.dueAt > now && localDateString(task.dueAt, getConfig().timeZone) !== today) },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      <PageHeader title={t('Tasks')} description={t('Follow-ups assigned to you, across all your orders.')} />
      {groups.length === 0 ? (
        <Card>
          <EmptyState title={t('No open tasks')}>{t('Add a task from an order to be reminded when it is due.')}</EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <Card key={group.title}>
              <CardHeader title={<span className={group.tone}>{group.title}</span>} description={group.items.length === 1 ? t('{n} task', { n: group.items.length }) : t('{n} tasks', { n: group.items.length })} />
              <ul className="divide-y divide-slate-100">
                {group.items.map((task) => (
                  <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{taskWords(task).title}</p>
                      {task.notes && <p className="mt-0.5 line-clamp-2 text-sm text-slate-500">{taskWords(task).notes}</p>}
                      <p className="mt-0.5 text-xs text-slate-500">
                        <Link href={`/orders/${task.order.id}`} className="font-medium text-brand-700 hover:underline">
                          {fullName(task.order.customer)} · {task.order.orderNo}
                        </Link>
                        <span className={cx('ml-2', task.dueAt <= now && 'font-medium text-red-600')}>{t('Due {date}', { date: fmtDateTime(task.dueAt) })}</span>
                      </p>
                    </div>
                    {task.kind === 'BALANCE' ? (
                      // Ticking it would tell nobody: the account has to be checked by those who see it.
                      <ActionButton action={balancePaidTaskAction.bind(null, task.order.id)} size="sm" confirm={t('Has the customer told you that the balance is paid? Operations and finance are asked to check the account.')}>
                        {t('The customer says it is paid')}
                      </ActionButton>
                    ) : (
                      <ActionButton action={completeTaskAction.bind(null, task.id)} size="sm">
                        {t('Mark done')}
                      </ActionButton>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
