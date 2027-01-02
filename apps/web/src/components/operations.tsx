// How a job stands with operations, shown the same way to operations (who change it) and to the
// salesperson and the managers (who read it).
import type { ReactNode } from 'react';
import { JOB_COST_KIND_LABEL, formatCents, type JobCostView, type NoticeView, type OperationsView, type PaymentState } from '@bluven/core';
import { retell, t } from '#i18n';
import { ActionButton } from '@/components/client';
import { RefreshSoon } from '@/components/refresh-soon';
import { Alert, Badge, Card, CardBody, CardHeader, cx, type Tone } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly } from '@/lib/fmt';
import type { ActionResult } from '@/lib/action-types';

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
        description={t('Without GST. The goods at what their purchase order or the catalogue says, the freight that brought them in shared out by weight, and the costs finance enters by hand. Sales does not see this.')}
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
                {g.prices && (
                  <span className="text-slate-500">
                    {' '}
                    {g.prices.map((p) => (p.priceCents === null ? t('{n} without a price', { n: p.units }) : t('{n} at {amount}', { n: p.units, amount: formatCents(p.priceCents) }))).join(t(', '))}
                  </span>
                )}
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
