import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  BOOKING_STATES,
  BOOKING_STATE_LABEL,
  INSTALLS_PER_DAY,
  MOVE_REASON_LABEL,
  SCHEDULE_WEEKS,
  VISIT_KIND_LABEL,
  addDays,
  dateOnlyString,
  getSchedule,
  isManager,
  parseDateOnly,
  readsSchedule,
  type BookingState,
  type ScheduleDay,
  type ScheduleEntry,
  type ScheduleView,
  type ScheduleWaiting,
} from '@bluven/core';
import { pageLanguage, retell, t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { StatusChip } from '@/components/status';
import { Card, CardHeader, Dl, Input, Label, LinkButton, PageHeader, Textarea, cx } from '@/components/ui';
import { InstallerSelect, MoveFields } from '@/components/visits';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { changeVisitAction } from '../../visits/actions';
import { bookInstallationAction } from '../actions';

export const generateMetadata = pageTitle('Schedule');

/** The colour a booking has on the calendar: what is done, what is agreed, what is still open, what is late. */
const TONE: Record<BookingState, { card: string; dot: string }> = {
  DONE: { card: 'border-l-emerald-500 bg-emerald-50/70 hover:bg-emerald-50', dot: 'bg-emerald-500' },
  DUE: { card: 'border-l-red-500 bg-red-50/70 hover:bg-red-50', dot: 'bg-red-500' },
  WISH: { card: 'border-l-violet-500 bg-violet-50/70 hover:bg-violet-50', dot: 'bg-violet-500' },
  CONFIRMED: { card: 'border-l-blue-500 bg-blue-50/70 hover:bg-blue-50', dot: 'bg-blue-500' },
  ASKED: { card: 'border-l-amber-500 bg-amber-50/70 hover:bg-amber-50', dot: 'bg-amber-500' },
  TO_CONFIRM: { card: 'border-l-amber-500 bg-amber-50/70 hover:bg-amber-50', dot: 'bg-amber-500' },
  HELD_UP: { card: 'border-l-slate-400 bg-slate-100/80 hover:bg-slate-100', dot: 'bg-slate-400' },
};

const locale = () => (pageLanguage() === 'zh' ? 'zh-CN' : 'en-AU');
const weekdayOf = (day: Date) => new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }).format(day);
const monthOf = (day: Date) => new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(day);

/** The address of the schedule from a day on, for one electrician or for all of them. */
function hrefOf(from: Date | null, who: string | null): string {
  const query = new URLSearchParams();
  if (from) query.set('from', dateOnlyString(from));
  if (who) query.set('who', who);
  const text = query.toString();
  return text ? `/ops/schedule?${text}` : '/ops/schedule';
}

