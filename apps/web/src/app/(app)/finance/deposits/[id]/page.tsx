import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { CircleUserRound, MapPin, UserRound } from 'lucide-react';
import { DEPOSIT_METHOD_LABEL, NotFoundError, REFUND_LABEL, can, dateOnlyString, formatAddress, formatCents, formatKw, formatKwh, fullName, getDeposit, getOrderDeal, getOrderDocuments, listVariations, orderStatuses, type DepositRow } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { CorrectDepositModal } from '@/components/deposit-correction';
import { DocTile } from '@/components/doc-tile';
import { StandingBadge } from '@/components/status';
import { Alert, Badge, Card, CardBody, CardHeader, Dl, RecordHeader } from '@/components/ui';
import { fmtDateTime, formatDateOnly, inputDate } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { refundDueAction } from '../../actions';

export const generateMetadata = pageTitle('Deposit');

export default async function DepositPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'finance.deposits')) notFound();
  const { id } = await params;
  let deposit: DepositRow;
  try {
    deposit = await getDeposit(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const [{ quotes, contract }, { documents }, statuses, { price }] = await Promise.all([
    getOrderDeal(ctx, deposit.orderId),
    getOrderDocuments(ctx, deposit.orderId),
    orderStatuses(ctx.db, [deposit.orderId], new Date()),
    listVariations(ctx, deposit.orderId),
  ]);
  const quote = quotes.find((q) => q.isAccepted) ?? null;
  const proofs = documents.filter((d) => d.type.key === 'deposit_proof');
  const cancelled = deposit.order.sideState === 'CANCELLED';

  return (
    <>
      <RecordHeader
        back={{ href: '/finance', label: t('Payments') }}
        title={t('Deposit for {orderNo}', { orderNo: deposit.order.orderNo })}
        status={
          <>
            {deposit.status === 'PENDING' && <Badge tone="amber">{t('Recorded, not confirmed yet')}</Badge>}
            {deposit.status === 'CONFIRMED' && <Badge tone="green">{t('Received')}</Badge>}
            {deposit.status === 'REJECTED' && <Badge tone="red">{t('Not accepted')}</Badge>}
            {deposit.status === 'WITHDRAWN' && <Badge>{t('Withdrawn by sales')}</Badge>}
          </>
        }
        facts={[
          { icon: <CircleUserRound />, label: t('Customer'), text: fullName(deposit.order.customer) },
          { icon: <MapPin />, label: t('Address'), text: formatAddress(deposit.order.property) || t('no address') },
          { icon: <UserRound />, label: t('Salesperson'), named: true, text: t('Salesperson: {name}', { name: deposit.order.owner?.name ?? t('unassigned') }) },
        ]}
      />
      {cancelled && (
        <Alert tone="red">
          <p>{deposit.status === 'PENDING' ? t('This order has been cancelled. Nobody confirmed that this deposit arrived: check the account before any refund is paid.') : t('This order has been cancelled.')}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-2">
            {t('Refund:')} <Badge tone={deposit.order.refundStatus === 'PENDING' ? 'amber' : 'slate'}>{t(REFUND_LABEL[deposit.order.refundStatus])}</Badge>
            {deposit.order.refundStatus === 'NOT_REQUIRED' && (
              <ActionButton action={refundDueAction.bind(null, deposit.orderId)} variant="link" saysOnPage confirm={t('List {orderNo} under “Refunds to pay”?', { orderNo: deposit.order.orderNo })}>
                {t('A refund is due after all')}
              </ActionButton>
            )}
          </p>
        </Alert>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader title={t('What sales recorded')} />
            <CardBody className="space-y-4">
              <Dl
                rows={[
                  [t('Amount'), <span key="a" className="text-base font-semibold tabular-nums">{formatCents(deposit.amountCents, deposit.currency)}</span>],
                  [t('Paid by'), t(DEPOSIT_METHOD_LABEL[deposit.method])],
                  [t('Recorded'), (deposit.submittedBy ? t('{date} by {name}', { date: fmtDateTime(deposit.submittedAt), name: deposit.submittedBy.name }) : `${fmtDateTime(deposit.submittedAt)}`)],
                  [t('Note'), deposit.note ? <span key="n" className="whitespace-pre-wrap">{deposit.note}</span> : null],
                  ...(deposit.receiptUrl
                    ? [
                        [
                          t('Gateway receipt'),
                          <a key="r" href={deposit.receiptUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                            {t('Open receipt')}
                          </a>,
                        ] as [string, ReactNode],
                      ]
                    : []),
                ]}
              />
              {proofs.length > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-slate-500">{t('Proof of payment')}</p>
                  <ul className="space-y-2">
                    {proofs.map((d) => (
                      <DocTile key={d.id} doc={{ id: d.id, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, hasThumb: !!d.thumbKey, createdAt: d.createdAt, takenAt: null, uploadedBy: d.uploadedBy?.name }} />
                    ))}
                  </ul>
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('The sale')} />
            <CardBody>
              <Dl
                rows={[
                  [t('Order status'), <StandingBadge key="status" status={statuses.get(deposit.orderId)} stage={deposit.order.stage} sideState={deposit.order.sideState} />],
                  [t('System|solar'), quote ? [formatKw(quote.dcWatts), quote.storageWh ? t('{power} battery', { power: formatKwh(quote.storageWh) }) : ''].filter(Boolean).join(' + ') : null],
                  [t('Total price'), quote ? formatCents(quote.totalCents, quote.currency) : null],
                  ...(price.totalCents !== null && price.changesCents !== 0 ? ([[t('With the changes agreed since'), formatCents(price.totalCents, quote?.currency)]] as [string, string][]) : []),
                  [t('Deposit on the proposal'), quote ? formatCents(quote.depositCents, quote.currency) : null],
                  ...(contract
                    ? [
                        [
                          t('Signed copy'),
                          <a key="c" href={`/api/documents/${contract.document.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                            {t('{fileName} (signed {date})', { fileName: contract.document.fileName, date: formatDateOnly(contract.signedOn) })}
                          </a>,
                        ] as [string, ReactNode],
                      ]
                    : []),
                ]}
              />
            </CardBody>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title={t('Where it stands')} />
            <CardBody className="space-y-3">
              {deposit.status === 'PENDING' && (
                <p className="text-sm text-slate-700">
                  {t('Sales has recorded this deposit. Operations confirms that the money has arrived when they accept the order, and you are told when they do. There is nothing to decide here.')}
                </p>
              )}
              <Dl
                rows={[
                  [t('Status'), deposit.status === 'CONFIRMED' ? t('Received') : deposit.status === 'PENDING' ? t('Recorded, not confirmed yet') : deposit.status === 'REJECTED' ? t('Not accepted') : t('Withdrawn by sales')],
                  ...(deposit.status === 'CONFIRMED'
                    ? ([
                        [t('Received'), t('{amount} on {date}', { amount: formatCents(deposit.receivedAmountCents ?? deposit.amountCents, deposit.currency), date: formatDateOnly(deposit.receivedOn) })],
                        ...(deposit.bankReference ? [[t('Bank reference'), deposit.bankReference]] : []),
                        [t('Confirmed'), (deposit.decidedBy ? t('{date} by {name}', { date: fmtDateTime(deposit.decidedAt), name: deposit.decidedBy.name }) : `${fmtDateTime(deposit.decidedAt)}`)],
                        ...(deposit.correctedAt ? [[t('Corrected'), deposit.correctedBy ? t('{date} by {name}', { date: fmtDateTime(deposit.correctedAt), name: deposit.correctedBy.name }) : `${fmtDateTime(deposit.correctedAt)}`]] : []),
                      ] as [string, string][])
                    : []),
                  ...(deposit.status === 'REJECTED' || deposit.status === 'WITHDRAWN'
                    ? ([
                        ...(deposit.decisionNote ? [[t('Reason'), <span key="n" className="whitespace-pre-wrap">{deposit.decisionNote}</span>]] : []),
                        [t('When'), (deposit.decidedBy ? t('{date} by {name}', { date: fmtDateTime(deposit.decidedAt), name: deposit.decidedBy.name }) : `${fmtDateTime(deposit.decidedAt)}`)],
                      ] as [string, ReactNode][])
                    : []),
                ]}
              />
              {deposit.status === 'CONFIRMED' && (
                <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                  <CorrectDepositModal
                    deposit={{ id: deposit.id, receivedCents: deposit.receivedAmountCents ?? deposit.amountCents, receivedOn: dateOnlyString(deposit.receivedOn) || undefined, bankReference: deposit.bankReference }}
                    orderNo={deposit.order.orderNo}
                    today={inputDate(new Date())}
                  />
                  <p className="text-xs text-slate-500">{t('For a wrong amount or day. What sales recorded stays beside it.')}</p>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
