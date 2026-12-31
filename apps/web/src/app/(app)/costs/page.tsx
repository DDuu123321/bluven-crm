import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JOB_COST_KINDS, JOB_COST_KIND_SHORT, JOB_COST_LISTS, JOB_COST_PAGE, can, financeHref, formatCents, getConfig, installationCostMissingCount, listJobCosts, localDateString, orderStatuses, parseDateOnly, seesCosts, type JobCostList, type JobCostRow } from '@bluven/core';
import { retell, t } from '#i18n';
import { StandingBadge } from '@/components/status';
import { Badge, Card, CardHeader, EmptyState, Input, PageHeader, Stat, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { EnterCost } from '../finance/job-cost';

export const generateMetadata = pageTitle('Costs');

const LIST_KEY: Record<JobCostList, string> = { OPEN: 'open', MISSING: 'missing', CLOSED: 'closed', CANCELLED: 'cancelled' };
const LIST_LABEL: Record<JobCostList, string> = { OPEN: 'Under way', MISSING: 'Installation cost missing', CLOSED: 'Closed|jobs', CANCELLED: 'Cancelled' };
const LIST_HINT: Record<JobCostList, string> = {
  OPEN: 'The jobs operations has accepted and whose final payment has not arrived yet.',
  MISSING: 'The jobs that are done and have no installation cost yet. Enter it from the electrician’s invoice, or 0 if there was none. The longest ago first.',
  CLOSED: 'The jobs whose final payment arrived in the period. The prices of their goods are fixed.',
  CANCELLED: 'The orders cancelled after operations had accepted them: what went to the site or was written off, and what was spent on them.',
};

const sum = (rows: readonly JobCostRow[], of: (row: JobCostRow) => number) => rows.reduce((total, row) => total + of(row), 0);

/** What every job costs, in one place. Finance enters the costs that are not goods; operations and the managers read them. */
export default async function CostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!seesCosts(user)) notFound();
  const sp = await searchParams;
  const list = JOB_COST_LISTS.find((l) => LIST_KEY[l] === one(sp.tab)) ?? 'OPEN';
  const tz = getConfig().timeZone;
  const now = new Date();
  const today = localDateString(now, tz);
  const daysAgo = (n: number) => localDateString(new Date(now.getTime() - n * 86_400_000), tz);
  const asked = { from: parseDateOnly(one(sp.from) ?? '') ? one(sp.from)! : daysAgo(89), to: parseDateOnly(one(sp.to) ?? '') ? one(sp.to)! : today };
  const period = asked.from <= asked.to ? asked : { from: asked.to, to: asked.from };
  const [{ rows, more }, missing] = await Promise.all([listJobCosts(ctx, { list, ...(list === 'CLOSED' ? period : {}) }), installationCostMissingCount(ctx.db)]);
  // How far each job is, in the words everybody reads for it.
  const statuses = await orderStatuses(ctx.db, rows.map((r) => r.orderId), now);
  const enters = can(user, 'finance.costs');
  const orderLink = (id: string) => (enters ? `${financeHref(id)}?tab=cost` : can(user, 'ops.handoffs') ? `/ops/orders/${id}?tab=goods#cost` : `/orders/${id}?tab=operations#cost`);
  const incomplete = rows.filter((r) => r.warnings.length > 0).length;
  const amount = (cents: number) => (cents === 0 ? <span className="text-slate-300">—</span> : formatCents(cents));

  return (
    <>
      <PageHeader
        title={t('Costs')}
        description={t('What each job costs us, without GST: its goods at their purchase price, the freight that brought them in, and what finance enters by hand for the delivery, the installation and anything else. Sales does not see this.')}
      />
      <Tabs current={LIST_KEY[list]} tabs={JOB_COST_LISTS.map((l) => ({ key: LIST_KEY[l], label: t(LIST_LABEL[l]), href: l === 'OPEN' ? '/costs' : `/costs?tab=${LIST_KEY[l]}`, count: l === 'MISSING' ? missing : undefined }))} />

      {list === 'CLOSED' && (
        <Form action="/costs" className="mb-4 flex flex-wrap items-end gap-2">
          <input type="hidden" name="tab" value="closed" />
          <div>
            <label htmlFor="from" className="mb-1 block text-xs font-medium text-slate-600">
              {t('From')}
            </label>
            <Input id="from" name="from" type="date" defaultValue={period.from} max={today} />
          </div>
          <div>
            <label htmlFor="to" className="mb-1 block text-xs font-medium text-slate-600">
              {t('To')}
            </label>
            <Input id="to" name="to" type="date" defaultValue={period.to} max={today} />
          </div>
          <button type="submit" className={buttonClass('secondary')}>
            {t('Apply')}
          </button>
          <span className="flex gap-2 pb-2 text-xs">
            {[30, 90, 365].map((n) => (
              <Link key={n} href={withParams('/costs', { tab: 'closed', from: daysAgo(n - 1), to: today })} className="text-slate-500 hover:text-slate-800">
                {n === 365 ? t('12 months') : t('{n} days', { n })}
              </Link>
            ))}
          </span>
        </Form>
      )}

      {rows.length > 0 && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-6">
          <Stat label={t('Total')} value={formatCents(sum(rows, (r) => r.totalCents))} hint={rows.length === 1 ? t('{n} job', { n: rows.length }) : t('{n} jobs', { n: rows.length })} />
          <Stat label={t('Goods')} value={formatCents(sum(rows, (r) => r.goodsCents))} />
          <Stat label={t('Freight in')} value={formatCents(sum(rows, (r) => r.freightCents))} />
          {JOB_COST_KINDS.map((kind) => (
            <Stat key={kind} label={t(JOB_COST_KIND_SHORT[kind])} value={formatCents(sum(rows, (r) => r.manualCents[kind]))} />
          ))}
        </div>
      )}

      <Card>
        <CardHeader
          title={t(LIST_LABEL[list])}
          description={t(LIST_HINT[list])}
          actions={incomplete > 0 ? <Badge tone="amber">{incomplete === 1 ? t('{n} job with figures missing', { n: incomplete }) : t('{n} jobs with figures missing', { n: incomplete })}</Badge> : undefined}
        />
        {rows.length === 0 ? (
          <EmptyState title={list === 'MISSING' ? t('Every finished job has its installation cost') : t('No job here')}>{list === 'OPEN' ? t('A job appears here as soon as operations accepts the order.') : list === 'CLOSED' ? t('No job was closed in this period.') : undefined}</EmptyState>
        ) : (
          <Table head={[t('Order'), t('Customer'), t('Goods'), t('Freight in'), ...JOB_COST_KINDS.map((kind) => t(JOB_COST_KIND_SHORT[kind])), t('Total'), ...(enters ? [''] : [])]}>
            {rows.map((r) => (
              <tr key={r.orderId}>
                <Td>
                  <Link href={orderLink(r.orderId)} className="font-medium text-brand-700 hover:underline">
                    {r.orderNo}
                  </Link>
                  <div className="mt-1">
                    <StandingBadge status={statuses.get(r.orderId)} stage={r.stage} sideState={r.sideState} />
                  </div>
                </Td>
                <Td className="max-w-60">
                  <div className="text-slate-900">{r.customerName}</div>
                  <div className="text-xs whitespace-normal text-slate-500">{r.address}</div>
                  <div className="text-xs text-slate-500">
                    {r.closedAt ? (list === 'CANCELLED' ? t('Cancelled {date}', { date: fmtDate(r.closedAt) }) : t('Closed {date}', { date: fmtDate(r.closedAt) })) : r.jobDoneAt ? t('Installed {date}', { date: fmtDate(r.jobDoneAt) }) : r.installDate ? t('Installation on {date}', { date: formatDateOnly(r.installDate) }) : ''}
                  </div>
                </Td>
                <Td className="tabular-nums text-slate-700">{amount(r.goodsCents)}</Td>
                <Td className="tabular-nums text-slate-700">{amount(r.freightCents)}</Td>
                {JOB_COST_KINDS.map((kind) => (
                  <Td key={kind} className="tabular-nums text-slate-700">
                    {kind === 'INSTALLATION' && !r.entered[kind] && r.jobDoneAt && list !== 'CANCELLED' ? (
                      <span className="text-amber-700">{t('Not entered')}</span>
                    ) : r.entered[kind] && r.manualCents[kind] === 0 ? (
                      // Entered as nothing: that is an answer, and reads differently from no entry.
                      formatCents(0)
                    ) : (
                      amount(r.manualCents[kind])
                    )}
                  </Td>
                ))}
                <Td className="max-w-60">
                  <div className="font-semibold tabular-nums text-slate-900">{formatCents(r.totalCents)}</div>
                  {r.warnings.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5 text-xs whitespace-normal text-amber-700">
                      {r.warnings.slice(0, 2).map((w) => (
                        <li key={w}>{retell(w)}</li>
                      ))}
                      {r.warnings.length > 2 && <li>{t('and {n} more', { n: r.warnings.length - 2 })}</li>}
                    </ul>
                  )}
                </Td>
                {enters && (
                  <Td className="text-right">
                    <EnterCost orderId={r.orderId} title={t('Enter a cost of {orderNo}', { orderNo: r.orderNo })} size="sm" />
                  </Td>
                )}
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {more && <p className="mt-3 text-sm text-slate-500">{list === 'CLOSED' ? t('Only the latest {n} are shown and added up. Choose a shorter period to see the others.', { n: JOB_COST_PAGE }) : t('Only the latest {n} are shown and added up.', { n: JOB_COST_PAGE })}</p>}
    </>
  );
}
