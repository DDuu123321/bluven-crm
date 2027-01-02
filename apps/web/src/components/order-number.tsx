// The number of an order: the window finance changes it in, and what the header of an order says
// about the numbers it had before.
import { Hash } from 'lucide-react';
import { t } from '#i18n';
import { orderNumberAction } from '@/app/(app)/finance/actions';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from './client';
import { Input, Label, type ButtonSize } from './ui';

/** Gives an order another number. In a list it is made when it is opened. */
export function OrderNumberWindow({ orderId, orderNo, customerName, size, lazy }: { orderId: string; orderNo: string; customerName: string; size?: ButtonSize; lazy?: boolean }) {
  return (
    <Modal trigger={lazy ? t('Change') : t('Change the order number')} title={t('Change the order number')} description={`${customerName} · ${orderNo}`} size={size} lazy={lazy}>
      <ActionForm action={orderNumberAction.bind(null, orderId)} keepValues className="space-y-4">
        <div>
          <Label htmlFor={`order-number-${orderId}`}>{t('Order number')}</Label>
          <Input id={`order-number-${orderId}`} name="orderNo" defaultValue={orderNo} required maxLength={20} autoComplete="off" className="max-w-48 tabular-nums" />
          <p className="mt-1 text-xs text-slate-500">{t('The state and the number, like WA-0043. Typing one it had before puts that one back.')}</p>
          <FieldError name="orderNo" />
        </div>
        <p className="text-sm text-slate-600">{t('Letters and invoices that were sent keep the number they were sent with, and the order is still found by it. In Pylon the reference stays as it is.')}</p>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Save')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** For the header of an order: the numbers it had before, since old letters and Pylon still carry them. Nothing where it has always had this one. */
export function formerNumberFacts(formerNos: readonly { orderNo: string }[]) {
  if (formerNos.length === 0) return [];
  const numbers = formerNos.map((f) => f.orderNo).join(t(', '));
  return [{ icon: <Hash />, label: t('Earlier number'), named: true, text: t('Earlier number: {numbers}', { numbers }) }];
}
