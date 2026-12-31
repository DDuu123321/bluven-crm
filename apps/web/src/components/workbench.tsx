// The workbench: what somebody has in hand, as two lists. On the left what is theirs to do now,
// each row leading to the place on the order where it is done; on the right the orders that wait
// for somebody else, with whose move it is. Above them how many orders stand at each status.
// What customers ask after the sale is listed with the orders: a request that waits for this
// side comes before them, since a customer is waiting for an answer.
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { HOLDER_LABEL, REQUEST_LINE_LABEL, REQUEST_STATE_LABEL, type OrderStatusKey, type RequestLists, type RequestWork, type WorkAction, type WorkRow, type Workbench } from '@bluven/core';
import { retell, t } from '#i18n';
import { formatDateOnly } from '@/lib/fmt';
import { StatusChip } from './status';
import { Badge, Card, CardHeader, cx } from './ui';

/** No list on the workbench is longer than this: beyond it the statuses above narrow it. */
const MOST_ROWS = 60;

/** The words of a thing to do: a task somebody wrote says what they wrote. */
const titleOf = (a: WorkAction): string => (a.written ? a.title : retell(a.title));

/** Who an order is, in one line under what there is to do. */
function Whose({ row, showSalesperson }: { row: WorkRow; showSalesperson: boolean }) {
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
      <span className="font-medium text-slate-700">{row.customer}</span>
      <span className="tabular-nums">{row.orderNo}</span>
      {row.place && <span>{row.place}</span>}
      {showSalesperson && row.salesperson && <span>{t('Sales: {name}', { name: row.salesperson })}</span>}
    </span>
  );
}

function Heard() {
  return (
    <Badge tone="blue" dot>
      {t('The customer wrote')}
    </Badge>
  );
}

/**
 * How many orders stand at each status, as a row of chips in the order of the line. A chip
 * narrows both lists to its status; the first one shows everything again.
 */
export function StatusStrip({ counts, total, current, hrefFor }: { counts: Workbench['counts']; total: number; current: OrderStatusKey | null; hrefFor: (status: OrderStatusKey | null) => string }) {
  const chip = (active: boolean, late: boolean) =>
    cx(
      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
      active ? 'bg-brand-600 text-white ring-brand-600' : late ? 'bg-surface text-red-700 ring-red-200 hover:bg-red-50' : 'bg-surface text-slate-600 ring-slate-200 hover:bg-slate-50',
    );
  return (
    <nav aria-label={t('Orders by status')} className="mb-4 flex flex-wrap gap-1.5">
      <Link href={hrefFor(null)} scroll={false} aria-current={current === null ? 'true' : undefined} className={chip(current === null, false)}>
        {t('Everything')}
        <span className={cx('tabular-nums', current === null ? 'text-white/80' : 'text-slate-400')}>{total}</span>
      </Link>
      {counts.map((c) => (
        <Link
          key={c.key}
          href={hrefFor(c.key)}
          scroll={false}
          aria-current={current === c.key ? 'true' : undefined}
          title={c.late > 0 ? t('{n} past their day', { n: c.late }) : undefined}
          className={chip(current === c.key, c.late > 0)}
        >
          {t(c.label)}
          <span className={cx('tabular-nums', current === c.key ? 'text-white/80' : c.late > 0 ? 'text-red-500' : 'text-slate-400')}>{c.count}</span>
        </Link>
      ))}
    </nav>
  );
}

