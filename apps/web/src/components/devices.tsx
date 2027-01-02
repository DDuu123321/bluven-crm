// What is installed at a customer's, drawn the one way for everybody who reads it: on the job, on
// the customer's page, on a request and on the page after-sales has of an order.
import {
  DEVICE_STATE_LABEL,
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_LABEL,
  EQUIPMENT_FILE_LABEL,
  dateOnlyString,
  type DeviceView,
  type Warranties,
  type Warranty,
} from '@bluven/core';
import type { ReactNode } from 'react';
import { t } from '#i18n';
import { addDeviceAction, putBackDeviceAction, removeDeviceAction, replaceDeviceAction, saveDeviceAction, saveSerialsAction, takeOutDeviceAction, undoReplacementAction } from '@/app/(app)/installed/actions';
import { formatDateOnly } from '@/lib/fmt';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, MENU_ITEM_DANGER, Modal, MoreMenu, SubmitButton } from './client';
import { ModelPicker } from './model-picker';
import { Badge, Card, CardHeader, Checkbox, EmptyState, Input, Label, Select, Textarea, cx } from './ui';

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

const until = (w: Warranty): string => (w.inside ? t('until {date}', { date: formatDateOnly(w.until) }) : t('ended {date}', { date: formatDateOnly(w.until) }));

/** The warranties of one, in a line: whose it is and until when, what has run out in red. */
export function WarrantyWords({ warranties: w, compact }: { warranties: Warranties; /** Leave out the maker's word on the output, which only somebody who looks for it needs. */ compact?: boolean }) {
  const part = (label: string, value: Warranty | null, unknown?: string): ReactNode =>
    value ? (
      <span key={label} className="whitespace-nowrap">
        <span className="text-slate-500">{label} </span>
        <span className={value.inside ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>{until(value)}</span>
      </span>
    ) : unknown ? (
      <span key={label} className="whitespace-nowrap text-slate-500">
        {label} {unknown}
      </span>
    ) : null;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
      {part(t('Maker’s warranty'), w.product, t('not on record'))}
      {!compact && part(t('Output warranty'), w.output)}
      {part(t('Our work'), w.work)}
    </span>
  );
}

