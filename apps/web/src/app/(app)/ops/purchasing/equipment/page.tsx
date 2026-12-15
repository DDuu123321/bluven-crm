import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, can, listEquipment } from '@bluven/core';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { requireSession } from '@/lib/session';
import { createEquipmentAction, updateEquipmentAction } from '../../actions';

export const metadata: Metadata = { title: 'Equipment' };

export default async function EquipmentPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const equipment = await listEquipment(ctx.db, { all: true });

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing', label: 'Purchasing' }}
        title="Equipment"
        description="The equipment you order and install, each by its exact make and model. What a job needs, and what goes on a purchase order, is chosen from this catalogue."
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
          <EmptyState title="The catalogue is empty">Add the panels, inverters and batteries you order. They can then be listed on a job and put on a purchase order.</EmptyState>
        ) : (
          <Table head={['Make and model', 'Kind', 'Jobs', 'Status', '']}>
            {equipment.map((e) => (
              <tr key={e.id} className={e.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">{e.name}</Td>
                <Td className="text-slate-600">{EQUIPMENT_CATEGORY_LABEL[e.category]}</Td>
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
