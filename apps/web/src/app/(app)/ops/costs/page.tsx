import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JOB_COST_KINDS, JOB_COST_KIND_SHORT, JOB_COST_LISTS, JOB_COST_PAGE, can, formatCents, getConfig, listJobCosts, localDateString, parseDateOnly, seesOperations, type JobCostList, type JobCostRow } from '@bluven/core';
import { retell, t } from '#i18n';
import { Badge, Card, CardHeader, EmptyState, Input, PageHeader, StageBadge, Stat, Table, Tabs, Td, buttonClass } from '@/components/ui';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { EnterCost } from '../orders/[id]/cost';

export const generateMetadata = pageTitle('Costs');

const LIST_KEY: Record<JobCostList, string> = { OPEN: 'open', CLOSED: 'closed', CANCELLED: 'cancelled' };
const LIST_LABEL: Record<JobCostList, string> = { OPEN: 'Under way', CLOSED: 'Closed|jobs', CANCELLED: 'Cancelled' };
const LIST_HINT: Record<JobCostList, string> = {
  OPEN: 'The jobs operations has accepted and whose final payment has not arrived yet.',
  CLOSED: 'The jobs whose final payment arrived in the period. The prices of their goods are fixed.',
  CANCELLED: 'The orders cancelled after operations had accepted them: what went to the site or was written off, and what was spent on them.',
};

const sum = (rows: readonly JobCostRow[], of: (row: JobCostRow) => number) => rows.reduce((total, row) => total + of(row), 0);

/** What every job costs, in one place. For operations and the managers. */
export default async function CostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!seesOperations(user)) notFound();
  const sp = await searchParams;
  const list = JOB_COST_LISTS.find((l) => LIST_KEY[l] === one(sp.tab)) ?? 'OPEN';
  const tz = getConfig().timeZone;
  const now = new Date();
  const today = localDateString(now, tz);
  const daysAgo = (n: number) => localDateString(new Date(now.getTime() - n * 86_400_000), tz);
  const asked = { from: parseDateOnly(one(sp.from) ?? '') ? one(sp.from)! : daysAgo(89), to: parseDateOnly(one(sp.to) ?? '') ? one(sp.to)! : today };
  const period = asked.from <= asked.to ? asked : { from: asked.to, to: asked.from };
  const { rows, more } = await listJobCosts(ctx, { list, ...(list === 'CLOSED' ? period : {}) });
  const enters = can(user, 'ops.handoffs');
  const orderLink = (id: string) => (enters ? `/ops/orders/${id}?tab=goods#cost` : `/orders/${id}?tab=operations#cost`);
  const incomplete = rows.filter((r) => r.warnings.length > 0).length;
  const amount = (cents: number) => (cents === 0 ? <span className="text-slate-300">—</span> : formatCents(cents));

  return (
    <>
      <PageHeader
        title={t('Costs')}
        description={t('What each job costs us, without GST: its goods at their purchase price, the freight that brought them in, and what is entered by hand for the delivery, the installation and anything else. Only operations and the managers see this.')}
      />
      <Tabs current={LIST_KEY[list]} tabs={JOB_COST_LISTS.map((l) => ({ key: LIST_KEY[l], label: t(LIST_LABEL[l]), href: l === 'OPEN' ? '/ops/costs' : `/ops/costs?tab=${LIST_KEY[l]}` }))} />

      {list === 'CLOSED' && (
        <Form action="/ops/costs" className="mb-4 flex flex-wrap items-end gap-2">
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
              <Link key={n} href={withParams('/ops/costs', { tab: 'closed', from: daysAgo(n - 1), to: today })} className="text-slate-500 hover:text-slate-800">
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
          <EmptyState title={t('No job here')}>{list === 'OPEN' ? t('A job appears here as soon as operations accepts the order.') : list === 'CLOSED' ? t('No job was closed in this period.') : undefined}</EmptyState>
        ) : (
          <Table head={[t('Order'), t('Customer'), t('Goods'), t('Freight in'), ...JOB_COST_KINDS.map((kind) => t(JOB_COST_KIND_SHORT[kind])), t('Total'), ...(enters ? [''] : [])]}>
            {rows.map((r) => (
              <tr key={r.orderId}>
                <Td>
                  <Link href={orderLink(r.orderId)} className="font-medium text-brand-700 hover:underline">
                    {r.orderNo}
                  </Link>
                  <div className="mt-1">
                    <StageBadge stage={r.stage} sideState={r.sideState} />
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
                    {kind === 'INSTALLATION' && r.manualCents[kind] === 0 && r.jobDoneAt && list !== 'CANCELLED' ? <span className="text-amber-700">{t('Not entered')}</span> : amount(r.manualCents[kind])}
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
