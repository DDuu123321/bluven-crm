// The ledger of the stock: a row for every time something came onto a shelf or left it. The page of
// a model and that of a warehouse show the same rows, each without what the page is about already.
import Link from 'next/link';
import type { LedgerPage, LedgerRow } from '@bluven/core';
import { retell, t } from '#i18n';
import { Table, Td } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly } from '@/lib/fmt';

const jobHref = (orderId: string): string => `/ops/orders/${orderId}?tab=goods#equipment`;

/** What it was: the step with the purchase order it was on, then the job, what was counted, and what somebody wrote. */
function What({ row: r }: { row: LedgerRow }) {
  const label = retell(r.label);
  const note = [r.counted !== null ? t('{n} were on the shelf', { n: r.counted }) : '', r.note ? retell(r.note) : ''].filter(Boolean).join(t(', '));
  return (
    <>
      <span className="text-slate-900">
        {label}
        {r.document && (
          <>
            {t(', ')}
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
 * repeat. The balance is that of the item at the warehouses the page is about.
 */
export function LedgerTable({ ledger, of }: { ledger: LedgerPage; of: 'MODEL' | 'WAREHOUSE' }) {
  if (ledger.rows.length === 0) return <p className="px-5 py-3.5 text-sm text-slate-500">{t('Nothing has come or gone yet.')}</p>;
  const right = (words: string) => <span className="block text-right">{words}</span>;
  return (
    <Table
      head={[t('Day|stock'), t('What it was'), of === 'MODEL' ? t('Warehouse') : t('Goods'), right(t('In and out')), right(t('Balance|stock')), <span key="by" className="block pl-3">{t('By|who')}</span>]}
      widths={of === 'MODEL' ? ['15%', '37%', '19%', '9%', '8%', '12%'] : ['14%', '30%', '28%', '9%', '8%', '11%']}
      minWidth="46rem"
    >
      {ledger.rows.map((r) => (
        <tr key={r.id}>
          <Td className="whitespace-nowrap text-slate-500">
            <time dateTime={(r.happenedOn ?? r.at).toISOString()} title={t('Entered {when}', { when: fmtDateTime(r.at) })}>
              {r.happenedOn ? formatDateOnly(r.happenedOn) : fmtDate(r.at)}
            </time>
          </Td>
          <Td>
            <What row={r} />
          </Td>
          <Td className="break-words text-slate-700">
            {of === 'MODEL' ? (
              <Link href={`/ops/purchasing/stock/${r.warehouseId}`} className="hover:text-brand-700 hover:underline">
                {r.warehouse}
              </Link>
            ) : (
              <Link href={`/ops/purchasing/stock/models/${r.equipmentId}`} className="text-slate-900 hover:text-brand-700 hover:underline">
                {r.equipment}
              </Link>
            )}
          </Td>
          <Td className={r.quantity > 0 ? 'text-right font-medium text-emerald-700 tabular-nums' : r.quantity < 0 ? 'text-right font-medium text-red-600 tabular-nums' : 'text-right text-slate-400 tabular-nums'}>{signed(r.quantity)}</Td>
          <Td className="text-right font-medium text-slate-900 tabular-nums">{r.balance}</Td>
          <Td className="break-words text-slate-500">
            <span className="block pl-3">{r.by ?? '—'}</span>
          </Td>
        </tr>
      ))}
    </Table>
  );
}
