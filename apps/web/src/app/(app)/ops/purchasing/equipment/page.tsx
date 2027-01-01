import { notFound } from 'next/navigation';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, can, formatCents, formatKwh, listEquipment, unitsToKiloInput, type EquipmentRow } from '@bluven/core';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { pylonApi } from '@/lib/pylon';
import { pageTitle, requireSession } from '@/lib/session';
import { createEquipmentAction, takeInEquipmentAction, updateEquipmentAction } from '../../actions';
import { NewEntryFields, PriceAndWeight } from '../../catalogue';
import { EntrySizes } from '../../entry-sizes';

export const generateMetadata = pageTitle('Equipment');

export default async function EquipmentPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const equipment = await listEquipment(ctx.db, { all: true });
  const pylon = pylonApi() !== null;

  return (
    <>
      <PageHeader
        title={t('Equipment')}
        description={
          pylon
            ? t('The goods you order and install. What is in the designs in Pylon comes in by itself; add anything else here. Enter the price without GST, which goes into what a job costs, and the weight, which shares out the freight of a purchase order.')
            : t('The goods you order and install. Enter the price without GST, which goes into what a job costs, and the weight, which shares out the freight of a purchase order.')
        }
        actions={
          <>
            {pylon && (
              <ActionButton action={takeInEquipmentAction} saysOnPage>
                {t('Read from Pylon now')}
              </ActionButton>
            )}
            <Modal trigger={t('Add equipment')} title={t('Add equipment')} variant="primary" size="md">
              <ActionForm action={createEquipmentAction} className="space-y-4">
                <NewEntryFields id="new-equipment" />
                <FormMessage />
                <div className="flex justify-end gap-2">
                  <CancelButton />
                  <SubmitButton>{t('Add')}</SubmitButton>
                </div>
              </ActionForm>
            </Modal>
          </>
        }
      />
      <Card>
        {equipment.length === 0 ? (
          <EmptyState title={t('The catalogue is empty')}>{t('Add the panels, inverters, batteries and other goods you order. They can then be listed on a job and put on a purchase order.')}</EmptyState>
        ) : (
          <Table head={[t('Make and model'), t('Kind'), t('Size|equipment'), t('Price, without GST'), t('Weight'), t('Jobs'), t('Status'), '']}>
            {equipment.map((e) => (
              <tr key={e.id} className={e.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">
                  {e.name}
                  {e.fromPylon && (
                    <span className="block text-xs font-normal text-slate-500">
                      {[e.brand, e.model].filter(Boolean).join(' · ')}
                      <span className="text-violet-700">
                        {e.brand || e.model ? ' · ' : ''}
                        {t('from Pylon')}
                      </span>
                    </span>
                  )}
                </Td>
                <Td className="text-slate-600">{t(EQUIPMENT_CATEGORY_LABEL[e.category])}</Td>
                <Td className="tabular-nums text-slate-700">
                  <Size entry={e} />
                </Td>
                <Td className="tabular-nums text-slate-700">{e.priceCents === null ? <span className="text-amber-700">{t('Not entered')}</span> : formatCents(e.priceCents)}</Td>
                <Td className="tabular-nums text-slate-700">{e.weightGrams === null ? <span className="text-amber-700">{t('Not entered')}</span> : `${unitsToKiloInput(e.weightGrams)} kg`}</Td>
                <Td className="tabular-nums text-slate-600">{e.jobs}</Td>
                <Td>{e.isActive ? <Badge tone="green">{t('Can be chosen')}</Badge> : <Badge>{t('Switched off')}</Badge>}</Td>
                <Td className="text-right">
                  <Modal trigger={t('Edit')} title={t('Edit equipment')} size="sm">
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
                      <EntrySizes id={`equipment-${e.id}`} category={e.category} name={e.name} watts={e.watts} usableWh={e.usableWh} nominalWh={e.nominalWh} />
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

/** A panel's rated power or a battery's usable size. Other equipment has none. */
function Size({ entry }: { entry: EquipmentRow }) {
  if (entry.category !== 'PANEL' && entry.category !== 'BATTERY') return <span className="text-slate-300">—</span>;
  const size = entry.category === 'PANEL' ? entry.watts : entry.usableWh;
  if (size === null) return <span className="text-amber-700">{t('Not entered')}</span>;
  return entry.category === 'PANEL' ? `${size} W` : formatKwh(size);
}
