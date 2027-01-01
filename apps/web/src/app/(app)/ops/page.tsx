import { notFound } from 'next/navigation';
import { ARRANGING_STATUSES, can, formatAddress, fullName, jobNewsCounts, listHandoffs, listOpsJobs, opsJobCounts, orderNews, orderStatuses, type CustomerNews, type OpsJobRow } from '@bluven/core';
import { retell, t } from '#i18n';
import { NewsBadge } from '@/components/customer-news';
import { PlaceCell, RecordCell } from '@/components/record-cells';
import { StatusCell } from '@/components/status';
import { StatusStrip } from '@/components/workbench';
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, Tabs, Td, cx } from '@/components/ui';
import { fmtDate, fmtDateTime, relativeTime } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Operations');

const TABS = ['incoming', 'jobs', 'installed', 'returned', 'closed'] as const;
type Tab = (typeof TABS)[number];

/** Where the rebate of a finished job stands. On a closed job, one that was never applied for stands out. */
function rebateBadge(j: OpsJobRow, closed = false) {
  if (!j.rebateApplies) return <span className="text-xs text-slate-500">{t('No rebate')}</span>;
  if (j.rebateReceived) return <Badge tone="green">{t('Received')}</Badge>;
  if (j.rebateApplied) return <Badge tone="blue">{t('Applied for')}</Badge>;
  if (closed) return <Badge tone="amber">{t('Not applied for')}</Badge>;
  return j.rebateOverdue ? <Badge tone="amber">{t('Apply now')}</Badge> : <Badge>{t('Not yet')}</Badge>;
}

/** How a row about a job starts in each of its lists: whose it is, as the way to it, where it is, and who sold it. */
function JobCells({ job, news }: { job: OpsJobRow; news: CustomerNews | undefined }) {
  return (
    <>
      <RecordCell href={`/ops/orders/${job.orderId}`} name={job.customerName} code={job.orderNo}>
        <NewsBadge news={news} />
      </RecordCell>
      <PlaceCell address={job.address} />
      <Td className="text-slate-600">{job.salesperson}</Td>
    </>
  );
}

