import { notFound } from 'next/navigation';
import { PASSWORD_MIN_LENGTH, ROLES, ROLE_LABEL, can, listSalespeople, unfinishedOrdersByOwner, type Role } from '@bluven/core';
import { passwordLinkMailbox } from '@bluven/integrations';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, Checkbox, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { createUserAction, deleteUserAction, resetPasswordAction, updateUserAction } from '../actions';

export const generateMetadata = pageTitle('Users');

const ROLE_HELP: Record<Role, string> = {
  SALES: 'Works their own leads and orders.',
  MANAGER: 'Sees every order, assigns leads, configures the checklist.',
  FINANCE: 'Enters what each job costs, makes and sends the invoices, and sees the payments.',
  OPS: 'Takes orders over from sales and arranges each job until it is closed.',
  SUPPORT: 'Takes care of customers after the sale: answers their requests and reads every order that has gone to operations.',
  ADMIN: 'Manages users, intake channels and system rules.',
};

function RoleBoxes({ selected }: { selected: readonly string[] }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-slate-600">{t('Roles')}</legend>
      <div className="space-y-1.5">
        {ROLES.map((role) => (
          <Checkbox
            key={role}
            name="roles"
            value={role}
            defaultChecked={selected.includes(role)}
            label={
              <>
                <span className="font-medium text-slate-900">{t(ROLE_LABEL[role])}</span> <span className="text-slate-500">{t(ROLE_HELP[role])}</span>
              </>
            }
          />
        ))}
      </div>
      <FieldError name="roles" />
    </fieldset>
  );
}

export default async function UsersPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'admin.users')) notFound();
  const [users, salespeople, unfinished, linksFrom] = await Promise.all([
    ctx.db.user.findMany({ where: { deletedAt: null }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
    listSalespeople(ctx.db),
    unfinishedOrdersByOwner(ctx.db),
    passwordLinkMailbox(ctx.db),
  ]);

  return (
    <>
      <PageHeader
        title={t('Users')}
        description={
          <>
            {t('People sign in with their email and a password. You set a temporary password; they choose their own at first sign-in.')}{' '}
            {linksFrom
              ? t('Somebody who forgot theirs asks for a link on the sign-in page. It goes to their address, from {address}.', { address: linksFrom.address })
              : t('Somebody who forgot theirs asks you to reset it. Once an administrator has connected a mailbox of their own, the sign-in page sends a link instead.')}
          </>
        }
        actions={
          <Modal trigger={t('Add user')} title={t('Add a user')} variant="primary">
            <ActionForm action={createUserAction} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="new-name">{t('Name|person')}</Label>
                  <Input id="new-name" name="name" required autoComplete="off" />
                  <FieldError name="name" />
                </div>
                <div>
                  <Label htmlFor="new-email">{t('Email')}</Label>
                  <Input id="new-email" name="email" type="email" required autoComplete="off" />
                  <FieldError name="email" />
                </div>
              </div>
              <RoleBoxes selected={['SALES']} />
              <div>
                <Label htmlFor="new-password">{t('Temporary password')}</Label>
                <Input id="new-password" name="password" type="text" required minLength={PASSWORD_MIN_LENGTH} autoComplete="off" className="font-mono" />
                <p className="mt-1 text-xs text-slate-500">{t('At least {PASSWORD_MIN_LENGTH} characters. Pass it on in person or by phone; they must change it at first sign-in.', { PASSWORD_MIN_LENGTH })}</p>
                <FieldError name="password" />
              </div>
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>{t('Add user')}</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
        }
      />
      <Card>
        <Table head={[t('Name|person'), t('Email'), t('Roles'), t('Last sign-in'), t('Status'), '']}>
          {users.map((u) => (
            <tr key={u.id} className={u.isActive ? '' : 'opacity-60'}>
              <Td className="font-medium text-slate-900">{u.name}</Td>
              <Td className="text-slate-600">{u.email}</Td>
              <Td>
                <span className="flex flex-wrap gap-1">
                  {u.roles.map((r) => (
                    <Badge key={r} tone={r === 'ADMIN' ? 'violet' : 'slate'}>
                      {t(ROLE_LABEL[r])}
                    </Badge>
                  ))}
                </span>
              </Td>
              <Td className="text-slate-600">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : <span className="text-slate-400">{t('never')}</span>}</Td>
              <Td>
                {!u.isActive ? <Badge tone="red">{t('Deactivated')}</Badge> : u.mustChangePassword ? <Badge tone="amber">{t('Temporary password')}</Badge> : <Badge tone="green">{t('Active')}</Badge>}
              </Td>
              <Td className="text-right">
                <span className="flex justify-end gap-1.5">
                  <Modal trigger={t('Edit')} title={t('Edit {name}', { name: u.name })} size="sm">
                    <ActionForm action={updateUserAction.bind(null, u.id)} keepValues className="space-y-4">
                      <div>
                        <Label htmlFor={`name-${u.id}`}>{t('Name|person')}</Label>
                        <Input id={`name-${u.id}`} name="name" defaultValue={u.name} required />
                        <FieldError name="name" />
                      </div>
                      <RoleBoxes selected={u.roles} />
                      <Checkbox name="isActive" defaultChecked={u.isActive} label={t('Can sign in. Untick to deactivate: their sessions end at once. Transfer their orders from the Team page.')} />
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>{t('Save')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                  <Modal trigger={t('Reset password')} title={t('Reset the password of {name}', { name: u.name })} size="sm" description={t('They are signed out everywhere and must choose a new password at next sign-in.')}>
                    <ActionForm action={resetPasswordAction.bind(null, u.id)} className="space-y-4">
                      <div>
                        <Label htmlFor={`pw-${u.id}`}>{t('New temporary password')}</Label>
                        <Input id={`pw-${u.id}`} name="password" type="text" required minLength={PASSWORD_MIN_LENGTH} autoComplete="off" className="font-mono" />
                        <FieldError name="password" />
                      </div>
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>{t('Reset password')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                  {u.id !== user.id && (
                    <Modal
                      trigger={t('Delete')}
                      title={t('Delete {name}?', { name: u.name })}
                      variant="danger"
                      size="sm"
                      description={t('They are signed out at once, cannot sign in again and disappear from every list. A mailbox they connected is disconnected. What they did stays on the orders under their name. This cannot be undone.')}
                    >
                      <ActionForm action={deleteUserAction.bind(null, u.id)} className="space-y-4">
                        <p className="text-sm text-slate-600">
                          {t('{email} can be used for a new user afterwards. For somebody who is only away for a while, choose Edit and untick “Can sign in” instead.', { email: u.email })}
                        </p>
                        {unfinished.has(u.id) && (
                          <div>
                            <Label htmlFor={`to-${u.id}`}>
                              {unfinished.get(u.id) === 1 ? t('Who takes over their {unfinished} unfinished order?', { unfinished: unfinished.get(u.id) }) : t('Who takes over their {unfinished} unfinished orders?', { unfinished: unfinished.get(u.id) })}
                            </Label>
                            <Select id={`to-${u.id}`} name="ordersTo" required defaultValue="">
                              <option value="" disabled>
                                {t('Choose a salesperson')}
                              </option>
                              {salespeople
                                .filter((s) => s.id !== u.id)
                                .map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                  </option>
                                ))}
                            </Select>
                            <FieldError name="ordersTo" />
                          </div>
                        )}
                        <FormMessage />
                        <div className="flex justify-end gap-2">
                          <CancelButton />
                          <SubmitButton variant="danger">{t('Delete user')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </Modal>
                  )}
                </span>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
