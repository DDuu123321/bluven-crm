import type { ReactNode } from 'react';
import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ORDER_STAGES, ORDER_VIEWS, STAGE_LABEL, addressLines, can, fullName, getSettings, idleTier, isManager, isWithOperations, listPipelineOrders, listSalespeople, orderNews, orderStatuses, pipelineStageCounts, type OrderListView, type OrderStage } from '@bluven/core';
import { t } from '#i18n';
import { NewsBadge } from '@/components/customer-news';
import { FilterSearch, FilterSelect } from '@/components/list-filters';
import { StageBadge, StatusCell, stageDot } from '@/components/status';
import { Badge, Card, EmptyState, LinkButton, PageHeader, Pagination, Table, Tabs, Td, buttonClass, cx } from '@/components/ui';
import { fmtDate, fmtDateTime, relativeTime, taskWords } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Orders');

const VIEW_LABEL: Record<OrderListView, string> = {
  active: 'With sales',
  on_hold: 'On hold',
  operations: 'With operations',
  completed: 'Completed',
  lost: 'Lost',
  cancelled: 'Cancelled',
  all: 'Everything',
};

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  // Finance and operations have lists of their own; this one is for the people who sell.
  if (!can(user, 'orders.work')) notFound();
  const sp = await searchParams;
  const manager = isManager(user);
  const view = (ORDER_VIEWS as readonly string[]).includes(one(sp.view) ?? '') ? (one(sp.view) as OrderListView) : 'active';
  const stage = (ORDER_STAGES as readonly string[]).includes(one(sp.stage) ?? '') ? (one(sp.stage) as OrderStage) : null;
  const owner = manager ? (one(sp.owner) ?? null) : null;
  const sourceId = one(sp.source) ?? null;
  const originId = one(sp.origin) ?? null;
  const q = one(sp.q) ?? '';
  // 1: past the day the salesperson is reminded. 2: past the day the managers are told. 3: past the day an order without a deposit goes back to the pool.
  const idle = (['1', '2', '3'].includes(one(sp.idle) ?? '') ? Number(one(sp.idle)) : null) as 1 | 2 | 3 | null;
  const idleOnly = idle !== null;
  const page = Number(one(sp.page) ?? '1') || 1;

  const [result, counts, salespeople, sources, origins, settings] = await Promise.all([
    listPipelineOrders(ctx, { view, stage, owner, sourceId, leadOriginId: originId, q, idle, page }),
    pipelineStageCounts(ctx, owner),
    manager ? listSalespeople(ctx.db) : Promise.resolve([]),
    ctx.db.leadSource.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    ctx.db.leadOrigin.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }], select: { id: true, label: true, isActive: true } }),
    getSettings(ctx.db),
  ]);
  const now = new Date();
  const ids = result.rows.map((o) => o.id);
  // Whose customer was heard from since this person last looked, and where each order stands.
  const [news, statuses] = await Promise.all([orderNews(ctx, ids), orderStatuses(ctx.db, ids, now)]);
  const base = {
    view: view === 'active' ? undefined : view,
    stage: stage ?? undefined,
    owner: owner ?? undefined,
    source: sourceId ?? undefined,
    origin: originId ?? undefined,
    q: q || undefined,
    idle: idle ? String(idle) : undefined,
  };
  const idleFrom = [settings.idle.remindOwnerDays, settings.idle.remindManagerDays, settings.idle.returnToPoolDays] as const;

  return (
    <>
      <PageHeader
        title={manager ? t('All orders') : t('My orders')}
        description={manager ? t('Every order that has a salesperson, from the lead to the closed job. New leads waiting for a salesperson are under Unassigned leads.') : t('Your leads and orders, from the lead to the closed job.')}
        actions={
          <LinkButton href="/orders/new" variant="primary">
            {t('New lead')}
          </LinkButton>
        }
      />

      {/* Which orders: one tab for each kind, so that the choice is in sight and not inside a list to open. */}
      <Tabs current={view} tabs={ORDER_VIEWS.map((v) => ({ key: v, label: t(VIEW_LABEL[v]), href: withParams('/orders', { ...base, view: v === 'active' ? undefined : v, stage: undefined, idle: undefined, page: undefined }) }))} />

      <Card>
        {/* One row of filters. A choice applies at once; the words are searched with Enter or the button. */}
        <Form action="/orders" className="flex flex-wrap items-center gap-2 px-4 py-3">
          <FilterSearch id="q" name="q" label={t('Search')} value={q} placeholder={t('Search in this list')} className="min-w-56 flex-1" />
          <button type="submit" className={buttonClass('secondary')}>
            {t('Search')}
          </button>
          {manager && (
            <FilterSelect id="owner" name="owner" label={t('Salesperson')} value={owner ?? ''}>
              <option value="">{t('Everyone')}</option>
              {salespeople.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.openOrders})
                </option>
              ))}
            </FilterSelect>
          )}
          <FilterSelect id="origin" name="origin" label={t('Lead source')} value={originId ?? ''}>
            <option value="">{t('Any')}</option>
            {origins.map((o) => (
              <option key={o.id} value={o.id}>
                {o.isActive ? t(o.label) : t('{label} (no longer offered)', { label: t(o.label) })}
              </option>
            ))}
            <option value="none">{t('Not recorded')}</option>
          </FilterSelect>
          <FilterSelect id="source" name="source" label={t('Came in through')} value={sourceId ?? ''}>
            <option value="">{t('Any channel')}</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {t(s.name)}
              </option>
            ))}
          </FilterSelect>
          {view !== 'active' && <input type="hidden" name="view" value={view} />}
          {stage && <input type="hidden" name="stage" value={stage} />}
          {idle && <input type="hidden" name="idle" value={idle} />}
          {(q || owner || sourceId || originId || stage || idleOnly) && (
            <Link href={withParams('/orders', { view: base.view })} className="px-1 text-xs text-slate-500 hover:text-slate-800">
              {t('Clear filters')}
            </Link>
          )}
        </Form>
        {view === 'active' && (
          <div className="flex flex-wrap gap-1.5 border-t border-slate-100 px-4 py-2.5">
            <Chip href={withParams('/orders', { ...base, stage: undefined, idle: undefined, page: undefined })} active={!stage && !idleOnly}>
              {t('All stages')}
            </Chip>
            {ORDER_STAGES.filter((s) => !isWithOperations(s)).map((s) => (
              <Chip key={s} href={withParams('/orders', { ...base, stage: s, idle: undefined, page: undefined })} active={stage === s} count={counts[s]} dot={stageDot(s)}>
                {t(STAGE_LABEL[s])}
              </Chip>
            ))}
            {/* Installed jobs whose balance is the salesperson's to collect: theirs to work on although operations has the order. */}
            {(counts.INSTALLED > 0 || stage === 'INSTALLED') && (
              <Chip href={withParams('/orders', { ...base, stage: 'INSTALLED', idle: undefined, page: undefined })} active={stage === 'INSTALLED'} count={counts.INSTALLED} warn>
                {t('Balance to collect')}
              </Chip>
            )}
            <Chip href={withParams('/orders', { ...base, stage: undefined, idle: '1', page: undefined })} active={idle === 1} warn>
              {t('Idle {label}+ days', { label: idleFrom[0] })}
            </Chip>
            {idle !== null && idle > 1 && (
              <Chip href={withParams('/orders', { ...base, stage: undefined, idle: String(idle), page: undefined })} active warn>
                {t('Idle {label}+ days', { label: idleFrom[idle - 1] })}
              </Chip>
            )}
          </div>
        )}
        <div className="border-t border-slate-200">
          {result.rows.length === 0 ? (
            <EmptyState title={q ? t('No orders match your search') : t('No orders here')}>
              {q ? t('Try fewer words, or search by phone number or order number.') : manager ? t('Assign leads from the Unassigned leads page to get started.') : t('Leads you take, and leads your manager gives you, appear here. Those nobody has yet are under Unassigned leads.')}
            </EmptyState>
          ) : (
            <>
              {/*
                Who, where the order stands and what comes next stand first; how to reach the customer and
                where they came from after that. A row is two lines, and the columns share the width of the
                page: what is too long for its column is cut short and is read in full by pointing at it.
              */}
              <Table
                dense
                widths={manager ? ['13%', '19%', '14%', '8%', '11%', '15%', '8%', '12%'] : ['14%', '21%', '15%', '8%', '14%', '16%', '12%']}
                head={[t('Order'), t('Status'), t('Next task'), t('Last activity'), t('Contact'), t('Address'), ...(manager ? [t('Salesperson')] : []), t('Lead source')]}
              >
                {result.rows.map((o) => {
                  const [street, locality] = addressLines(o.property);
                  const tier = idleTier(o, now, settings.idle);
                  const task = o.tasks[0];
                  // Where the customer came from, as the salesperson recorded it. Until it is recorded, the channel the lead arrived through is what is known.
                  const origin = o.leadOrigin ? t(o.leadOrigin.label) : t('Not recorded');
                  const channel = o.leadOrigin ? '' : t('via {name}', { name: t(o.source.name) });
                  return (
                    <tr key={o.id}>
                      <Td>
                        <Link href={`/orders/${o.id}`} title={fullName(o.customer)} className="block truncate font-medium text-slate-900 hover:text-brand-700">
                          {fullName(o.customer)}
                        </Link>
                        <div className="truncate text-xs text-slate-500">{o.orderNo}</div>
                        <NewsBadge news={news.get(o.id)} />
                      </Td>
                      <Td>
                        {statuses.get(o.id) ? (
                          <StatusCell status={statuses.get(o.id)!} extra={o.returnCount > 0 && !isWithOperations(o.stage) ? t('Returned {returnCount}×', { returnCount: o.returnCount }) : undefined} />
                        ) : (
                          <StageBadge stage={o.stage} sideState={o.sideState} />
                        )}
                      </Td>
                      <Td className="text-slate-600">
                        {task ? (
                          <>
                            <div className="truncate" title={taskWords(task).title}>
                              {taskWords(task).title}
                            </div>
                            <div className={cx('truncate text-xs', task.dueAt <= now ? 'font-medium text-red-600' : 'text-slate-500')}>
                              {task.dueAt <= now ? t('Overdue') : t('Due')} {fmtDate(task.dueAt)}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </Td>
                      <Td className="text-slate-600">
                        <div title={fmtDateTime(o.lastStaffActivityAt)}>{relativeTime(o.lastStaffActivityAt, now)}</div>
                        {tier > 0 && <Badge tone={tier > 1 ? 'red' : 'amber'}>{t('Idle')}</Badge>}
                      </Td>
                      <Td className="text-slate-600">
                        <div className="truncate">{o.customer.phones[0]?.raw}</div>
                        <div className="truncate text-xs text-slate-500" title={o.customer.emails[0]?.email}>
                          {o.customer.emails[0]?.email}
                        </div>
                      </Td>
                      <Td className="text-slate-600">
                        {street || locality ? (
                          <>
                            <div className="truncate" title={street || locality}>
                              {street || locality}
                            </div>
                            {street && locality && (
                              <div className="truncate text-xs text-slate-500" title={locality}>
                                {locality}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </Td>
                      {manager && (
                        <Td className="text-slate-600">
                          {o.owner ? (
                            <div className="truncate" title={o.owner.name}>
                              {o.owner.name}
                            </div>
                          ) : (
                            <Badge tone="amber">{t('Unassigned')}</Badge>
                          )}
                        </Td>
                      )}
                      <Td className="text-slate-600">
                        <div className={cx('truncate', !o.leadOrigin && 'text-slate-400')} title={origin}>
                          {origin}
                        </div>
                        {channel && (
                          <div className="truncate text-xs text-slate-500" title={channel}>
                            {channel}
                          </div>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
              <Pagination page={result.page} pageCount={result.pageCount} total={result.total} hrefFor={(p) => withParams('/orders', { ...base, page: p > 1 ? String(p) : undefined })} />
            </>
          )}
        </div>
      </Card>
    </>
  );
}

/** A pill that narrows the list. One for a stage carries the dot of the colour the stage has on every chip. */
function Chip({ href, active, count, warn, dot, children }: { href: string; active: boolean; count?: number; warn?: boolean; dot?: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'true' : undefined}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset',
        active ? 'bg-brand-600 text-white ring-brand-600' : warn ? 'bg-surface text-amber-700 ring-amber-200 hover:bg-amber-50' : 'bg-surface text-slate-600 ring-slate-200 hover:bg-slate-50',
      )}
    >
      {dot && <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', active ? 'bg-white/80' : dot)} />}
      {children}
      {count !== undefined && <span className={cx('tabular-nums', active ? 'text-white/80' : 'text-slate-400')}>{count}</span>}
    </Link>
  );
}