export default async function OpsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const sp = await searchParams;
  const requested = one(sp.tab) as Tab | undefined;
  const tab: Tab = requested && TABS.includes(requested) ? requested : 'incoming';
  const [incoming, returned, counts, heardFrom] = await Promise.all([listHandoffs(ctx, 'PENDING'), listHandoffs(ctx, 'RETURNED'), opsJobCounts(ctx.db), jobNewsCounts(ctx)]);
  const jobs = tab === 'jobs' ? await listOpsJobs(ctx, 'IN_PROGRESS') : tab === 'installed' ? await listOpsJobs(ctx, 'INSTALLED') : tab === 'closed' ? await listOpsJobs(ctx, 'COMPLETED') : [];
  const handoffs = tab === 'incoming' ? incoming : tab === 'returned' ? returned : [];
  const now = new Date();
  // Whose customer was heard from since this person last looked: marked on the row, and counted on the tab of each list.
  const news = await orderNews(ctx, [...incoming.map((p) => p.order.id), ...returned.map((p) => p.order.id), ...jobs.map((j) => j.orderId)]);
  const heardFromIn = (pushes: { order: { id: string } }[]) => pushes.filter((p) => news.has(p.order.id)).length;
  // Where each open job stands, in the words the salesperson and the workbench use for it. An order that waits to be
  // accepted says by when, and in red once that day has passed.
  const statuses = await orderStatuses(ctx.db, tab === 'incoming' ? incoming.map((p) => p.order.id) : [], now);
  // The jobs being arranged stand at one of six points, each of them always there to choose.
  const points = ARRANGING_STATUSES.map((key) => {
    const at = tab === 'jobs' ? jobs.filter((j) => j.status.key === key) : [];
    return { key, count: at.length, late: at.filter((j) => j.status.late).length };
  });
  const point = points.find((c) => c.key === one(sp.status))?.key ?? null;
  const shown = point ? jobs.filter((j) => j.status.key === point) : jobs;
  const freshTitle = t('Orders with news from the customer');

  return (
    <>
      <PageHeader
        title={t('Operations')}
        description={t('Orders arrive here when sales pushes them. Accepting one confirms that the deposit is in the account, welcomes the customer and makes the job yours until the final payment has arrived.')}
      />
      <Tabs
        current={tab}
        tabs={[
          { key: 'incoming', label: t('To accept'), href: '/ops', count: incoming.length, fresh: heardFromIn(incoming), freshTitle },
          { key: 'jobs', label: t('Being arranged'), href: '/ops?tab=jobs', count: counts.inProgress, fresh: heardFrom.inProgress, freshTitle },
          { key: 'installed', label: t('Installed, balance due'), href: '/ops?tab=installed', count: counts.installed, fresh: heardFrom.installed, freshTitle },
          { key: 'returned', label: t('Back with sales'), href: '/ops?tab=returned', count: returned.length, fresh: heardFromIn(returned), freshTitle },
          { key: 'closed', label: t('Closed'), href: '/ops?tab=closed', fresh: heardFrom.closed, freshTitle },
        ]}
      />

      {(tab === 'incoming' || tab === 'returned') && (
        <Card>
          {handoffs.length === 0 ? (
            <EmptyState title={tab === 'incoming' ? t('Nothing is waiting') : t('Nothing is with sales')}>{tab === 'incoming' && t('You are notified as soon as sales pushes an order.')}</EmptyState>
          ) : (
            <Table head={[t('Order'), t('Address'), t('Salesperson'), tab === 'incoming' ? t('Pushed|date') : t('Sent back'), ...(tab === 'incoming' ? [''] : [])]}>
              {handoffs.map((p) => (
                <tr key={p.id}>
                  <RecordCell href={`/ops/orders/${p.order.id}`} name={fullName(p.order.customer)} code={p.order.orderNo}>
                    {p.version > 1 && (
                      <div className="mt-1">
                        <Badge tone="blue">{t('Submission {version}', { version: p.version })}</Badge>
                      </div>
                    )}
                    <NewsBadge news={news.get(p.order.id)} />
                  </RecordCell>
                  <PlaceCell address={formatAddress(p.order.property)} />
                  <Td className="text-slate-600">{p.order.owner?.name ?? p.pushedBy?.name}</Td>
                  <Td className="text-slate-600">
                    <span title={fmtDateTime(tab === 'incoming' ? p.pushedAt : p.decidedAt)}>{relativeTime((tab === 'incoming' ? p.pushedAt : p.decidedAt) ?? p.pushedAt, now)}</span>
                    {tab === 'returned' && p.decidedBy && <div className="text-xs text-slate-500">{t('by {name}', { name: p.decidedBy.name })}</div>}
                    {tab === 'incoming' && statuses.get(p.order.id) && (
                      <div className={cx('text-xs', statuses.get(p.order.id)!.late ? 'font-medium text-red-700' : 'text-slate-500')}>{retell(statuses.get(p.order.id)!.detail)}</div>
                    )}
                  </Td>
                  {/* What is to be done with an order that arrives is to review it; the others are read by their name. */}
                  {tab === 'incoming' && (
                    <Td className="text-right">
                      <LinkButton href={`/ops/orders/${p.order.id}`} size="sm" variant="primary">
                        {t('Review')}
                      </LinkButton>
                    </Td>
                  )}
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'jobs' && jobs.length > 0 && <StatusStrip counts={points} total={jobs.length} current={point} hrefFor={(key) => (key ? `/ops?tab=jobs&status=${key}` : '/ops?tab=jobs')} />}
      {tab === 'jobs' && (
        <Card>
          {jobs.length === 0 ? (
            <EmptyState title={t('No jobs are being arranged')}>{t('Accepted orders stay here until the installation is done.')}</EmptyState>
          ) : shown.length === 0 ? (
            <EmptyState title={t('No job is at this point')} />
          ) : (
            <Table head={[t('Order'), t('Address'), t('Salesperson'), t('Status'), t('Still open')]}>
              {shown.map((j) => (
                <tr key={j.orderId}>
                  <JobCells job={j} news={news.get(j.orderId)} />
                  <Td>
                    <StatusCell status={j.status} />
                  </Td>
                  <Td className="max-w-72 text-slate-600">
                    {j.openItems.length === 0 ? (
                      <Badge tone="green">{t('All settled')}</Badge>
                    ) : (
                      <>
                        <span className="tabular-nums text-slate-900">
                          {t('{itemsDone} of {itemsTotal} settled', { itemsDone: j.itemsDone, itemsTotal: j.itemsTotal })}
                        </span>
                        <div className="text-xs text-slate-500">{j.openItems.map((item) => t(item)).join(t(', '))}</div>
                      </>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'installed' && (
        <Card>
          {jobs.length === 0 ? (
            <EmptyState title={t('No job is waiting for its balance')}>{t('A job comes here when you mark it as done, and leaves when the final payment has arrived. The customer is asked for the balance by the thank-you e-mail; one that is not paid by its day goes to the salesperson.')}</EmptyState>
          ) : (
            <Table head={[t('Order'), t('Address'), t('Salesperson'), t('Installation done'), t('Status'), t('Rebate')]}>
              {jobs.map((j) => (
                <tr key={j.orderId}>
                  <JobCells job={j} news={news.get(j.orderId)} />
                  <Td className="text-slate-700">{fmtDate(j.jobDoneAt)}</Td>
                  <Td className="text-slate-700">
                    <StatusCell status={j.status} />
                    {!j.certificateOnFile && <div className="mt-0.5 text-xs text-slate-500">{t('Certificate not on file')}</div>}
                  </Td>
                  <Td>{rebateBadge(j)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'closed' && (
        <Card>
          {jobs.length === 0 ? (
            <EmptyState title={t('No closed jobs yet')} />
          ) : (
            <Table head={[t('Order'), t('Address'), t('Salesperson'), t('Installation done'), t('Closed'), t('Rebate')]}>
              {jobs.map((j) => (
                <tr key={j.orderId}>
                  <JobCells job={j} news={news.get(j.orderId)} />
                  <Td className="text-slate-700">{fmtDate(j.jobDoneAt)}</Td>
                  <Td className="text-slate-700">{fmtDate(j.completedAt)}</Td>
                  <Td>{rebateBadge(j, true)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
