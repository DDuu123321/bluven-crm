import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ORDER_STAGES, STAGE_LABEL, can, formatCents, getConfig, getDashboard, isManager, isWithOperations, localDateString, parseDateOnly, type OrderStage } from '@bluven/core';
import { pageLanguage, t } from '#i18n';
import { Card, CardBody, CardHeader, EmptyState, Input, PageHeader, Stat, Table, Td, buttonClass, cx } from '@/components/ui';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Dashboard');

function Bar({ value, max, tone = 'bg-brand-500' }: { value: number; max: number; tone?: string }) {
  const width = max > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / max) * 100)) : 0;
  return (
    <span className="block h-2 w-full overflow-hidden rounded bg-slate-100" aria-hidden>
      <span className={cx('block h-full rounded', tone)} style={{ width: `${width}%` }} />
    </span>
  );
}

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

/** Shorter headings for the per-person table, which has one column per stage. */
const STAGE_COLUMN: Partial<Record<OrderStage, string>> = { FOLLOW_UP: 'Follow-up', PROPOSAL_SENT: 'Proposal', DEPOSIT_PAID: 'Deposit', PUSHED: 'Pushed', RETURNED: 'Returned' };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  // Managers see the whole team. A salesperson sees the same figures for their own orders only.
  if (!can(user, 'orders.work')) notFound();
  const manager = isManager(user);
  const sp = await searchParams;
  const tz = getConfig().timeZone;
  const now = new Date();
  const today = localDateString(now, tz);
  const daysAgo = (n: number) => localDateString(new Date(now.getTime() - n * 86_400_000), tz);
  const from = parseDateOnly(one(sp.from) ?? '') ? one(sp.from)! : daysAgo(29);
  const to = parseDateOnly(one(sp.to) ?? '') ? one(sp.to)! : today;
  const d = await getDashboard(ctx, from <= to ? { from, to } : { from: to, to: from });
  const maxSource = Math.max(1, ...d.bySource.map((s) => s.leads));
  const maxWeek = Math.max(1, ...d.weekly.map((w) => Math.max(w.leads, w.deposits)));
  const maxMonth = Math.max(1, ...d.monthly.map((m) => Math.max(m.leads, m.deposits)));
  const days = (n: number | null) => (n === null ? null : Number.isInteger(n) || n >= 10 ? String(Math.round(n)) : n.toFixed(1));
  const monthName = (month: string) => new Intl.DateTimeFormat(pageLanguage() === 'zh' ? 'zh-CN' : 'en-AU', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  const maxLost = Math.max(1, ...d.lostReasons.map((l) => l.count));
  const activeStages = ORDER_STAGES.filter((s) => !isWithOperations(s));

  return (
    <>
      <PageHeader
        title={manager ? t('Dashboard') : t('My numbers')}
        description={manager ? t('How leads are coming in, how they are converting, and where things are waiting.') : t('Your own leads and orders: how they are converting, and what is waiting on you.')}
        actions={
          <Form action="/dashboard" className="flex flex-wrap items-end gap-2">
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
              {[7, 30, 90, 365].map((n) => (
                <Link key={n} href={withParams('/dashboard', { from: daysAgo(n - 1), to: today })} className="text-slate-500 hover:text-slate-800">
                  {n === 365 ? t('12 months') : t('{n} days', { n })}
                </Link>
              ))}
            </span>
            {/* A plain link: the browser downloads the file. */}
            <a href={withParams('/api/reports/orders', { from: d.range.from, to: d.range.to })} className={buttonClass('secondary')} title={t('One row per order whose enquiry was received in the period, with its lead source and the date it reached each stage')}>
              {t('Export orders (CSV)')}
            </a>
          </Form>
        }
      />

      <div className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">{t('In the selected period')}</div>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('New leads')} value={d.totals.leads} />
        <Stat
          label={t('Deposits paid')}
          value={d.totals.deposits}
          hint={d.totals.avgDaysToDeposit === null ? t('{value} of new leads', { value: pct(d.totals.deposits, d.totals.leads) }) : t('{value} of new leads · {value2} days from enquiry to deposit on average', { value: pct(d.totals.deposits, d.totals.leads), value2: days(d.totals.avgDaysToDeposit) })}
        />
        <Stat label={t('Accepted by operations')} value={d.totals.accepted} />
        <Stat label={t('Jobs completed')} value={d.totals.completed} hint={t('Final payment in, job closed')} />
        <Stat label={t('Lost')} value={d.totals.lost} />
      </div>
      <div className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">{t('Right now')}</div>
      <div className={cx('mb-6 grid grid-cols-2 gap-3', manager ? 'lg:grid-cols-6' : 'lg:grid-cols-5')}>
        {manager && <Stat label={t('Unassigned leads')} value={d.totals.unassigned} href="/orders/unassigned" tone={d.totals.unassigned > 0 ? 'warn' : undefined} />}
        <Stat label={t('Deposit paid, to push')} value={d.totals.readyToPush} href="/orders?stage=DEPOSIT_PAID" hint={t('Complete the folder and push')} />
        <Stat label={t('Refused or returned by operations')} value={d.totals.returned} href="/orders?stage=RETURNED" tone={d.totals.returned > 0 ? 'bad' : undefined} />
        {/* Three tiers of one count: each includes the ones to its right, and each opens exactly the orders it counts. */}
        <Stat label={t('Idle {label}+ days', { label: d.idleDays[0] })} value={d.totals.idle[0]} href="/orders?idle=1" tone={d.totals.idle[0] > 0 ? 'warn' : undefined} hint={t('The salesperson is reminded')} />
        <Stat label={t('Idle {label}+ days', { label: d.idleDays[1] })} value={d.totals.idle[1]} href="/orders?idle=2" tone={d.totals.idle[1] > 0 ? 'bad' : undefined} hint={t('The managers are told')} />
        <Stat label={t('Idle {label}+ days', { label: d.idleDays[2] })} value={d.totals.idle[2]} href="/orders?idle=3" tone={d.totals.idle[2] > 0 ? 'bad' : undefined} hint={t('Those without a deposit go back to the pool')} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card className="xl:col-span-2">
          <CardHeader
            title={t('Leads by intake channel')}
            description={t('Of the leads received in the period, by the way they got into the CRM: how far they have got so far, and how many days the ones with a deposit took from enquiry to deposit.')}
          />
          {d.bySource.length === 0 ? (
            <EmptyState title={t('No leads in this period')} />
          ) : (
            <Table head={[t('Came in through'), t('Leads'), '', t('Job opened'), t('Proposal sent'), t('Deposit paid'), t('Lost'), t('Days to deposit')]}>
              {d.bySource.map((s) => (
                <tr key={s.sourceId}>
                  <Td className="font-medium text-slate-900">{t(s.name)}</Td>
                  <Td className="tabular-nums text-slate-900">{s.leads}</Td>
                  <Td className="w-32">
                    <Bar value={s.leads} max={maxSource} />
                  </Td>
                  <Td className="tabular-nums text-slate-600">
                    {s.opened} <span className="text-xs text-slate-400">{pct(s.opened, s.leads)}</span>
                  </Td>
                  <Td className="tabular-nums text-slate-600">
                    {s.proposals} <span className="text-xs text-slate-400">{pct(s.proposals, s.leads)}</span>
                  </Td>
                  <Td className="tabular-nums font-medium text-emerald-700">
                    {s.deposits} <span className="text-xs font-normal text-slate-400">{pct(s.deposits, s.leads)}</span>
                  </Td>
                  <Td className="tabular-nums text-slate-600">{s.lost}</Td>
                  <Td className="tabular-nums text-slate-600" title={t('Average days from the enquiry to the deposit, for the leads of this period that have paid one')}>
                    {days(s.avgDaysToDeposit) ?? <span className="text-slate-300">—</span>}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader
            title={t('By lead source')}
            description={t('Where customers came from, as the salesperson recorded it when opening the job. Partners are paid by this. Each column counts by its own date: jobs opened, deposits paid and jobs completed in the period.')}
          />
          {d.byOrigin.length === 0 ? (
            <EmptyState title={t('Nothing in this period')} />
          ) : (
            <Table head={[t('Lead source'), t('Jobs opened'), t('Deposits paid'), t('Value of those sales'), t('Jobs completed')]}>
              {d.byOrigin.map((o) => (
                <tr key={o.originId ?? 'none'}>
                  <Td className={cx('font-medium', o.originId ? 'text-slate-900' : 'text-slate-500')}>
                    <Link href={withParams('/orders', { view: 'all', origin: o.originId ?? 'none' })} className="hover:text-brand-700">
                      {t(o.label)}
                    </Link>
                  </Td>
                  <Td className="tabular-nums text-slate-600">{o.opened}</Td>
                  <Td className="font-medium tabular-nums text-emerald-700">{o.deposits}</Td>
                  <Td className="tabular-nums text-slate-600" title={t('The totals of the proposals those customers accepted')}>
                    {o.depositValueCents > 0 ? formatCents(o.depositValueCents) : <span className="text-slate-300">—</span>}
                  </Td>
                  <Td className="tabular-nums text-slate-600">{o.completed}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title={t('Last eight weeks')} description={t('Leads received and deposits paid per week (weeks start on Monday).')} />
          <CardBody>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-slate-500">
                  <th scope="col" className="pb-2 font-medium">
                    {t('Week of')}
                  </th>
                  <th scope="col" className="pb-2 font-medium">
                    {t('Leads')}
                  </th>
                  <th scope="col" className="pb-2 font-medium">
                    {t('Deposits')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.weekly.map((w) => (
                  <tr key={w.weekStart}>
                    <td className="py-1 pr-3 whitespace-nowrap text-slate-600">{w.weekStart}</td>
                    <td className="w-1/2 py-1 pr-4">
                      <span className="flex items-center gap-2">
                        <span className="w-6 text-right tabular-nums text-slate-900">{w.leads}</span>
                        <Bar value={w.leads} max={maxWeek} />
                      </span>
                    </td>
                    <td className="w-1/3 py-1">
                      <span className="flex items-center gap-2">
                        <span className="w-6 text-right tabular-nums text-slate-900">{w.deposits}</span>
                        <Bar value={w.deposits} max={maxWeek} tone="bg-emerald-500" />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('Why orders were lost')} description={t('Orders marked as lost in the period.')} />
          {d.lostReasons.length === 0 ? (
            <EmptyState title={t('Nothing was lost in this period')} />
          ) : (
            <CardBody>
              <ul className="space-y-2">
                {d.lostReasons.map((l) => (
                  <li key={l.label} className="grid grid-cols-[minmax(0,1fr)_2rem_40%] items-center gap-3 text-sm">
                    <span className="truncate text-slate-700">{t(l.label)}</span>
                    <span className="text-right tabular-nums text-slate-900">{l.count}</span>
                    <Bar value={l.count} max={maxLost} tone="bg-red-400" />
                  </li>
                ))}
              </ul>
            </CardBody>
          )}
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title={t('Last twelve months')} description={t('Per calendar month: enquiries received, deposits paid, orders accepted by operations, jobs completed and orders lost. Not affected by the period chosen above.')} />
          <Table head={[t('Month'), t('Leads'), '', t('Deposits'), '', t('Deposits of leads'), t('Accepted'), t('Completed'), t('Lost')]}>
            {d.monthly.map((m) => (
              <tr key={m.month}>
                <Td className="whitespace-nowrap text-slate-600">{monthName(m.month)}</Td>
                <Td className="w-12 tabular-nums text-slate-900">{m.leads}</Td>
                <Td className="w-1/6">
                  <Bar value={m.leads} max={maxMonth} />
                </Td>
                <Td className="w-12 tabular-nums text-slate-900">{m.deposits}</Td>
                <Td className="w-1/6">
                  <Bar value={m.deposits} max={maxMonth} tone="bg-emerald-500" />
                </Td>
                <Td className="tabular-nums text-slate-600">{pct(m.deposits, m.leads)}</Td>
                <Td className="tabular-nums text-slate-600">{m.accepted}</Td>
                <Td className="tabular-nums text-slate-600">{m.completed}</Td>
                <Td className="tabular-nums text-slate-600">{m.lost}</Td>
              </tr>
            ))}
          </Table>
          <CardBody className="border-t border-slate-100 py-2 text-xs text-slate-500">
            {t('“Deposits of leads” compares the deposits paid in a month with the enquiries received in the same month. A deposit usually belongs to an enquiry from an earlier month, so read it as a trend, not as a conversion rate.')}
          </CardBody>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title={manager ? t('By salesperson') : t('Your pipeline')} description={t('Orders with sales by stage, deposits paid in the period, and how quickly new assignments got a first call or message.')} />
          {d.bySalesperson.length === 0 ? (
            <EmptyState title={t('No salespeople yet')} />
          ) : (
            <Table className="[&_td]:px-3 [&_th]:px-3" head={[t('Salesperson'), t('Open|orders'), ...activeStages.map((s) => t(STAGE_COLUMN[s] ?? STAGE_LABEL[s])), t('Deposits in period'), t('First response'), t('Idle')]}>
              {d.bySalesperson.map((p) => (
                <tr key={p.userId}>
                  <Td>
                    <Link href={manager ? `/orders?owner=${p.userId}` : '/orders'} className="font-medium text-slate-900 hover:text-brand-700">
                      {p.name}
                    </Link>
                  </Td>
                  <Td className="font-medium tabular-nums text-slate-900">{p.open}</Td>
                  {activeStages.map((s) => (
                    <Td key={s} className="tabular-nums text-slate-600">
                      {p.stages[s] ?? <span className="text-slate-300">0</span>}
                    </Td>
                  ))}
                  <Td className="font-medium tabular-nums text-emerald-700">{p.depositsInRange}</Td>
                  <Td className="tabular-nums text-slate-600">
                    {p.avgFirstResponseHours === null ? <span className="text-slate-300">—</span> : p.avgFirstResponseHours < 1 ? t('{n} min', { n: Math.round(p.avgFirstResponseHours * 60) }) : t('{n} h', { n: p.avgFirstResponseHours.toFixed(1) })}
                  </Td>
                  <Td className={cx('tabular-nums', p.idle > 0 ? 'font-medium text-amber-700' : 'text-slate-300')} title={p.idleLong > 0 ? t('Idle {label} days or more; {idleLong} of them {label2} days or more', { label: d.idleDays[0], idleLong: p.idleLong, label2: d.idleDays[1] }) : t('Idle {label} days or more', { label: d.idleDays[0] })}>
                    {p.idle}
                    {p.idleLong > 0 && <span className="ml-1 text-xs font-normal text-red-600">{t('({idleLong} long)', { idleLong: p.idleLong })}</span>}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

      </div>
    </>
  );
}
