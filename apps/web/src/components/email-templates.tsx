// The ready-made texts for e-mails to customers, as a list to keep: everybody's in the settings,
// and a person's own under their account.
import { TEMPLATE_FIELDS } from '@bluven/core/domain';
import { t } from '#i18n';
import type { ActionFn, ActionResult } from '@/lib/action-types';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from './client';
import { Badge, Card, CardHeader, Checkbox, EmptyState, Input, Label, Table, Td, Textarea } from './ui';

export interface TemplateValues {
  id: string;
  name: string;
  subject: string;
  body: string;
  isActive: boolean;
  sortOrder: number;
}

/** `own`: a person's own, which needs no place in a list and no switch. */
function Fields({ template, own }: { template: TemplateValues | null; own: boolean }) {
  const id = template?.id ?? 'new';
  const name = (
    <div>
      <Label htmlFor={`tpl-name-${id}`}>{t('Name')}</Label>
      <Input id={`tpl-name-${id}`} name="name" defaultValue={template?.name} maxLength={80} placeholder={own ? t('What you see in the list') : t('What salespeople see in the list')} />
      <FieldError name="name" />
    </div>
  );
  return (
    <>
      {own ? (
        name
      ) : (
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          {name}
          <div>
            <Label htmlFor={`tpl-sort-${id}`}>{t('Position')}</Label>
            <Input id={`tpl-sort-${id}`} name="sortOrder" inputMode="numeric" defaultValue={template?.sortOrder ?? 50} />
            <FieldError name="sortOrder" />
          </div>
        </div>
      )}
      <div>
        <Label htmlFor={`tpl-subject-${id}`} optional>
          {t('Subject')}
        </Label>
        <Input id={`tpl-subject-${id}`} name="subject" defaultValue={template?.subject} maxLength={300} />
        <p className="mt-1 text-xs text-slate-500">{t('Used for a new e-mail. A reply keeps the subject of the conversation.')}</p>
        <FieldError name="subject" />
      </div>
      <div>
        <Label htmlFor={`tpl-body-${id}`}>{t('Text')}</Label>
        <Textarea id={`tpl-body-${id}`} name="body" rows={12} defaultValue={template?.body} />
        <FieldError name="body" />
      </div>
      <div className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <p className="font-medium">{t('Fields that are filled in when the text is used:')}</p>
        <ul className="mt-1 grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
          {Object.entries(TEMPLATE_FIELDS).map(([field, meaning]) => (
            <li key={field}>
              <code className="font-mono text-slate-900">{`{{${field}}}`}</code> {t(meaning)}
            </li>
          ))}
        </ul>
      </div>
      {!own && <Checkbox name="isActive" defaultChecked={template?.isActive ?? true} label={t('In use. Untick to hide it from the list without removing it.')} />}
    </>
  );
}

export function AddTemplate({ save, own = false }: { save: ActionFn; own?: boolean }) {
  return (
    <Modal trigger={t('Add a template')} title={t('Add a template')} variant="primary">
      <ActionForm action={save} className="space-y-4">
        <Fields template={null} own={own} />
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Add')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

export function TemplateList({ templates, save, remove, empty, own = false }: { templates: TemplateValues[]; save: (id: string) => ActionFn; remove: (id: string) => () => Promise<ActionResult>; empty: string; own?: boolean }) {
  // The ones the CRM came with are in English and have a Chinese name; what a person wrote stays as they wrote it.
  const nameOf = (template: TemplateValues) => (own ? template.name : t(template.name));
  return (
    <Card>
      {templates.length > 0 && <CardHeader title={templates.length === 1 ? t('{n} template', { n: templates.length }) : t('{n} templates', { n: templates.length })} />}
      {templates.length === 0 ? (
        <EmptyState title={t('No templates yet')}>{empty}</EmptyState>
      ) : (
        <Table head={[t('Name'), t('Subject'), t('Begins'), ...(own ? [] : ['']), '']}>
          {templates.map((template) => (
            <tr key={template.id}>
              <Td className="font-medium whitespace-nowrap text-slate-900">{nameOf(template)}</Td>
              <Td className="text-slate-600">{template.subject}</Td>
              <Td className="max-w-md text-slate-500">
                <span className="line-clamp-2">{template.body.slice(0, 200)}</span>
              </Td>
              {!own && <Td>{template.isActive ? <Badge tone="green">{t('In use')}</Badge> : <Badge>{t('Hidden')}</Badge>}</Td>}
              <Td className="text-right whitespace-nowrap">
                <span className="inline-flex items-start gap-3">
                  <Modal trigger={t('Edit')} title={t('Edit “{name}”', { name: nameOf(template) })} variant="link">
                    <ActionForm action={save(template.id)} keepValues className="space-y-4">
                      <Fields template={template} own={own} />
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>{t('Save')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                  <ActionButton action={remove(template.id)} variant="link-danger" confirm={t('Remove the template “{name}”? E-mails that were already sent with it are not affected.', { name: nameOf(template) })}>
                    {t('Remove')}
                  </ActionButton>
                </span>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
