import { notFound } from 'next/navigation';
import { can, formatAddress, fullName, jobNewsCounts, listHandoffs, listOpsJobs, opsJobCounts, orderNews, type OpsJobRow } from '@bluven/core';
import { t } from '#i18n';
import { NewsBadge } from '@/components/customer-news';
import { SupplyBadge } from '@/components/operations';
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, Tabs, Td } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly, relativeTime } from '@/lib/fmt';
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
            <Table head={[t('Order'), t('Customer'), t('Address'), t('Salesperson'), tab === 'incoming' ? t('Pushed|date') : t('Sent back'), '']}>
              {handoffs.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/60">
                  <Td>
                    <span className="font-medium text-slate-900">{p.order.orderNo}</span>
                    {p.version > 1 && (
                      <div className="mt-0.5">
                        <Badge tone="blue">{t('Submission {version}', { version: p.version })}</Badge>
                      </div>
                    )}
                  </Td>
                  <Td className="text-slate-900">
                    {fullName(p.order.customer)}
                    <NewsBadge news={news.get(p.order.id)} />
                  </Td>
                  <Td className="max-w-64 text-slate-600">{formatAddress(p.order.property)}</Td>
                  <Td className="text-slate-600">{p.order.owner?.name ?? p.pushedBy?.name}</Td>
                  <Td className="text-slate-600">
                    <span title={fmtDateTime(tab === 'incoming' ? p.pushedAt : p.decidedAt)}>{relativeTime((tab === 'incoming' ? p.pushedAt : p.decidedAt) ?? p.pushedAt, now)}</span>
                    {tab === 'returned' && p.decidedBy && <div className="text-xs text-slate-500">{t('by {name}', { name: p.decidedBy.name })}</div>}
                  </Td>
                  <Td className="text-right">
                    <LinkButton href={`/ops/orders/${p.order.id}`} size="sm" variant={tab === 'incoming' ? 'primary' : 'secondary'}>
                      {tab === 'incoming' ? t('Review') : t('Open')}
                    </LinkButton>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'jobs' && (
        <Card>
          {jobs.length === 0 ? (
            <EmptyState title={t('No jobs are being arranged')}>{t('Accepted orders stay here until the installation is done.')}</EmptyState>
          ) : (
            <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Goods'), t('Installation'), t('Still open'), '']}>
              {jobs.map((j) => (
                <tr key={j.orderId} className="hover:bg-slate-50/60">
                  <Td className="font-medium text-slate-900">{j.orderNo}</Td>
                  <Td>
                    <div className="text-slate-900">{j.customerName}</div>
                    <div className="max-w-64 text-xs text-slate-500">{j.address}</div>
                    <NewsBadge news={news.get(j.orderId)} />
                  </Td>
                  <Td className="text-slate-600">{j.salesperson}</Td>
                  <Td>
                    <SupplyBadge state={j.supply} label={j.supplyLabel ?? undefined} />
                  </Td>
                  <Td className="text-slate-700">{j.installDate ? formatDateOnly(j.installDate) : <span className="text-slate-400">{t('Not booked')}</span>}</Td>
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
                  <Td className="text-right">
                    <LinkButton href={`/ops/orders/${j.orderId}`} size="sm">
                      {t('Open')}
                    </LinkButton>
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
            <EmptyState title={t('No job is waiting for its balance')}>{t('A job comes here when you mark it as done, and leaves when the final payment has arrived. The balance is asked for once the certificate of compliance is on file.')}</EmptyState>
          ) : (
            <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Job done'), t('Balance'), t('Rebate'), '']}>
              {jobs.map((j) => (
                <tr key={j.orderId} className="hover:bg-slate-50/60">
                  <Td className="font-medium text-slate-900">{j.orderNo}</Td>
                  <Td>
                    <div className="text-slate-900">{j.customerName}</div>
                    <div className="max-w-64 text-xs text-slate-500">{j.address}</div>
                    <NewsBadge news={news.get(j.orderId)} />
                  </Td>
                  <Td className="text-slate-600">{j.salesperson}</Td>
                  <Td className="text-slate-700">{fmtDate(j.jobDoneAt)}</Td>
                  <Td className="text-slate-700">
                    {j.balanceAskedAt ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {t('Due by {date}', { date: formatDateOnly(j.balanceDueOn) })}
                          {j.balanceOverdue && <Badge tone="red">{t('Overdue')}</Badge>}
                        </div>
                        <div className="text-xs text-slate-500">{t('Asked for {date}', { date: fmtDate(j.balanceAskedAt) })}</div>
                      </>
                    ) : j.certificateOnFile ? (
                      <Badge tone="amber">{t('Ask for it now')}</Badge>
                    ) : (
                      <Badge>{t('Certificate not on file')}</Badge>
                    )}
                  </Td>
                  <Td>{rebateBadge(j)}</Td>
                  <Td className="text-right">
                    <LinkButton href={`/ops/orders/${j.orderId}`} size="sm">
                      {t('Open')}
                    </LinkButton>
                  </Td>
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
            <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Job done'), t('Closed'), t('Rebate'), '']}>
              {jobs.map((j) => (
                <tr key={j.orderId} className="hover:bg-slate-50/60">
                  <Td className="font-medium text-slate-900">{j.orderNo}</Td>
                  <Td>
                    <div className="text-slate-900">{j.customerName}</div>
                    <div className="max-w-64 text-xs text-slate-500">{j.address}</div>
                    <NewsBadge news={news.get(j.orderId)} />
                  </Td>
                  <Td className="text-slate-600">{j.salesperson}</Td>
                  <Td className="text-slate-700">{fmtDate(j.jobDoneAt)}</Td>
                  <Td className="text-slate-700">{fmtDate(j.completedAt)}</Td>
                  <Td>{rebateBadge(j, true)}</Td>
                  <Td className="text-right">
                    <LinkButton href={`/ops/orders/${j.orderId}`} size="sm">
                      {t('Open')}
                    </LinkButton>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