/** One order with something to do on it: the first thing in words, what else is open, and whose order it is. */
function TodoRow({ row, hrefFor, showSalesperson }: { row: WorkRow; hrefFor: (row: WorkRow, action: WorkAction) => string; showSalesperson: boolean }) {
  const [first, ...rest] = row.actions as [WorkAction, ...WorkAction[]];
  const urgent = first.urgent;
  return (
    <li>
      <Link href={hrefFor(row, first)} className="group flex items-start gap-3 px-5 py-3 transition-colors hover:bg-slate-50/70">
        <span aria-hidden className={cx('mt-1.5 size-2 shrink-0 rounded-full', urgent ? 'bg-red-600' : 'bg-amber-500')} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-slate-900">
            {titleOf(first)}
            {urgent && <Badge tone="red">{t('Do this first')}</Badge>}
            {row.heardFrom && first.key !== 'answer' && <Heard />}
          </span>
          {first.detail && <span className={cx('mt-0.5 block text-xs leading-relaxed', urgent ? 'text-red-700' : 'text-slate-500')}>{retell(first.detail)}</span>}
          {rest.length > 0 && <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{t('Also: {list}', { list: rest.map(titleOf).join(t(', ')) })}</span>}
          <Whose row={row} showSalesperson={showSalesperson} />
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-0.5">
          <StatusChip status={row.status} />
          <ChevronRight aria-hidden className="size-4 text-slate-300 transition-colors group-hover:text-slate-500" />
        </span>
      </Link>
    </li>
  );
}

