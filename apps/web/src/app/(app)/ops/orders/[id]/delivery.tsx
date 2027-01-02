import { DELIVERY_MODES, DELIVERY_MODE_LABEL, dateOnlyString, type OperationsView } from '@bluven/core';
import { retell, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Card, CardBody, CardHeader, Input, Label, Select, cx, type ButtonVariant } from '@/components/ui';
import { inputDate } from '@/lib/fmt';
import { markDeliveredAction, markNotDeliveredAction, updateOpsJobAction } from '../../actions';

/** The foot of a window that saves the delivery. */
function Foot({ label }: { label: string }) {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Saving…')}>{label}</SubmitButton>
      </div>
    </>
  );
}

/**
 * The steps of the delivery, the one that is next standing out: arrange it, set its day, say that
 * the goods are with the customer. Goods at a warehouse are not delivered, and a day that is set is
 * not the delivery, so the last step is a person's to say. The delivery's line on the overview and
 * the goods tab offer the same.
 */
export function DeliverySteps({ orderId, view, look }: { orderId: string; view: OperationsView; /** How the step that is next looks. */ look: ButtonVariant }) {
  const { delivery, job, supply } = view;
  const { state } = delivery;
  const today = inputDate(new Date());
  if (state === 'NOTHING') return null;
  const fetched = job.deliveryMode === 'PICKUP';
  if (state === 'DELIVERED') {
    // Goods a supplier brought straight to the customer are taken back where their arrival was entered.
    if (!delivery.on) return null;
    return (
      <ActionButton
        action={markNotDeliveredAction.bind(null, orderId)}
        variant="link"
        className="text-xs"
        saysOnPage
        confirm={fetched ? t('Has the electrician not picked the goods up after all? What left our warehouses is back on their shelves, held for this job.') : t('Is the equipment not with the customer after all? What left our warehouses for it is back on their shelves, held for this job.')}
      >
        {fetched ? t('Not picked up after all') : t('Not delivered after all')}
      </ActionButton>
    );
  }
  // A job from before its goods were listed here does not say where they are: the person knows.
  const here = !supply.tracked || supply.state === 'ARRIVED';
  const due = state === 'PLANNED' && dateOnlyString(job.deliveryEta) <= today;
  const arrange = (
    <Modal
      trigger={state === 'OPEN' ? t('Arrange the delivery') : state === 'NO_DAY' ? t('Set the day') : t('Change')}
      title={t('How the goods get to the customer')}
      size="sm"
      variant={here && (state === 'OPEN' || state === 'NO_DAY') ? look : 'secondary'}
    >
      <ActionForm key={`${job.deliveryMode ?? ''}|${dateOnlyString(job.deliveryEta)}`} action={updateOpsJobAction.bind(null, orderId)} className="space-y-4">
        <div>
          <Label htmlFor="job-delivery">{t('Delivery')}</Label>
          <Select id="job-delivery" name="deliveryMode" defaultValue={job.deliveryMode ?? 'DELIVERY'}>
            {DELIVERY_MODES.map((v) => (
              <option key={v} value={v}>
                {t(DELIVERY_MODE_LABEL[v])}
              </option>
            ))}
            {job.deliveryMode && <option value="">{t('Not arranged yet')}</option>}
          </Select>
          <FieldError name="deliveryMode" />
        </div>
        <div>
          <Label htmlFor="job-eta" optional>
            {t('The day they are delivered')}
          </Label>
          <Input id="job-eta" name="deliveryEta" type="date" defaultValue={dateOnlyString(job.deliveryEta)} />
          <p className="mt-1 text-xs text-slate-500">{t('For a delivery. Not kept when the electrician picks the goods up.')}</p>
          <FieldError name="deliveryEta" />
        </div>
        <Foot label={t('Save')} />
      </ActionForm>
    </Modal>
  );
  // The electrician says so on their own page, or somebody at the warehouse has seen them leave.
  const pickedUp = here && state === 'PICKUP' && (
    <Modal trigger={t('Picked up')} title={t('The electrician has the goods')} size="sm" description={t('For when they have picked up everything this job needs. What our warehouses hold for it leaves them with this.')}>
      <ActionForm action={markDeliveredAction.bind(null, orderId)} className="space-y-4">
        <input type="hidden" name="pickedUp" value="1" />
        <div>
          <Label htmlFor="job-picked-up">{t('Picked up on')}</Label>
          <Input id="job-picked-up" name="deliveredOn" type="date" required max={today} defaultValue={today} />
          <FieldError name="deliveredOn" />
        </div>
        <Foot label={t('Picked up')} />
      </ActionForm>
    </Modal>
  );
  const delivered = here && (state === 'PLANNED' || state === 'NO_DAY') && (
    <Modal
      trigger={t('Delivered')}
      title={t('The goods are with the customer')}
      size="sm"
      variant={due ? look : 'secondary'}
      description={t('For when everything this job needs is there. What our warehouses hold for it leaves them with this.')}
    >
      <ActionForm action={markDeliveredAction.bind(null, orderId)} className="space-y-4">
        <div>
          <Label htmlFor="job-delivered">{t('Delivered on')}</Label>
          <Input id="job-delivered" name="deliveredOn" type="date" required max={today} defaultValue={due ? dateOnlyString(job.deliveryEta) : today} />
          <FieldError name="deliveredOn" />
        </div>
        <Foot label={t('Delivered')} />
      </ActionForm>
    </Modal>
  );
  return state === 'NO_DAY' || !due ? (
    <>
      {arrange}
      {delivered}
      {pickedUp}
    </>
  ) : (
    <>
      {delivered}
      {arrange}
    </>
  );
}

