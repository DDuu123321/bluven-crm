import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { can, listInstallers } from '@bluven/core';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, EmptyState, Input, Label, PageHeader, Table, Td } from '@/components/ui';
import { requireSession } from '@/lib/session';
import { createInstallerAction, updateInstallerAction } from '../actions';

export const metadata: Metadata = { title: 'Electricians' };

export default async function InstallersPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const installers = await listInstallers(ctx.db, { all: true });

  return (
    <>
      <PageHeader
        back={{ href: '/ops', label: 'Operations' }}
        title="Electricians"
        description="The electricians you book for installations. A job’s electrician is chosen from this list. One who is not on it yet can be added here, or straight from the job."
        actions={
          <Modal trigger="Add electrician" title="Add an electrician" variant="primary" size="md">
            <ActionForm action={createInstallerAction} className="space-y-4">
              <div>
                <Label htmlFor="new-installer-name">Name</Label>
                <Input id="new-installer-name" name="name" required maxLength={120} placeholder="The person or their business" />
                <FieldError name="name" />
              </div>
              <div>
                <Label htmlFor="new-installer-contact">Phone or e-mail</Label>
                <Input id="new-installer-contact" name="contact" maxLength={200} />
                <FieldError name="contact" />
              </div>
              <div>
                <Label htmlFor="new-installer-licence">Licence number</Label>
                <Input id="new-installer-licence" name="licence" maxLength={60} />
                <p className="mt-1 text-xs text-slate-500">Not needed to book them. Fill it in if you keep it.</p>
                <FieldError name="licence" />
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
        {installers.length === 0 ? (
          <EmptyState title="Nobody is on the list yet">Add the electricians you work with. They can then be chosen on a job.</EmptyState>
        ) : (
          <Table head={['Electrician', 'Phone or e-mail', 'Licence number', 'Jobs', 'Status', '']}>
            {installers.map((i) => (
              <tr key={i.id} className={i.isActive ? '' : 'opacity-60'}>
                <Td className="font-medium text-slate-900">{i.name}</Td>
                <Td className="text-slate-600">{i.contact || <span className="text-slate-400">Not recorded</span>}</Td>
                <Td className="text-slate-600">{i.licence || <span className="text-slate-400">Not recorded</span>}</Td>
                <Td className="tabular-nums text-slate-600">{i.jobs}</Td>
                <Td>{i.isActive ? <Badge tone="green">Can be chosen</Badge> : <Badge>Switched off</Badge>}</Td>
                <Td className="text-right">
                  <Modal trigger="Edit" title="Edit electrician" size="md">
                    <ActionForm action={updateInstallerAction.bind(null, i.id)} keepValues className="space-y-4">
                      <div>
                        <Label htmlFor={`installer-name-${i.id}`}>Name</Label>
                        <Input id={`installer-name-${i.id}`} name="name" defaultValue={i.name} required maxLength={120} />
                        <FieldError name="name" />
                      </div>
                      <div>
                        <Label htmlFor={`installer-contact-${i.id}`}>Phone or e-mail</Label>
                        <Input id={`installer-contact-${i.id}`} name="contact" defaultValue={i.contact} maxLength={200} />
                        <FieldError name="contact" />
                      </div>
                      <div>
                        <Label htmlFor={`installer-licence-${i.id}`}>Licence number</Label>
                        <Input id={`installer-licence-${i.id}`} name="licence" defaultValue={i.licence} maxLength={60} />
                        <FieldError name="licence" />
                      </div>
                      <Checkbox name="isActive" defaultChecked={i.isActive} label="Can be chosen for a job. Untick to take them out of the choices; jobs that have them keep them." />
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
