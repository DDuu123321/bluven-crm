import Link from 'next/link';
import { REBATE_METHODS, REBATE_METHOD_LABEL, formatDateOnly, rebateApplies, type OperationsView } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { CorrectFinalPaymentModal, FinalPaymentModal, ReopenFinalPaymentModal } from '@/components/final-payment';
import { AfterInstallation } from '@/components/operations';
import { Card, CardBody, CardHeader, Input, Label, Select, Textarea, buttonClass } from '@/components/ui';
import { inputDate } from '@/lib/fmt';
import { askForBalanceAction, balanceNotArrivedAction, rebateAppliedAction, rebateNotAppliedAction, rebateReceivedAction, takeBalanceBackAction } from '../../actions';
import type { OpsOrder } from './order';

/** What follows the installation: the rebate, where the job comes with one, and the balance. */
export function AfterCard({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { order, active, installed } = o;
  const withRebate = rebateApplies(order.hasRebate);
  return (
    <Card id="after">
      <CardHeader
        title={t('After the installation')}
        description={t('The thank-you e-mail asks the customer for the balance. One that is not paid by its day goes to the salesperson to collect. The certificate of compliance is filed when it is ready.')}
      />
      <CardBody className="space-y-3">
        <AfterInstallation view={view} />
        {active && (
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {withRebate && (
              <Modal
                trigger={view.rebate.appliedAt ? t('Rebate details') : t('Rebate applied for')}
                title={view.rebate.appliedAt ? t('What was applied for') : t('The rebate has been applied for')}
                size="sm"
                variant={view.rebate.overdue ? 'primary' : 'secondary'}
                description={t('The application itself is made on the platform. Here you note that it is done, and what you want to keep about it.')}
              >
                <ActionForm action={rebateAppliedAction.bind(null, order.id)} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="rebate-amount" optional>
                        {t('Amount ($)')}
                      </Label>
                      <Input id="rebate-amount" name="amount" inputMode="decimal" defaultValue={view.rebate.amountCents !== null ? (view.rebate.amountCents / 100).toFixed(2) : ''} />
                      <FieldError name="amount" />
                    </div>
                    <div>
                      <Label htmlFor="rebate-method" optional>
                        {t('Applied for|how')}
                      </Label>
                      <Select id="rebate-method" name="method" defaultValue={view.rebate.method ?? ''}>
                        <option value="">{t('Not noted')}</option>
                        {REBATE_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {t(REBATE_METHOD_LABEL[m])}
                          </option>
                        ))}
                      </Select>
                      <FieldError name="method" />
                    </div>
                  </div>
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton>{view.rebate.appliedAt ? t('Save') : t('Rebate applied for')}</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {view.rebate.appliedAt && !view.rebate.receivedAt && (
              <ActionButton action={rebateReceivedAction.bind(null, order.id, 'yes')} size="sm">
                {t('Rebate received')}
              </ActionButton>
            )}
            {view.rebate.receivedAt && (
              <ActionButton action={rebateReceivedAction.bind(null, order.id, 'no')} size="sm" confirm={t('Mark the rebate as not received yet?')}>
                {t('Rebate not received after all')}
              </ActionButton>
            )}
            {view.rebate.appliedAt && (
              <ActionButton action={rebateNotAppliedAction.bind(null, order.id)} size="sm" confirm={t('Mark the rebate as not applied for yet?')}>
                {t('Rebate not applied for after all')}
              </ActionButton>
            )}
            {installed && view.balance.paidSaidAt && (
              <Modal trigger={t('Payment not arrived')} title={t('The payment has not arrived')} size="sm" description={t('For when you have looked at the account and the money the salesperson spoke of is not there. The balance goes back to the salesperson, with a new task to ask the customer.')}>
                <ActionForm action={balanceNotArrivedAction.bind(null, order.id)} className="space-y-4">
                  <div>
                    <Label htmlFor="not-arrived-note" optional>
                      {t('Anything they should know')}
                    </Label>
                    <Textarea id="not-arrived-note" name="note" rows={3} placeholder={t('For example which account you looked at, and up to which day')} />
                  </div>
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton>{t('Back to the salesperson')}</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {installed && !view.balance.paidSaidAt && view.balance.askedCents !== 0 && (
              <Modal
                trigger={view.balance.withSalesAt ? t('Ask sales again') : t('Hand to sales now')}
                title={view.balance.withSalesAt ? t('Ask the salesperson again') : t('Hand the balance to the salesperson')}
                size="sm"
                description={
                  view.balance.withSalesAt
                    ? t('For when the balance has still not arrived. The salesperson is told again, and their task to collect it stays open.')
                    : t('The balance goes to the salesperson by itself on {date} if it is not paid by then. Hand it over now only if they should ask the customer earlier.', { date: formatDateOnly(view.balance.dueOn) })
                }
              >
                <ActionForm action={askForBalanceAction.bind(null, order.id)} className="space-y-4">
                  <div>
                    <Label htmlFor="chase-note" optional>
                      {t('Anything they should know')}
                    </Label>
                    <Textarea id="chase-note" name="note" rows={3} placeholder={t('For example the amount that is still open')} />
                  </div>
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton>{view.balance.withSalesAt ? t('Ask sales again') : t('Hand to sales now')}</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {installed && view.balance.canTakeBack && !view.balance.paidSaidAt && (
              <ActionButton action={takeBalanceBackAction.bind(null, order.id)} size="sm" confirm={t('Take the balance back from the salesperson? Their task is cancelled, and the customer has until {date} to pay.', { date: formatDateOnly(view.balance.dueOn) })}>
                {t('Take back from sales')}
              </ActionButton>
            )}
            {installed && <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={o.today} outlook={o.invoices?.outlook} expectedCents={view.balance.askedCents ?? view.balance.expected.balanceCents} variant={view.balance.paidSaidAt ? 'primary' : 'secondary'} />}
            {active && view.completedAt && (
              <>
                <CorrectFinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={o.today} amountCents={view.balance.amountCents} receivedOn={view.balance.receivedOn ? inputDate(view.balance.receivedOn) : undefined} note={view.balance.note} />
                <ReopenFinalPaymentModal orderId={order.id} orderNo={order.orderNo} />
              </>
            )}
            {installed && !view.balance.certificateOnFile && (
              <Link href={`/ops/orders/${order.id}?tab=documents#folder-compliance_certificate`} className={buttonClass('secondary', 'sm')}>
                {t('File the certificate of compliance')}
              </Link>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
