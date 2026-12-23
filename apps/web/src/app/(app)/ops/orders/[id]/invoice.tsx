import Link from 'next/link';
import { can, type OrderInvoices } from '@bluven/core';
import { rich, t } from '#i18n';
import { InvoiceReading } from '@/components/invoices';
import type { OpsOrder } from './order';

/** The invoice of the order, for operations to read. Finance makes and sends it. */
export function InvoiceTab({ o, invoices }: { o: OpsOrder; invoices: OrderInvoices }) {
  return (
    <div className="max-w-3xl space-y-4">
      {can(o.user, 'finance.invoices') && (
        <p className="text-sm text-slate-600">
          {rich(t('You are also in finance: <a>make, send or replace it there</a>.'), { a: (c) => <Link href={`/finance/orders/${o.order.id}`} className="font-medium text-brand-700 hover:underline">{c}</Link> })}
        </p>
      )}
      <InvoiceReading invoices={invoices} closed={o.order.stage === 'COMPLETED'} />
    </div>
  );
}
