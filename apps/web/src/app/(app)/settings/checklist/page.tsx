import { notFound } from 'next/navigation';
import { can } from '@bluven/core';
import type { DocumentType } from '@bluven/db';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Alert, Badge, Card, Checkbox, Input, Label, PageHeader, Select, Table, Td, Textarea } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { createDocumentTypeAction, updateDocumentTypeAction } from '../actions';

export const generateMetadata = pageTitle('Handoff checklist');

function TypeFields({ type }: { type?: DocumentType }) {
  const id = type?.id ?? 'new';
  return (
    <>
      <div>
        <Label htmlFor={`label-${id}`}>{t('Name')}</Label>
        <Input id={`label-${id}`} name="label" defaultValue={type?.label} required placeholder={t('For example: Roof photos')} />
        <FieldError name="label" />
      </div>
      <div>
        <Label htmlFor={`desc-${id}`} optional>
          {t('Guidance for sales')}
        </Label>
        <Textarea id={`desc-${id}`} name="description" rows={2} defaultValue={type?.description} placeholder={t('What a good file looks like')} />
      </div>
      <div>
        <Label htmlFor={`scope-${id}`}>{t('These files belong to')}</Label>
        <Select id={`scope-${id}`} name="scope" defaultValue={type?.scope ?? 'PROPERTY'} disabled={type?.isSystem}>
          <option value="PROPERTY">{t('The property (site photos: a later order at the same address can reuse them)')}</option>
          <option value="ORDER">{t('The order (bills, paperwork: each order needs its own)')}</option>
        </Select>
        {type?.isSystem && <input type="hidden" name="scope" value={type.scope} />}
        <FieldError name="scope" />
      </div>
      {!type?.isSystem && <Checkbox name="isRequiredForHandoff" defaultChecked={type?.isRequiredForHandoff ?? true} label={t('Required before an order can be pushed to operations')} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`ret-${id}`} optional>
            {t('Keep for (years)')}
          </Label>
          <Input id={`ret-${id}`} name="retentionYears" inputMode="numeric" defaultValue={type?.retentionYears ?? ''} placeholder={t('Standard')} />
          <p className="mt-1 text-xs text-slate-500">{t('Empty: the standard period set under Rules.')}</p>
          <FieldError name="retentionYears" />
        </div>
        <div>
          <Label htmlFor={`sort-${id}`}>{t('Position in the list')}</Label>
          <Input id={`sort-${id}`} name="sortOrder" inputMode="numeric" defaultValue={type?.sortOrder ?? 80} />
        </div>
      </div>
      <Checkbox name="neverAutoDelete" defaultChecked={type?.neverAutoDelete ?? false} label={t('Never delete automatically, whatever the retention period (contracts, compliance paperwork)')} />
      {type && !type.isSystem && <Checkbox name="isActive" defaultChecked={type.isActive} label={t('In use. Untick to hide this type; existing files stay where they are.')} />}
      {type?.isSystem && <input type="hidden" name="isActive" value="on" />}
    </>
  );
}

export default async function ChecklistPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'config.manage')) notFound();
  const types = await ctx.db.documentType.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { documents: true } } } });

  return (
    <>
      <PageHeader
        title={t('Handoff checklist')}
        description={t('The kinds of file an order can hold, and which of them must be present before sales can push the order to operations.')}
        actions={
          <Modal trigger={t('Add document type')} title={t('Add a document type')} variant="primary">
            <ActionForm action={createDocumentTypeAction} className="space-y-4">
              <TypeFields />
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>{t('Add')}</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
        }
      />
      <div className="mb-4">
        <Alert tone="blue">
          {t('Three items are always required and are not configured here: a complete installation address, the proposal the customer accepted, and the proof of the deposit. A signed contract is not required.')}
        </Alert>
      </div>
      <Card>
        <Table head={[t('Document type'), t('Belongs to'), t('Required for handoff'), t('Kept for'), t('Files'), '']}>
          {types.map((type) => (
            <tr key={type.id} className={type.isActive ? '' : 'opacity-60'}>
              <Td>
                <div className="font-medium text-slate-900">
                  {t(type.label)} {!type.isActive && <Badge>{t('Hidden')}</Badge>}
                </div>
                {type.description && <div className="max-w-md text-xs text-slate-500">{t(type.description)}</div>}
              </Td>
              <Td className="text-slate-600">{type.scope === 'PROPERTY' ? t('Property') : t('Order')}</Td>
              <Td>{type.isSystem ? <span className="text-xs text-slate-500">{t('built in')}</span> : type.isRequiredForHandoff ? <Badge tone="amber">{t('Required')}</Badge> : <span className="text-slate-400">{t('Optional')}</span>}</Td>
              <Td className="text-slate-600">{type.neverAutoDelete ? t('Never deleted') : type.retentionYears ? (type.retentionYears === 1 ? t('{n} year', { n: type.retentionYears }) : t('{n} years', { n: type.retentionYears })) : t('Standard period')}</Td>
              <Td className="tabular-nums text-slate-600">{type._count.documents}</Td>
              <Td className="text-right">
                <Modal trigger={t('Edit')} title={t('Edit {label}', { label: t(type.label) })} size="sm">
                  <ActionForm action={updateDocumentTypeAction.bind(null, type.id)} keepValues className="space-y-4">
                    <TypeFields type={type} />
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
