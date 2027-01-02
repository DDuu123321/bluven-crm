// The windows in which a job's approval and its platform are noted. They open from the line of the
// job and from the table of everything that is settled outside, and say the same in both places.
import { CA_STATUSES, CA_STATUS_LABEL, STC_PLATFORMS, STC_PLATFORM_LABEL, dateOnlyString, networksIn, type OperationsView } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Input, Label, Select, type ButtonVariant } from '@/components/ui';
import { updateOpsJobAction } from '../../actions';
import type { OpsOrder } from './order';

/** The foot of a window that saves one line of the job. */
export function SaveRow({ label }: { label?: string }) {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Saving…')}>{label ?? t('Save')}</SubmitButton>
      </div>
    </>
  );
}

interface WindowProps {
  o: OpsOrder;
  view: OperationsView;
  trigger: string;
  variant?: ButtonVariant;
}

/** The approval of the connection: how it stands, with which network, under which number. */
export function ConnectionWindow({ o, view, trigger, variant }: WindowProps) {
  const { job } = view;
  return (
    <Modal trigger={trigger} title={t('The connection approval')} size="sm" variant={variant} description={t('The application is made with the network. Here you note how it stands.')}>
      <ActionForm key={[job.caStatus, job.caParty, job.caReference, dateOnlyString(job.caApprovedOn)].join('|')} action={updateOpsJobAction.bind(null, o.order.id)} className="space-y-4">
        <div>
          <Label htmlFor="job-ca">{t('Connection approval')}</Label>
          <Select id="job-ca" name="caStatus" defaultValue={job.caStatus}>
            {CA_STATUSES.map((v) => (
              <option key={v} value={v}>
                {t(CA_STATUS_LABEL[v])}
              </option>
            ))}
          </Select>
          <FieldError name="caStatus" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="job-ca-party" optional>
              {t('Network')}
            </Label>
            <Input id="job-ca-party" name="caParty" list="job-networks" defaultValue={job.caParty} maxLength={120} autoComplete="off" />
            <datalist id="job-networks">
              {networksIn(o.order.property.state).map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            <FieldError name="caParty" />
          </div>
          <div>
            <Label htmlFor="job-ca-ref" optional>
              {t('Application number')}
            </Label>
            <Input id="job-ca-ref" name="caReference" defaultValue={job.caReference} maxLength={100} />
            <FieldError name="caReference" />
          </div>
        </div>
        <div>
          <Label htmlFor="job-ca-on" optional>
            {t('Approved on')}
          </Label>
          <Input id="job-ca-on" name="caApprovedOn" type="date" max={o.today} defaultValue={dateOnlyString(job.caApprovedOn)} />
          <p className="mt-1 text-xs text-slate-500">{t('For an approval. Left empty, it is the day you note it.')}</p>
          <FieldError name="caApprovedOn" />
        </div>
        <SaveRow />
      </ActionForm>
    </Modal>
  );
}

/** Where the job is assigned for its certificates, and its number there. */
export function PlatformWindow({ o, view, trigger, variant }: WindowProps) {
  const { job } = view;
  return (
    <Modal trigger={trigger} title={t('Where the job is assigned for its certificates')} size="sm" variant={variant} description={t('The job is assigned on the platform itself. Here you note which one, and its number there.')}>
      <ActionForm key={`${job.stcPlatform ?? ''}|${job.stcReference}`} action={updateOpsJobAction.bind(null, o.order.id)} className="space-y-4">
        <div>
          <Label htmlFor="job-stc">{t('Job assigned on')}</Label>
          <Select id="job-stc" name="stcPlatform" defaultValue={job.stcPlatform ?? ''}>
            <option value="">{t('Not assigned yet')}</option>
            {STC_PLATFORMS.map((v) => (
              <option key={v} value={v}>
                {t(STC_PLATFORM_LABEL[v])}
              </option>
            ))}
          </Select>
          <FieldError name="stcPlatform" />
        </div>
        <div>
          <Label htmlFor="job-stc-ref" optional>
            {t('Job number there')}
          </Label>
          <Input id="job-stc-ref" name="stcReference" defaultValue={job.stcReference} maxLength={100} />
          <FieldError name="stcReference" />
        </div>
        <SaveRow />
      </ActionForm>
    </Modal>
  );
}
