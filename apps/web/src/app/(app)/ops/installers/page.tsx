import { notFound } from 'next/navigation';
import { can, listInstallers } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Table, Td } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { createInstallerAction, updateInstallerAction } from '../actions';

export const generateMetadata = pageTitle('Electricians');

export default async function InstallersPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const installers = await listInstallers(ctx.db, { all: true });

  return (
    <>
      <PageHeader
        back={{ href: '/ops', label: t('Operations') }}
        title={t('Electricians')}
        description={t('The electricians you book for installations. A job’s electrician is chosen from this list. One who is not on it yet can be added here, or straight from the job.')}
        actions={
          <Modal trigger={t('Add electrician')} title={t('Add an electrician')} variant="primary" size="md">
            <ActionForm action={createInstallerAction} className="space-y-4">
              <div>
                <Label htmlFor="new-installer-name">{t('Name')}</Label>
                <Input id="new-installer-name" name="name" required maxLength={120} placeholder={t('The person or their business')} />
                <FieldError name="name" />
              </div>
              <div>
                <Label htmlFor="new-installer-contact">{t('Phone or e-mail')}</Label>
                <Input id="new-installer-contact" name="contact" maxLength={200} />
                <FieldError name="contact" />
              </div>
              <div>
                <Label htmlFor="new-installer-licence">{t('Licence number')}</Label>
                <Input id="new-installer-licence" name="licence" maxLength={60} />
                <p className="mt-1 text-xs text-slate-500">{t('Not needed to book them. Fill it in if you keep it.')}</p>
                <FieldError name="licence" />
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
        {installers.length === 0 ? (
          <EmptyState title={t('Nobody is on the list yet')}>{t('Add the electricians you work with. They can then be chosen on a job.')}</EmptyState>
        ) : (
          <Table head={[t('Electrician'), t('Phone or e-mail'), t('Licence number'), t('Jobs'), t('Status'), '']}>
            {installers.map((i) => (
              <tr key={i.id} className={i.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">{i.name}</Td>
                <Td className="text-slate-600">{i.contact || <span className="text-slate-400">{t('Not recorded')}</span>}</Td>
                <Td className="text-slate-600">{i.licence || <span className="text-slate-400">{t('Not recorded')}</span>}</Td>
                <Td className="tabular-nums text-slate-600">{i.jobs}</Td>
                <Td>{i.isActive ? <Badge tone="green">{t('Can be chosen')}</Badge> : <Badge>{t('Switched off')}</Badge>}</Td>
                <Td className="text-right">
                  <Modal trigger={t('Edit')} title={t('Edit electrician')} size="md">
                    <ActionForm action={updateInstallerAction.bind(null, i.id)} keepValues className="space-y-4">
                      <div>
                        <Label htmlFor={`installer-name-${i.id}`}>{t('Name')}</Label>
                        <Input id={`installer-name-${i.id}`} name="name" defaultValue={i.name} required maxLength={120} />
                        <FieldError name="name" />
                      </div>
                      <div>
                        <Label htmlFor={`installer-contact-${i.id}`}>{t('Phone or e-mail')}</Label>
                        <Input id={`installer-contact-${i.id}`} name="contact" defaultValue={i.contact} maxLength={200} />
                        <FieldError name="contact" />
                      </div>
                      <div>
                        <Label htmlFor={`installer-licence-${i.id}`}>{t('Licence number')}</Label>
                        <Input id={`installer-licence-${i.id}`} name="licence" defaultValue={i.licence} maxLength={60} />
                        <FieldError name="licence" />
                      </div>
                      <Checkbox name="isActive" defaultChecked={i.isActive} label={t('Can be chosen for a job. Untick to take them out of the choices; jobs that have them keep them.')} />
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
