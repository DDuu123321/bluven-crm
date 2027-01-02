import type { ReactNode } from 'react';
import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  FOLLOWING_UP_STAGES,
  ORDER_STAGES,
  ORDER_VIEWS,
  STAGE_LABEL,
  addressLines,
  can,
  fullName,
  getSettings,
  idleTier,
  isManager,
  isWithOperations,
  knownOrigins,
  listPipelineOrders,
  listSalespeople,
  nextStep,
  orderNews,
  orderStatuses,
  pipelineCounts,
  plansOf,
  type NextStep,
  type OrderListView,
  type OrderStage,
} from '@bluven/core';
import { retell, t } from '#i18n';
import { NewsBadge } from '@/components/customer-news';
import { FilterSearch, FilterSelect } from '@/components/list-filters';
import { RecordCell } from '@/components/record-cells';
import { StageBadge, StatusCell, stageDot } from '@/components/status';
import { Badge, Card, EmptyState, LinkButton, PageHeader, Pagination, Table, Tabs, Td, buttonClass, cx } from '@/components/ui';
import { fmtDateTime, formatDateOnly, relativeTime } from '@/lib/fmt';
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

/** The stages sales works at, in their order. Three of them are one piece of work, following the customer up, and stand together. */
const SALES_STAGES: readonly OrderStage[] = ORDER_STAGES.filter((s) => !isWithOperations(s));
const FIRST_FOLLOWED = SALES_STAGES.indexOf(FOLLOWING_UP_STAGES[0]!);

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  // Finance and operations have lists of their own; this one is for the people who sell.
  if (!can(user, 'orders.work')) notFound();
  const sp = await searchParams;
  const manager = isManager(user);
  const view = (ORDER_VIEWS as readonly string[]).includes(one(sp.view) ?? '') ? (one(sp.view) as OrderListView) : 'active';
  const stage = ([...ORDER_STAGES, 'FOLLOWING_UP'] as readonly string[]).includes(one(sp.stage) ?? '') ? (one(sp.stage) as OrderStage | 'FOLLOWING_UP') : null;
  const owner = manager ? (one(sp.owner) ?? null) : null;
  const sourceId = one(sp.source) ?? null;
  const originId = one(sp.origin) ?? null;
  const q = one(sp.q) ?? '';
  // 1: past the day the salesperson is reminded. 2: past the day the managers are told. 3: past the day an order without a deposit goes back to the pool.
  const idle = (['1', '2', '3'].includes(one(sp.idle) ?? '') ? Number(one(sp.idle)) : null) as 1 | 2 | 3 | null;
  const due = one(sp.due) === '1';
  const page = Number(one(sp.page) ?? '1') || 1;

  const [result, counts, salespeople, sources, origins, originOf, settings] = await Promise.all([
    listPipelineOrders(ctx, { view, stage, owner, sourceId, leadOriginId: originId, q, idle, due, page }),
    pipelineCounts(ctx, owner),
    manager ? listSalespeople(ctx.db) : Promise.resolve([]),
    ctx.db.leadSource.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    ctx.db.leadOrigin.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }], select: { id: true, label: true, isActive: true } }),
    knownOrigins(ctx.db),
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
    due: due ? '1' : undefined,
  };
  // A stage, what is due today and what lies idle are one choice: each takes the place of the other.
  const narrowed = (by: { stage?: string; idle?: string; due?: string }) => withParams('/orders', { ...base, stage: undefined, idle: undefined, due: undefined, ...by, page: undefined });
  const stageChip = (s: OrderStage) => (
    <Chip key={s} href={narrowed({ stage: s })} active={stage === s} count={counts.stages[s]} dot={stageDot(s)}>
      {t(STAGE_LABEL[s])}
    </Chip>
  );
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
      <Tabs current={view} tabs={ORDER_VIEWS.map((v) => ({ key: v, label: t(VIEW_LABEL[v]), href: withParams('/orders', { ...base, view: v === 'active' ? undefined : v, stage: undefined, idle: undefined, due: undefined, page: undefined }) }))} />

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
          {due && <input type="hidden" name="due" value="1" />}
          {(q || owner || sourceId || originId || stage || idle || due) && (
            <Link href={withParams('/orders', { view: base.view })} className="px-1 text-xs text-slate-500 hover:text-slate-800">
              {t('Clear filters')}
            </Link>
          )}
        </Form>
        {view === 'active' && (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2.5 border-t border-slate-100 px-4 py-2.5">
            <Chip href={narrowed({})} active={!stage && !idle && !due}>
              {t('All stages')}
            </Chip>
            {SALES_STAGES.slice(0, FIRST_FOLLOWED).map(stageChip)}
            <div role="group" aria-label={t('Following up')} className="-my-1 inline-flex flex-wrap items-center gap-1.5 rounded-2xl bg-violet-50 py-1 pr-1 ring-1 ring-violet-600/20 ring-inset max-sm:pl-1">
              <Chip href={narrowed({ stage: 'FOLLOWING_UP' })} active={stage === 'FOLLOWING_UP'} count={FOLLOWING_UP_STAGES.reduce((n, s) => n + counts.stages[s], 0)} bare>
                {t('Following up')}
              </Chip>
              {FOLLOWING_UP_STAGES.map(stageChip)}
            </div>
            {SALES_STAGES.slice(FIRST_FOLLOWED + FOLLOWING_UP_STAGES.length).map(stageChip)}
            {/* Installed jobs whose balance is the salesperson's to collect: theirs to work on although operations has the order. */}
            {(counts.stages.INSTALLED > 0 || stage === 'INSTALLED') && (
              <Chip href={narrowed({ stage: 'INSTALLED' })} active={stage === 'INSTALLED'} count={counts.stages.INSTALLED} warn>
                {t('Balance to collect')}
              </Chip>
            )}
            <Chip href={narrowed({ due: '1' })} active={due} count={counts.due} warn={counts.due > 0}>
              {t('To follow up today')}
            </Chip>
            <Chip href={narrowed({ idle: '1' })} active={idle === 1} warn>
              {t('Idle {label}+ days', { label: idleFrom[0] })}
            </Chip>
            {idle !== null && idle > 1 && (
              <Chip href={narrowed({ idle: String(idle) })} active warn>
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
                head={[t('Order'), t('Status'), t('Next step'), t('Last activity'), t('Contact'), t('Address'), ...(manager ? [t('Salesperson')] : []), t('Lead source')]}
              >
                {result.rows.map((o) => {
                  const [street, locality] = addressLines(o.property);
                  const tier = idleTier(o, now, settings.idle);
                  const status = statuses.get(o.id);
                  const next = status ? nextStep({ status, ...plansOf(o, now, settings.idle) }) : null;
                  // Where the customer came from. Until that is known, the channel the lead arrived through is what there is.
                  const known = originOf(o);
                  const origin = known ? t(known.label) : t('Not recorded');
                  const channel = known ? '' : t('via {name}', { name: t(o.source.name) });
                  return (
                    <tr key={o.id}>
                      <RecordCell href={`/orders/${o.id}`} name={fullName(o.customer)} code={o.orderNo}>
                        <NewsBadge news={news.get(o.id)} />
                      </RecordCell>
                      <Td>
                        {status ? (
                          <StatusCell status={status} holder={false} extra={o.returnCount > 0 && !isWithOperations(o.stage) ? t('Returned {returnCount}×', { returnCount: o.returnCount }) : undefined} />
                        ) : (
                          <StageBadge stage={o.stage} sideState={o.sideState} />
                        )}
                      </Td>
                      <Td>{next ? <ComesNext next={next} /> : <span className="text-slate-300">—</span>}</Td>
                      <Td className="text-slate-600">
                        <div title={fmtDateTime(o.lastStaffActivityAt)}>{relativeTime(o.lastStaffActivityAt, now)}</div>
                        {/* An order whose next follow-up is still to come is not lying idle: its day is set. */}
                        {tier > 0 && (!status?.followUp || status.followUp.due) && <Badge tone={tier > 1 ? 'red' : 'amber'}>{t('Idle')}</Badge>}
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

/** What is to be done next and on which day, or what is waited for. */
function ComesNext({ next }: { next: NextStep }) {
  const title = next.written ? next.title : retell(next.title);
  return (
    <>
      <div className={cx(next.on ? 'truncate' : 'line-clamp-2', next.waits ? 'text-slate-500' : 'text-slate-900')} title={title}>
        {title}
      </div>
      {next.on && (
        <div className={cx('truncate text-xs', next.past ? 'font-medium text-red-600' : next.due ? 'font-medium text-amber-700' : 'text-slate-500')}>
          {next.past ? `${t('Overdue')} ${formatDateOnly(next.on)}` : next.due ? t('Today') : formatDateOnly(next.on)}
        </div>
      )}
    </>
  );
}

/** A pill that narrows the list. One for a stage carries the dot of the colour the stage has on every chip; a bare one names the group it stands in. */
function Chip({ href, active, count, warn, dot, bare, children }: { href: string; active: boolean; count?: number; warn?: boolean; dot?: string; bare?: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'true' : undefined}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
        !(bare && !active) && 'ring-1 ring-inset',
        active ? 'bg-brand-600 text-white ring-brand-600' : bare ? 'text-violet-700 hover:underline' : warn ? 'bg-surface text-amber-700 ring-amber-200 hover:bg-amber-50' : 'bg-surface text-slate-600 ring-slate-200 hover:bg-slate-50',
      )}
    >
      {dot && <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', active ? 'bg-white/80' : dot)} />}
      {children}
      {count !== undefined && <span className={cx('tabular-nums', active ? 'text-white/80' : bare ? 'text-violet-700' : warn ? 'text-amber-700' : 'text-slate-400')}>{count}</span>}
    </Link>
  );
}
