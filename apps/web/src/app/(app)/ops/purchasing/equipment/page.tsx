import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, can, formatCents, listEquipment, unitsToKiloInput } from '@bluven/core';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { requireSession } from '@/lib/session';
import { createEquipmentAction, updateEquipmentAction } from '../../actions';

export const metadata: Metadata = { title: 'Equipment' };

/** What one costs us and what one weighs. Either may be left empty until it is known. */
function PriceAndWeight({ id, priceCents, weightGrams }: { id: string; priceCents: number | null; weightGrams: number | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor={`${id}-price`} optional>
          Price of one, without GST ($)
        </Label>
        <Input id={`${id}-price`} name="price" inputMode="decimal" defaultValue={priceCents === null ? '' : (priceCents / 100).toFixed(2)} />
        <p className="mt-1 text-xs text-slate-500">What the supplier charges us. A job’s price is fixed when its final payment comes in.</p>
        <FieldError name="price" />
      </div>
      <div>
        <Label htmlFor={`${id}-weight`} optional>
          Weight of one (kg)
        </Label>
        <Input id={`${id}-weight`} name="weight" inputMode="decimal" defaultValue={unitsToKiloInput(weightGrams)} />
        <p className="mt-1 text-xs text-slate-500">As on the data sheet. The freight of an order is shared out by weight.</p>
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
        back={{ href: '/ops/purchasing', label: 'Purchasing' }}
        title="Equipment"
        description="The goods you order and install, each by its exact make and model, with what one costs without GST and what it weighs. What a job needs, and what goes on a purchase order, is chosen from this catalogue. The price goes into what a job costs; the weight shares out the freight of a purchase order."
        actions={
          <Modal trigger="Add equipment" title="Add equipment" variant="primary" size="md">
            <ActionForm action={createEquipmentAction} className="space-y-4">
              <div>
                <Label htmlFor="new-equipment-category">Kind</Label>
                <Select id="new-equipment-category" name="category" defaultValue="PANEL">
                  {EQUIPMENT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {EQUIPMENT_CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </Select>
                <FieldError name="category" />
              </div>
              <div>
                <Label htmlFor="new-equipment-name">Make and model</Label>
                <Input id="new-equipment-name" name="name" required maxLength={120} placeholder="As it is written on the supplier’s quote" />
                <p className="mt-1 text-xs text-slate-500">One entry for each model: two sizes of the same battery are two entries.</p>
                <FieldError name="name" />
              </div>
              <PriceAndWeight id="new-equipment" priceCents={null} weightGrams={null} />
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>Add</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
        }
      />
      <Card>
        {equipment.length === 0 ? (
          <EmptyState title="The catalogue is empty">Add the panels, inverters, batteries and other goods you order. They can then be listed on a job and put on a purchase order.</EmptyState>
        ) : (
          <Table head={['Make and model', 'Kind', 'Price, without GST', 'Weight', 'Jobs', 'Status', '']}>
            {equipment.map((e) => (
              <tr key={e.id} className={e.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">{e.name}</Td>
                <Td className="text-slate-600">{EQUIPMENT_CATEGORY_LABEL[e.category]}</Td>
                <Td className="tabular-nums text-slate-700">{e.priceCents === null ? <span className="text-amber-700">Not entered</span> : formatCents(e.priceCents)}</Td>
                <Td className="tabular-nums text-slate-700">{e.weightGrams === null ? <span className="text-amber-700">Not entered</span> : `${unitsToKiloInput(e.weightGrams)} kg`}</Td>
                <Td className="tabular-nums text-slate-600">{e.jobs}</Td>
                <Td>{e.isActive ? <Badge tone="green">Can be chosen</Badge> : <Badge>Switched off</Badge>}</Td>
                <Td className="text-right">
                  <Modal trigger="Edit" title="Edit equipment" size="md">
                    <ActionForm action={updateEquipmentAction.bind(null, e.id)} keepValues className="space-y-4">
                      <div>
                        <Label htmlFor={`equipment-category-${e.id}`}>Kind</Label>
                        <Select id={`equipment-category-${e.id}`} name="category" defaultValue={e.category}>
                          {EQUIPMENT_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {EQUIPMENT_CATEGORY_LABEL[c]}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="category" />
                      </div>
                      <div>
                        <Label htmlFor={`equipment-name-${e.id}`}>Make and model</Label>
                        <Input id={`equipment-name-${e.id}`} name="name" defaultValue={e.name} required maxLength={120} />
                        <FieldError name="name" />
                      </div>
                      <PriceAndWeight id={`equipment-${e.id}`} priceCents={e.priceCents} weightGrams={e.weightGrams} />
                      <Checkbox name="isActive" defaultChecked={e.isActive} label="Can be chosen for a job or a purchase order. Untick to take it out of the choices; jobs and orders that have it keep it." />
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>Save</SubmitButton>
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
