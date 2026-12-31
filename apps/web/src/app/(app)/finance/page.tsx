import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DEPOSIT_METHOD_LABEL, REFUND_LABEL, can, financeHref, formatAddress, formatCents, fullName, invoiceOutlooks, listDeposits, listFinalPayments, listPaidRefunds, listPendingRefunds, orderStatuses, type DepositRow } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { CorrectFinalPaymentModal, FinalPaymentModal, ReopenFinalPaymentModal } from '@/components/final-payment';
import { StatusCell } from '@/components/status';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Tabs, Td } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly, inputDate, relativeTime } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { markNotRefundedAction, markRefundedAction, noRefundDueAction } from './actions';

export const generateMetadata = pageTitle('Payments');

const TABS = ['deposits', 'final', 'closed', 'refunds'] as const;
type Tab = (typeof TABS)[number];

/** A row the workbench leads to: it comes into view under the page's header, and stands out. */
const ROW = 'scroll-mt-24 target:bg-brand-50';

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
  // How each open balance stands, in the words everybody reads for it.
  const statuses = await orderStatuses(ctx.db, tab === 'final' ? due.map((p) => p.orderId) : [], now);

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
                    <Td className="font-medium text-slate-900">
                      {d.order.orderNo}
                      <OrderEnded order={d.order} />
                    </Td>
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
                    <Td className="font-medium text-slate-900">
                      {d.order.orderNo}
                      <OrderEnded order={d.order} />
                    </Td>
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
            <EmptyState title={t('No balance is due')}>{t('A job appears here when operations marks the installation as done, and leaves when its final payment has arrived. The customer is asked for the balance by the thank-you e-mail; one that is not paid by its day goes to the salesperson.')}</EmptyState>
          ) : (
            <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Balance'), t('Job done'), t('Status'), '']}>
              {due.map((p) => (
                <tr key={p.orderId} id={p.orderId} className={`${ROW} hover:bg-slate-50/60`}>
                  <Td>
                    <Link href={financeHref(p.orderId)} className="font-medium text-brand-700 hover:underline">
                      {p.orderNo}
                    </Link>
                  </Td>
                  <Td className="text-slate-900">{p.customerName}</Td>
                  <Td className="text-slate-600">{p.salesperson}</Td>
                  <Td className="tabular-nums text-slate-900">
                    {p.askedCents !== null ? formatCents(p.askedCents) : p.balanceCents !== null ? formatCents(p.balanceCents) : <span className="text-slate-400">{t('Not known')}</span>}
                    {p.totalCents !== null && p.depositCents !== null && (
                      <div className="text-xs text-slate-500">
                        {t('{amount} less {amount2} deposit', { amount: formatCents(p.totalCents), amount2: formatCents(p.depositCents) })}
                      </div>
                    )}
                  </Td>
                  <Td className="text-slate-600">{fmtDate(p.jobDoneAt)}</Td>
                  <Td className="text-slate-700">
                    {statuses.get(p.orderId) && <StatusCell status={statuses.get(p.orderId)!} />}
                  </Td>
                  <Td className="text-right">
                    <FinalPaymentModal orderId={p.orderId} orderNo={p.orderNo} today={today} outlook={outlooks?.get(p.orderId)} expectedCents={p.askedCents ?? p.balanceCents} variant={p.paidSaidAt ? 'primary' : 'secondary'} />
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
            <Table head={[t('Order'), t('Customer'), t('Salesperson'), t('Received'), t('On'), t('Note'), '']}>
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
                  <Td className="text-right">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <CorrectFinalPaymentModal orderId={p.orderId} orderNo={p.orderNo} today={today} amountCents={p.receivedCents} receivedOn={p.receivedOn ? inputDate(p.receivedOn) : undefined} note={p.note} />
                      <ReopenFinalPaymentModal orderId={p.orderId} orderNo={p.orderNo} />
                    </div>
                  </Td>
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
                  <tr key={o.id} id={o.id} className={ROW}>
                    <Td className="font-medium text-slate-900">{o.orderNo}</Td>
                    <Td className="text-slate-700">{fullName(o.customer)}</Td>
                    <Td className="tabular-nums text-slate-700">
                      {dep ? formatCents(dep.receivedAmountCents ?? dep.amountCents, dep.currency) : <span className="text-slate-300">—</span>}
                      {dep?.status === 'PENDING' && <div className="text-xs text-amber-700">{t('never confirmed as received')}</div>}
                    </Td>
                    <Td className="text-slate-600">{fmtDate(o.cancelledAt)}</Td>
                    <Td className="max-w-sm whitespace-pre-wrap text-slate-600">{o.cancelNote}</Td>
                    <Td className="text-right whitespace-nowrap">
                      <ActionButton action={noRefundDueAction.bind(null, o.id)} size="sm" variant="ghost" saysOnPage confirm={t('Take {orderNo} off this list? It is recorded that no refund is due.', { orderNo: o.orderNo })}>
                        {t('No refund is due')}
                      </ActionButton>
                      <ActionButton action={markRefundedAction.bind(null, o.id)} size="sm" saysOnPage confirm={t('Mark the refund for {orderNo} as paid?', { orderNo: o.orderNo })}>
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
      {tab === 'refunds' && <PaidRefunds refunds={await listPaidRefunds(ctx)} />}
    </>
  );
}

/** Under a deposit's order number: that its order was cancelled, and how the refund stands. A deposit of such an order is not simply "received". */
function OrderEnded({ order }: { order: DepositRow['order'] }) {
  if (order.sideState !== 'CANCELLED') return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1 font-normal">
      <Badge tone="red">{t('Cancelled')}</Badge>
      <Badge tone={order.refundStatus === 'PENDING' ? 'amber' : 'slate'}>{t(REFUND_LABEL[order.refundStatus])}</Badge>
    </div>
  );
}

/** The refunds marked as paid, the last few: one that was marked by mistake is set back here. */
function PaidRefunds({ refunds }: { refunds: Awaited<ReturnType<typeof listPaidRefunds>> }) {
  if (refunds.length === 0) return null;
  return (
    <Card className="mt-4">
      <CardHeader title={t('Refunded')} description={t('The last refunds that were marked as paid. One that was marked by mistake is set back here.')} />
      <Table head={[t('Order'), t('Customer'), t('Deposit'), t('Cancelled'), '']}>
        {refunds.map((o) => {
          const dep = o.deposits[0];
          return (
            <tr key={o.id}>
              <Td className="font-medium text-slate-900">{o.orderNo}</Td>
              <Td className="text-slate-700">{fullName(o.customer)}</Td>
              <Td className="tabular-nums text-slate-700">{dep ? formatCents(dep.receivedAmountCents ?? dep.amountCents, dep.currency) : <span className="text-slate-300">—</span>}</Td>
              <Td className="text-slate-600">{fmtDate(o.cancelledAt)}</Td>
              <Td className="text-right">
                <ActionButton action={markNotRefundedAction.bind(null, o.id)} size="sm" variant="ghost" saysOnPage confirm={t('Set the refund for {orderNo} back to “to be paid”?', { orderNo: o.orderNo })}>
                  {t('Not refunded after all')}
                </ActionButton>
              </Td>
            </tr>
          );
        })}
      </Table>
    </Card>
  );
}
