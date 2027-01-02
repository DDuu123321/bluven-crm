import Link from 'next/link';
import type { ReactNode } from 'react';
import { INVOICE_PAYMENT_LABEL, formatCents, type InvoiceOutlook, type InvoiceView, type OrderInvoices } from '@bluven/core';
import { retell, rich, t } from '#i18n';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { Alert, Badge, Card, CardBody, CardHeader, Dl, buttonClass } from './ui';

/** Whether the customer has the invoice, or that it no longer counts. */
export function InvoiceBadge({ invoice }: { invoice: InvoiceView }) {
  if (invoice.isVoid) return <Badge>{t('Void')}</Badge>;
  if (invoice.sending) return <Badge tone="blue">{t('On its way')}</Badge>;
  if (invoice.problem) return <Badge tone="red">{t('Not sent')}</Badge>;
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

/** The invoice of an order that counts, to read. `children`: what can be done with it. */
export function InvoiceCard({ invoice, description, children }: { invoice: InvoiceView; description?: ReactNode; children?: ReactNode }) {
  return (
    <Card id="invoice">
      <CardHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('Invoice {number}', { number: invoice.number })}
            <InvoiceBadge invoice={invoice} />
          </span>
        }
        description={description}
        actions={<InvoiceFile invoice={invoice} className={buttonClass('secondary', 'sm')} />}
      />
      {invoice.problem && (
        <CardBody className="border-b border-slate-100">
          <Alert tone="amber" title={t('The customer has not got it')}>
            {retell(invoice.problem)}
          </Alert>
        </CardBody>
      )}
      {invoice.agreedCents !== null && (
        <CardBody className="border-b border-slate-100">
          <Alert tone="amber" title={t('It is for another amount than the customer agreed to')}>
            {t('The invoice asks for {invoiced}, and with the changes agreed since the price is {agreed}. If the price is right, the invoice has to be voided and made anew.', {
              invoiced: formatCents(invoice.payableCents),
              agreed: formatCents(invoice.agreedCents),
            })}
          </Alert>
        </CardBody>
      )}
      <CardBody>
        <InvoiceFacts invoice={invoice} />
      </CardBody>
      {children && <CardBody className="flex flex-wrap gap-2 border-t border-slate-100">{children}</CardBody>}
    </Card>
  );
}

/** The invoices of an order that were voided. */
export function VoidedInvoices({ voided }: { voided: InvoiceView[] }) {
  if (voided.length === 0) return null;
  return (
    <Card>
      <CardHeader title={t('Voided invoices')} description={t('Kept on record with their numbers.')} />
      <ul className="divide-y divide-slate-100">
        {voided.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-slate-700">{v.number}</span> <span className="tabular-nums text-slate-500">{formatCents(v.payableCents)}</span>
              <span className="block text-xs text-slate-500">
                {t('Issued {date}', { date: formatDateOnly(v.issuedOn) })} · {v.voidReason}
              </span>
            </span>
            <InvoiceFile invoice={v} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The order's invoice for those who read it: operations and the managers. Finance makes and sends it. */
export function InvoiceReading({ invoices, closed }: { invoices: OrderInvoices; closed: boolean }) {
  const { live, voided, outlook, held } = invoices;
  return (
    <div className="space-y-4">
      {live ? (
        <InvoiceCard invoice={live} description={t('Finance makes, sends and replaces the invoice.')} />
      ) : (
        <Card id="invoice">
          <CardHeader
            title={t('No invoice yet')}
            description={
              outlook.automatic && !closed && outlook.missing === null
                ? t('The CRM makes it and sends it to the customer by itself once the final payment is confirmed.')
                : t('Finance makes it and sends it to the customer.')
            }
          />
          {closed && held && <CardBody className="text-sm text-slate-600">{retell(held)}</CardBody>}
        </Card>
      )}
      <VoidedInvoices voided={voided} />
    </div>
  );
}

/** What is still to pay of an invoice. */
export function InvoiceBalance({ cents }: { cents: number }) {
  if (cents === 0) return <span className="text-emerald-700">{t('Paid in full')}</span>;
  if (cents < 0) return <span className="text-red-700">{t('{amount} too much', { amount: formatCents(-cents) })}</span>;
  return <span className="tabular-nums">{formatCents(cents)}</span>;
}

/** Said while no invoice can be made: the company's name and ABN are not there yet. `admin`: the reader can fill them in. */
export function CompanyDetailsMissing({ admin }: { admin: boolean }) {
  return (
    <Alert tone="amber" title={t('The company’s details are missing')}>
      {admin
        ? rich(t('An invoice needs the company’s name and ABN. Fill them in under <a>Company details</a>.'), { a: (c) => <Link href="/settings/company" className="font-medium underline">{c}</Link> })
        : t('An invoice needs the company’s name and ABN. An administrator fills them in under Administration, “Company details”.')}
    </Alert>
  );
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
      {retell(outlook.missing)} {t('That does not hold this step up: confirm the payment, and make the invoice afterwards.')}
    </Alert>
  );
}
