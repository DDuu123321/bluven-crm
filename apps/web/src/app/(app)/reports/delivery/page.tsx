import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  AGE_BANDS,
  AGE_BAND_LABEL,
  FORMALITY_KIND_LABEL,
  MOVE_REASON_LABEL,
  REBATE_METHOD_LABEL,
  STRETCH_LABEL,
  can,
  formatCents,
  getConfig,
  getDeliveryReport,
  isManager,
  localDateString,
  parseDateOnly,
  seesDeliveryReport,
  type AgeBand,
} from '@bluven/core';
import { t } from '#i18n';
import { RecordCell } from '@/components/record-cells';
import { Badge, Card, CardHeader, EmptyState, Input, PageHeader, Stat, Table, Td, buttonClass, cx } from '@/components/ui';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { financePlace } from '@/lib/places';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Delivery and collections');

const HERE = '/reports/delivery';

/** A number of days, with its half where a median falls between two. */
const days = (n: number | null) => (n === null ? null : Number.isInteger(n) ? String(n) : n.toFixed(1));

const none = <span className="text-slate-300">—</span>;

/** A bar as long as the value is of the longest in its column. */
function Bar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / max) * 100)) : 0;
  return (
    <span className="block h-2 w-full overflow-hidden rounded bg-slate-100" aria-hidden>
      <span className="block h-full rounded bg-brand-500" style={{ width: `${width}%` }} />
    </span>
  );
}

const BAND_TONE: Record<AgeBand, 'warn' | 'bad' | undefined> = { NOT_DUE: undefined, UP_TO_7: 'warn', UP_TO_30: 'bad', OVER_30: 'bad' };

/**
 * How long the parts of a job take, and what customers and the rebate scheme still owe: for the
 * managers and finance. The times are of the period chosen at the top; what is owed is as of today.
 */
