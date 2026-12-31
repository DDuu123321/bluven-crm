import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ORDER_STATUSES, businessOverview, can, financeWorkbench, hasRole, isManager, opsWorkbench, salesWorkbench, supportWorkbench, type OrderStatusKey, type WorkAction, type WorkRow, type Workbench } from '@bluven/core';
import { t } from '#i18n';
import { PageHeader, Tabs, cx } from '@/components/ui';
import { StatusStrip, WorkLists } from '@/components/workbench';
import { one, withParams } from '@/lib/params';
import { financePlace, opsPlace, salesPlace } from '@/lib/places';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Workbench');

const SIDES = ['overview', 'sales', 'ops', 'finance', 'support'] as const;
type Side = (typeof SIDES)[number];

/**
 * The page everybody starts from: what is theirs to do now, what they wait for, and how many
 * orders stand at each status. One side for each kind of work a person does; somebody with
 * several kinds changes between them at the top.
 */
export default async function WorkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  const [overview, sales, ops, finance, support] = await Promise.all([
    isManager(user) ? businessOverview(ctx) : null,
    can(user, 'orders.work') ? salesWorkbench(ctx) : null,
    can(user, 'ops.handoffs') ? opsWorkbench(ctx) : null,
    can(user, 'finance.deposits') ? financeWorkbench(ctx) : null,
    hasRole(user, 'SUPPORT') ? supportWorkbench(ctx) : null,
  ]);
  // A manager who sells nothing has no orders of their own, and no side for them.
  const selling = sales && (hasRole(user, 'SALES') || sales.todo.length + sales.waiting.length > 0) ? sales : null;
  const benches: Record<Side, Workbench | null> = { overview: overview?.bench ?? null, sales: selling, ops, finance, support };
  const sides = SIDES.filter((s) => benches[s]);
  const first = sides[0];
  if (!first) notFound();

  const sp = await searchParams;
  const requested = one(sp.side) as Side | undefined;
  const side: Side = requested && sides.includes(requested) ? requested : first;
  const bench = benches[side]!;
  const wanted = one(sp.status) as OrderStatusKey | undefined;
  const status = wanted && ORDER_STATUSES.includes(wanted) && bench.counts.some((c) => c.key === wanted) ? wanted : null;
  const at = (rows: WorkRow[]) => (status ? rows.filter((r) => r.status.key === status) : rows);
  const href = (to: Side, key: OrderStatusKey | null = null) => withParams('/work', { side: to === first ? undefined : to, status: key });

  const label: Record<Side, string> = { overview: t('Overview'), sales: t('Sales'), ops: t('Operations'), finance: t('Finance'), support: t('After-sales') };
  // Where a row leads: a manager reads the order, the others go to the place where the thing is done.
  const place = (row: WorkRow, action: WorkAction | null) => {
    const key = action?.key ?? null;
    return side === 'ops' ? opsPlace(row.orderId, key) : side === 'sales' ? salesPlace(row.orderId, key) : side === 'finance' ? financePlace(row.orderId, key) : `/orders/${row.orderId}`;
  };
  // How many things one side has to do: its orders, and what customers asked of it.
  const toDo = (b: Workbench) => b.todo.length + b.requests.todo.length;
  const words =
    side === 'overview'
      ? {
          todo: t('To look at'),
          todoHint: t('Orders where a day that was set has passed, that operations sent back, or where nothing has been done for long.'),
          todoEmpty: t('Nothing is stuck.'),
          waiting: t('Running as planned'),
          waitingHint: t('Every other open order, by how far along it is.'),
          waitingEmpty: t('No other open order.'),
        }
      : side === 'sales'
        ? {
            todo: t('To do now'),
            todoHint: t('What is yours to do on your orders, the most pressing first.'),
            todoEmpty: t('Nothing for you to do right now.'),
            waiting: t('Waiting|orders'),
            waitingHint: t('Your orders where somebody else has the next move, or a day was planned.'),
            waitingEmpty: t('None of your orders is waiting for anybody.'),
          }
        : side === 'finance'
          ? {
              todo: t('To do now'),
              todoHint: t('Balances to look for, deposits to pay back, and the invoices and costs that are still to be done.'),
              todoEmpty: t('Nothing for finance to do right now.'),
              waiting: t('Waiting|orders'),
              waitingHint: t('Jobs that are done, while the customer or the salesperson still has the balance.'),
              waitingEmpty: t('No balance is waited for.'),
            }
          : side === 'support'
            ? {
                todo: t('To do now'),
                todoHint: t('What customers asked and nobody has answered, the one who has waited longest first.'),
                todoEmpty: t('No request is waiting for after-sales.'),
                waiting: t('Waiting|orders'),
                waitingHint: t('Requests that are with operations or a salesperson, or wait for the customer to answer.'),
                waitingEmpty: t('No request is with anybody else.'),
              }
            : {
                todo: t('To do now'),
                todoHint: t('Every order with something for operations to do, the most pressing first.'),
                todoEmpty: t('Nothing for operations to do right now.'),
                waiting: t('Waiting|orders'),
                waitingHint: t('Jobs that wait for goods, for a day, for the customer or for sales.'),
                waitingEmpty: t('No job is waiting for anybody.'),
              };

  return (
    <>
      <PageHeader
        title={t('Workbench')}
        description={
          side === 'overview'
            ? t('Every open order of the business: whose move it is, and which ones to look at.')
            : side === 'support'
              ? t('What customers asked after the sale: what waits for you, and what is with colleagues.')
              : t('What is yours to do now, what you are waiting for, and where every order stands.')
        }
      />
      {sides.length > 1 && <Tabs current={side} tabs={sides.map((s) => ({ key: s, label: label[s], href: href(s), count: toDo(benches[s]!) }))} />}

      {side === 'overview' && overview && (
        <section aria-label={t('Whose move it is')} className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {overview.holders.map((h) => (
            <div key={h.holder} className="rounded-xl border border-slate-200/80 bg-surface px-4 py-3 shadow-card">
              {/* Nobody's move: booked or put on hold, until the day comes. */}
              <p className="text-xs font-medium text-slate-500">{h.holder === 'NOBODY' ? t('Waiting for a day') : t('Next move: {holder}', { holder: t(h.label) })}</p>
              <p className="mt-1.5 text-[22px] leading-none font-semibold tracking-tight text-slate-900 tabular-nums">{h.count}</p>
              <p className={cx('mt-1.5 text-xs', h.late > 0 ? 'font-medium text-red-600' : 'text-slate-400')}>{h.late > 0 ? t('{n} past their day', { n: h.late }) : t('None past their day')}</p>
            </div>
          ))}
          <Link href="/orders/unassigned" className="rounded-xl border border-slate-200/80 bg-surface px-4 py-3 shadow-card transition-[border-color,box-shadow] duration-150 hover:border-brand-200 hover:shadow-md">
            <p className="text-xs font-medium text-slate-500">{t('Unassigned leads')}</p>
            <p className={cx('mt-1.5 text-[22px] leading-none font-semibold tracking-tight tabular-nums', overview.unassigned > 0 ? 'text-amber-700' : 'text-slate-900')}>{overview.unassigned}</p>
            <p className="mt-1.5 text-xs text-slate-400">{t('Nobody has them yet')}</p>
          </Link>
        </section>
      )}

      {/* After-sales has requests, not orders: there is no status to count them by. */}
      {side !== 'support' && <StatusStrip counts={bench.counts} total={bench.todo.length + bench.waiting.length} current={status} hrefFor={(key) => href(side, key)} />}
      {/* A status narrows the orders. What customers asked has no status of an order, and stays out of a narrowed list. */}
      <WorkLists todo={at(bench.todo)} waiting={at(bench.waiting)} requests={status ? { todo: [], waiting: [] } : bench.requests} hrefFor={place} showSalesperson={side !== 'sales'} words={words} />
    </>
  );
}
