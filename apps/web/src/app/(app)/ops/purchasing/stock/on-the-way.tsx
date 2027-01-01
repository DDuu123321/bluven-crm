import Link from 'next/link';
import type { TransferRow } from '@bluven/core';
import { t } from '#i18n';
import { cx } from '@/components/ui';
import { formatDateOnly } from '@/lib/fmt';
import { TransferSteps } from '../../transfers';

/** Goods brought over from one warehouse to another, or to a customer: what they are, where they go, and what can be done with them. */
export function TransferList({ rows }: { rows: TransferRow[] }) {
  return (
    <ul className="divide-y divide-slate-100">
      {rows.map((x) => (
        <li key={x.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-3 text-sm">
          <div className="min-w-0">
            <p className="text-slate-900">
              {x.quantity} × {x.equipment}
            </p>
            <p className="text-xs text-slate-500">
              {x.to ? t('From {from} to {to}', { from: x.from.name, to: x.to.name }) : t('From {from} to the customer', { from: x.from.name })}
              {' · '}
              {x.job ? (
                <Link href={`/ops/orders/${x.job.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                  {x.job.orderNo}, {x.job.customerName}
                </Link>
              ) : (
                t('For stock')
              )}
            </p>
            <p className={cx('text-xs', x.late ? 'font-medium text-red-700' : 'text-slate-500')}>
              {x.arrivedOn
                ? t('Came in {date}', { date: formatDateOnly(x.arrivedOn) })
                : x.expectedOn
                  ? x.late
                    ? t('Should have come {date}', { date: formatDateOnly(x.expectedOn) })
                    : t('Expected {date}', { date: formatDateOnly(x.expectedOn) })
                  : t('On the way since {date}', { date: formatDateOnly(x.sentOn) })}
            </p>
            {x.note && <p className="text-xs text-slate-500">{x.note}</p>}
          </div>
          {(!x.arrivedOn || x.canUndo) && (
            <div className="flex shrink-0 items-center gap-1.5">
              <TransferSteps transfer={{ id: x.id, quantity: x.quantity, equipment: x.equipment, from: x.from.name, sentOn: x.sentOn, expectedOn: x.expectedOn, arrivedOn: x.arrivedOn }} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
