import { notFound } from 'next/navigation';
import { TEMPLATE_FIELDS, can } from '@bluven/core';
import { listEmailTemplates } from '@bluven/integrations';
import { t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, CardBody, CardHeader, Checkbox, EmptyState, Input, Label, PageHeader, Table, Td, Textarea } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { deleteTemplateAction, saveTemplateAction } from '../actions';

export const generateMetadata = pageTitle('Email templates');

interface TemplateValues {
  id: string;
  name: string;
  subject: string;
  body: string;
  isActive: boolean;
  sortOrder: number;
}

function Fields({ template }: { template: TemplateValues | null }) {
  const id = template?.id ?? 'new';
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <div>
          <Label htmlFor={`tpl-name-${id}`}>{t('Name')}</Label>
          <Input id={`tpl-name-${id}`} name="name" defaultValue={template?.name} maxLength={80} placeholder={t('What salespeople see in the list')} />
          <FieldError name="name" />
        </div>
        <div>
          <Label htmlFor={`tpl-sort-${id}`}>{t('Position')}</Label>
          <Input id={`tpl-sort-${id}`} name="sortOrder" inputMode="numeric" defaultValue={template?.sortOrder ?? 50} />
          <FieldError name="sortOrder" />
        </div>
      </div>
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
      <Checkbox name="isActive" defaultChecked={template?.isActive ?? true} label={t('In use. Untick to hide it from the list without removing it.')} />
    </>
  );
}

export default async function EmailTemplatesPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'config.manage')) notFound();
  const templates = await listEmailTemplates(ctx);

  return (
    <>
      <PageHeader
        title={t('Email templates')}
        description={t('Ready-made texts for e-mails to customers. Whoever writes to a customer from an order picks one, gets it with the customer’s name and address filled in, and changes it as needed before sending.')}
        actions={
          <Modal trigger={t('Add a template')} title={t('Add a template')} variant="primary">
            <ActionForm action={saveTemplateAction.bind(null, 'new')} className="space-y-4">
              <Fields template={null} />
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
        <CardHeader title={templates.length === 1 ? t('{n} template', { n: templates.length }) : t('{n} templates', { n: templates.length })} />
        {templates.length === 0 ? (
          <EmptyState title={t('No templates yet')}>{t('Add the texts your team writes again and again: the first reply to an enquiry, the request for a bill and photos, the follow-up on a quote.')}</EmptyState>
        ) : (
          <Table head={[t('Name'), t('Subject'), t('Begins'), '', '']}>
            {templates.map((template) => (
              <tr key={template.id}>
                <Td className="font-medium whitespace-nowrap text-slate-900">{t(template.name)}</Td>
                <Td className="text-slate-600">{template.subject}</Td>
                <Td className="max-w-md text-slate-500">
                  <span className="line-clamp-2">{template.body.slice(0, 200)}</span>
                </Td>
                <Td>{template.isActive ? <Badge tone="green">{t('In use')}</Badge> : <Badge>{t('Hidden')}</Badge>}</Td>
                <Td className="text-right whitespace-nowrap">
                  <span className="inline-flex items-start gap-3">
                    <Modal trigger={t('Edit')} title={t('Edit “{name}”', { name: t(template.name) })} variant="link">
                      <ActionForm action={saveTemplateAction.bind(null, template.id)} keepValues className="space-y-4">
                        <Fields template={template} />
                        <FormMessage />
                        <div className="flex justify-end gap-2">
                          <CancelButton />
                          <SubmitButton>{t('Save')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </Modal>
                    <ActionButton action={deleteTemplateAction.bind(null, template.id)} variant="link-danger" confirm={t('Remove the template “{name}”? E-mails that were already sent with it are not affected.', { name: template.name })}>
                      {t('Remove')}
                    </ActionButton>
                  </span>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <CardBody className="px-0 text-xs text-slate-500">{t('A template is a starting point. Nothing is sent until the salesperson has read the e-mail and pressed Send.')}</CardBody>
    </>
  );
}