/** What the state of the delivery asks for, in a sentence. Empty where its words say it all. */
function hintOf(view: OperationsView): string {
  const { state } = view.delivery;
  const here = !view.supply.tracked || view.supply.state === 'ARRIVED';
  if (state === 'NOTHING' || state === 'DELIVERED') return '';
  if (!here) return t('Some of the goods are still to come. They go to the customer once all of them are here.');
  if (state === 'OPEN') return t('The goods are at our warehouse. Say on which day they go to the customer, or that the electrician picks them up.');
  if (state === 'NO_DAY') return t('The goods are at our warehouse. Set the day on which they go to the customer.');
  if (state === 'PICKUP') return t('They leave our warehouse once the electrician has them: they say so on their page, or you do here. At the latest when the installation is done.');
  return dateOnlyString(view.job.deliveryEta) <= inputDate(new Date()) ? t('Are they there? Say so, and they leave our warehouse.') : t('Once they are there, say that they were delivered.');
}

/** How the goods get from our warehouse to the customer, and whether they are there. */
export function DeliveryCard({ orderId, view, canChange }: { orderId: string; view: OperationsView; canChange: boolean }) {
  const { state, words } = view.delivery;
  const due = state === 'PLANNED' && dateOnlyString(view.job.deliveryEta) <= inputDate(new Date());
  const hint = canChange ? hintOf(view) : '';
  return (
    <Card id="delivery">
      <CardHeader title={t('To the customer')} />
      <CardBody>
        <p className="flex items-baseline gap-2 text-sm font-medium text-slate-900">
          <span aria-hidden className={cx('size-2 shrink-0 rounded-full', state === 'DELIVERED' ? 'bg-emerald-500' : state === 'PICKUP' || state === 'NOTHING' ? 'bg-slate-400' : state === 'PLANNED' && !due ? 'bg-blue-500' : 'bg-amber-500')} />
          {retell(words)}
        </p>
        {hint && <p className="mt-1 pl-4 text-xs leading-relaxed text-slate-500">{hint}</p>}
        {canChange && (
          <div className="mt-3 flex flex-wrap items-center gap-2 pl-4 empty:hidden">
            <DeliverySteps orderId={orderId} view={view} look="primary" />
          </div>
        )}
      </CardBody>
    </Card>
  );
}