/** The days and the warranty of one, for its window. */
function DeviceFields({ id, device, today }: { id: string; device?: DeviceView; today: string }) {
  const lot = (device?.quantity ?? 1) > 1;
  return (
    <>
      <div>
        <Label htmlFor={`${id}-serials`} optional>
          {lot ? t('Serial numbers') : t('Serial number')}
        </Label>
        {lot ? <Textarea id={`${id}-serials`} name="serials" rows={5} defaultValue={device?.serials.join('\n') ?? ''} /> : <Input id={`${id}-serials`} name="serials" maxLength={200} defaultValue={device?.serials.join(', ') ?? ''} />}
        {lot && <p className="mt-1 text-xs text-slate-500">{t('One to a line, or pasted from the list of the platform for the certificates.')}</p>}
        <FieldError name="serials" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-on`}>{t('In use since')}</Label>
          <Input id={`${id}-on`} name="installedOn" type="date" required max={today} defaultValue={device ? dateOnlyString(device.installedOn) : today} />
          <FieldError name="installedOn" />
        </div>
        <div>
          <Label htmlFor={`${id}-from`} optional>
            {t('Warranty counts from')}
          </Label>
          <Input id={`${id}-from`} name="warrantyFrom" type="date" max={today} defaultValue={device && device.warrantyFrom.getTime() !== device.installedOn.getTime() ? dateOnlyString(device.warrantyFrom) : ''} />
          <p className="mt-1 text-xs text-slate-500">{t('Left empty: from the same day.')}</p>
          <FieldError name="warrantyFrom" />
        </div>
        <div>
          <Label htmlFor={`${id}-years`} optional>
            {t('Maker’s warranty (years)')}
          </Label>
          <Input id={`${id}-years`} name="warrantyYears" inputMode="numeric" defaultValue={device?.own.product ?? ''} placeholder={device?.catalogue.product ? String(device.catalogue.product) : ''} />
          <FieldError name="warrantyYears" />
        </div>
        <div>
          <Label htmlFor={`${id}-output`} optional>
            {t('Output warranty (years)')}
          </Label>
          <Input id={`${id}-output`} name="outputWarrantyYears" inputMode="numeric" defaultValue={device?.own.output ?? ''} placeholder={device?.catalogue.output ? String(device.catalogue.output) : ''} />
          <FieldError name="outputWarrantyYears" />
        </div>
      </div>
      <p className="text-xs text-slate-500">{t('Leave the years empty to take them from the equipment list.')}</p>
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('Note')}
        </Label>
        <Input id={`${id}-note`} name="note" maxLength={2000} defaultValue={device?.note ?? ''} />
        <FieldError name="note" />
      </div>
    </>
  );
}

/** What took the place of one that is in use. The same model unless another is chosen. */
function ReplaceForm({ device: d, today }: { device: DeviceView; today: string }) {
  const id = `replace-${d.id}`;
  const lot = d.quantity > 1;
  return (
    <ActionForm action={replaceDeviceAction.bind(null, d.id)} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-on`}>{t('Replaced on')}</Label>
          <Input id={`${id}-on`} name="on" type="date" required max={today} defaultValue={today} />
          <FieldError name="on" />
        </div>
        {lot && (
          <div>
            <Label htmlFor={`${id}-quantity`}>{t('How many of the {n}', { n: d.quantity })}</Label>
            <Input id={`${id}-quantity`} name="quantity" inputMode="numeric" required defaultValue={1} />
            <FieldError name="quantity" />
          </div>
        )}
      </div>
      <div>
        <Label htmlFor={`${id}-model`}>{t('What took its place')}</Label>
        <ModelPicker id={`${id}-model`} name="equipmentId" except={d.equipmentId ? [d.equipmentId] : []} placeholder={t('The same model. Type to choose another')} />
        <FieldError name="equipmentId" />
      </div>
      {lot && (
        <div>
          <Label htmlFor={`${id}-old`} optional>
            {t('Serial numbers of those that went')}
          </Label>
          <Textarea id={`${id}-old`} name="oldSerials" rows={2} />
          <FieldError name="oldSerials" />
        </div>
      )}
      <div>
        <Label htmlFor={`${id}-new`} optional>
          {lot ? t('Serial numbers of the new ones') : t('Serial number of the new one')}
        </Label>
        {lot ? <Textarea id={`${id}-new`} name="serials" rows={2} /> : <Input id={`${id}-new`} name="serials" maxLength={200} />}
        <FieldError name="serials" />
      </div>
      <Checkbox name="warrantyAnew" label={t('The maker gives a new warranty with it. Otherwise what is left of the old one goes on.')} />
      <div>
        <Label htmlFor={`${id}-note`} optional>
          {t('Why it was replaced')}
        </Label>
        <Input id={`${id}-note`} name="note" maxLength={2000} />
        <FieldError name="note" />
      </div>
      <Foot label={t('Record the replacement')} />
    </ActionForm>
  );
}