/** One order that waits: where it stands, whose move it is, and what is planned next. */
function WaitingRow({ row, href, showSalesperson }: { row: WorkRow; href: string; showSalesperson: boolean }) {
  const { status } = row;
  return (
    <li>
      <Link href={href} className="group flex items-start gap-3 px-5 py-3 transition-colors hover:bg-slate-50/70">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <StatusChip status={status} />
            {status.detail && <span className={status.late ? 'font-medium text-red-600' : 'text-slate-700'}>{retell(status.detail)}</span>}
            {row.heardFrom && <Heard />}
          </span>
          {(status.holder !== 'NOBODY' || row.waitingFor.length > 0 || row.next) && (
            <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
              {[
                status.holder !== 'NOBODY' ? t('Next move: {holder}', { holder: t(HOLDER_LABEL[status.holder]) }) : '',
                row.waitingFor.length > 0 ? t('Waiting for: {list}', { list: row.waitingFor.map((w) => retell(w)).join(t(', ')) }) : '',
                row.next ? t('Planned: {task}, {date}', { task: row.next.kind === 'MANUAL' ? row.next.title : retell(row.next.title), date: formatDateOnly(row.next.dueOn) }) : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
          <Whose row={row} showSalesperson={showSalesperson} />
        </span>
        <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-slate-300 transition-colors group-hover:text-slate-500" />
      </Link>
    </li>
  );
}

/** Who asked, and under which numbers. */
function Asked({ r }: { r: RequestWork }) {
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
      <span className="font-medium text-slate-700">{r.who}</span>
      <span className="tabular-nums">{r.requestNo}</span>
      {r.orderNo && <span className="tabular-nums">{r.orderNo}</span>}
    </span>
  );
}

/** A request that waits for this side: what the customer asked, in their words or those of whoever took the call. */
function RequestTodoRow({ r }: { r: RequestWork }) {
  return (
    <li>
      <Link href={`/support/${r.id}`} className="group flex items-start gap-3 px-5 py-3 transition-colors hover:bg-slate-50/70">
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-amber-500" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-slate-900">{t('Answer what the customer asked')}</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{r.subject}</span>
          <Asked r={r} />
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-0.5">
          <Badge tone="violet" dot>
            {t('After-sales request')}
          </Badge>
          <ChevronRight aria-hidden className="size-4 text-slate-300 transition-colors group-hover:text-slate-500" />
        </span>
      </Link>
    </li>
  );
}

/** A request this side follows: whom it is with, or that the customer has the next word. */
function RequestWaitingRow({ r }: { r: RequestWork }) {
  const withWhom = r.state === 'WAITING' ? t(REQUEST_STATE_LABEL.WAITING) : r.assignee ? t('With {name}', { name: r.assignee }) : t('With {team}', { team: t(REQUEST_LINE_LABEL[r.line]) });
  return (
    <li>
      <Link href={`/support/${r.id}`} className="group flex items-start gap-3 px-5 py-3 transition-colors hover:bg-slate-50/70">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <Badge tone="violet" dot>
              {t('After-sales request')}
            </Badge>
            <span className="text-slate-700">{withWhom}</span>
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{r.subject}</span>
          <Asked r={r} />
        </span>
        <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-slate-300 transition-colors group-hover:text-slate-500" />
      </Link>
    </li>
  );
}

function More({ hidden }: { hidden: number }) {
  if (hidden <= 0) return null;
  return <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">{t('And {n} more. Choose a status above to narrow the list.', { n: hidden })}</p>;
}

/** Requests beyond the length of a list: the After-sales page has them all. */
function MoreRequests({ hidden }: { hidden: number }) {
  if (hidden <= 0) return null;
  return (
    <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
      {t('And {n} more requests.', { n: hidden })}{' '}
      <Link href="/support" className="font-medium text-brand-700 hover:underline">
        {t('See all of them')}
      </Link>
    </p>
  );
}

/**
 * The two lists of a workbench. `todoTitle` and the empty words say whose they are: for the
 * managers the left list is what to look at, and they do none of it themselves.
 */
export function WorkLists({
  todo,
  waiting,
  requests,
  hrefFor,
  showSalesperson,
  words,
}: {
  todo: WorkRow[];
  waiting: WorkRow[] | null;
  /** What customers asked after the sale, as far as it is this side's. */
  requests: RequestLists;
  /** Where a row leads: to the place of the thing to do, or to the order when it waits. */
  hrefFor: (row: WorkRow, action: WorkAction | null) => string;
  showSalesperson: boolean;
  words: { todo: string; todoHint: string; todoEmpty: string; waiting: string; waitingHint: string; waitingEmpty: string };
}) {
  const urgent = todo.filter((r) => r.actions.some((a) => a.urgent)).length;
  // How many there are stands next to the title, so that a long hint cannot push it away.
  const counted = (title: string, n: number) => (
    <span className="flex items-center gap-2">
      {title}
      <span className="rounded-md bg-slate-100 px-1.5 py-px text-[11px] font-medium text-slate-600 tabular-nums">{n}</span>
    </span>
  );
  return (
    <div className={cx('grid grid-cols-1 items-start gap-4', waiting && 'xl:grid-cols-5')}>
      <Card id="todo" className={cx(waiting && 'xl:col-span-3')}>
        <CardHeader
          title={counted(words.todo, todo.length + requests.todo.length)}
          description={words.todoHint}
          actions={urgent > 0 ? <Badge tone="red">{t('{n} first', { n: urgent })}</Badge> : undefined}
        />
        {todo.length + requests.todo.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-600">{words.todoEmpty}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {requests.todo.slice(0, MOST_ROWS).map((r) => (
              <RequestTodoRow key={r.id} r={r} />
            ))}
            {todo.slice(0, MOST_ROWS).map((row) => (
              <TodoRow key={row.orderId} row={row} hrefFor={hrefFor} showSalesperson={showSalesperson} />
            ))}
          </ul>
        )}
        <MoreRequests hidden={requests.todo.length - MOST_ROWS} />
        <More hidden={todo.length - MOST_ROWS} />
      </Card>
      {waiting && (
        <Card id="waiting" className="xl:col-span-2">
          <CardHeader title={counted(words.waiting, waiting.length + requests.waiting.length)} description={words.waitingHint} />
          {waiting.length + requests.waiting.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-600">{words.waitingEmpty}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {waiting.slice(0, MOST_ROWS).map((row) => (
                <WaitingRow key={row.orderId} row={row} href={hrefFor(row, null)} showSalesperson={showSalesperson} />
              ))}
              {requests.waiting.slice(0, MOST_ROWS).map((r) => (
                <RequestWaitingRow key={r.id} r={r} />
              ))}
            </ul>
          )}
          <More hidden={waiting.length - MOST_ROWS} />
          <MoreRequests hidden={requests.waiting.length - MOST_ROWS} />
        </Card>
      )}
    </div>
  );
}
