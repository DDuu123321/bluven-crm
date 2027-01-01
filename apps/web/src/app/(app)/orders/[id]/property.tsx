import type { Property } from '@bluven/db';
import { AU_STATES, PHASES, PROPERTY_FIELD_NAMES, PROPERTY_TYPES, formatAddress, propertyAddress, readFieldSources, type PropertyFieldSource } from '@bluven/core';
import type { FoundAddress } from '@bluven/integrations';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Card, CardBody, CardHeader, FilledDl, Input, Label, Select, Textarea } from '@/components/ui';
import { confirmAddressAction, movePropertyAction, updatePropertyAction } from './actions';

/** What a value that was not typed by a person is marked with: where it is from, and the longer words for it. */
const fromWords = (source: PropertyFieldSource['source']): [mark: string, title: string] =>
  source === 'bill'
    ? [t('from the bill'), t('Read from the electricity bill by the assistant')]
    : source === 'pylon'
      ? [t('from Pylon'), t('Filled in from the project in Pylon')]
      : [t('from the summary'), t('Suggested by the assistant from the correspondence and taken over by a colleague')];

const foundWhere = (f: FoundAddress): string => (f.from.length > 1 ? t('Found in Pylon and on the electricity bill') : f.from[0] === 'pylon' ? t('Found in Pylon') : t('Found on the electricity bill'));

/** The address that was read somewhere, with the one press that puts it on the property. */
export function ConfirmFound({ orderId, found }: { orderId: string; found: FoundAddress }) {
  return (
    <ActionButton
      action={confirmAddressAction.bind(null, orderId, found.text)}
      variant="primary"
      size="sm"
      confirm={found.standing === 'DIFFERS' ? t('Is {address} the address of this job? It takes the place of the one on file.', { address: found.text }) : undefined}
    >
      {found.standing === 'DIFFERS' ? t('Use this one') : t('Confirm|address')}
    </ActionButton>
  );
}

/** The same with where it was read, for the page that only needs the address. */
export function FoundLine({ orderId, found }: { orderId: string; found: FoundAddress }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      <span>
        <span className="text-slate-500">{foundWhere(found)}</span> <span className="font-medium text-slate-900">{found.text}</span>
      </span>
      {found.whole && <ConfirmFound orderId={orderId} found={found} />}
    </div>
  );
}

