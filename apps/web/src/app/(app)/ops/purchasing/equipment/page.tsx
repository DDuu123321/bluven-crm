import { notFound } from 'next/navigation';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, can, formatCents, listEquipment, unitsToKiloInput } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { createEquipmentAction, updateEquipmentAction } from '../../actions';

export const generateMetadata = pageTitle('Equipment');

/** What one costs us and what one weighs. Either may be left empty until it is known. */
function PriceAndWeight({ id, priceCents, weightGrams }: { id: string; priceCents: number | null; weightGrams: number | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor={`${id}-price`} optional>
          {t('Price of one, without GST ($)')}
        </Label>
        <Input id={`${id}-price`} name="price" inputMode="decimal" defaultValue={priceCents === null ? '' : (priceCents / 100).toFixed(2)} />
        <p className="mt-1 text-xs text-slate-500">{t('What the supplier charges us. A job’s price is fixed when its final payment comes in.')}</p>
        <FieldError name="price" />
      </div>
      <div>
        <Label htmlFor={`${id}-weight`} optional>
          {t('Weight of one (kg)')}
        </Label>
        <Input id={`${id}-weight`} name="weight" inputMode="decimal" defaultValue={unitsToKiloInput(weightGrams)} />
        <p className="mt-1 text-xs text-slate-500">{t('As on the data sheet. The freight of an order is shared out by weight.')}</p>
        <FieldError name="weight" />
      </div>
    </div>
  );
}

export default async function EquipmentPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const equipment = await listEquipment(ctx.db, { all: true });

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing', label: t('Purchasing') }}
        title={t('Equipment')}
        description={t('The goods you order and install, each by its exact make and model, with what one costs without GST and what it weighs. What a job needs, and what goes on a purchase order, is chosen from this catalogue. The price goes into what a job costs; the weight shares out the freight of a purchase order.')}
        actions={
          <Modal trigger={t('Add equipment')} title={t('Add equipment')} variant="primary" size="md">
            <ActionForm action={createEquipmentAction} className="space-y-4">
              <div>
                <Label htmlFor="new-equipment-category">{t('Kind')}</Label>
                <Select id="new-equipment-category" name="category" defaultValue="PANEL">
                  {EQUIPMENT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(EQUIPMENT_CATEGORY_LABEL[c])}
                    </option>
                  ))}
                </Select>
                <FieldError name="category" />
              </div>
              <div>
                <Label htmlFor="new-equipment-name">{t('Make and model')}</Label>
                <Input id="new-equipment-name" name="name" required maxLength={120} placeholder={t('As it is written on the supplier’s quote')} />
                <p className="mt-1 text-xs text-slate-500">{t('One entry for each model: two sizes of the same battery are two entries.')}</p>
                <FieldError name="name" />
              </div>
              <PriceAndWeight id="new-equipment" priceCents={null} weightGrams={null} />
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>{t('Add')}</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
        }
      />
      <Card>
        {equipment.length === 0 ? (
          <EmptyState title={t('The catalogue is empty')}>{t('Add the panels, inverters, batteries and other goods you order. They can then be listed on a job and put on a purchase order.')}</EmptyState>
        ) : (
          <Table head={[t('Make and model'), t('Kind'), t('Price, without GST'), t('Weight'), t('Jobs'), t('Status'), '']}>
            {equipment.map((e) => (
              <tr key={e.id} className={e.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">{e.name}</Td>
                <Td className="text-slate-600">{t(EQUIPMENT_CATEGORY_LABEL[e.category])}</Td>
                <Td className="tabular-nums text-slate-700">{e.priceCents === null ? <span className="text-amber-700">{t('Not entered')}</span> : formatCents(e.priceCents)}</Td>
                <Td className="tabular-nums text-slate-700">{e.weightGrams === null ? <span className="text-amber-700">{t('Not entered')}</span> : `${unitsToKiloInput(e.weightGrams)} kg`}</Td>
                <Td className="tabular-nums text-slate-600">{e.jobs}</Td>
                <Td>{e.isActive ? <Badge tone="green">{t('Can be chosen')}</Badge> : <Badge>{t('Switched off')}</Badge>}</Td>
                <Td className="text-right">
                  <Modal trigger={t('Edit')} title={t('Edit equipment')} size="md">
                    <ActionForm action={updateEquipmentAction.bind(null, e.id)} keepValues className="space-y-4">
                      <div>
                        <Label htmlFor={`equipment-category-${e.id}`}>{t('Kind')}</Label>
                        <Select id={`equipment-category-${e.id}`} name="category" defaultValue={e.category}>
                          {EQUIPMENT_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {t(EQUIPMENT_CATEGORY_LABEL[c])}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="category" />
                      </div>
                      <div>
                        <Label htmlFor={`equipment-name-${e.id}`}>{t('Make and model')}</Label>
                        <Input id={`equipment-name-${e.id}`} name="name" defaultValue={e.name} required maxLength={120} />
                        <FieldError name="name" />
                      </div>
                      <PriceAndWeight id={`equipment-${e.id}`} priceCents={e.priceCents} weightGrams={e.weightGrams} />
                      <Checkbox name="isActive" defaultChecked={e.isActive} label={t('Can be chosen for a job or a purchase order. Untick to take it out of the choices; jobs and orders that have it keep it.')} />
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>{t('Save')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
