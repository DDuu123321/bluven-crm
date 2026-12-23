import { notFound } from 'next/navigation';
import { can, listSuppliers } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Table, Td } from '@/components/ui';
import { sentences } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { createSupplierAction, updateSupplierAction } from '../../actions';

export const generateMetadata = pageTitle('Suppliers');

const TERMS_HINT = 'Counted from the day of the order. It gives each purchase order the day its payment falls due. 0: paid with the order.';

export default async function SuppliersPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const suppliers = await listSuppliers(ctx.db, { all: true });

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing', label: t('Purchasing') }}
        title={t('Suppliers')}
        description={t('The suppliers you order equipment from, each with the days it gives you to pay. A purchase order’s supplier is chosen from this list.')}
        actions={
          <Modal trigger={t('Add supplier')} title={t('Add a supplier')} variant="primary" size="md">
            <ActionForm action={createSupplierAction} className="space-y-4">
              <div>
                <Label htmlFor="new-supplier-name">{t('Name')}</Label>
                <Input id="new-supplier-name" name="name" required maxLength={100} />
                <FieldError name="name" />
              </div>
              <div>
                <Label htmlFor="new-supplier-terms">{t('Days to pay')}</Label>
                <Input id="new-supplier-terms" name="termsDays" required inputMode="numeric" className="max-w-32" />
                <p className="mt-1 text-xs text-slate-500">{t(TERMS_HINT)}</p>
                <FieldError name="termsDays" />
              </div>
              <div>
                <Label htmlFor="new-supplier-contact" optional>
                  {t('Phone or e-mail')}
                </Label>
                <Input id="new-supplier-contact" name="contact" maxLength={200} />
                <FieldError name="contact" />
              </div>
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
        {suppliers.length === 0 ? (
          <EmptyState title={t('No supplier is on the list yet')}>{t('Add the suppliers you order from. They can then be chosen on a purchase order.')}</EmptyState>
        ) : (
          <Table head={[t('Supplier'), t('Days to pay'), t('Phone or e-mail'), t('Purchase orders'), t('Status'), '']}>
            {suppliers.map((s) => (
              <tr key={s.id} className={s.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">{s.name}</Td>
                <Td className="tabular-nums text-slate-700">{s.termsDays === 0 ? t('With the order') : t('{n} days', { n: s.termsDays })}</Td>
                <Td className="text-slate-600">{s.contact || <span className="text-slate-400">{t('Not recorded')}</span>}</Td>
                <Td className="tabular-nums text-slate-600">{s.purchaseOrders}</Td>
                <Td>{s.isActive ? <Badge tone="green">{t('Can be chosen')}</Badge> : <Badge>{t('Switched off')}</Badge>}</Td>
                <Td className="text-right">
                  <Modal trigger={t('Edit')} title={t('Edit supplier')} size="md">
                    <ActionForm action={updateSupplierAction.bind(null, s.id)} keepValues className="space-y-4">
                      <div>
                        <Label htmlFor={`supplier-name-${s.id}`}>{t('Name')}</Label>
                        <Input id={`supplier-name-${s.id}`} name="name" defaultValue={s.name} required maxLength={100} />
                        <FieldError name="name" />
                      </div>
                      <div>
                        <Label htmlFor={`supplier-terms-${s.id}`}>{t('Days to pay')}</Label>
                        <Input id={`supplier-terms-${s.id}`} name="termsDays" defaultValue={s.termsDays} required inputMode="numeric" className="max-w-32" />
                        <p className="mt-1 text-xs text-slate-500">{sentences(t(TERMS_HINT), t('A change applies to the orders entered from now on.'))}</p>
                        <FieldError name="termsDays" />
                      </div>
                      <div>
                        <Label htmlFor={`supplier-contact-${s.id}`} optional>
                          {t('Phone or e-mail')}
                        </Label>
                        <Input id={`supplier-contact-${s.id}`} name="contact" defaultValue={s.contact} maxLength={200} />
                        <FieldError name="contact" />
                      </div>
                      <Checkbox name="isActive" defaultChecked={s.isActive} label={t('Can be chosen for a purchase order. Untick to take it out of the choices; orders that have it keep it.')} />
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
