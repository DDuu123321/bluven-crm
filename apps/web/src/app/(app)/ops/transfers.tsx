import { inputDate, formatDateOnly } from '@/lib/fmt';
import { dateOnlyString, type FreeAt, type WarehouseRow } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { Input, Label, Select, type ButtonVariant } from '@/components/ui';
import { cancelTransferAction, markTransferArrivedAction, setTransferDayAction, startTransferAction, undoTransferArrivalAction } from './actions';

/**
 * Has goods brought over from one of our warehouses: to another, or for a job straight to its
 * customer. They leave the shelf now, and are on their way until somebody says that they are there.
 */
export function BringOver({
  id,
  trigger,
  title,
  equipmentId,
  items = [],
  orderId,
  from,
  to,
  toFirst,
  toCustomer,
  quantity,
  variant = 'secondary',
  triggerClassName,
}: {
  /** What the fields are called by: one page has several of these windows. */
  id: string;
  trigger: string;
  title: string;
  /** What is brought over. Left out: it is chosen in the window, from `items`. */
  equipmentId?: string;
  /** What can be chosen, each with how many are free where it is taken from. */
  items?: { id: string; name: string; free: number }[];
  /** The job they are for. Left out: for stock. */
  orderId?: string;
  /** Where the item is free, the place to take it from first. */
  from: FreeAt[];
  /** The warehouses in use. */
  to: WarehouseRow[];
  /** The place chosen to begin with: a warehouse, or "SITE" for the customer. Empty: none. */
  toFirst: string;
  /** The goods can go straight to the customer of the job. */
  toCustomer?: boolean;
  /** How many to begin with. Null: to be filled in. */
  quantity: number | null;
  variant?: ButtonVariant;
  triggerClassName?: string;
}) {
  const [only] = from;
  return (
    <Modal trigger={trigger} title={title} size="sm" variant={variant} triggerClassName={triggerClassName} description={t('They leave the shelf now, and are on their way until somebody says that they have arrived.')}>
      <ActionForm key={[quantity ?? '', ...from.map((f) => `${f.warehouseId}:${f.free}`), ...items.map((i) => `${i.id}:${i.free}`)].join('|')} action={startTransferAction} keepValues className="space-y-4">
        {equipmentId ? (
          <input type="hidden" name="equipmentId" value={equipmentId} />
        ) : (
          <div>
            <Label htmlFor={`${id}-item`}>{t('Goods')}</Label>
            <Select id={`${id}-item`} name="equipmentId" defaultValue="" required>
              <option value="">{t('Choose from what is free here')}</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {t('{name} ({n} free)', { name: i.name, n: i.free })}
                </option>
              ))}
            </Select>
            <FieldError name="equipmentId" />
          </div>
        )}
        {orderId && <input type="hidden" name="orderId" value={orderId} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            {from.length === 1 && only ? (
              <>
                <p className="mb-1 text-xs font-medium text-slate-600">{t('From')}</p>
                <p className="py-1.5 text-sm text-slate-900">{equipmentId ? t('{warehouse} ({n} free)', { warehouse: only.warehouse, n: only.free }) : only.warehouse}</p>
                <input type="hidden" name="from" value={only.warehouseId} />
              </>
            ) : (
              <>
                <Label htmlFor={`${id}-from`}>{t('From')}</Label>
                <Select id={`${id}-from`} name="from" defaultValue={only?.warehouseId}>
                  {from.map((f) => (
                    <option key={f.warehouseId} value={f.warehouseId}>
                      {t('{warehouse} ({n} free)', { warehouse: f.warehouse, n: f.free })}
                    </option>
                  ))}
                </Select>
              </>
            )}
            <FieldError name="from" />
          </div>
          <div>
            <Label htmlFor={`${id}-to`}>{t('To')}</Label>
            <Select id={`${id}-to`} name="to" defaultValue={toFirst} required>
              {!toFirst && <option value="">{t('Choose where they go')}</option>}
              {to
                .filter((w) => from.length > 1 || w.id !== only?.warehouseId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              {toCustomer && <option value="SITE">{t('Straight to the customer')}</option>}
            </Select>
            <FieldError name="to" />
          </div>
          <div>
            <Label htmlFor={`${id}-quantity`}>{t('How many')}</Label>
            <Input id={`${id}-quantity`} name="quantity" defaultValue={quantity ?? ''} required inputMode="numeric" />
            <FieldError name="quantity" />
          </div>
          <div>
            <Label htmlFor={`${id}-expected`} optional>
              {t('Expected there on')}
            </Label>
            <Input id={`${id}-expected`} name="expectedOn" type="date" min={inputDate(new Date())} />
            <FieldError name="expectedOn" />
          </div>
        </div>
        <div>
          <Label htmlFor={`${id}-note`} optional>
            {t('Note')}
          </Label>
          <Input id={`${id}-note`} name="note" maxLength={500} placeholder={t('For example the carrier and the consignment number')} />
          <FieldError name="note" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Saving…')}>{t('Send them on their way')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/** What can be done with goods that are brought over: say that they have arrived, set another day, or take the step back. */
export function TransferSteps({ transfer, look = 'secondary' }: { transfer: { id: string; quantity: number; equipment: string; from: string; sentOn: Date; expectedOn: Date | null; arrivedOn: Date | null }; look?: ButtonVariant }) {
  const { id } = transfer;
  const words = { n: transfer.quantity, equipment: transfer.equipment, warehouse: transfer.from };
  const today = inputDate(new Date());
  const menu = t('More on {n} × {equipment} from {warehouse}', words);
  if (transfer.arrivedOn) {
    return (
      <MoreMenu quiet label={menu}>
        <ActionButton inMenu action={undoTransferArrivalAction.bind(null, id)} confirm={t('Have the {n} × {equipment} not arrived after all? They are on their way from {warehouse} again.', words)}>
          {t('Not arrived after all')}
        </ActionButton>
      </MoreMenu>
    );
  }
  return (
    <>
      <Modal trigger={t('Arrived')} title={t('{n} × {equipment} have arrived', words)} size="sm" variant={look}>
        <ActionForm action={markTransferArrivedAction.bind(null, id)} className="space-y-4">
          <div>
            <Label htmlFor={`arrived-${id}`}>{t('Arrived on')}</Label>
            <Input id={`arrived-${id}`} name="arrivedOn" type="date" required min={dateOnlyString(transfer.sentOn)} max={today} defaultValue={today} />
            <p className="mt-1 text-xs text-slate-500">{t('They left on {date}.', { date: formatDateOnly(transfer.sentOn) })}</p>
            <FieldError name="arrivedOn" />
          </div>
          <FormMessage />
          <div className="flex justify-end gap-2">
            <CancelButton />
            <SubmitButton pendingLabel={t('Saving…')}>{t('Arrived')}</SubmitButton>
          </div>
        </ActionForm>
      </Modal>
      <MoreMenu quiet label={menu}>
        <Modal trigger={transfer.expectedOn ? t('Another day') : t('Set the day')} title={t('When they are expected')} size="sm" triggerClassName={MENU_ITEM}>
          <ActionForm key={dateOnlyString(transfer.expectedOn)} action={setTransferDayAction.bind(null, id)} className="space-y-4">
            <div>
              <Label htmlFor={`expected-${id}`} optional>
                {t('Expected there on')}
              </Label>
              <Input id={`expected-${id}`} name="expectedOn" type="date" min={dateOnlyString(transfer.sentOn)} defaultValue={dateOnlyString(transfer.expectedOn)} />
              <p className="mt-1 text-xs text-slate-500">{t('Leave it empty while nobody knows.')}</p>
              <FieldError name="expectedOn" />
            </div>
            <FormMessage />
            <div className="flex justify-end gap-2">
              <CancelButton />
              <SubmitButton pendingLabel={t('Saving…')}>{t('Save')}</SubmitButton>
            </div>
          </ActionForm>
        </Modal>
        <ActionButton inMenu="danger" action={cancelTransferAction.bind(null, id)} confirm={t('Were the {n} × {equipment} not sent after all? They are on the shelf at {warehouse} again.', words)}>
          {t('Not sent after all')}
        </ActionButton>
      </MoreMenu>
    </>
  );
}
