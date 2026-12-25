import { t } from '#i18n';
import { claimLeadAction } from '@/app/(app)/orders/actions';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from './client';
import { Input, Label, Select, type ButtonSize, type ButtonVariant } from './ui';

/**
 * The button with which a salesperson takes a lead nobody has yet, and the dialog behind it. The
 * job is opened in the same step, so it asks where the customer came from. A job that was open
 * before it came back to the pool has that on record and only changes hands.
 */
export function ClaimLead({ id, name, opened, origins, variant = 'primary', size = 'sm' }: { id: string; name: string; opened: boolean; origins: { id: string; label: string }[]; variant?: ButtonVariant; size?: ButtonSize }) {
  const what = opened ? t('Take over') : t('Open job');
  return (
    <Modal trigger={what} title={opened ? t('Take over the job of {name}', { name }) : t('Open the job of {name}', { name })} variant={variant} size={size}>
      <ActionForm action={claimLeadAction.bind(null, id)} className="space-y-4">
        <p className="max-w-md text-sm text-slate-600">
          {opened
            ? t('Somebody had opened this job before it came back to the pool. It becomes yours, with everything recorded on it.')
            : t('The lead becomes yours. Partners are paid by where the customer came from, so choose with care.')}
        </p>
        {!opened && (
          <>
            <div>
              <Label htmlFor={`claim-origin-${id}`}>{t('Lead source')}</Label>
              <Select id={`claim-origin-${id}`} name="leadOriginId" required defaultValue="">
                <option value="" disabled>
                  {t('Choose where the customer came from')}
                </option>
                {origins.map((o) => (
                  <option key={o.id} value={o.id}>
                    {t(o.label)}
                  </option>
                ))}
              </Select>
              <FieldError name="leadOriginId" />
            </div>
            <div>
              <Label htmlFor={`claim-note-${id}`} optional>
                {t('Who exactly')}
              </Label>
              <Input id={`claim-note-${id}`} name="leadOriginNote" maxLength={200} placeholder={t('The partner, or the person who referred them')} />
              <FieldError name="leadOriginNote" />
            </div>
          </>
        )}
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{what}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