export default async function DeliveryReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!seesDeliveryReport(user)) notFound();
  const sp = await searchParams;
  const tz = getConfig().timeZone;
  const now = new Date();
  const today = localDateString(now, tz);
  const daysAgo = (n: number) => localDateString(new Date(now.getTime() - n * 86_400_000), tz);
  const from = parseDateOnly(one(sp.from) ?? '') ? one(sp.from)! : daysAgo(89);
  const to = parseDateOnly(one(sp.to) ?? '') ? one(sp.to)! : today;
  const d = await getDeliveryReport(ctx, from <= to ? { from, to } : { from: to, to: from });
  const longestMedian = Math.max(0, ...d.stretches.map((s) => s.medianDays ?? 0));
  const longestOutside = Math.max(0, ...d.outside.map((o) => o.medianDays ?? 0));
  const mostMoves = Math.max(0, ...d.visits.reasons.map((r) => r.moves));
  const visits = d.visits.installs + d.visits.returns + d.visits.services;
  // Finance has a balance on the payments page, where it is confirmed. A manager reads the order, and what operations recorded of the rebate.
  const balanceHref = (orderId: string) => (can(user, 'finance.deposits') ? financePlace(orderId, 'balance') : `/orders/${orderId}`);
  const rebateHref = (orderId: string) => (isManager(user) ? `/orders/${orderId}?tab=operations` : `/finance/orders/${orderId}`);

  return (
    <>
      <PageHeader
        title={t('Delivery and collections')}
        description={t('How long each part of a job takes, and what customers and the rebate scheme still owe us.')}
        actions={
          <Form action={HERE} className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="from" className="mb-1 block text-xs font-medium text-slate-600">
                {t('From')}
              </label>
              <Input id="from" name="from" type="date" defaultValue={d.range.from} max={today} />
            </div>
            <div>
              <label htmlFor="to" className="mb-1 block text-xs font-medium text-slate-600">
                {t('To')}
              </label>
              <Input id="to" name="to" type="date" defaultValue={d.range.to} max={today} />
            </div>
            <button type="submit" className={buttonClass('secondary')}>
              {t('Apply')}
            </button>
            <span className="flex gap-2 pb-2 text-xs">
              {[30, 90, 365].map((n) => (
                <Link key={n} href={withParams(HERE, { from: daysAgo(n - 1), to: today })} className="text-slate-500 hover:text-slate-800">
                  {n === 365 ? t('12 months') : t('{n} days', { n })}
                </Link>
              ))}
            </span>
          </Form>
        }
      />

      <div className="space-y-4">
        <Card id="times">
          <CardHeader
            title={t('How long each part takes')}
            description={t('In calendar days, for the orders that finished the part between {from} and {to}. Half of them took no longer than the median.', { from: formatDateOnly(parseDateOnly(d.range.from)), to: formatDateOnly(parseDateOnly(d.range.to)) })}
          />
          <Table head={[t('Part|stretch'), t('Orders'), t('Median, days'), '', t('Longest, days')]}>
            {d.stretches.map((s) => (
              <tr key={s.key}>
                <Td className="font-medium whitespace-normal text-slate-900">{t(STRETCH_LABEL[s.key])}</Td>
                <Td className="text-slate-600 tabular-nums">{s.count}</Td>
                <Td className="font-medium text-slate-900 tabular-nums">{days(s.medianDays) ?? none}</Td>
                <Td className="w-40">{s.medianDays !== null && <Bar value={s.medianDays} max={longestMedian} />}</Td>
                <Td className="text-slate-600 tabular-nums">{days(s.longestDays) ?? none}</Td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card id="outside">
          <CardHeader
            title={t('How long others take')}
            description={t('From the day something was applied for until it was settled, in calendar days: the connection approvals by network, and the other formalities. What is still open is as of today.')}
          />
          {d.outside.length === 0 ? (
            <EmptyState title={t('Nothing was settled in this time, and nothing is open')} />
          ) : (
            <Table head={[t('With|whom'), t('Settled|count'), t('Median, days'), '', t('Longest, days'), t('Open today')]}>
              {d.outside.map((o) => (
                <tr key={`${o.kind} ${o.network}`}>
                  <Td className="font-medium whitespace-normal text-slate-900">
                    {o.kind === 'CONNECTION' ? (
                      <>
                        {o.network || t('Network not entered')}
                        <span className="block text-xs font-normal text-slate-500">{t('Connection approval')}</span>
                      </>
                    ) : (
                      t(FORMALITY_KIND_LABEL[o.kind])
                    )}
                  </Td>
                  <Td className="text-slate-600 tabular-nums">{o.count}</Td>
                  <Td className="font-medium text-slate-900 tabular-nums">{days(o.medianDays) ?? none}</Td>
                  <Td className="w-40">{o.medianDays !== null && <Bar value={o.medianDays} max={longestOutside} />}</Td>
                  <Td className="text-slate-600 tabular-nums">{days(o.longestDays) ?? none}</Td>
                  <Td className={cx('tabular-nums', o.open > 0 ? 'text-slate-900' : 'text-slate-400')}>{o.open}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card id="visits">
          <CardHeader
            title={t('Visits and days that were moved')}
            description={t('The visits that were done in this time. A day counts as moved once somebody had been booked for it, with the reason operations gave.')}
          />
          {visits === 0 ? (
            <EmptyState title={t('No visit was done in this time')} />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 border-b border-slate-100 px-5 py-4 lg:grid-cols-4">
                <Stat label={t('Installations done')} value={d.visits.installs} hint={t('{n} on the day first booked', { n: d.visits.installs - d.visits.movedOnce - d.visits.movedMore })} />
                <Stat label={t('Their day was moved')} value={d.visits.movedOnce + d.visits.movedMore} hint={t('{n} more than once', { n: d.visits.movedMore })} tone={d.visits.movedMore > 0 ? 'warn' : undefined} />
                <Stat label={t('Came back to finish')} value={d.visits.returns} tone={d.visits.returns > 0 ? 'warn' : undefined} />
                <Stat label={t('Visits for after-sales')} value={d.visits.services} />
              </div>
              <div className="grid lg:grid-cols-2 lg:divide-x lg:divide-slate-100">
                <div className="px-5 py-4">
                  <h3 className="text-[13px] font-semibold text-slate-900">{t('Why days were moved')}</h3>
                  {d.visits.reasons.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-500">{t('No day was moved.')}</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {d.visits.reasons.map((r) => (
                        <li key={r.reason ?? 'none'} className="grid grid-cols-[minmax(0,1fr)_6rem_2rem] items-center gap-3 text-sm">
                          <span className="text-slate-700">{r.reason ? t(MOVE_REASON_LABEL[r.reason]) : t('No reason given')}</span>
                          <Bar value={r.moves} max={mostMoves} />
                          <span className="text-right font-medium text-slate-900 tabular-nums">{r.moves}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="border-t border-slate-100 lg:border-t-0">
                  <Table head={[t('Electrician'), t('Installations'), t('Came back to finish'), t('Visits for after-sales')]} dense>
                    {d.visits.electricians.map((e) => (
                      <tr key={e.installerId}>
                        <Td className="font-medium text-slate-900">{e.name}</Td>
                        <Td className="text-slate-600 tabular-nums">{e.installs}</Td>
                        <Td className={cx('tabular-nums', e.returns > 0 ? 'font-medium text-amber-700' : 'text-slate-400')}>{e.returns}</Td>
                        <Td className={cx('tabular-nums', e.services > 0 ? 'text-slate-900' : 'text-slate-400')}>{e.services}</Td>
                      </tr>
                    ))}
                  </Table>
                </div>
              </div>
            </>
          )}
        </Card>

        <Card id="balances">
          <CardHeader
            title={t('Balances customers still owe')}
            description={t('The jobs that are installed and not paid, as they stand today. A balance is due on the day the customer was given, and goes to the salesperson to collect from then.')}
            actions={<Owed count={d.balances.rows.length} cents={d.balances.totalCents} unknown={d.balances.unknownAmounts} />}
          />
          {d.balances.rows.length === 0 ? (
            <EmptyState title={t('No balance is open')} />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 border-b border-slate-100 px-5 py-4 lg:grid-cols-4">
                {AGE_BANDS.map((band) => (
                  <Stat key={band} label={t(AGE_BAND_LABEL[band])} value={formatCents(d.balances.bands[band].cents)} hint={orders(d.balances.bands[band].count)} tone={d.balances.bands[band].count > 0 ? BAND_TONE[band] : undefined} />
                ))}
              </div>
              <Table head={[t('Customer'), t('Balance'), t('Installed|day'), t('Due'), t('Over|days'), t('With|whom')]}>
                {d.balances.rows.map((r) => (
                  <tr key={r.orderId}>
                    <RecordCell href={balanceHref(r.orderId)} name={r.customerName} code={r.orderNo} />
                    <Td className="font-medium text-slate-900 tabular-nums">{r.amountCents === null ? none : formatCents(r.amountCents)}</Td>
                    <Td className="text-slate-600">{fmtDate(r.jobDoneAt)}</Td>
                    <Td className="text-slate-600">{formatDateOnly(r.dueOn)}</Td>
                    <Td className={cx('tabular-nums', r.band === 'NOT_DUE' ? 'text-slate-400' : r.band === 'UP_TO_7' ? 'font-medium text-amber-700' : 'font-medium text-red-700')}>
                      {r.band === 'NOT_DUE' ? t('not due') : r.daysOver === 0 ? t('due today') : r.daysOver === 1 ? t('1 day') : t('{n} days', { n: r.daysOver })}
                    </Td>
                    <Td className="whitespace-normal text-slate-600">
                      {r.paidSaidAt ? (
                        <Badge tone="blue">{t('Sales says it is paid: check the account')}</Badge>
                      ) : r.withSalesAt ? (
                        t('Sales: {name}', { name: r.salesperson ?? t('unassigned') })
                      ) : (
                        t('The customer')
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            </>
          )}
        </Card>

        <Card id="rebates">
          <CardHeader
            title={t('Rebates still to come')}
            description={t('The jobs that are installed and whose rebate has not arrived, as they stand today, the closed ones too. A rebate is late once the days on the rules page have passed since it was applied for.')}
            actions={
              <Owed count={d.rebates.rows.length} cents={d.rebates.totalCents} unknown={d.rebates.unknownAmounts}>
                {d.rebates.overdue > 0 && <span className="font-medium text-red-700">{t('{n} late', { n: d.rebates.overdue })}</span>}
                {d.rebates.notApplied > 0 && <span className="text-amber-700">{t('{n} not applied for', { n: d.rebates.notApplied })}</span>}
              </Owed>
            }
          />
          {d.rebates.rows.length === 0 ? (
            <EmptyState title={t('No rebate is open')} />
          ) : (
            <Table head={[t('Customer'), t('Rebate'), t('Installed|day'), t('Applied for|day'), t('Expected by'), t('Over|days')]}>
              {d.rebates.rows.map((r) => (
                <tr key={r.orderId}>
                  <RecordCell href={rebateHref(r.orderId)} name={r.customerName} code={r.orderNo}>
                    {r.closed && <div className="text-xs text-slate-500">{t('Job closed')}</div>}
                  </RecordCell>
                  <Td className="font-medium text-slate-900 tabular-nums">{r.amountCents === null ? none : formatCents(r.amountCents)}</Td>
                  <Td className="text-slate-600">{fmtDate(r.jobDoneAt)}</Td>
                  <Td className="whitespace-normal text-slate-600">
                    {r.appliedAt ? (
                      <>
                        {fmtDate(r.appliedAt)}
                        {r.method && <span className="ml-1.5 text-xs text-slate-500">{t(REBATE_METHOD_LABEL[r.method])}</span>}
                      </>
                    ) : (
                      <Badge tone="amber">{t('Not applied for yet')}</Badge>
                    )}
                  </Td>
                  <Td className="text-slate-600">{r.dueOn ? formatDateOnly(r.dueOn) : none}</Td>
                  <Td className={cx('tabular-nums', r.daysOver > 0 ? 'font-medium text-red-700' : 'text-slate-400')}>{r.daysOver === 0 ? (r.appliedAt ? t('not due') : none) : r.daysOver === 1 ? t('1 day') : t('{n} days', { n: r.daysOver })}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}

const orders = (n: number) => (n === 1 ? t('1 order') : t('{n} orders', { n }));

/** What a card adds up to: how many, and how much of it the CRM knows. */
function Owed({ count, cents, unknown, children }: { count: number; cents: number; unknown: number; children?: ReactNode }) {
  if (count === 0) return null;
  return (
    <div className="text-right text-sm text-slate-600">
      <p>
        <span className="text-lg font-semibold text-slate-900 tabular-nums">{formatCents(cents)}</span>
        <span className="ml-2">{orders(count)}</span>
      </p>
      <p className="flex flex-wrap justify-end gap-x-2 text-xs text-slate-500">
        {children}
        {unknown > 0 && <span>{unknown === 1 ? t('1 of them without an amount') : t('{n} of them without an amount', { n: unknown })}</span>}
      </p>
    </div>
  );
}
