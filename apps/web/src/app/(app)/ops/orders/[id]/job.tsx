import Link from 'next/link';
import { CA_STATUSES, CA_STATUS_LABEL, DELIVERY_MODES, DELIVERY_MODE_LABEL, STC_PLATFORMS, STC_PLATFORM_LABEL, dateOnlyString, listInstallers, type OperationsView } from '@bluven/core';
import { rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { OpsItemList } from '@/components/operations';
import { Badge, Card, CardBody, CardHeader, Input, Label, Select, cx } from '@/components/ui';
import { fmtDateTime, formatDateOnly } from '@/lib/fmt';
import { addInstallerToJobAction, confirmInstallDateAction, sendScheduleNoticeAction, updateOpsJobAction } from '../../actions';
import type { OpsOrder } from './order';

/** A field the list of things to do leads to: marked once somebody comes from there. */
const PLACE = 'scroll-mt-24 rounded-md outline-brand-400 target:outline-2 target:outline-offset-8';

/**
 * What operations arranges for a job. The items stand side by side; only the electrician and the
 * date wait until the goods are here. What is booked already can still be taken back.
 */
export async function JobCard({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { ctx, order, settings, arranging, installed } = o;
  const { job, waitsForGoods } = view;
  const canChange = arranging || installed;
  const openItems = view.items.filter((i) => !i.done);
  // The electricians to choose from. One who was switched off since stays a choice on the job that has them.
  const installers = canChange ? await listInstallers(ctx.db) : [];
  const chosen = job.installerId && !installers.some((i) => i.id === job.installerId) ? { id: job.installerId, name: `${view.items.find((i) => i.key === 'installer')!.detail} (no longer on the list)` } : null;
  // Before the goods, a list that is still to be checked against the quote holds the job up as well.
  const listFirst = waitsForGoods && view.supply.state === 'TO_CHECK';
  const goodsFirst = listFirst ? t('Once the list is checked against the quote and everything has arrived.') : t('Once everything this job needs has arrived.');
  const heldBack = listFirst ? t('The list is to be checked against the quote') : t('The goods are not all here');
  return (
    <Card id="job">
      <CardHeader
        title={t('The job')}
        description={
          arranging
            ? t('Fill in whichever is settled. The electrician and the date wait until the goods are here.')
            : t('What was arranged for this job.')
        }
        actions={openItems.length === 0 ? <Badge tone="green">{t('All settled')}</Badge> : <Badge tone="slate">{t('{n} open', { n: openItems.length })}</Badge>}
      />
      {canChange ? (
        <CardBody>
          <ActionForm action={updateOpsJobAction.bind(null, order.id)} keepValues className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div id="job-item-ca" className={PLACE}>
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
              <div>
                <Label htmlFor="job-ca-ref" optional>
                  {t('Application number')}
                </Label>
                <Input id="job-ca-ref" name="caReference" defaultValue={job.caReference} maxLength={100} />
                <FieldError name="caReference" />
              </div>
              <div id="job-item-stc" className={PLACE}>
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
              <div id="job-item-installer" className={PLACE}>
                <Label htmlFor="job-installer">{t('Installer')}</Label>
                {/* Remounted when the record changes, so that an electrician added from the dialog below shows as chosen. */}
                <Select key={job.installerId ?? ''} id="job-installer" name="installerId" defaultValue={job.installerId ?? ''} disabled={waitsForGoods && !job.installerId}>
                  <option value="">{t('Not chosen yet')}</option>
                  {chosen && <option value={chosen.id}>{chosen.name}</option>}
                  {installers.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </Select>
                {waitsForGoods && <p className="mt-1 text-xs text-slate-500">{job.installerId ? t('{heldBack}: the electrician can be taken off, not changed.', { heldBack }) : goodsFirst}</p>}
                <FieldError name="installerId" />
              </div>
              <div id="job-item-date" className={PLACE}>
                <Label htmlFor="job-date">{t('Installation date')}</Label>
                <Input id="job-date" name="installDate" type="date" defaultValue={dateOnlyString(job.installDate)} disabled={waitsForGoods && !job.installDate} />
                <p className="mt-1 text-xs text-slate-500">
                  {waitsForGoods ? (job.installDate ? t('{heldBack}: the date can be taken off, not moved.', { heldBack }) : goodsFirst) : t('Once the customer has agreed to it, say so below. A date that moves has to be agreed again.')}
                </p>
                <FieldError name="installDate" />
              </div>
              <div id="job-item-delivery" className={PLACE}>
                <Label htmlFor="job-delivery">{t('Delivery')}</Label>
                <Select id="job-delivery" name="deliveryMode" defaultValue={job.deliveryMode ?? ''}>
                  <option value="">{t('Not arranged yet')}</option>
                  {DELIVERY_MODES.map((v) => (
                    <option key={v} value={v}>
                      {t(DELIVERY_MODE_LABEL[v])}
                    </option>
                  ))}
                </Select>
                <FieldError name="deliveryMode" />
              </div>
              <div>
                <Label htmlFor="job-eta" optional>
                  {t('Expected on site')}
                </Label>
                <Input id="job-eta" name="deliveryEta" type="date" defaultValue={dateOnlyString(job.deliveryEta)} />
                <p className="mt-1 text-xs text-slate-500">{t('For a delivery. Not kept when the installer picks the equipment up.')}</p>
                <FieldError name="deliveryEta" />
              </div>
            </div>
            <FormMessage />
            <SubmitButton pendingLabel={t('Saving…')}>{t('Save')}</SubmitButton>
          </ActionForm>
          <div className={cx('mt-4 space-y-3 border-t border-slate-100 pt-3', waitsForGoods && !job.installDate && 'hidden')}>
            <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700${waitsForGoods ? ' hidden' : ''}`}>
              <span>{t('The electrician is not on the list?')}</span>
              <Modal trigger={t('Add an electrician')} title={t('Add an electrician')} size="sm" description={t('They go onto the list for every job, and onto this job. Save what you have changed above first.')}>
                <ActionForm action={addInstallerToJobAction.bind(null, order.id)} className="space-y-4">
                  <div>
                    <Label htmlFor="new-installer-name">{t('Name')}</Label>
                    <Input id="new-installer-name" name="name" required maxLength={100} />
                    <FieldError name="name" />
                  </div>
                  <div>
                    <Label htmlFor="new-installer-contact" optional>
                      {t('Phone or e-mail')}
                    </Label>
                    <Input id="new-installer-contact" name="contact" maxLength={200} />
                    <FieldError name="contact" />
                  </div>
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton pendingLabel={t('Adding…')}>{t('Add to the list and to this job')}</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
              <Link href="/ops/installers" className="font-medium text-brand-700 hover:underline">
                {t('The list of electricians')}
              </Link>
            </div>
            {job.installDate && (
              <div id="job-dates" className={cx('flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700', PLACE)}>
                {view.installDateConfirmedAt ? (
                  <>
                    <span>
                      {rich(t('The customer agreed to {date} <small>({confirmed})</small>.', { date: formatDateOnly(job.installDate), confirmed: fmtDateTime(view.installDateConfirmedAt) }), { small: (text) => <span className="text-slate-500">{text}</span> })}
                    </span>
                    <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'no')} size="sm" confirm={t('Mark the installation date as not confirmed with the customer?')}>
                      {t('Not confirmed after all')}
                    </ActionButton>
                  </>
                ) : (
                  <>
                    <span>{t('Has the customer agreed to {date}?', { date: formatDateOnly(job.installDate) })}</span>
                    <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'yes')} size="sm" variant="primary">
                      {t('The customer has confirmed the date')}
                    </ActionButton>
                  </>
                )}
              </div>
            )}
            {arranging && settings.notices.SCHEDULE.enabled && view.datesSettled && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700">
                {view.scheduleUpToDate ? (
                  <span>{t('The customer has been told the dates as they stand now.')}</span>
                ) : (
                  <>
                    <span>{t('An e-mail tells the customer the date and how the equipment arrives.')}</span>
                    <ActionButton action={sendScheduleNoticeAction.bind(null, order.id)} size="sm" variant={view.installDateConfirmedAt ? 'primary' : 'secondary'} confirm={t('Send the customer the installation date and the delivery as they stand now?')}>
                      {t('Send the dates to the customer')}
                    </ActionButton>
                  </>
                )}
              </div>
            )}
          </div>
        </CardBody>
      ) : (
        <OpsItemList items={view.items} />
      )}
    </Card>
  );
}
