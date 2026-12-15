import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { can, listSuppliers } from '@bluven/core';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Table, Td } from '@/components/ui';
import { requireSession } from '@/lib/session';
import { createSupplierAction, updateSupplierAction } from '../../actions';

export const metadata: Metadata = { title: 'Suppliers' };

const TERMS_HINT = 'Counted from the day of the order. It gives each purchase order the day its payment falls due. 0: paid with the order.';

export default async function SuppliersPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const suppliers = await listSuppliers(ctx.db, { all: true });

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing', label: 'Purchasing' }}
        title="Suppliers"
        description="The suppliers you order equipment from, each with the days it gives you to pay. A purchase order’s supplier is chosen from this list."
        actions={
          <Modal trigger="Add supplier" title="Add a supplier" variant="primary" size="md">
            <ActionForm action={createSupplierAction} className="space-y-4">
              <div>
                <Label htmlFor="new-supplier-name">Name</Label>
                <Input id="new-supplier-name" name="name" required maxLength={100} />
                <FieldError name="name" />
              </div>
              <div>
                <Label htmlFor="new-supplier-terms">Days to pay</Label>
                <Input id="new-supplier-terms" name="termsDays" required inputMode="numeric" className="max-w-32" />
                <p className="mt-1 text-xs text-slate-500">{TERMS_HINT}</p>
                <FieldError name="termsDays" />
              </div>
              <div>
                <Label htmlFor="new-supplier-contact" optional>
                  Phone or e-mail
                </Label>
                <Input id="new-supplier-contact" name="contact" maxLength={200} />
                <FieldError name="contact" />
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
        {suppliers.length === 0 ? (
          <EmptyState title="No supplier is on the list yet">Add the suppliers you order from. They can then be chosen on a purchase order.</EmptyState>
        ) : (
          <Table head={['Supplier', 'Days to pay', 'Phone or e-mail', 'Purchase orders', 'Status', '']}>
            {suppliers.map((s) => (
              <tr key={s.id} className={s.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">{s.name}</Td>
                <Td className="tabular-nums text-slate-700">{s.termsDays === 0 ? 'With the order' : `${s.termsDays} days`}</Td>
                <Td className="text-slate-600">{s.contact || <span className="text-slate-400">Not recorded</span>}</Td>
                <Td className="tabular-nums text-slate-600">{s.purchaseOrders}</Td>
                <Td>{s.isActive ? <Badge tone="green">Can be chosen</Badge> : <Badge>Switched off</Badge>}</Td>
                <Td className="text-right">
                  <Modal trigger="Edit" title="Edit supplier" size="md">
                    <ActionForm action={updateSupplierAction.bind(null, s.id)} keepValues className="space-y-4">
                      <div>
                        <Label htmlFor={`supplier-name-${s.id}`}>Name</Label>
                        <Input id={`supplier-name-${s.id}`} name="name" defaultValue={s.name} required maxLength={100} />
                        <FieldError name="name" />
                      </div>
                      <div>
                        <Label htmlFor={`supplier-terms-${s.id}`}>Days to pay</Label>
                        <Input id={`supplier-terms-${s.id}`} name="termsDays" defaultValue={s.termsDays} required inputMode="numeric" className="max-w-32" />
                        <p className="mt-1 text-xs text-slate-500">{TERMS_HINT} A change applies to the orders entered from now on.</p>
                        <FieldError name="termsDays" />
                      </div>
                      <div>
                        <Label htmlFor={`supplier-contact-${s.id}`} optional>
                          Phone or e-mail
                        </Label>
                        <Input id={`supplier-contact-${s.id}`} name="contact" defaultValue={s.contact} maxLength={200} />
                        <FieldError name="contact" />
                      </div>
                      <Checkbox name="isActive" defaultChecked={s.isActive} label="Can be chosen for a purchase order. Untick to take it out of the choices; orders that have it keep it." />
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