/** The day and the electrician of an installation or of another visit, to set or to change. */
function BookingForm({ row, day, installers }: { row: Pick<ScheduleEntry, 'key' | 'visitId' | 'orderId' | 'task' | 'installerId' | 'installer' | 'rebate'>; day: Date | null; installers: ScheduleView['installers'] }) {
  const { key, visitId } = row;
  const moving = day !== null;
  return (
    <ActionForm key={`${dateOnlyString(day)}-${row.installerId ?? ''}-${row.task}`} action={visitId ? changeVisitAction.bind(null, visitId) : bookInstallationAction.bind(null, row.orderId)} className="space-y-4">
      {visitId && (
        <div>
          <Label htmlFor={`task-${key}`}>{t('What is to be done there')}</Label>
          <Textarea id={`task-${key}`} name="task" rows={2} required maxLength={2000} defaultValue={row.task} />
          <FieldError name="task" />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`day-${key}`}>{visitId ? t('Day') : t('Day of the installation')}</Label>
          <Input id={`day-${key}`} name={visitId ? 'day' : 'installDate'} type="date" required defaultValue={dateOnlyString(day)} />
          <FieldError name={visitId ? 'day' : 'installDate'} />
        </div>
        <div>
          <Label htmlFor={`who-${key}`}>{t('Electrician')}</Label>
          {/* Somebody who was switched off since stays a choice where they are booked: saving a new day does not take them off it. */}
          <InstallerSelect id={`who-${key}`} value={row.installerId} current={row.installer} installers={installers} />
          <FieldError name="installerId" />
        </div>
      </div>
      {moving && <MoveFields id={`move-${key}`} />}
      {row.rebate && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-600/20 ring-inset">{retell(row.rebate)}</p>}
      <p className="text-xs leading-relaxed text-slate-500">
        {moving ? t('A day that moves has to be agreed with the customer again: what they agreed to before no longer counts.') : t('The day is to be agreed with the customer afterwards, on the job’s page.')}
      </p>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Saving…')}>{moving ? t('Save') : t('Book')}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** One visit on its day. Pressing it shows what is known about it, and lets whoever keeps it move it. */
function Booking({ entry, href, installers }: { entry: ScheduleEntry; href: string; installers: ScheduleView['installers'] }) {
  const state = t(BOOKING_STATE_LABEL[entry.state]);
  const install = entry.kind === 'INSTALL';
  return (
    <Modal
      title={install ? t('The installation for {customer}', { customer: entry.customer }) : t('{kind}: {customer}', { kind: t(VISIT_KIND_LABEL[entry.kind]), customer: entry.customer })}
      description={[entry.orderNo, entry.place].filter(Boolean).join(' · ')}
      triggerClassName={cx('block w-full cursor-pointer rounded-md border-l-[3px] px-1.5 py-1 text-left transition-colors', TONE[entry.state].card)}
      trigger={
        <span title={state} className="block min-w-0">
          {/* The colour says how the booking stands. So do these words, for whoever does not see the colour. */}
          <span className="sr-only">{state}: </span>
          <span className="block truncate text-xs font-medium text-slate-900">{entry.customer}</span>
          {!install && <span className="block truncate text-[11px] leading-snug font-medium text-violet-700">{t(VISIT_KIND_LABEL[entry.kind])}</span>}
          <span className="block truncate text-[11px] leading-snug text-slate-600">{entry.installer ?? <span className="font-medium text-amber-700">{t('No electrician yet')}</span>}</span>
          {entry.place && <span className="block truncate text-[11px] leading-snug text-slate-500">{entry.place}</span>}
        </span>
      }
    >
      <div className="space-y-4">
        <Dl
          rows={[
            [t('Day'), `${formatDateOnly(entry.day)} · ${weekdayOf(entry.day)}`],
            [t('Electrician'), entry.installer ?? t('Not chosen yet')],
            [
              t('Status'),
              <span key="s">
                {state}
                {entry.state === 'HELD_UP' && entry.status?.detail ? <span className="block text-xs text-slate-500">{retell(entry.status.detail)}</span> : null}
                {entry.wish && <span className="block text-xs text-slate-500">{retell(entry.wish)}</span>}
              </span>,
            ],
            ...(entry.moves.length > 0
              ? ([
                  [
                    t('Was to be on'),
                    <span key="m">
                      {entry.moves.map((m, i) => (
                        <span key={i} className="block">
                          {formatDateOnly(m.from)}
                          {(m.reason || m.note) && <span className="text-xs text-slate-500"> · {[m.reason ? t(MOVE_REASON_LABEL[m.reason]) : '', m.note].filter(Boolean).join(t(', '))}</span>}
                        </span>
                      ))}
                    </span>,
                  ],
                ] as [string, ReactNode][])
              : []),
            ...(install ? [] : ([[t('To be done'), <span key="t" className="whitespace-pre-wrap">{entry.task}</span>]] as [string, ReactNode][])),
            ...(install ? ([[t('To install'), entry.solar && entry.battery ? t('Panels and a battery') : entry.solar ? t('Panels') : entry.battery ? t('A battery') : t('Not on the job’s list')]] as [string, ReactNode][]) : []),
          ]}
        />
        <p>
          <Link href={href} className="text-sm font-medium text-brand-700 hover:underline">
            {entry.request && href.startsWith('/support/') ? t('Go to the request {number}', { number: entry.request.requestNo }) : t('Go to the job')}
          </Link>
        </p>
        {entry.canChange && (
          <div className="border-t border-slate-100 pt-4">
            <p className="mb-3 text-[13px] font-semibold text-slate-900">{t('Move it or change the electrician')}</p>
            <BookingForm row={entry} day={entry.day} installers={installers} />
          </div>
        )}
      </div>
    </Modal>
  );
}

/** One day. `named`: the month is said, as on the first day shown and on the first of a month. */
function DayCell({ day, named, hrefFor, installers }: { day: ScheduleDay; named: boolean; hrefFor: (row: Place) => string; installers: ScheduleView['installers'] }) {
  const number = day.day.getUTCDate();
  return (
    <div data-day={dateOnlyString(day.day)} className={cx('min-h-28 min-w-0 border-t border-l border-slate-100 p-1.5 first:border-l-0', day.past && 'bg-slate-50/60')}>
      <div className="mb-1 flex items-center gap-1 text-[11px]">
        <span className={cx('flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-medium tabular-nums', day.today ? 'bg-brand-600 text-white' : day.past ? 'text-slate-400' : 'text-slate-700')}>{number}</span>
        {(named || number === 1) && <span className="text-slate-400">{monthOf(day.day)}</span>}
        {day.today && <span className="font-medium text-brand-700">{t('Today')}</span>}
      </div>
      <div className="space-y-1">
        {day.entries.map((e) => (
          <Booking key={e.key} entry={e} href={hrefFor(e)} installers={installers} />
        ))}
        {day.over.map((o) => (
          <p
            key={o.installerId}
            title={t('One installer can claim certificates for {limit} installations a day, panels and a battery counted one each. Check that enough installers are on site.', { limit: INSTALLS_PER_DAY })}
            className="rounded-md bg-amber-50 px-1.5 py-1 text-[11px] leading-snug font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset"
          >
            {t('{installer}: {installs} installations on one day', { installer: o.installer, installs: o.installs })}
          </p>
        ))}
      </div>
    </div>
  );
}

/** What a visit belongs to, which settles where its name leads. */
type Place = Pick<ScheduleEntry, 'orderId' | 'kind' | 'request'>;

/** A job or a visit without a day, in the list beside the calendar. */
function WaitingRow({ row, href, step, children }: { row: ScheduleWaiting; href: string; step?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex items-start justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <Link href={href} className="block truncate text-sm font-medium text-slate-900 hover:underline">
          {row.customer}
        </Link>
        <p className="truncate text-xs text-slate-500">{[row.orderNo, row.place].filter(Boolean).join(' · ')}</p>
        {children}
      </div>
      {step}
    </li>
  );
}

export default async function SchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!readsSchedule(ctx)) notFound();
  const sp = await searchParams;
  const view = await getSchedule(ctx, { from: parseDateOnly(one(sp.from) ?? ''), installerId: one(sp.who) ?? null });
  const until = addDays(view.from, SCHEDULE_WEEKS * 7 - 1);
  // Operations works on the job's own page. A manager who is not of operations reads the order, and
  // after-sales has the request a visit came from, or its own page of the order.
  const hrefFor = ({ orderId, kind, request }: Place): string => {
    if (view.canBook) return `/ops/orders/${orderId}#job-item-${kind === 'INSTALL' ? 'install' : 'visits'}`;
    if (request) return `/support/${request.id}#visits`;
    return isManager(user) ? `/orders/${orderId}` : `/support/orders/${orderId}`;
  };
  const days = view.weeks.flat();
  const booked = days.reduce((n, d) => n + d.entries.length, 0);
  const shown = new Set(days.flatMap((d) => d.entries.map((e) => e.state)));
  const chip = (active: boolean) =>
    cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ring-1 ring-inset transition-colors', active ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-slate-600 ring-slate-200 hover:bg-slate-50 hover:text-slate-900');

  return (
    <>
      <PageHeader
        title={t('Schedule')}
        description={t('The installations and the other visits that have a day, week by week. Beside them is what can be given a day now, and what still waits for something first.')}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
            <div className="min-w-0">
              <h2 className="text-[13px] font-semibold text-slate-900">{t('{from} to {until}', { from: formatDateOnly(view.from), until: formatDateOnly(until) })}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{booked === 1 ? t('1 visit|booked') : t('{count} visits|booked', { count: booked })}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <LinkButton href={hrefOf(addDays(view.from, -SCHEDULE_WEEKS * 7), view.only)} size="sm" scroll={false}>
                {t('Earlier')}
              </LinkButton>
              <LinkButton href={hrefOf(null, view.only)} size="sm" scroll={false}>
                {t('Today')}
              </LinkButton>
              <LinkButton href={hrefOf(addDays(view.from, SCHEDULE_WEEKS * 7), view.only)} size="sm" scroll={false}>
                {t('Later')}
              </LinkButton>
            </div>
          </div>
          {view.loads.some((l) => l.installerId) && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-5 py-2.5">
              <Link href={hrefOf(one(sp.from) ? view.from : null, null)} scroll={false} aria-current={view.only ? undefined : 'true'} className={chip(!view.only)}>
                {t('All electricians')}
              </Link>
              {view.loads
                .filter((l) => l.installerId)
                .map((l) => (
                  <Link key={l.installerId} href={hrefOf(one(sp.from) ? view.from : null, l.installerId)} scroll={false} aria-current={view.only === l.installerId ? 'true' : undefined} className={chip(view.only === l.installerId)}>
                    {l.installer}
                    <span className="tabular-nums opacity-70">{l.jobs}</span>
                  </Link>
                ))}
            </div>
          )}
          <div className="overflow-x-auto">
            <div className="min-w-[46rem]">
              <div className="grid grid-cols-7 text-center text-[11px] font-medium text-slate-500">
                {view.weeks[0]!.map((d) => (
                  <div key={d.day.getTime()} className="px-1.5 py-2">
                    {weekdayOf(d.day)}
                  </div>
                ))}
              </div>
              {view.weeks.map((week) => (
                <div key={week[0]!.day.getTime()} className="grid grid-cols-7">
                  {week.map((d, i) => (
                    <DayCell key={d.day.getTime()} day={d} named={i === 0 && week === view.weeks[0]} hrefFor={hrefFor} installers={view.installers} />
                  ))}
                </div>
              ))}
            </div>
          </div>
          {shown.size > 0 && (
            <ul aria-label={t('What the colours mean')} className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-500">
              {BOOKING_STATES.filter((s) => shown.has(s)).map((s) => (
                <li key={s} className="flex items-center gap-1.5">
                  <span aria-hidden className={cx('size-2 rounded-full', TONE[s].dot)} />
                  {t(BOOKING_STATE_LABEL[s])}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title={t('Ready for a day')} description={t('Jobs whose goods are here, and visits that were arranged without a day. What has waited longest comes first.')} />
            {view.toBook.length === 0 ? (
              <p className="px-5 py-4 text-sm text-slate-500">{t('Nothing waits for a day.')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {view.toBook.map((row) => (
                  <WaitingRow
                    key={row.key}
                    row={row}
                    href={hrefFor(row)}
                    step={
                      row.canChange && (
                        <Modal trigger={t('Book')} title={t('Book {customer}', { customer: row.customer })} description={[row.orderNo, row.place].filter(Boolean).join(' · ')} variant="primary" size="sm">
                          <BookingForm row={row} day={null} installers={view.installers} />
                        </Modal>
                      )
                    }
                  >
                    {row.kind !== 'INSTALL' && (
                      <p className="text-xs text-slate-600">
                        <span className="font-medium text-violet-700">{t(VISIT_KIND_LABEL[row.kind])}</span> {row.task.split('\n')[0]}
                      </p>
                    )}
                    {row.rebate && <p className="text-xs text-amber-800">{retell(row.rebate)}</p>}
                    {row.since && <p className="text-xs text-slate-400">{row.kind === 'INSTALL' ? t('Accepted {date}', { date: fmtDate(row.since) }) : t('Arranged {date}', { date: fmtDate(row.since) })}</p>}
                  </WaitingRow>
                ))}
              </ul>
            )}
          </Card>
          {view.coming.length > 0 && (
            <Card>
              <CardHeader title={t('Not ready for a day yet')} description={t('The goods come first: a day is set once everything a job needs has arrived.')} />
              <ul className="divide-y divide-slate-100">
                {view.coming.map((row) => (
                  <WaitingRow key={row.key} row={row} href={hrefFor(row)}>
                    {row.status && (
                      <div className="mt-1.5">
                        <StatusChip status={row.status} />
                        {row.status.detail && <p className={cx('mt-1 text-xs', row.status.late ? 'font-medium text-red-600' : 'text-slate-500')}>{retell(row.status.detail)}</p>}
                      </div>
                    )}
                    {row.rebate && <p className="mt-1 text-xs text-amber-800">{retell(row.rebate)}</p>}
                  </WaitingRow>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
