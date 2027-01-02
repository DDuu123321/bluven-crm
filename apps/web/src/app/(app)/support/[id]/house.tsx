// What a request has to do with the customer's house: the piece of equipment it is about, with what
// is still under warranty, and the visits somebody makes for it.
import Link from 'next/link';
import { EQUIPMENT_FILE_LABEL, listInstallers, listVisits, type Ctx, type DeviceView, type RequestDetail } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { WarrantyWords } from '@/components/devices';
import { Card, CardBody, CardHeader, Select } from '@/components/ui';
import { ArrangeVisit, VisitList } from '@/components/visits';
import { formatDateOnly, inputDate } from '@/lib/fmt';
import { requestDeviceAction } from '../../installed/actions';

const deviceWords = (d: Pick<DeviceView, 'name' | 'serials' | 'quantity'>): string => [d.quantity > 1 ? `${d.quantity} × ${d.name}` : d.name, d.serials.length === 1 ? d.serials[0] : ''].filter(Boolean).join(' · ');

/** The visits made for a request. Arranging one needs the order it is about: the visit, and what it costs, are kept there. */
export async function RequestVisits({ ctx, r, devices }: { ctx: Ctx; r: RequestDetail; devices: readonly DeviceView[] }) {
  const visits = await listVisits(ctx, { requestId: r.id });
  const arranges = r.handles && r.state !== 'CLOSED';
  if (visits.length === 0 && !arranges) return null;
  const choices = r.order && { installers: await listInstallers(ctx.db), devices: devices.filter((d) => d.state === 'IN_USE'), address: r.order.address, today: inputDate(new Date()) };
  return (
    <Card id="visits">
      <CardHeader
        title={t('Visits|to a customer')}
        description={visits.length > 0 ? undefined : r.order ? t('Send an electrician to have a look. The visit goes onto the schedule, and the electrician gets a page with everything about it.') : t('Say first which of their orders this is about: a visit is kept with the order.')}
        actions={arranges && choices && <ArrangeVisit orderId={r.order!.id} requestId={r.id} deviceId={r.deviceId} task={r.subject} choices={choices} variant={visits.some((v) => v.state === 'BOOKED') ? 'secondary' : 'primary'} />}
      />
      {visits.length > 0 && (
        <CardBody>
          <VisitList visits={visits} choices={r.handles && choices ? choices : undefined} about={false} />
        </CardBody>
      )}
    </Card>
  );
}

/** The piece of equipment a request is about: chosen from what is installed at the customer's, with its warranties. */
export function RequestDevice({ r, devices }: { r: RequestDetail; devices: readonly DeviceView[] }) {
  const chosen = devices.find((d) => d.id === r.deviceId) ?? null;
  // What stands at the address of the order the request is about comes first.
  const inUse = devices.filter((d) => d.state === 'IN_USE' || d.id === r.deviceId);
  if (inUse.length === 0) return null;
  const changes = r.handles && r.state !== 'CLOSED';
  if (!chosen && !changes) return null;
  return (
    <Card id="device">
      <CardHeader title={t('The equipment it is about')} description={chosen ? undefined : t('Once it is chosen, you see whether it is still under warranty.')} />
      <CardBody className="space-y-3">
        {chosen && (
          <div className="text-sm">
            <p className="font-medium text-slate-900">{deviceWords(chosen)}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {t('In since {date}', { date: formatDateOnly(chosen.installedOn) })}
              {chosen.orderNo && ` · ${chosen.orderNo}`}
              {chosen.visits > 0 && ` · ${chosen.visits === 1 ? t('one visit for it so far') : t('{n} visits for it so far', { n: chosen.visits })}`}
            </p>
            <div className="mt-1.5">
              <WarrantyWords warranties={chosen.warranties} />
            </div>
            {chosen.files.length > 0 && (
              <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs">
                {chosen.files.map((f) => (
                  <a key={f.id} href={`/api/equipment/files/${f.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                    {t(EQUIPMENT_FILE_LABEL[f.kind])}
                  </a>
                ))}
              </p>
            )}
          </div>
        )}
        {changes && (
          <ActionForm key={r.deviceId ?? ''} action={requestDeviceAction.bind(null, r.id)} className="space-y-2">
            <div className="flex gap-2">
              <Select name="deviceId" defaultValue={r.deviceId ?? ''} aria-label={t('The equipment it is about')}>
                <option value="">{t('None in particular')}</option>
                {inUse.map((d) => (
                  <option key={d.id} value={d.id}>
                    {deviceWords(d)}
                  </option>
                ))}
              </Select>
              <SubmitButton variant="secondary">{t('Save')}</SubmitButton>
            </div>
            <FieldError name="deviceId" />
            <FormMessage />
          </ActionForm>
        )}
        {r.customer && (
          <Link href={`/customers/${r.customer.id}#installed`} className="text-xs text-slate-500 hover:text-slate-800">
            {t('Everything installed at their place')}
          </Link>
        )}
      </CardBody>
    </Card>
  );
}