/** The window that changes the property. `found` puts an address that was read somewhere into its fields, to be corrected before it is saved. */
function EditProperty({ orderId, p, id, trigger, found, variant }: { orderId: string; p: Property; id: string; trigger: string; found?: FoundAddress; variant?: 'secondary' | 'ghost' }) {
  return (
    <Modal trigger={trigger} title={t('Edit property')} size="sm" variant={variant}>
      <ActionForm action={updatePropertyAction.bind(null, orderId)} keepValues className="space-y-4">
        {/* What the page shows now goes back with it, so that a field left as it is is not written over something filled in meanwhile. */}
        {PROPERTY_FIELD_NAMES.map((field) => (
          <input key={field} type="hidden" name={`shown.${field}`} value={p[field]} />
        ))}
        <PropertyFields id={id} p={found ? { ...p, ...propertyAddress(found.address) } : p} full />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Save')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

export function PropertyCard({ orderId, p, found, editable }: { orderId: string; p: Property; found: FoundAddress[]; editable: boolean }) {
  const sources = readFieldSources(p.fieldSources);
  /** A property value with a mark saying it was not typed by a person, when that is the case. */
  const sourced = (field: string, value: string) => {
    const from = sources[field];
    if (!value || !from) return value;
    const [mark, title] = fromWords(from.source);
    return (
      <span key={field}>
        {value}{' '}
        <span className="text-xs text-violet-700" title={title}>
          · {mark}
        </span>
      </span>
    );
  };
  const other = found.find((f) => f.standing === 'DIFFERS');
  return (
    <Card>
      <CardHeader title={t('Property')} description={t('Shared by every order at this address.')} actions={editable && <EditProperty orderId={orderId} p={p} id="edit" trigger={t('Edit')} />} />
      <CardBody>
        {found.map((f, i) => (
          <div key={f.text} className="mb-4 rounded-md border border-brand-200 bg-brand-50 px-3 py-2.5">
            <p className="text-xs text-slate-600">{foundWhere(f)}</p>
            <p className="mt-0.5 text-sm font-medium text-slate-900">{f.text}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {f.whole && <ConfirmFound orderId={orderId} found={f} />}
              <EditProperty orderId={orderId} p={p} id={`found-${i}`} found={f} variant={f.whole ? 'ghost' : 'secondary'} trigger={f.whole ? t('Change it first') : t('Fill in the rest')} />
            </div>
          </div>
        ))}
        <FilledDl
          rows={[
            [t('Address'), formatAddress(p)],
            [t('Type'), sourced('propertyType', p.propertyType && t(p.propertyType))],
            ['NMI', sourced('nmi', p.nmi)],
            [t('Retailer'), sourced('retailer', p.retailer)],
            [t('Supply'), sourced('phase', p.phase && t(p.phase))],
            [t('Roof'), sourced('roofType', p.roofType && t(p.roofType))],
            [t('Storeys'), sourced('storeys', p.storeys && t(p.storeys))],
            [t('Notes'), p.notes ? <span className="whitespace-pre-wrap">{p.notes}</span> : null],
          ]}
        />
        {editable && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <Modal
              trigger={t('This order is for a different address')}
              title={t('Move this order to another address')}
              description={t("Use this when the enquiry was attached to an address the customer already had on file but is really for another property. The existing address stays with the customer's other orders.")}
              variant="link"
              triggerClassName="text-xs font-medium text-brand-700 hover:underline"
            >
              <ActionForm action={movePropertyAction.bind(null, orderId)} keepValues className="space-y-4">
                <PropertyFields id="move" p={other ? propertyAddress(other.address) : {}} />
                <FormMessage />
                <div className="flex justify-end gap-2">
                  <CancelButton />
                  <SubmitButton>{t('Move order')}</SubmitButton>
                </div>
              </ActionForm>
            </Modal>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

type PropertyValues = Record<(typeof PROPERTY_FIELD_NAMES)[number], string>;

/** `id` tells the windows of the page that hold these fields apart. */
function PropertyFields({ id, p, full }: { id: string; p: Partial<PropertyValues>; full?: boolean }) {
  return (
    <>
      <div>
        <Label htmlFor={`p-line1-${id}`}>{t('Street address')}</Label>
        <Input id={`p-line1-${id}`} name="addressLine1" defaultValue={p.addressLine1} />
        <FieldError name="addressLine1" />
      </div>
      <div>
        <Label htmlFor={`p-line2-${id}`} optional>
          {t('Unit, building or lot')}
        </Label>
        <Input id={`p-line2-${id}`} name="addressLine2" defaultValue={p.addressLine2} />
      </div>
      <div className="grid grid-cols-6 gap-3">
        <div className="col-span-3">
          <Label htmlFor={`p-suburb-${id}`}>{t('Suburb')}</Label>
          <Input id={`p-suburb-${id}`} name="suburb" defaultValue={p.suburb} />
        </div>
        <div className="col-span-1">
          <Label htmlFor={`p-state-${id}`}>{t('State')}</Label>
          <Select id={`p-state-${id}`} name="state" defaultValue={p.state ?? ''} className="px-1.5">
            <option value=""></option>
            {AU_STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
          <FieldError name="state" />
        </div>
        <div className="col-span-2">
          <Label htmlFor={`p-postcode-${id}`}>{t('Postcode')}</Label>
          <Input id={`p-postcode-${id}`} name="postcode" defaultValue={p.postcode} inputMode="numeric" maxLength={4} />
          <FieldError name="postcode" />
        </div>
      </div>
      <div>
        <Label htmlFor={`p-type-${id}`} optional>
          {t('Property type')}
        </Label>
        <Select id={`p-type-${id}`} name="propertyType" defaultValue={p.propertyType ?? ''}>
          <option value=""></option>
          {PROPERTY_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(type)}
            </option>
          ))}
        </Select>
        <FieldError name="propertyType" />
      </div>
      {full && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={`p-nmi-${id}`} optional>
                {t('NMI (meter number)')}
              </Label>
              <Input id={`p-nmi-${id}`} name="nmi" defaultValue={p.nmi} />
              <FieldError name="nmi" />
            </div>
            <div>
              <Label htmlFor={`p-retailer-${id}`} optional>
                {t('Electricity retailer')}
              </Label>
              <Input id={`p-retailer-${id}`} name="retailer" defaultValue={p.retailer} />
            </div>
            <div>
              <Label htmlFor={`p-phase-${id}`} optional>
                {t('Supply')}
              </Label>
              <Select id={`p-phase-${id}`} name="phase" defaultValue={p.phase ?? ''}>
                <option value=""></option>
                {PHASES.map((ph) => (
                  <option key={ph} value={ph}>
                    {t(ph)}
                  </option>
                ))}
              </Select>
              <FieldError name="phase" />
            </div>
            <div>
              <Label htmlFor={`p-storeys-${id}`} optional>
                {t('Storeys')}
              </Label>
              <Input id={`p-storeys-${id}`} name="storeys" defaultValue={p.storeys} placeholder={t('Single, double…')} />
            </div>
          </div>
          <div>
            <Label htmlFor={`p-roof-${id}`} optional>
              {t('Roof')}
            </Label>
            <Input id={`p-roof-${id}`} name="roofType" defaultValue={p.roofType} placeholder={t('Tile, tin, flat…')} />
          </div>
          <div>
            <Label htmlFor={`p-notes-${id}`} optional>
              {t('Site notes')}
            </Label>
            <Textarea id={`p-notes-${id}`} name="notes" rows={3} defaultValue={p.notes} placeholder={t('Access, pets, shading, anything the installers should know')} />
          </div>
        </>
      )}
    </>
  );
}
