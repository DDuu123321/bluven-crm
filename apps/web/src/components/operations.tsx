// How a job stands with operations, shown the same way to operations (who change it) and to the
// salesperson and the managers (who read it).
import type { ReactNode } from 'react';
import Link from 'next/link';
import { JOB_COST_KIND_LABEL, LINE_KIND_LABEL, REBATE_METHOD_LABEL, SUPPLY_STATE_LABEL, formatCents, lineKey, type JobCostView, type JobLine, type JobSupplyView, type NoticeView, type OperationsView, type OpsItem, type PaymentState, type SupplyState } from '@bluven/core';
import { retell, t } from '#i18n';
import { ActionButton } from '@/components/client';
import { RefreshSoon } from '@/components/refresh-soon';
import { Alert, Badge, Card, CardBody, CardHeader, Dl, cx, type Tone } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly } from '@/lib/fmt';
import type { ActionResult } from '@/lib/action-types';

/** The things operations arranges, each with what is on record. */
export function OpsItemList({ items }: { items: OpsItem[] }) {
  return (
    <ul className="divide-y divide-slate-100">
      {items.map((item) => (
        <li key={item.key} className="flex items-start gap-3 px-5 py-2.5">
          <span
            aria-hidden
            className={cx('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold', item.done ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500')}
          >
            {item.done ? '✓' : '·'}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900">
              {t(item.label)}
              <span className="sr-only">{item.done ? t(': settled') : t(': open')}</span>
            </p>
            <p className="text-sm text-slate-500">{retell(item.detail)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

const SUPPLY_TONE: Record<SupplyState, Tone> = { UNLISTED: 'slate', TO_CHECK: 'violet', TO_ORDER: 'amber', ORDERED: 'blue', ARRIVED: 'green' };

/** How a job stands for its goods. Nothing for a job that does not follow its list. `label` says more for a job that is ready. */
export function SupplyBadge({ state, label }: { state: SupplyState | null; label?: string }) {
  if (!state) return <span className="text-xs text-slate-400">{t('Not listed here')}</span>;
  return <Badge tone={SUPPLY_TONE[state]}>{t(label ?? SUPPLY_STATE_LABEL[state])}</Badge>;
}

/** Where one line of a job's list stands: work or a fee, goods still to order, on their way, or here. Nothing for the goods of a job that is closed. */
export function LineBadge({ line, closed }: { line: JobLine; closed?: boolean }) {
  if (line.kind !== 'GOODS') return <Badge>{t(LINE_KIND_LABEL[line.kind])}</Badge>;
  if (closed) return null;
  if (line.missing > 0) return <Badge tone="amber">{t('{missing} to order', { missing: line.missing })}</Badge>;
  if (line.awaited > 0) return <Badge tone="blue">{t('Waiting for {awaited}', { awaited: line.awaited })}</Badge>;
  if (line.fromStock === 0 && line.ordered === 0) return <Badge>{t('Comes another way')}</Badge>;
  return <Badge tone="green">{t('Here')}</Badge>;
}

/** Where the units of a goods line come from, in words: "5 from stock at Main warehouse, 10 ordered, 10 arrived". */
export function lineSources(line: JobLine, closed?: boolean): string {
  if (line.kind !== 'GOODS') return '';
  const parts = [
    line.fromStock > 0 ? (line.stockWarehouse ? t('{fromStock} from stock at {warehouse}', { fromStock: line.fromStock, warehouse: line.stockWarehouse }) : t('{fromStock} from stock', { fromStock: line.fromStock })) : '',
    line.otherSupply > 0 ? (line.otherSupply === 1 ? t('{n} comes another way', { n: line.otherSupply }) : t('{n} come another way', { n: line.otherSupply })) : '',
    line.ordered > 0 ? t('{n} ordered', { n: line.ordered }) : '',
    line.arrived > 0 ? t('{n} arrived', { n: line.arrived }) : '',
    line.lost > 0 ? t('{n} damaged or lost', { n: line.lost }) : '',
  ].filter(Boolean);
  return parts.join(t(', ')) || (closed ? '' : t('Nothing ordered yet'));
}

/** The lines of a job's list: how many of what, where goods come from, and how each stands. */
export function JobLineList({
  lines,
  closed,
  actions,
  below,
}: {
  lines: JobLine[];
  /** The job is done or cancelled: its lines say how the goods came, not what would still be to order. */
  closed?: boolean;
  /** For operations: what can be done with each line. */
  actions?: (line: JobLine) => ReactNode;
  /** For operations: what stands under a line, such as what is free of it in stock. */
  below?: (line: JobLine) => ReactNode;
}) {
  return (
    <ul className="divide-y divide-slate-100">
      {lines.map((l) => {
        const sources = lineSources(l, closed);
        // The line's own words, where the catalogue calls it something else: the quote's, or those operations listed it as.
        const own = l.equipmentId && l.text && lineKey(l.text) !== lineKey(l.name) ? (l.source === 'QUOTE' ? t('On the quote: {text}', { text: l.text }) : t('Listed as: {text}', { text: l.text })) : '';
        return (
          <li key={l.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-5 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900">
                {l.quantity} × {l.name}
              </p>
              {own && <p className="text-xs text-slate-500">{own}</p>}
              {l.kind === 'GOODS' && !l.equipmentId && <p className="text-xs text-amber-700">{t('Not matched to the catalogue yet')}</p>}
              {sources && <p className="text-sm text-slate-500">{sources}</p>}
              {below?.(l)}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <LineBadge line={l} closed={closed} />
              {actions?.(l)}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Where a line of a purchase order came in, in words. */
function arrivedWords(l: JobSupplyView['purchaseOrders'][number]['lines'][number]): string {
  if (!l.arrivedOn) return '';
  const where = l.arrivedPlace === 'SITE' ? t('on site') : l.warehouse ? t('at {warehouse}', { warehouse: l.warehouse }) : '';
  return ` ${where ? t('(arrived {date}, {where})', { date: formatDateOnly(l.arrivedOn), where }) : t('(arrived {date})', { date: formatDateOnly(l.arrivedOn) })}`;
}

/** The purchase orders that have something for a job, one line each. */
export function JobPurchaseOrders({ purchaseOrders, linked, className }: { purchaseOrders: JobSupplyView['purchaseOrders']; /** For operations, who can open a purchase order. */ linked?: boolean; className?: string }) {
  if (purchaseOrders.length === 0) return null;
  return (
    <ul className={cx('space-y-1 text-sm text-slate-600', className)}>
      {purchaseOrders.map((po) => (
        <li key={po.id}>
          {linked ? (
            <Link href={`/ops/purchasing/${po.id}`} className="font-medium text-brand-700 hover:underline">
              {t('PO {poNumber}', { poNumber: po.poNumber })}
            </Link>
          ) : (
            <span className="font-medium text-slate-900">{t('PO {poNumber}', { poNumber: po.poNumber })}</span>
          )}
          {t(', {supplier}, ordered {date}: {lines}', { supplier: po.supplier, date: formatDateOnly(po.orderedOn), lines: po.lines.map((l) => `${l.quantity} × ${l.equipment}${arrivedWords(l)}`).join(t(', ')) })}
          {po.lines.some((l) => !l.arrivedOn) && <span className="ml-1.5 text-xs text-slate-500">{po.expectedOn ? t('Expected {date}', { date: formatDateOnly(po.expectedOn) }) : t('No day of arrival known yet')}</span>}
        </li>
      ))}
    </ul>
  );
}

/** A job's list and the purchase orders that have something for it, to read. */
export function SupplyLines({ supply, linked }: { supply: JobSupplyView; /** For operations, who can open a purchase order. */ linked?: boolean }) {
  if (supply.lines.length === 0) return <p className="px-5 py-3 text-sm text-slate-500">{supply.tracked ? t('Nothing is listed yet.') : t('This job was accepted before its goods were listed here.')}</p>;
  return (
    <>
      <JobLineList lines={supply.lines} closed={!!supply.closed} />
      <JobPurchaseOrders purchaseOrders={supply.purchaseOrders} linked={linked} className="border-t border-slate-100 px-5 py-2.5" />
    </>
  );
}

/**
 * What a job costs us, without GST: its goods at their purchase price, the freight that brought
 * them in, shared out by weight, and the costs entered by hand. Figures that are missing are
 * named and left out of the total. For operations and the managers only.
 */
export function JobCostCard({
  cost,
  entry,
  actions,
}: {
  cost: JobCostView;
  /** For finance: the button that enters a cost by hand. */
  entry?: ReactNode;
  /** For finance: what can be done with a cost entered by hand. */
  actions?: (m: JobCostView['manual'][number]) => ReactNode;
}) {
  const row = (key: string, label: ReactNode, amount: ReactNode, extra?: ReactNode) => (
    <li key={key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-5 py-2 text-sm">
      <div className="min-w-0 text-slate-700">{label}</div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="tabular-nums text-slate-900">{amount}</span>
        {extra}
      </div>
    </li>
  );
  // Why a line costs more units than the job needs: what its list asks for, less what comes another way.
  const beyond = (g: JobCostView['goods'][number]) => [g.writtenOff > 0 ? t('{n} written off', { n: g.writtenOff }) : '', g.extra > 0 ? t('{n} more than needed went to the site', { n: g.extra }) : ''].filter(Boolean).join(t(', '));
  const empty = cost.goods.length === 0 && cost.freight.length === 0 && cost.manual.length === 0;
  return (
    <Card id="cost">
      <CardHeader
        title={t('What this job costs us')}
        description={t('Without GST. The goods at their purchase price, the freight that brought them in shared out by weight, and the costs finance enters by hand. Sales does not see this.')}
        actions={entry}
      />
      {empty ? (
        <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing to cost yet: no goods are listed and no cost has been entered.')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {cost.goods.map((g, i) =>
            row(
              `g${i}`,
              <>
                {g.units} × {g.name}
                {beyond(g) && <span className="text-slate-500"> {t('({items})', { items: beyond(g) })}</span>}
                {g.priceCents !== null && <span className="text-slate-500">{' '}{t('at {amount}', { amount: formatCents(g.priceCents) })}</span>}
                {g.priceFixed && <span className="text-xs text-slate-500">{' '}{t('· price fixed at the final payment')}</span>}
              </>,
              g.amountCents !== null ? formatCents(g.amountCents) : <span className="text-amber-700">{t('No price')}</span>,
            ),
          )}
          {cost.freight.map((f, i) => row(`f${i}`, <>{t('Freight in: {label}', { label: retell(f.label) })}</>, formatCents(f.amountCents)))}
          {cost.manual.map((m) =>
            row(
              m.id,
              <>
                {t(JOB_COST_KIND_LABEL[m.kind])}
                {m.note && <span className="text-slate-500"> · {m.note}</span>}
              </>,
              formatCents(m.amountCents),
              actions?.(m),
            ),
          )}
          <li className="flex items-center justify-between gap-3 bg-slate-50/60 px-5 py-2.5 text-sm font-semibold text-slate-900">
            <span>{cost.warnings.length > 0 ? t('Total so far') : t('Total')}</span>
            <span className="tabular-nums">{formatCents(cost.totalCents)}</span>
          </li>
        </ul>
      )}
      {(cost.warnings.length > 0 || cost.notes.length > 0 || (cost.pricesFixedAt && cost.goods.some((g) => g.priceFixed))) && (
        <CardBody className="space-y-2 border-t border-slate-100">
          {cost.warnings.length > 0 && (
            <Alert tone="amber" title={t('Not in the total yet')}>
              <ul className="list-disc space-y-0.5 pl-4">
                {cost.warnings.map((w) => (
                  <li key={w}>{retell(w)}</li>
                ))}
              </ul>
            </Alert>
          )}
          {cost.notes.map((n) => (
            <p key={n} className="text-xs text-slate-500">
              {retell(n)}
            </p>
          ))}
          {cost.pricesFixedAt && cost.goods.some((g) => g.priceFixed) && <p className="text-xs text-slate-500">{t('The prices of the goods were fixed when the final payment came in, {date}. Until then they follow the catalogue.', { date: fmtDate(cost.pricesFixedAt) })}</p>}
        </CardBody>
      )}
    </Card>
  );
}

/** How the payment of a purchase order stands. */
export function PaymentBadge({ po }: { po: { payment: PaymentState; payBy: Date; paidOn: Date | null } }) {
  if (po.payment === 'PAID') return <Badge tone="green">{t('Paid {date}', { date: formatDateOnly(po.paidOn) })}</Badge>;
  if (po.payment === 'OVERDUE') return <Badge tone="red">{t('Overdue since {date}', { date: formatDateOnly(po.payBy) })}</Badge>;
  if (po.payment === 'DUE_SOON') return <Badge tone="amber">{t('Pay by {date}', { date: formatDateOnly(po.payBy) })}</Badge>;
  return <span className="text-slate-700">{t('Pay by {date}', { date: formatDateOnly(po.payBy) })}</span>;
}

const NOTICE_TONE: Record<NoticeView['status'], Tone> = { PENDING: 'amber', SENT: 'green', FAILED: 'red', SKIPPED: 'slate' };
const NOTICE_STATUS: Record<NoticeView['status'], string> = { PENDING: 'On its way', SENT: 'Sent', FAILED: 'Not sent', SKIPPED: 'Not sent' };

/** What an e-mail that has not gone out yet is waiting for. The background process sends what is due every minute. */
function waitingFor(n: NoticeView, pausedUntil: Date | null): string {
  if (n.note) return retell(n.note);
  const now = Date.now();
  if (pausedUntil && pausedUntil.getTime() > now) return t('On hold until {date}, because the CRM is not getting through to the mail service. It goes out by itself once that works again.', { date: fmtDateTime(pausedUntil) });
  if (n.dueAt && now - n.dueAt.getTime() > 10 * 60_000) return t('This should have gone out by now. Ask an administrator to look under Administration, “Email”, and at the server’s log.');
  // It waits on purpose: the step it follows can still be taken back, and then it does not go.
  if (n.dueAt && n.dueAt.getTime() - now > 2 * 60_000) return t('Goes out {date}. Until then the step it follows can be taken back, and it does not go.', { date: fmtDateTime(n.dueAt) });
  return t('Goes out within a minute or two. This page shows it by itself.');
}

/**
 * The e-mails that go to the customer by themselves, newest first. With `retry`, one that did
 * not go out can be sent again; null for one that is not the reader's to send. `pausedUntil`:
 * when the CRM next turns to the mail service, while it is holding back.
 */
export function NoticeList({ notices, pausedUntil, retry }: { notices: NoticeView[]; pausedUntil: Date | null; retry?: (notice: NoticeView) => (() => Promise<ActionResult>) | null }) {
  if (notices.length === 0) return <p className="px-5 py-3 text-sm text-slate-500">{t('Nothing has gone to the customer from here yet.')}</p>;
  return (
    <>
      {notices.some((n) => n.status === 'PENDING') && <RefreshSoon />}
      <ul className="divide-y divide-slate-100">
        {notices.map((n) => {
          const again = n.status === 'FAILED' || n.status === 'SKIPPED' ? retry?.(n) : null;
          return (
            <li key={n.id} className="px-5 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-900">{t(n.kindLabel)}</span>
                <Badge tone={NOTICE_TONE[n.status]}>{t(NOTICE_STATUS[n.status])}</Badge>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {n.status === 'SENT' ? t('Sent {date}', { date: fmtDateTime(n.sentAt) }) : t('Written {date}', { date: fmtDateTime(n.createdAt) })}
                {n.toAddress ? t(' · to {toAddress}', { toAddress: n.toAddress }) : ''}
              </p>
              {(n.status === 'PENDING' || (n.note && n.status !== 'SENT')) && (
                <p className={cx('mt-1.5 rounded-md px-3 py-2', n.status === 'FAILED' ? 'bg-red-50 text-red-800' : 'bg-slate-50 text-slate-600')}>{n.status === 'PENDING' ? waitingFor(n, pausedUntil) : retell(n.note)}</p>
              )}
              {n.subject && (
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-xs font-medium text-brand-700 hover:underline">{t('Read it')}</summary>
                  <div className="mt-1.5 rounded-md bg-slate-50 px-3 py-2">
                    <p className="font-medium text-slate-900">{n.subject}</p>
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">{n.body}</p>
                  </div>
                </details>
              )}
              {again && (
                <div className="mt-2">
                  <ActionButton action={again} size="sm">
                    {t('Send again')}
                  </ActionButton>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** How an open balance stands: whose move it is, and since when or by when. */
export function BalanceState({ b }: { b: { dueOn: Date | null; overdue: boolean; withSalesAt: Date | null; paidSaidAt: Date | null; nothingDue?: boolean } }) {
  if (b.paidSaidAt) return <Badge tone="amber">{t('To check: sales says it is paid')}</Badge>;
  if (b.nothingDue) return <Badge tone="amber">{t('Nothing left to pay')}</Badge>;
  return (
    <>
      {b.withSalesAt ? <Badge tone={b.overdue ? 'red' : 'blue'}>{t('With the salesperson')}</Badge> : <Badge>{t('Customer asked')}</Badge>}
      <div className="mt-0.5 text-xs text-slate-500">{b.withSalesAt ? t('Since {date}', { date: fmtDate(b.withSalesAt) }) : b.dueOn ? t('Due by {date}', { date: formatDateOnly(b.dueOn) }) : ''}</div>
    </>
  );
}

/** What follows the installation: the balance, which the customer is asked for when the job is done, the certificate of compliance, and the rebate where the job comes with one. */
export function AfterInstallation({ view, extra }: { view: OperationsView; extra?: [label: ReactNode, value: ReactNode][] }) {
  const { balance, rebate } = view;
  return (
    <Dl
      rows={[
        [t('Job done'), fmtDate(view.jobDoneAt)],
        [
          t('Balance'),
          view.completedAt ? (
            <span key="b">
              {balance.amountCents !== null ? balance.receivedOn ? t('Received: {amount} on {date}', { amount: formatCents(balance.amountCents), date: formatDateOnly(balance.receivedOn) }) : t('Received: {amount}', { amount: formatCents(balance.amountCents) }) : balance.receivedOn ? t('Received on {date}', { date: formatDateOnly(balance.receivedOn) }) : t('Received')}
            </span>
          ) : (
            <span key="b" className="flex flex-wrap items-center gap-2">
              {balance.askedCents === 0
                ? t('Nothing is left to pay')
                : balance.askedCents !== null
                  ? t('{amount}, due by {date}', { amount: formatCents(balance.askedCents), date: formatDateOnly(balance.dueOn) })
                  : t('Due by {date}', { date: formatDateOnly(balance.dueOn) })}
              {balance.paidSaidAt ? (
                <Badge tone="amber">{balance.paidSaidBy ? t('To check: {name} says it is paid', { name: balance.paidSaidBy }) : t('To check: sales says it is paid')}</Badge>
              ) : balance.askedCents === 0 ? null : balance.withSalesAt ? (
                <Badge tone={balance.overdue ? 'red' : 'blue'}>{t('With the salesperson since {date}', { date: fmtDate(balance.withSalesAt) })}</Badge>
              ) : (
                <Badge>{t('The customer has been asked')}</Badge>
              )}
            </span>
          ),
        ],
        [t('Certificate of compliance'), balance.certificateOnFile ? t('On file') : t('Not filed yet')],
        ...(balance.note ? ([[t('Note on the payment'), <span key="n" className="whitespace-pre-wrap">{balance.note}</span>]] as [ReactNode, ReactNode][]) : []),
        [
          t('Rebate'),
          !rebate.applies ? (
            t('No rebate on this job')
          ) : rebate.appliedAt ? (
            <span key="r" className="flex flex-wrap items-center gap-2">
              {[t('Applied for on {date}', { date: fmtDate(rebate.appliedAt) }), rebate.amountCents !== null ? formatCents(rebate.amountCents) : null, rebate.method ? t(REBATE_METHOD_LABEL[rebate.method].toLowerCase()) : null].filter(Boolean).join(' · ')}
              {rebate.receivedAt ? <Badge tone="green">{t('Received {date}', { date: fmtDate(rebate.receivedAt) })}</Badge> : <Badge>{t('Not received yet')}</Badge>}
            </span>
          ) : (
            <span key="r" className="flex flex-wrap items-center gap-2">
              {t('Not applied for yet')}
              {rebate.overdue && <Badge tone="amber">{t('Due|rebate')}</Badge>}
            </span>
          ),
        ],
        ...(view.completedAt ? ([[t('Job closed'), fmtDateTime(view.completedAt)]] as [ReactNode, ReactNode][]) : []),
        ...(extra ?? []),
      ]}
    />
  );
}

/** What operations wrote about the job, newest first. */
export function OpsNotes({ notes }: { notes: OperationsView['notes'] }) {
  if (notes.length === 0) return <p className="text-sm text-slate-500">{t('No notes yet.')}</p>;
  return (
    <ul className="space-y-2">
      {notes.map((n) => (
        <li key={n.id} className="rounded-md bg-slate-50 px-3 py-2 text-sm">
          <p className="whitespace-pre-wrap text-slate-800">{n.body}</p>
          <p className="mt-1 text-xs text-slate-500">
            {n.by} · {fmtDateTime(n.at)}
          </p>
        </li>
      ))}
    </ul>
  );
}
