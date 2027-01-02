// The ledger of the stock: a row for every time something came onto a shelf or left it. The page of
// a model and that of a warehouse show the same rows, each without what the page is about already.
import Link from 'next/link';
import type { LedgerPage, LedgerRow } from '@bluven/core';
import { retell, t } from '#i18n';
import { cx } from '@/components/ui';
import { clauses, fmtDate, fmtDateTime, formatDateOnly } from '@/lib/fmt';

const jobHref = (orderId: string): string => `/ops/orders/${orderId}?tab=goods#equipment`;

/** What it was: the step with the purchase order it was on, then the job, what was counted, and what somebody wrote. */
function What({ row: r }: { row: LedgerRow }) {
  const label = retell(r.label);
  const note = clauses(r.counted !== null ? t('{n} were on the shelf', { n: r.counted }) : '', r.note ? retell(r.note) : '');
  return (
    <>
      <span className="text-slate-900">
        {label}
        {r.document && (
          <>
            {t(', |between clauses')}
            {r.purchaseOrderId ? (
              <Link href={`/ops/purchasing/${r.purchaseOrderId}`} className="font-medium text-brand-700 hover:underline">
                {t('PO {poNumber}', { poNumber: r.document })}
              </Link>
            ) : (
              t('PO {poNumber}', { poNumber: r.document })
            )}
          </>
        )}
      </span>
      {r.job && (
        <span className="block text-xs text-slate-500">
          <Link href={jobHref(r.job.orderId)} className="font-medium text-brand-700 hover:underline">
            {r.job.orderNo}
          </Link>{' '}
          {r.job.customerName}
        </span>
      )}
      {note && <span className="block text-xs break-words text-slate-500">{note}</span>}
    </>
  );
}

/** A change of stock, with its sign. */
const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/**
 * A page of the ledger, the latest first. `of`: what the page is about, which its rows then do not
 * repeat. The balance is that of the item at the warehouses the page is about. On a telephone the
 * day, the place and the person stand under what it was, so that both numbers stay in sight.
 */
export function LedgerTable({ ledger, of }: { ledger: LedgerPage; of: 'MODEL' | 'WAREHOUSE' }) {
  if (ledger.rows.length === 0) return <p className="px-5 py-3.5 text-sm text-slate-500">{t('Nothing has come or gone yet.')}</p>;
  const head = 'py-2.5 font-medium whitespace-nowrap';
  return (
    <table className="w-full table-fixed border-collapse text-left text-sm">
      <colgroup>
        <col className="hidden w-36 md:table-column" />
        <col />
        <col className="hidden w-[22%] md:table-column" />
        <col className="w-16 md:w-24" />
        <col className="w-20" />
        <col className="hidden w-36 md:table-column" />
      </colgroup>
      <thead>
        <tr className="border-b border-slate-200 text-xs text-slate-500">
          <th scope="col" className={cx(head, 'hidden pr-3 pl-5 md:table-cell')}>
            {t('Day|stock')}
          </th>
          <th scope="col" className={cx(head, 'pr-3 pl-5 md:pl-3')}>
            {t('What it was')}
          </th>
          <th scope="col" className={cx(head, 'hidden px-3 md:table-cell')}>
            {of === 'MODEL' ? t('Warehouse') : t('Goods')}
          </th>
          <th scope="col" className={cx(head, 'px-3 text-right')}>
            {t('In and out')}
          </th>
          <th scope="col" className={cx(head, 'pr-5 pl-3 text-right md:pr-3')}>
            {t('Balance|stock')}
          </th>
          <th scope="col" className={cx(head, 'hidden pr-5 pl-6 md:table-cell')}>
            {t('By|who')}
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {ledger.rows.map((r) => {
          const day = (
            <time dateTime={(r.happenedOn ?? r.at).toISOString()} title={t('Entered {when}', { when: fmtDateTime(r.at) })}>
              {r.happenedOn ? formatDateOnly(r.happenedOn) : fmtDate(r.at)}
            </time>
          );
          const where =
            of === 'MODEL' ? (
              <Link href={`/ops/purchasing/stock/${r.warehouseId}`} className="hover:text-brand-700 hover:underline">
                {r.warehouse}
              </Link>
            ) : (
              <Link href={`/ops/purchasing/stock/models/${r.equipmentId}`} className="hover:text-brand-700 hover:underline">
                {r.equipment}
              </Link>
            );
          return (
            <tr key={r.id} className="transition-colors hover:bg-slate-50/70">
              <td className="hidden py-3 pr-3 pl-5 align-top whitespace-nowrap text-slate-500 md:table-cell">{day}</td>
              <td className="py-3 pr-3 pl-5 align-top md:pl-3">
                <What row={r} />
                <span className="mt-0.5 block text-xs break-words text-slate-500 md:hidden">
                  {day} · {where}
                  {r.by && ` · ${r.by}`}
                </span>
              </td>
              <td className={cx('hidden px-3 py-3 align-top break-words md:table-cell', of === 'MODEL' ? 'text-slate-700' : 'text-slate-900')}>{where}</td>
              <td className={cx('px-3 py-3 text-right align-top tabular-nums', r.quantity > 0 ? 'font-medium text-emerald-700' : r.quantity < 0 ? 'font-medium text-red-600' : 'text-slate-400')}>{signed(r.quantity)}</td>
              <td className="py-3 pr-5 pl-3 text-right align-top font-medium text-slate-900 tabular-nums md:pr-3">{r.balance}</td>
              <td className="hidden py-3 pr-5 pl-6 align-top break-words text-slate-500 md:table-cell">{r.by ?? '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
