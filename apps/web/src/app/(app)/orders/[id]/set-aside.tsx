// The two forms that set an order aside: until a day, or for good. They stand in the menu of the
// order and among the results of a follow-up, so each names its fields with the `id` it is given.
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Input, Label, Select, Textarea } from '@/components/ui';
import { holdAction, markLostAction } from './actions';

export function HoldForm({ orderId, id, tomorrow }: { orderId: string; id: string; tomorrow: string }) {
  return (
    <ActionForm action={holdAction.bind(null, orderId)} className="space-y-4">
      <div>
        <Label htmlFor={`${id}-until`}>{t('Follow up on')}</Label>
        <Input id={`${id}-until`} name="until" type="date" required min={tomorrow} className="max-w-48" />
        <p className="mt-1 text-xs text-slate-500">{t('On this day the order comes off hold by itself, and you are reminded to contact the customer.')}</p>
        <FieldError name="until" />
      </div>
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('Why')}
        </Label>
        <Textarea id={`${id}-note`} name="note" rows={2} />
      </div>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton>{t('Put on hold')}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function LostForm({ orderId, id, reasons }: { orderId: string; id: string; reasons: readonly { id: string; label: string }[] }) {
  return (
    <ActionForm action={markLostAction.bind(null, orderId)} className="space-y-4">
      <div>
        <Label htmlFor={`${id}-reason`}>{t('Reason')}</Label>
        <Select id={`${id}-reason`} name="reasonId" required defaultValue="">
          <option value="" disabled>
            {t('Choose a reason')}
          </option>
          {reasons.map((r) => (
            <option key={r.id} value={r.id}>
              {t(r.label)}
            </option>
          ))}
        </Select>
        <FieldError name="reasonId" />
      </div>
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('Details')}
        </Label>
        <Textarea id={`${id}-note`} name="note" rows={3} placeholder={t('Anything worth knowing if the customer comes back')} />
      </div>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton variant="danger">{t('Mark as lost')}</SubmitButton>
      </div>
    </ActionForm>
  );
}
