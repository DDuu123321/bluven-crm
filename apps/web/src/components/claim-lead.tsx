import type { KnownOrigin } from '@bluven/core';
import { t } from '#i18n';
import { claimLeadAction } from '@/app/(app)/orders/actions';
import { ActionForm, CancelButton, FormMessage, Modal, SubmitButton } from './client';
import { LeadSourceFields } from './lead-source-fields';
import type { ButtonSize, ButtonVariant } from './ui';

/**
 * The button with which a salesperson takes a lead nobody has yet, and the dialog behind it. The
 * job is opened in the same step, so it asks where the customer came from, unless that is known
 * from the way they came in. A job that was open before it came back to the pool has it on record
 * and only changes hands.
 */
export function ClaimLead({ id, name, opened, known, origins, variant = 'primary', size = 'sm' }: { id: string; name: string; opened: boolean; known: KnownOrigin | null; origins: { id: string; label: string }[]; variant?: ButtonVariant; size?: ButtonSize }) {
  const what = opened ? t('Take over') : t('Open job');
  return (
    <Modal trigger={what} title={opened ? t('Take over the job of {name}', { name }) : t('Open the job of {name}', { name })} variant={variant} size={size}>
      <ActionForm action={claimLeadAction.bind(null, id)} className="space-y-4">
        <p className="max-w-md text-sm text-slate-600">
          {opened
            ? t('Somebody had opened this job before it came back to the pool. It becomes yours, with everything recorded on it.')
            : known
              ? t('The lead becomes yours, and the job is open.')
              : t('The lead becomes yours. Partners are paid by where the customer came from, so choose with care.')}
        </p>
        {!opened && <LeadSourceFields id={`claim-${id}`} origins={origins.map((o) => ({ id: o.id, label: t(o.label) }))} known={known && { ...known, label: t(known.label) }} />}
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{what}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
