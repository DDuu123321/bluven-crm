import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DEPOSIT_METHOD_LABEL, can, financeHref, formatAddress, formatCents, fullName, invoiceOutlooks, listDeposits, listFinalPayments, listPendingRefunds } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { InvoiceHint } from '@/components/invoices';
import { Badge, Card, CardHeader, EmptyState, Input, Label, PageHeader, Table, Tabs, Td, Textarea } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly, inputDate, relativeTime } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { finalPaymentAction } from '../ops/actions';
import { markRefundedAction } from './actions';

export const generateMetadata = pageTitle('Payments');

const TABS = ['deposits', 'final', 'closed', 'refunds'] as const;
type Tab = (typeof TABS)[number];

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'finance.deposits')) notFound();
  const sp = await searchParams;
  const requested = one(sp.tab) as Tab | undefined;
  const tab: Tab = requested && TABS.includes(requested) ? requested : 'deposits';
  const [due, refunds] = await Promise.all([listFinalPayments(ctx, 'DUE'), listPendingRefunds(ctx)]);
  const [received, recorded] = tab === 'deposits' ? await Promise.all([listDeposits(ctx, 'RECEIVED'), listDeposits(ctx, 'PENDING')]) : [[], []];
  const closed = tab === 'closed' ? await listFinalPayments(ctx, 'RECEIVED') : [];
  // What happens with each invoice when its final payment is confirmed here.
  const outlooks = tab === 'final' ? await invoiceOutlooks(ctx.db, due.map((p) => p.orderId)) : null;
  const now = new Date();
  const today = inputDate(now);

  return (
    <>
      <PageHeader
        title={t('Payments')}
        description={t('The money of each order: the deposit, which operations confirms when it accepts the order, and the final payment after the installation. You are told when either has arrived. A final payment can be confirmed here or by operations, and that closes the job.')}
      />
      <Tabs
        current={tab}
        tabs={[
          { key: 'deposits', label: t('Deposits'), href: '/finance' },
          { key: 'final', label: t('Balances due'), href: '/finance?tab=final', count: due.length },
          { key: 'closed', label: t('Final payments received'), href: '/finance?tab=closed' },
          { key: 'refunds', label: t('Refunds to pay'), href: '/finance?tab=refunds', count: refunds.length },
        ]}
      />

      {tab === 'deposits' && (
        <div className="space-y-4">
          <Card>
            <CardHeader title={t('Received')} description={t('Confirmed by operations when they accepted the order. Newest first.')} />
            {received.length === 0 ? (
              <EmptyState title={t('No deposit has been confirmed yet')} />
            ) : (
              <Table head={[t('Order'), t('Customer'), t('Amount'), t('Paid by'), t('Confirmed'), '']}>
                {received.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/60">
                    <Td className="font-medium text-slate-900">{d.order.orderNo}</Td>
                    <Td>
                      <div className="text-slate-900">{fullName(d.order.customer)}</div>
                      <div className="text-xs text-slate-500">{formatAddress(d.order.property)}</div>
                    </Td>
                    <Td className="font-medium tabular-nums text-slate-900">{formatCents(d.receivedAmountCents ?? d.amountCents, d.currency)}</Td>
                    <Td className="text-slate-600">{t(DEPOSIT_METHOD_LABEL[d.method])}</Td>
                    <Td className="text-slate-600">
                      {fmtDate(d.decidedAt)}
                      <div className="text-xs text-slate-500">{d.decidedBy?.name}</div>
                    </Td>
                    <Td className="text-right">
                      <Link href={`/finance/deposits/${d.id}`} className="text-sm font-medium text-brand-700 hover:underline">
                        {t('Open')}
                      </Link>
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          <Card>
            <CardHeader title={t('Recorded by sales, not confirmed yet')} description={t('The salesperson has filed the proof of payment. Operations confirms that the money has arrived when they accept the order.')} />
            {recorded.length === 0 ? (
              <EmptyState title={t('Nothing is waiting to be confirmed')} />
            ) : (
              <Table head={[t('Order'), t('Customer'), t('Amount'), t('Paid by'), t('Recorded'), '']}>
                {recorded.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/60">
                    <Td className="font-medium text-slate-900">{d.order.orderNo}</Td>
                    <Td>
                      <div className="text-slate-900">{fullName(d.order.customer)}</div>
                      <div className="text-xs text-slate-500">{formatAddress(d.order.property)}</div>
                    </Td>
                    <Td className="font-medium tabular-nums text-slate-900">{formatCents(d.amountCents, d.currency)}</Td>
                    <Td className="text-slate-600">{t(DEPOSIT_METHOD_LABEL[d.method])}</Td>
                    <Td className="text-slate-600">
                      <span title={fmtDateTime(d.submittedAt)}>{relativeTime(d.submittedAt, now)}</span>
                      <div className="text-xs text-slate-500">{d.submittedBy?.name ?? (d.method === 'GATEWAY' ? t('Pylon') : '')}</div>
                    </Td>
                    <Td className="text-right">
                      <Link href={`/finance/deposits/${d.id}`} className="text-sm font-medium text-brand-700 hover:underline">
                        {t('Open')}
                      </Link>
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      )}

      {tab === 'final' && (
        <Card>
          {due.length === 0 ? (
            <EmptyState title={t('No balance is due')}>{t('A job appears here when operations marks the installation as done, and leaves when its final payment has arrived. The customer is asked for the balance once the certificate of compliance is on file.')}</EmptyState>
          ) : (
            <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Balance'), t('Job done'), t('Asked for'), '']}>
              {due.map((p) => (
                <tr key={p.orderId} className="hover:bg-slate-50/60">
                  <Td>
                    <Link href={financeHref(p.orderId)} className="font-medium text-brand-700 hover:underline">
                      {p.orderNo}
                    </Link>
                  </Td>
                  <Td className="text-slate-900">{p.customerName}</Td>
                  <Td className="text-slate-600">{p.salesperson}</Td>
                  <Td className="tabular-nums text-slate-900">
                    {p.balanceCents !== null ? formatCents(p.balanceCents) : <span className="text-slate-400">{t('Not known')}</span>}
                    {p.totalCents !== null && p.depositCents !== null && (
                      <div className="text-xs text-slate-500">
                        {t('{amount} less {amount2} deposit', { amount: formatCents(p.totalCents), amount2: formatCents(p.depositCents) })}
                      </div>
                    )}
                  </Td>
                  <Td className="text-slate-600">{fmtDate(p.jobDoneAt)}</Td>
                  <Td className="text-slate-700">
                    {p.askedAt ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {fmtDate(p.askedAt)}
                          {p.overdue && <Badge tone="red">{t('Overdue')}</Badge>}
                        </div>
                        <div className="text-xs text-slate-500">{t('Due by {date}', { date: formatDateOnly(p.balanceDueOn) })}</div>
                      </>
                    ) : (
                      <span className="text-slate-400">{t('Not yet')}</span>
                    )}
                  </Td>
                  <Td className="text-right">
                    <Modal trigger={t('Final payment received')} title={t('Final payment for {orderNo}', { orderNo: p.orderNo })} size="sm" description={t('Say this once the balance is in the account. The job is closed, and operations, the salesperson and the managers can see it.')}>
                      <ActionForm action={finalPaymentAction.bind(null, p.orderId)} className="space-y-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <Label htmlFor={`amount-${p.orderId}`} optional>
                              {t('Amount received ($)')}
                            </Label>
                            <Input id={`amount-${p.orderId}`} name="amount" inputMode="decimal" />
                            <FieldError name="amount" />
                          </div>
                          <div>
                            <Label htmlFor={`on-${p.orderId}`}>{t('Received on')}</Label>
                            <Input id={`on-${p.orderId}`} name="receivedOn" type="date" required defaultValue={today} max={today} />
                            <FieldError name="receivedOn" />
                          </div>
                        </div>
                        <div>
                          <Label htmlFor={`note-${p.orderId}`} optional>
                            {t('Note')}
                          </Label>
                          <Textarea id={`note-${p.orderId}`} name="note" rows={2} placeholder={t('Bank reference, or anything unusual about the payment')} />
                        </div>
                        <InvoiceHint outlook={outlooks?.get(p.orderId)} />
                        <FormMessage />
                        <div className="flex justify-end gap-2">
                          <CancelButton />
                          <SubmitButton pendingLabel={t('Closing…')}>{t('Close the job')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </Modal>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'closed' && (
        <Card>
          {closed.length === 0 ? (
            <EmptyState title={t('No final payment has been received yet')} />
          ) : (
            <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Received'), t('On'), t('Note')]}>
              {closed.map((p) => (
                <tr key={p.orderId}>
                  <Td>
                    <Link href={financeHref(p.orderId)} className="font-medium text-brand-700 hover:underline">
                      {p.orderNo}
                    </Link>
                  </Td>
                  <Td className="text-slate-900">{p.customerName}</Td>
                  <Td className="text-slate-600">{p.salesperson}</Td>
                  <Td className="tabular-nums text-slate-900">{p.receivedCents !== null ? formatCents(p.receivedCents) : <span className="text-slate-400">{t('Amount not recorded')}</span>}</Td>
                  <Td className="text-slate-600">{formatDateOnly(p.receivedOn)}</Td>
                  <Td className="max-w-sm whitespace-pre-wrap text-slate-600">{p.note}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'refunds' && (
        <Card>
          {refunds.length === 0 ? (
            <EmptyState title={t('No refunds to pay')}>{t('Orders cancelled after a deposit, where the refund was marked as still to be paid, appear here.')}</EmptyState>
          ) : (
            <Table head={[t('Order'), t('Customer'), t('Deposit'), t('Cancelled'), t('Reason'), '']}>
              {refunds.map((o) => {
                const dep = o.deposits[0];
                return (
                  <tr key={o.id}>
                    <Td className="font-medium text-slate-900">{o.orderNo}</Td>
                    <Td className="text-slate-700">{fullName(o.customer)}</Td>
                    <Td className="tabular-nums text-slate-700">
                      {dep ? formatCents(dep.receivedAmountCents ?? dep.amountCents, dep.currency) : <span className="text-slate-300">—</span>}
                      {dep?.status === 'PENDING' && <div className="text-xs text-amber-700">{t('never confirmed as received')}</div>}
                    </Td>
                    <Td className="text-slate-600">{fmtDate(o.cancelledAt)}</Td>
                    <Td className="max-w-sm whitespace-pre-wrap text-slate-600">{o.cancelNote}</Td>
                    <Td className="text-right">
                      <ActionButton action={markRefundedAction.bind(null, o.id)} size="sm" confirm={t('Mark the refund for {orderNo} as paid?', { orderNo: o.orderNo })}>
                        {t('Mark as refunded')}
                      </ActionButton>
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
