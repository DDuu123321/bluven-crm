import { INVOICE_PAYMENT_LABEL, formatCents, type InvoiceOutlook, type InvoiceView } from '@bluven/core';
import { retell, t } from '#i18n';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { Alert, Badge, Dl } from './ui';

/** Whether the customer has the invoice, or that it no longer counts. */
export function InvoiceBadge({ invoice }: { invoice: InvoiceView }) {
  if (invoice.isVoid) return <Badge>{t('Void')}</Badge>;
  if (invoice.sending) return <Badge tone="blue">{t('On its way')}</Badge>;
  return invoice.sentAt ? <Badge tone="green">{t('Sent|letter')}</Badge> : <Badge tone="amber">{t('Not sent yet')}</Badge>;
}

/** What stands on an invoice, and where it is. */
export function InvoiceFacts({ invoice }: { invoice: InvoiceView }) {
  return (
    <Dl
      rows={[
        [t('Date of issue'), formatDateOnly(invoice.issuedOn)],
        [
          t('Invoice to'),
          <span key="to">
            {invoice.billToName}
            <span className="block whitespace-pre-line text-slate-500">{invoice.billToAddress}</span>
          </span>,
        ],
        [t('For|what'), <span key="for" className="whitespace-pre-line">{invoice.description}</span>],
        ...(invoice.rebateCents > 0
          ? ([
              [t('Price including GST'), formatCents(invoice.priceCents)],
              [t('STC discount'), `-${formatCents(invoice.rebateCents)}`],
            ] as [string, string][])
          : []),
        [t('The customer pays'), <span key="total" className="font-semibold">{formatCents(invoice.payableCents)}</span>],
        [t('GST in it'), formatCents(invoice.gstCents)],
        ...invoice.payments.map((p): [string, string] => [t(INVOICE_PAYMENT_LABEL[p.kind]), p.receivedOn ? t('{amount} on {date}', { amount: formatCents(p.amountCents), date: formatDateOnly(p.receivedOn) }) : formatCents(p.amountCents)]),
        ...(invoice.isVoid ? [] : [[t('Still open|money'), <InvoiceBalance key="open" cents={invoice.balanceCents} />] as [string, React.ReactNode]]),
        [t('Sent to the customer'), invoice.sentAt ? fmtDateTime(invoice.sentAt) : invoice.sending ? t('On its way') : t('Not yet')],
      ]}
    />
  );
}

/** What is still to pay of an invoice. */
export function InvoiceBalance({ cents }: { cents: number }) {
  if (cents === 0) return <span className="text-emerald-700">{t('Paid in full')}</span>;
  if (cents < 0) return <span className="text-red-700">{t('{amount} too much', { amount: formatCents(-cents) })}</span>;
  return <span className="tabular-nums">{formatCents(cents)}</span>;
}

/** The file of an invoice. */
export function InvoiceFile({ invoice, className }: { invoice: InvoiceView; className?: string }) {
  if (!invoice.documentId) return null;
  return (
    <a href={`/api/documents/${invoice.documentId}`} target="_blank" rel="noreferrer" className={className ?? 'text-sm font-medium text-brand-700 hover:underline'}>
      {t('Open the PDF')}
    </a>
  );
}

/** Said where the final payment is confirmed: what happens with the invoice. */
export function InvoiceHint({ outlook }: { outlook: InvoiceOutlook | null | undefined }) {
  if (!outlook) return null;
  if (!outlook.automatic) return <Alert>{t('No invoice goes to the customer by itself: that e-mail is switched off in the settings.')}</Alert>;
  if (outlook.number) return <Alert>{t('The customer gets the invoice {number} by e-mail, with this payment on it.', { number: outlook.number })}</Alert>;
  if (outlook.missing === null) return <Alert>{t('The CRM makes the invoice and e-mails it to the customer.')}</Alert>;
  return (
    <Alert tone="amber" title={t('No invoice goes out by itself')}>
      {retell(outlook.missing)}
    </Alert>
  );
}
