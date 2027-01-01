import { BellRing } from 'lucide-react';
import { getConfig, todayDateOnly } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { cx } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';
import { completeTaskAction } from '../../tasks/actions';

interface Reminder {
  id: string;
  kind: string;
  status: string;
  title: string;
  notes: string;
  dueAt: Date;
}

/** The reminders somebody wrote for today or for a day that has passed: what brings the order up on the workbench. */
export function remindersDue<T extends Reminder>(tasks: readonly T[], now: Date): T[] {
  const { timeZone } = getConfig();
  const today = todayDateOnly(now, timeZone);
  return tasks.filter((task) => task.status === 'OPEN' && task.kind === 'MANUAL' && todayDateOnly(task.dueAt, timeZone) <= today);
}

/** When a reminder is for: in red once its day has passed, in amber on the day itself. */
export function ReminderDay({ dueAt, now }: { dueAt: Date; now: Date }) {
  const { timeZone } = getConfig();
  const day = todayDateOnly(dueAt, timeZone);
  const today = todayDateOnly(now, timeZone);
  const date = fmtDateTime(dueAt);
  return (
    <p className={cx('mt-0.5 text-xs', day < today ? 'font-medium text-red-600' : day > today ? 'text-slate-500' : 'text-amber-700')}>
      {day < today ? t('Overdue since {date}', { date }) : t('Reminder for {date}', { date })}
    </p>
  );
}

/** They stand on the card at the top of the order, where its next step is, until they are ticked. */
export function DueReminders({ tasks, now }: { tasks: readonly Reminder[]; now: Date }) {
  if (tasks.length === 0) return null;
  return (
    <ul aria-label={t('Reminders for today')} className="divide-y divide-slate-100 border-t border-slate-100">
      {tasks.map((task) => (
        <li key={task.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <BellRing aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600" strokeWidth={1.75} />
            <div className="min-w-0">
              <p className="text-sm break-words text-slate-900">{task.title}</p>
              {task.notes && <p className="mt-0.5 text-xs break-words whitespace-pre-wrap text-slate-500">{task.notes}</p>}
              <ReminderDay dueAt={task.dueAt} now={now} />
            </div>
          </div>
          <ActionButton action={completeTaskAction.bind(null, task.id)} size="sm">
            {t('Done')}
          </ActionButton>
        </li>
      ))}
    </ul>
  );
}