/** One piece, or one lot of panels. */
function DeviceRow({ device: d, canKeep, today, showOrder }: { device: DeviceView; canKeep: boolean; today: string; showOrder: boolean }) {
  const inUse = d.state === 'IN_USE';
  const missing = d.quantity - d.serials.length;
  return (
    <li id={`device-${d.id}`} className="scroll-mt-24 px-5 py-3 target:bg-brand-50/70">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-sm', inUse ? 'text-slate-900' : 'text-slate-500')}>
            <span className="font-medium">
              {d.quantity > 1 ? `${d.quantity} × ` : ''}
              {d.name}
            </span>
            {!inUse && <Badge>{d.endedOn ? t('{state} {date}', { state: t(DEVICE_STATE_LABEL[d.state]), date: formatDateOnly(d.endedOn) }) : t(DEVICE_STATE_LABEL[d.state])}</Badge>}
          </p>
          <p className="text-xs break-words text-slate-600">
            {d.serials.length === 0 ? (
              <span className="text-slate-400">{t('No serial number yet')}</span>
            ) : d.serials.length <= 3 ? (
              <span className="font-mono">{d.serials.join(', ')}</span>
            ) : (
              <details>
                <summary className="cursor-pointer select-none">{missing > 0 ? t('{n} of {total} serial numbers', { n: d.serials.length, total: d.quantity }) : t('{n} serial numbers', { n: d.serials.length })}</summary>
                <span className="font-mono">{d.serials.join(', ')}</span>
              </details>
            )}
          </p>
          {inUse && <WarrantyWords warranties={d.warranties} />}
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500">
            <span>{t('In use since {date}', { date: formatDateOnly(d.installedOn) })}</span>
            {showOrder && d.orderNo && <span>{d.orderNo}</span>}
            {d.visits > 0 && <span>{d.visits === 1 ? t('1 visit for it') : t('{n} visits for it', { n: d.visits })}</span>}
            {d.replaces && <span>{d.replaces.serials.length > 0 ? t('In place of {name} ({serials})', { name: d.replaces.name, serials: d.replaces.serials.join(', ') }) : t('In place of {name}', { name: d.replaces.name })}</span>}
            {d.files.map((f) => (
              <a key={f.id} href={`/api/equipment/files/${f.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                {t(EQUIPMENT_FILE_LABEL[f.kind])}
              </a>
            ))}
          </p>
          {d.note && <p className="text-xs whitespace-pre-wrap text-slate-500">{d.note}</p>}
        </div>
        {canKeep && (
          <MoreMenu label={t('More on {name}', { name: d.name })} quiet>
            <Modal trigger={t('Change')} title={d.name} size="sm" triggerClassName={MENU_ITEM}>
              <ActionForm key={JSON.stringify([d.serials, d.installedOn, d.warrantyFrom, d.own, d.note])} action={saveDeviceAction.bind(null, d.id)} className="space-y-4">
                <DeviceFields id={d.id} device={d} today={today} />
                <Foot label={t('Save')} />
              </ActionForm>
            </Modal>
            {inUse && (
              <Modal trigger={t('It was replaced')} title={t('{name} was replaced', { name: d.name })} size="sm" triggerClassName={MENU_ITEM} description={t('The old one stays on record with its serial number, and the new one takes its place.')}>
                <ReplaceForm device={d} today={today} />
              </Modal>
            )}
            {inUse && d.replaces && (
              <ActionButton inMenu action={undoReplacementAction.bind(null, d.id)} confirm={t('Take the replacement back? This entry goes, and the one it took the place of is in use again.')}>
                {t('It was not replaced after all')}
              </ActionButton>
            )}
            {inUse && (
              <Modal trigger={t('It was taken out')} title={t('{name} was taken out', { name: d.name })} size="sm" triggerClassName={MENU_ITEM} description={t('For one that is gone without another in its place.')}>
                <ActionForm action={takeOutDeviceAction.bind(null, d.id)} className="space-y-4">
                  <div>
                    <Label htmlFor={`out-${d.id}`}>{t('Taken out on')}</Label>
                    <Input id={`out-${d.id}`} name="on" type="date" required max={today} defaultValue={today} />
                    <FieldError name="on" />
                  </div>
                  <div>
                    <Label htmlFor={`out-note-${d.id}`} optional>
                      {t('Why')}
                    </Label>
                    <Input id={`out-note-${d.id}`} name="note" maxLength={2000} />
                    <FieldError name="note" />
                  </div>
                  <Foot label={t('Save')} />
                </ActionForm>
              </Modal>
            )}
            {d.state === 'REMOVED' && (
              <ActionButton inMenu action={putBackDeviceAction.bind(null, d.id)} confirm={t('Is it in use after all?')}>
                {t('It is in use after all')}
              </ActionButton>
            )}
            {!d.replaces && d.replacedBy.length === 0 && (
              <ActionButton inMenu="danger" action={removeDeviceAction.bind(null, d.id)} confirm={t('Strike this entry out? For one that was written down by mistake. What was replaced or taken out stays on record instead.')}>
                {t('Strike it out')}
              </ActionButton>
            )}
          </MoreMenu>
        )}
      </div>
    </li>
  );
}

/** The serial numbers of a whole job at once: a field for each model. */
function SerialNumbers({ orderId, devices, urgent }: { orderId: string; devices: readonly DeviceView[]; urgent: boolean }) {
  // A model is entered at its first entry: several batteries of one kind share a field.
  const models = [...new Map(devices.map((d) => [d.name, d])).keys()].map((name) => devices.filter((d) => d.name === name));
  return (
    <Modal trigger={t('Serial numbers')} title={t('Serial numbers of this job')} size="sm" variant={urgent ? 'primary' : 'secondary'} description={t('One to a line, or pasted as they stand in the list of the platform for the certificates. Empty is fine: they can follow later.')}>
      <ActionForm key={devices.map((d) => d.serials.join()).join('|')} action={saveSerialsAction.bind(null, orderId)} className="space-y-4">
        {models.map((same) => {
          const first = same[0]!;
          const count = same.reduce((n, d) => n + d.quantity, 0);
          const field = `serials-${first.id}`;
          return (
            <div key={first.id}>
              <Label htmlFor={field}>{count > 1 ? `${count} × ${first.name}` : first.name}</Label>
              <Textarea id={field} name={field} rows={Math.min(8, Math.max(1, count))} defaultValue={same.flatMap((d) => d.serials).join('\n')} className="font-mono text-xs" />
              <FieldError name={field} />
            </div>
          );
        })}
        <Foot label={t('Save')} />
      </ActionForm>
    </Modal>
  );
}

/** Something that is there and was not on the job's list, or was there before it. */
function AddDevice({ orderId, today }: { orderId: string; today: string }) {
  const id = `device-new-${orderId}`;
  return (
    <Modal trigger={t('Add|equipment')} title={t('Add what is installed there')} size="sm" description={t('For what the job’s list does not have, or what was there before the job.')}>
      <ActionForm action={addDeviceAction.bind(null, orderId)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem]">
          <div>
            <Label htmlFor={`${id}-model`}>{t('From the equipment list')}</Label>
            <ModelPicker id={`${id}-model`} name="equipmentId" placeholder={t('Maker or model number. Leave it empty if it is not listed')} />
            <FieldError name="equipmentId" />
          </div>
          <div>
            <Label htmlFor={`${id}-quantity`}>{t('Quantity')}</Label>
            <Input id={`${id}-quantity`} name="quantity" inputMode="numeric" defaultValue={1} />
            <FieldError name="quantity" />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <div>
            <Label htmlFor={`${id}-name`} optional>
              {t('Make and model')}
            </Label>
            <Input id={`${id}-name`} name="name" maxLength={200} />
            <FieldError name="name" />
          </div>
          <div>
            <Label htmlFor={`${id}-category`}>{t('Kind')}</Label>
            <Select id={`${id}-category`} name="category" defaultValue="INVERTER">
              {EQUIPMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(EQUIPMENT_CATEGORY_LABEL[c])}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <DeviceFields id={id} today={today} />
        <Foot label={t('Add|equipment')} />
      </ActionForm>
    </Modal>
  );
}

/**
 * What is installed: each piece with its serial number and its warranties, what is no longer in use
 * folded away below.
 */
export function DevicesCard({
  devices,
  canKeep,
  orderId,
  today,
  title,
  description,
  showOrder = false,
  empty,
  id = 'installed',
}: {
  devices: readonly DeviceView[];
  /** The reader keeps the register: operations, after-sales and the managers. */
  canKeep: boolean;
  /** The job it is read from. With it, its serial numbers are entered at once and something can be added. */
  orderId?: string;
  /** Today, as a field for a day has it. */
  today: string;
  title?: string;
  description?: string;
  /** Say of each with which order it came. */
  showOrder?: boolean;
  empty?: string;
  id?: string;
}) {
  const inUse = devices.filter((d) => d.state === 'IN_USE');
  const gone = devices.filter((d) => d.state !== 'IN_USE');
  const ofJob = inUse.filter((d) => d.orderId === orderId);
  const missing = ofJob.reduce((n, d) => n + Math.max(0, d.quantity - d.serials.length), 0);
  const row = (d: DeviceView) => <DeviceRow key={d.id} device={d} canKeep={canKeep} today={today} showOrder={showOrder} />;
  return (
    <Card id={id} className="overflow-hidden">
      <CardHeader
        title={title ?? t('Installed equipment')}
        description={description ?? (orderId && missing > 0 ? (missing === 1 ? t('One serial number is not on record yet.') : t('{n} serial numbers are not on record yet.', { n: missing })) : undefined)}
        actions={
          canKeep && orderId ? (
            <>
              {ofJob.length > 0 && <SerialNumbers orderId={orderId} devices={ofJob} urgent={missing > 0} />}
              <AddDevice orderId={orderId} today={today} />
            </>
          ) : undefined
        }
      />
      {inUse.length === 0 && gone.length === 0 ? (
        <EmptyState title={empty ?? t('Nothing is on record yet.')} />
      ) : (
        <>
          <ul className="divide-y divide-slate-100">{inUse.map(row)}</ul>
          {gone.length > 0 && (
            <details className="border-t border-slate-100">
              <summary className="cursor-pointer px-5 py-2.5 text-xs font-medium text-slate-500 select-none hover:text-slate-700">{t('No longer in use ({n})', { n: gone.length })}</summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">{gone.map(row)}</ul>
            </details>
          )}
        </>
      )}
    </Card>
  );
}
