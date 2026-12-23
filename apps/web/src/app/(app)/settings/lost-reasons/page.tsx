import { notFound } from 'next/navigation';
import { can } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, Input, Label, PageHeader, Table, Td } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { createLostReasonAction, updateLostReasonAction } from '../actions';

export const generateMetadata = pageTitle('Lost reasons');

export default async function LostReasonsPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'config.manage')) notFound();
  const reasons = await ctx.db.lostReason.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { orders: true } } } });

  return (
    <>
      <PageHeader
        title={t('Lost reasons')}
        description={t('The reasons sales can choose from when marking an order as lost. They drive the “why orders were lost” figures on the dashboard.')}
        actions={
          <Modal trigger={t('Add reason')} title={t('Add a lost reason')} variant="primary" size="md">
            <ActionForm action={createLostReasonAction} className="space-y-4">
              <div>
                <Label htmlFor="new-reason">{t('Reason')}</Label>
                <Input id="new-reason" name="label" required maxLength={100} />
                <FieldError name="label" />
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
        <Table head={[t('Reason'), t('Orders lost for this reason'), t('Status'), '']}>
          {reasons.map((r) => (
            <tr key={r.id} className={r.isActive ? '' : 'opacity-60'}>
              <Td className="font-medium text-slate-900">{t(r.label)}</Td>
              <Td className="tabular-nums text-slate-600">{r._count.orders}</Td>
              <Td>{r.isActive ? <Badge tone="green">{t('In use')}</Badge> : <Badge>{t('Hidden')}</Badge>}</Td>
              <Td className="text-right">
                <Modal trigger={t('Edit')} title={t('Edit lost reason')} size="sm">
                  <ActionForm action={updateLostReasonAction.bind(null, r.id)} keepValues className="space-y-4">
                    <div>
                      <Label htmlFor={`reason-${r.id}`}>{t('Reason')}</Label>
                      <Input id={`reason-${r.id}`} name="label" defaultValue={r.label} required maxLength={100} />
                      <FieldError name="label" />
                    </div>
                    <div className="max-w-40">
                      <Label htmlFor={`sort-${r.id}`}>{t('Position in the list')}</Label>
                      <Input id={`sort-${r.id}`} name="sortOrder" inputMode="numeric" defaultValue={r.sortOrder} />
                    </div>
                    <Checkbox name="isActive" defaultChecked={r.isActive} label={t('In use. Untick to hide it from the list; orders already lost for this reason keep it.')} />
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
      </Card>
    </>
  );
}
