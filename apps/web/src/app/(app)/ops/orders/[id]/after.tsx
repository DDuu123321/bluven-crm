import Link from 'next/link';
import { REBATE_METHODS, REBATE_METHOD_LABEL, rebateApplies, type InvoiceOutlook, type OperationsView } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { InvoiceHint } from '@/components/invoices';
import { AfterInstallation } from '@/components/operations';
import { Card, CardBody, CardHeader, Input, Label, Select, Textarea, buttonClass } from '@/components/ui';
import { askForBalanceAction, finalPaymentAction, rebateAppliedAction, rebateNotAppliedAction, rebateReceivedAction } from '../../actions';
import type { OpsOrder } from './order';

/** What follows the installation: the rebate, where the job comes with one, and the balance. */
export function AfterCard({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { order, active, installed } = o;
  const withRebate = rebateApplies(order.hasRebate);
  return (
    <Card id="after">
      <CardHeader
        title={t('After the installation')}
        description={t('The balance is asked for once the certificate of compliance is on file. The salesperson passes it on to the customer and collects the final payment.')}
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
            {installed && (
              <>
                {view.balance.certificateOnFile ? (
                  <Modal
                    trigger={view.balance.askedAt ? t('Ask sales again') : t('Ask for the balance')}
                    title={view.balance.askedAt ? t('Ask the salesperson again') : t('Ask for the balance')}
                    size="sm"
                    variant={view.balance.askedAt ? 'secondary' : 'primary'}
                    description={
                      view.balance.askedAt
                        ? t('For when the balance has not arrived. The salesperson gets a new task and a notification, and the customer’s days start afresh.')
                        : t('The salesperson gets a task and a notification: to pass the certificate of compliance on to the customer and to ask for the final payment.')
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
                        <SubmitButton>{view.balance.askedAt ? t('Ask sales again') : t('Ask for the balance')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                ) : (
                  <Link href={`/ops/orders/${order.id}?tab=documents#folder-compliance_certificate`} className={buttonClass('secondary', 'sm')}>
                    {t('File the certificate of compliance to ask for the balance')}
                  </Link>
                )}
              </>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** The balance is in the account: closing the job, with what arrived if that is known. */
export function FinalPaymentModal({ orderId, orderNo, today, outlook }: { orderId: string; orderNo: string; today: string; outlook: InvoiceOutlook | undefined }) {
  return (
    <Modal
      trigger={t('Final payment received')}
      title={t('Final payment for {orderNo}', { orderNo })}
      size="sm"
      variant="primary"
      description={t('Say this once the balance is in the account. The job is closed, and finance, the salesperson and the managers are told.')}
    >
      <ActionForm action={finalPaymentAction.bind(null, orderId)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="final-amount" optional>
              {t('Amount received ($)')}
            </Label>
            <Input id="final-amount" name="amount" inputMode="decimal" />
            <FieldError name="amount" />
          </div>
          <div>
            <Label htmlFor="final-on">{t('Received on')}</Label>
            <Input id="final-on" name="receivedOn" type="date" required defaultValue={today} max={today} />
            <FieldError name="receivedOn" />
          </div>
        </div>
        <div>
          <Label htmlFor="final-note" optional>
            {t('Note')}
          </Label>
          <Textarea id="final-note" name="note" rows={2} placeholder={t('Bank reference, or anything unusual about the payment')} />
        </div>
        <InvoiceHint outlook={outlook} />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Closing…')}>{t('Close the job')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
