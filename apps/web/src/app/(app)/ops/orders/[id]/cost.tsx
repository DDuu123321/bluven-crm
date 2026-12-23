import { JOB_COST_KINDS, JOB_COST_KIND_LABEL, type JobCostView } from '@bluven/core';
import { retell, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { JobCostCard } from '@/components/operations';
import { Input, Label, Select } from '@/components/ui';
import { addJobCostAction, removeJobCostAction, updateJobCostAction } from '../../actions';

const dollars = (cents: number): string => (cents / 100).toFixed(2);

/** What a cost entered by hand is for, how much it was and a note. */
function CostFields({ id, cost }: { id: string; cost: JobCostView['manual'][number] | null }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-kind`}>{t('For')}</Label>
          <Select id={`${id}-kind`} name="kind" defaultValue={cost?.kind ?? ''} required>
            <option value="" disabled>
              {t('Choose')}
            </option>
            {JOB_COST_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(JOB_COST_KIND_LABEL[k])}
              </option>
            ))}
          </Select>
          <FieldError name="kind" />
        </div>
        <div>
          <Label htmlFor={`${id}-amount`}>{t('Amount, without GST')}</Label>
          <Input id={`${id}-amount`} name="amount" inputMode="decimal" defaultValue={cost ? dollars(cost.amountCents) : ''} required />
          <FieldError name="amount" />
        </div>
      </div>
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('Note')}
        </Label>
        <Input id={`${id}-note`} name="note" defaultValue={cost?.note ?? ''} placeholder={t('For example: the electrician’s invoice')} />
        <FieldError name="note" />
      </div>
    </>
  );
}

/** The button that enters a cost of a job by hand. */
export function EnterCost({ orderId, title, size }: { orderId: string; title: string; size?: 'sm' }) {
  return (
    <Modal trigger={t('Enter a cost')} title={title} size={size} description={t('For what is not goods: the delivery from our warehouse to the customer, the installation, anything else. Bills that come late are entered the same way.')}>
      <ActionForm action={addJobCostAction.bind(null, orderId)} className="space-y-4">
        <CostFields id={`cost-new-${orderId}`} cost={null} />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Saving…')}>{t('Enter the cost')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** What the job costs, with the costs operations enters by hand: the delivery to the customer, the installation, anything else. */
export function OpsJobCost({ orderId, cost }: { orderId: string; cost: JobCostView }) {
  return (
    <JobCostCard
      cost={cost}
      entry={<EnterCost orderId={orderId} title={t('Enter a cost of this job')} size="sm" />}
      actions={(m) => (
        <span className="flex items-center gap-2 whitespace-nowrap">
          <Modal trigger={t('Change')} title={t(JOB_COST_KIND_LABEL[m.kind])} size="sm" variant="link">
            <ActionForm action={updateJobCostAction.bind(null, m.id)} keepValues className="space-y-4">
              <CostFields id={`cost-${m.id}`} cost={m} />
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>{t('Save')}</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
          <ActionButton action={removeJobCostAction.bind(null, m.id)} variant="link-danger" size="sm" confirm={t('Remove this cost: {label}?', { label: retell(JOB_COST_KIND_LABEL[m.kind].toLowerCase()) })}>
            {t('Remove')}
          </ActionButton>
        </span>
      )}
    />
  );
}
