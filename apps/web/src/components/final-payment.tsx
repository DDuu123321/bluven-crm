// The dialogs around a final payment: confirming it, correcting what was recorded, and taking it
// back. Operations and finance both use them, each from their own pages.
import type { InvoiceOutlook } from '@bluven/core';
import { t } from '#i18n';
import { correctFinalPaymentAction, finalPaymentAction, reopenFinalPaymentAction } from '@/app/(app)/ops/actions';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from './client';
import { InvoiceHint } from './invoices';
import { Input, Label, Textarea, type ButtonSize, type ButtonVariant } from './ui';

function PaymentFields({ id, today, amountCents, receivedOn, note, hint }: { id: string; today: string; amountCents: number | null; receivedOn?: string; note?: string; hint?: string }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-amount`}>{t('Amount received ($)')}</Label>
          <Input id={`${id}-amount`} name="amount" inputMode="decimal" required defaultValue={amountCents !== null ? (amountCents / 100).toFixed(2) : ''} />
          <FieldError name="amount" />
          {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
        </div>
        <div>
          <Label htmlFor={`${id}-on`}>{t('Received on')}</Label>
          <Input id={`${id}-on`} name="receivedOn" type="date" required defaultValue={receivedOn ?? today} max={today} />
          <FieldError name="receivedOn" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('Note')}
        </Label>
        <Textarea id={`${id}-note`} name="note" rows={2} defaultValue={note} placeholder={t('Bank reference, or anything unusual about the payment')} />
      </div>
    </>
  );
}

/** The balance is in the account: the one step that records it and closes the job. `expectedCents`: what the customer was asked for, to start from. */
export function FinalPaymentModal({
  orderId,
  orderNo,
  today,
  outlook,
  expectedCents,
  variant = 'primary',
  size = 'sm',
}: {
  orderId: string;
  orderNo: string;
  today: string;
  outlook: InvoiceOutlook | undefined;
  expectedCents: number | null;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <Modal
      trigger={t('Final payment received')}
      title={t('Final payment for {orderNo}', { orderNo })}
      size={size}
      variant={variant}
      description={t('Confirm below once the balance is in the account. Nothing is recorded until you confirm. The job is then closed, and finance, the salesperson and the managers are told.')}
    >
      <ActionForm action={finalPaymentAction.bind(null, orderId)} className="space-y-4">
        <PaymentFields id={`final-${orderId}`} today={today} amountCents={expectedCents} hint={expectedCents !== null ? t('What the customer was asked for. Change it to what arrived.') : undefined} />
        <InvoiceHint outlook={outlook} />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Closing…')}>{t('Confirm and close the job')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** A wrong amount, day or note on a payment that was confirmed. */
export function CorrectFinalPaymentModal({
  orderId,
  orderNo,
  today,
  amountCents,
  receivedOn,
  note,
  size = 'sm',
  triggerClassName,
}: {
  orderId: string;
  orderNo: string;
  today: string;
  amountCents: number | null;
  receivedOn: string | undefined;
  note: string;
  size?: ButtonSize;
  /** For where the window is opened from a menu. */
  triggerClassName?: string;
}) {
  return (
    <Modal
      trigger={t('Correct the payment')}
      title={t('Correct the final payment for {orderNo}', { orderNo })}
      size={size}
      triggerClassName={triggerClassName}
      description={t('For a wrong amount, day or note. The job stays closed, and the invoice’s file is written again with the payment as you enter it.')}
    >
      <ActionForm action={correctFinalPaymentAction.bind(null, orderId)} className="space-y-4">
        <PaymentFields id={`correct-${orderId}`} today={today} amountCents={amountCents} receivedOn={receivedOn} note={note} />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Save')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** A payment that was confirmed by mistake: the job is open again. */
export function ReopenFinalPaymentModal({ orderId, orderNo, size = 'sm', triggerClassName }: { orderId: string; orderNo: string; size?: ButtonSize; /** For where the window is opened from a menu. */ triggerClassName?: string }) {
  return (
    <Modal
      trigger={t('Take the payment back')}
      title={t('Take back the final payment for {orderNo}', { orderNo })}
      size={size}
      triggerClassName={triggerClassName}
      description={t('For a payment that was confirmed by mistake. The job is open again and waits for its balance as before. An invoice the CRM made for this payment is voided, and an invoice e-mail that has not gone out is held back.')}
    >
      <ActionForm action={reopenFinalPaymentAction.bind(null, orderId)} className="space-y-4">
        <div>
          <Label htmlFor={`reopen-${orderId}`}>{t('Why it is taken back')}</Label>
          <Textarea id={`reopen-${orderId}`} name="reason" rows={2} required placeholder={t('For example: confirmed for the wrong order')} />
          <FieldError name="reason" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton variant="danger">{t('Take it back and reopen the job')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
