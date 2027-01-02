import Link from 'next/link';
import { notFound } from 'next/navigation';
import { INVOICE_PAGE, can, companyDetailsComplete, financeHref, formatCents, getCompanyDetails, listInvoices, listInvoicesToMake, listStoppedInXero, listUndeliveredInvoices, orderStatuses, seesInvoiceLists } from '@bluven/core';
import { retell, t } from '#i18n';
import { CompanyDetailsMissing, InvoiceBadge, InvoiceBalance, InvoiceFile, XeroBadge } from '@/components/invoices';
import { RecordCell } from '@/components/record-cells';
import { StandingBadge } from '@/components/status';
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Tabs, Td } from '@/components/ui';
import { fmtDate, formatDateOnly } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';

export const generateMetadata = pageTitle('Invoices');

/** Every invoice, and the jobs that are done and have none. Finance makes them; operations and the managers read them. */
export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!seesInvoiceLists(user)) notFound();
  const makes = can(user, 'finance.invoices');
  const [missing, undelivered, inXero] = await Promise.all([listInvoicesToMake(ctx), listUndeliveredInvoices(ctx), listStoppedInXero(ctx)]);
  const requested = one((await searchParams).tab);
  const tab = requested === 'without' || requested === 'made' ? requested : makes && missing.rows.some((r) => r.missing) ? 'without' : 'made';
  const [made, company] = await Promise.all([tab === 'made' ? listInvoices(ctx) : { rows: [], more: false }, getCompanyDetails(ctx.db)]);
  // How far each job without an invoice is, and which of the invoiced orders have left the line since.
  const statuses = await orderStatuses(ctx.db, tab === 'without' ? missing.rows.map((r) => r.orderId) : made.rows.filter((i) => !i.isVoid && i.sideState !== 'NONE').map((i) => i.orderId), new Date());
  // Once an organisation was connected, its column stays: what is there is there, connected or not.
  const showsXero = inXero.stand.name !== '';
  /** Where this person reads the order and its invoice. */
  const orderHref = (id: string) => (makes ? financeHref(id) : can(user, 'ops.handoffs') ? `/ops/orders/${id}?tab=invoice` : `/orders/${id}?tab=operations#invoice`);

  return (
    <>
      <PageHeader title={t('Invoices')} description={t('The tax invoices for the customers. Finance makes them. Once the final payment is confirmed, the customer gets the invoice by e-mail by itself.')} />
      {!companyDetailsComplete(company) && (
        <div className="mb-4">
          <CompanyDetailsMissing admin={can(user, 'admin.settings')} />
        </div>
      )}
      <Tabs
        current={tab}
        tabs={[
          { key: 'without', label: t('Jobs without an invoice'), href: '/invoices?tab=without', count: missing.rows.length },
          { key: 'made', label: t('Invoices made'), href: '/invoices?tab=made' },
        ]}
      />
      {undelivered.length > 0 && (
        <div className="mb-4">
          <Alert tone="amber" title={undelivered.length === 1 ? t('{n} invoice did not reach its customer', { n: undelivered.length }) : t('{n} invoices did not reach their customers', { n: undelivered.length })}>
            <ul className="mt-1 space-y-1">
              {undelivered.map((u) => (
                <li key={u.number}>
                  {u.number} ·{' '}
                  <Link href={orderHref(u.orderId)} className="font-medium underline">
                    {u.orderNo}
                  </Link>{' '}
                  · {retell(u.reason)}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {inXero.rows.length > 0 && (
        <div className="mb-4">
          <Alert tone="amber" title={inXero.rows.length === 1 ? t('{n} invoice is not right in Xero', { n: inXero.rows.length }) : t('{n} invoices are not right in Xero', { n: inXero.rows.length })}>
            <ul className="mt-1 space-y-1">
              {inXero.rows.map((x) => (
                <li key={x.number}>
                  {x.number} ·{' '}
                  <Link href={orderHref(x.orderId)} className="font-medium underline">
                    {x.orderNo}
                  </Link>{' '}
                  · {retell(x.reason)}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {inXero.stand.on && inXero.stand.hold && (
        <div className="mb-4">
          <Alert tone="amber" title={t('No invoice goes to Xero at the moment')}>
            {retell(inXero.stand.hold)}
          </Alert>
        </div>
      )}
      {tab === 'without' && (
        <Card>
          <CardHeader title={t('Jobs without an invoice')} description={t('The installation is done and the order has no invoice. The longest ago first.')} />
          {missing.rows.length === 0 ? (
            <EmptyState title={t('Every finished job has its invoice')} />
          ) : (
            <Table head={[t('Order'), t('Status'), t('Installed'), t('Accepted proposal'), t('What is to be done'), ...(makes ? [''] : [])]}>
              {missing.rows.map((r) => (
                <tr key={r.orderId}>
                  <RecordCell href={orderHref(r.orderId)} name={r.customerName} code={r.orderNo} />
                  <Td>
                    <StandingBadge status={statuses.get(r.orderId)} stage={r.stage} />
                  </Td>
                  <Td className="text-slate-600">{fmtDate(r.jobDoneAt)}</Td>
                  <Td className="tabular-nums text-slate-900">{r.payableCents !== null ? formatCents(r.payableCents) : <span className="text-slate-400">{t('Not known')}</span>}</Td>
                  <Td className="max-w-sm whitespace-normal text-slate-600">{r.missing ? retell(r.missing) : t('Nothing: the CRM makes and sends it with the final payment.')}</Td>
                  {/* Only where there is something to do by hand: the others are made by the CRM with the final payment. */}
                  {makes && (
                    <Td className="text-right">
                      {r.missing && (
                        <LinkButton href={financeHref(r.orderId)} size="sm" variant="primary">
                          {t('Make the invoice')}
                        </LinkButton>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
      {tab === 'made' && (
        <Card>
          <CardHeader title={t('Invoices made')} description={t('Newest first. One that was wrong is voided and stays in the list with its number.')} />
          {made.rows.length === 0 ? (
            <EmptyState title={t('No invoice has been made yet')} />
          ) : (
            <Table head={[t('Number'), t('Invoice to'), t('Date of issue'), t('Amount'), t('Still open|money'), t('Customer has it'), ...(showsXero ? ['Xero'] : []), '']}>
              {made.rows.map((i) => (
                <tr key={i.id} className={i.isVoid ? 'opacity-60' : ''}>
                  {/* An invoice is read on the page of its order, so its number leads there. */}
                  <RecordCell href={orderHref(i.orderId)} name={i.number} code={i.orderNo}>
                    {!i.isVoid && i.sideState !== 'NONE' && (
                      <div className="mt-1">
                        <StandingBadge status={statuses.get(i.orderId)} stage={i.stage} sideState={i.sideState} />
                      </div>
                    )}
                  </RecordCell>
                  <Td className="text-slate-900">{i.billToName}</Td>
                  <Td className="text-slate-600">{formatDateOnly(i.issuedOn)}</Td>
                  <Td className="tabular-nums text-slate-900">
                    {formatCents(i.payableCents)}
                    <div className="text-xs text-slate-500">{t('GST {amount}', { amount: formatCents(i.gstCents) })}</div>
                  </Td>
                  <Td className="tabular-nums text-slate-700">{i.isVoid ? <span className="text-slate-300">—</span> : <InvoiceBalance cents={i.balanceCents} />}</Td>
                  <Td>
                    <InvoiceBadge invoice={i} />
                    <div className="max-w-48 text-xs whitespace-normal text-slate-500">{i.isVoid ? i.voidReason : fmtDate(i.sentAt)}</div>
                  </Td>
                  {showsXero && (
                    <Td>
                      <XeroBadge mark={i.xero} />
                    </Td>
                  )}
                  <Td className="text-right">
                    <InvoiceFile invoice={i} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
      {(tab === 'made' ? made.more : missing.more) && <p className="mt-3 text-sm text-slate-500">{t('Only {n} are shown.', { n: INVOICE_PAGE })}</p>}
    </>
  );
}
