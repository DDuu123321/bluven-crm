// The window for correcting a deposit that was confirmed. Operations and finance both use it,
// each from their own pages.
import { t } from '#i18n';
import { correctDepositAction } from '@/app/(app)/ops/actions';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from './client';
import { Input, Label, Textarea, type ButtonSize, type ButtonVariant } from './ui';

export interface DepositToCorrect {
  id: string;
  /** What is on record as received. */
  receivedCents: number;
  /** The day on record, for the date field. */
  receivedOn: string | undefined;
  bankReference: string;
}

/** A wrong amount, day or bank reference on a deposit that operations confirmed. */
export function CorrectDepositModal({ deposit, orderNo, today, size = 'sm', variant = 'secondary' }: { deposit: DepositToCorrect; orderNo: string; today: string; size?: ButtonSize; variant?: ButtonVariant }) {
  const id = `deposit-${deposit.id}`;
  return (
    <Modal
      trigger={t('Correct the deposit')}
      title={t('Correct the deposit for {orderNo}', { orderNo })}
      size={size}
      variant={variant}
      description={t('For a deposit that was confirmed with a wrong amount or day. Enter what the account shows. What sales recorded stays as it is, the balance to collect follows, and the invoice’s file is written again.')}
    >
      <ActionForm action={correctDepositAction.bind(null, deposit.id)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={`${id}-amount`}>{t('Amount received ($)')}</Label>
            <Input id={`${id}-amount`} name="amount" inputMode="decimal" required defaultValue={(deposit.receivedCents / 100).toFixed(2)} />
            <FieldError name="amount" />
          </div>
          <div>
            <Label htmlFor={`${id}-on`}>{t('Received on')}</Label>
            <Input id={`${id}-on`} name="receivedOn" type="date" required defaultValue={deposit.receivedOn ?? today} max={today} />
            <FieldError name="receivedOn" />
          </div>
        </div>
        <div>
          <Label htmlFor={`${id}-reference`} optional>
            {t('Bank reference')}
          </Label>
          <Input id={`${id}-reference`} name="bankReference" maxLength={100} defaultValue={deposit.bankReference} />
          <FieldError name="bankReference" />
        </div>
        <div>
          <Label htmlFor={`${id}-note`} optional>
            {t('Why it is corrected')}
          </Label>
          <Textarea id={`${id}-note`} name="note" rows={2} placeholder={t('For example: the transfer was for 5,000, not 500')} />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Save')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
