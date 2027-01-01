import { cookies } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { boardOf, businessOverview, can, financeCounts, financeListsOf, financeWorkbench, hasRole, isManager, opsWorkbench, salesWorkbench, supportWorkbench, type FinanceWorkKey, type Milestone, type OrderStatusKey, type WorkAction, type WorkCount, type WorkRow, type Workbench } from '@bluven/core';
import { t } from '#i18n';
import { PageHeader, Tabs, cx } from '@/components/ui';
import { WorkViewSwitch } from '@/components/work-view-switch';
import { StatusStrip, WorkBoard, WorkLists, WorkNumbers } from '@/components/workbench';
import { one, withParams } from '@/lib/params';
import { financePlace, opsPlace, salesPlace } from '@/lib/places';
import { pageTitle, requireSession } from '@/lib/session';
import { WORK_VIEW_COOKIE, workViewOf, type WorkView } from '@/lib/work-view';

export const generateMetadata = pageTitle('Workbench');

const SIDES = ['overview', 'sales', 'ops', 'finance', 'support'] as const;
type Side = (typeof SIDES)[number];

/**
 * The sides whose orders move along the line, and the milestones each of them always shows: as
 * the numbers above its lists, and as the columns of its board. Operations get an order at the
 * handover. Finance and after-sales have lists only: what they work on is not at a point of the
 * line, and finance's numbers are the kinds of its work.
 */
const BOARD_COLUMNS: Partial<Record<Side, readonly Milestone[]>> = {
  overview: ['PROPOSAL', 'DEPOSIT', 'HANDOVER', 'GOODS', 'INSTALLATION', 'BALANCE'],
  sales: ['PROPOSAL', 'DEPOSIT', 'HANDOVER', 'GOODS', 'INSTALLATION', 'BALANCE'],
  ops: ['HANDOVER', 'GOODS', 'INSTALLATION', 'BALANCE'],
};

/** The orders that are off the line, such as the ones put on hold: the last of the numbers, where there are any. */
const OFF_THE_LINE = 'OTHER';

/**
 * The page everybody starts from: what is theirs to do now, what they wait for, and how many
 * orders stand at each step of the line. One side for each kind of work a person does; somebody
 * with several kinds changes between them at the top.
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
  // Lists, or a board where the side has one. What the address asks for wins; without it, what was chosen last.
  const asked = one(sp.view);
  const columns = BOARD_COLUMNS[side];
  const view: WorkView = columns ? workViewOf(asked, (await cookies()).get(WORK_VIEW_COOKIE)?.value) : 'list';
  // A view that was asked for in the address stays in it, from one side to the next.
  const kept = asked === 'list' || asked === 'board' ? asked : undefined;
  // The numbers above the lists: the orders at each step of the line, or finance's work by its kind.
  const line = columns ? boardOf(bench, columns) : null;
  const numbers: WorkCount[] = line ? line.map((c) => ({ key: c.milestone ?? OFF_THE_LINE, label: c.label, count: c.count, todo: c.todo, late: c.late })) : side === 'finance' ? financeCounts(bench) : [];
  // A number narrows the lists to its orders, and a status narrows them further, or by itself. The board shows everything at once.
  const askedStep = one(sp.at);
  const step = view === 'list' && numbers.some((n) => n.key === askedStep && n.count > 0) ? askedStep! : null;
  // The statuses to narrow by: those of the step that is chosen, or of every order of the side. A manager, who has the orders of everybody, chooses a step first.
  const groups = (line ?? []).filter((c) => (step ? (c.milestone ?? OFF_THE_LINE) === step : true)).flatMap((c) => c.groups);
  const wanted = one(sp.status) as OrderStatusKey | undefined;
  const status = view === 'list' && groups.some((g) => g.key === wanted) ? wanted! : null;
  const inStep = (row: WorkRow) => (status ? row.status.key === status : step === null || (row.status.leadsTo ?? OFF_THE_LINE) === step);
  // Along the line an order stands at one step, in the list it was in. A kind of finance's work has lists of its own: an order with other work waits as far as that kind goes.
  const lists = step && !line ? financeListsOf(bench, step as FinanceWorkKey) : { todo: bench.todo.filter(inStep), waiting: bench.waiting.filter(inStep) };
  const href = (to: Side, narrow: { at?: string | null; status?: OrderStatusKey | null } = {}, show: WorkView | undefined = kept) => withParams('/work', { side: to === first ? undefined : to, at: narrow.at, status: narrow.status, view: show });
  const statuses = step || status || side !== 'overview' ? groups.map((g) => ({ key: g.key, count: g.rows.length, late: g.rows.filter((r) => r.status.late).length })) : [];
  const narrowed = !!step || !!status;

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
        actions={columns ? <WorkViewSwitch current={view} hrefs={{ list: href(side, {}, 'list'), board: href(side, {}, 'board') }} /> : undefined}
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

      {view === 'board' && columns ? (
        <WorkBoard
          columns={boardOf(bench, columns)}
          requests={bench.requests}
          hrefFor={place}
          statusHref={(key) => href(side, { status: key }, 'list')}
          whose={side === 'sales' ? 'place' : side === 'overview' ? 'salesperson-first' : 'place-first'}
          words={{ todo: words.todo, waiting: words.waiting, todoCount: (n) => (side === 'overview' ? t('{n} to look at', { n }) : t('{n} to do now', { n })) }}
        />
      ) : (
        <>
          {/* After-sales has requests, not orders: there is nothing to count them by. */}
          {numbers.length > 0 && (
            <WorkNumbers
              label={line ? t('Orders by step') : t('Work by kind')}
              cells={numbers}
              total={{ count: bench.todo.length + bench.waiting.length, todo: bench.todo.length, late: [...bench.todo, ...bench.waiting].filter((r) => r.status.late).length }}
              current={step}
              hrefFor={(key) => href(side, { at: key })}
              todoWords={(n) => (side === 'overview' ? t('{n} to look at', { n }) : t('{n} to do', { n }))}
              steps={!!line}
            />
          )}
          {statuses.length > 0 && <StatusStrip counts={statuses} total={statuses.reduce((sum, c) => sum + c.count, 0)} current={status} hrefFor={(key) => href(side, { at: step, status: key })} />}
          {/* A number narrows the orders. What customers asked is not at a step of an order, and stays out of a narrowed list. */}
          <WorkLists
            todo={lists.todo}
            waiting={lists.waiting}
            requests={narrowed ? { todo: [], waiting: [] } : bench.requests}
            hrefFor={place}
            showSalesperson={side !== 'sales'}
            // Narrowed, an empty list says that of what is shown: there may well be something to do elsewhere.
            words={narrowed ? { ...words, todoEmpty: t('Nothing of this is to do right now.'), waitingEmpty: t('Nothing of this is waiting.') } : words}
          />
        </>
      )}
    </>
  );
}
