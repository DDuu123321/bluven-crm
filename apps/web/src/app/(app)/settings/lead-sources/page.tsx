import { notFound } from 'next/navigation';
import { can, listOriginRules, type OriginRule } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, CardBody, CardHeader, Checkbox, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { createLeadOriginAction, originRulesAction, updateLeadOriginAction } from '../actions';

export const generateMetadata = pageTitle('Lead sources');

/** What comes in through a channel, in a few words under its name. What is entered by hand needs none. */
const ABOUT: Record<OriginRule['kind'], string> = {
  BLUVEN: 'The quote form, the free assessment and the chat',
  EXTERNAL: 'External system',
  CSV: 'File import',
  MANUAL: '',
};

export default async function LeadOriginsPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'config.manage')) notFound();
  const [origins, rules] = await Promise.all([ctx.db.leadOrigin.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }], include: { _count: { select: { orders: true } } } }), listOriginRules(ctx.db)]);

  return (
    <>
      <PageHeader
        title={t('Lead sources')}
        description={t('Where a customer came from. Partners are paid by it, and the dashboard counts deposits by it. Where the way a customer came in says it, it is filled in by itself, as set below. Otherwise the salesperson chooses one from this list when opening the job, and can add who exactly in a note.')}
        actions={
          <Modal trigger={t('Add lead source')} title={t('Add a lead source')} variant="primary" size="md">
            <ActionForm action={createLeadOriginAction} className="space-y-4">
              <div>
                <Label htmlFor="new-origin">{t('Name')}</Label>
                <Input id="new-origin" name="label" required maxLength={100} placeholder={t('For example the name of a partner')} />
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
        <Table head={[t('Lead source'), t('Orders'), t('Status'), '']}>
          {origins.map((o) => (
            <tr key={o.id} className={o.isActive ? '' : 'opacity-60'}>
              <Td className="font-medium text-slate-900">{t(o.label)}</Td>
              <Td className="tabular-nums text-slate-600">{o._count.orders}</Td>
              <Td>{o.isActive ? <Badge tone="green">{t('In use')}</Badge> : <Badge>{t('Hidden')}</Badge>}</Td>
              <Td className="text-right">
                <Modal trigger={t('Edit')} title={t('Edit lead source')} size="sm">
                  <ActionForm action={updateLeadOriginAction.bind(null, o.id)} keepValues className="space-y-4">
                    <div>
                      <Label htmlFor={`origin-${o.id}`}>{t('Name')}</Label>
                      <Input id={`origin-${o.id}`} name="label" defaultValue={o.label} required maxLength={100} />
                      <FieldError name="label" />
                    </div>
                    <div className="max-w-40">
                      <Label htmlFor={`origin-sort-${o.id}`}>{t('Position in the list')}</Label>
                      <Input id={`origin-sort-${o.id}`} name="sortOrder" inputMode="numeric" defaultValue={o.sortOrder} />
                      <FieldError name="sortOrder" />
                    </div>
                    <Checkbox name="isActive" defaultChecked={o.isActive} label={t('In use. Untick to take it out of the choices; orders that carry it keep it.')} />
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

      <Card className="mt-4" id="by-itself">
        <CardHeader
          title={t('Filled in by itself')}
          description={t('Which lead source a customer gets by the way they came in, without anybody choosing. It counts for what comes in from now on, and for leads that have none yet. Where it is wrong on an order, it is corrected there, under More.')}
        />
        <ActionForm action={originRulesAction} keepValues>
          <ul className="divide-y divide-slate-100">
            {rules.map((rule) => (
              <li key={rule.key} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
                <label htmlFor={`rule-${rule.key}`} className="min-w-0 text-sm font-medium text-slate-900">
                  {rule.partners ? t('{channel}, from partners', { channel: t(rule.channel) }) : t(rule.channel)}
                  <span className="block text-xs font-normal text-slate-500">{rule.partners ? t('Customers a partner enters on the website') : ABOUT[rule.kind] && t(ABOUT[rule.kind])}</span>
                </label>
                <div className="w-full sm:w-72">
                  <Select id={`rule-${rule.key}`} name={`rule.${rule.key}`} defaultValue={rule.originId ?? ''}>
                    <option value="">{t('The salesperson chooses')}</option>
                    {origins
                      .filter((o) => o.isActive)
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {t(o.label)}
                        </option>
                      ))}
                  </Select>
                  <FieldError name={`rule.${rule.key}`} />
                </div>
              </li>
            ))}
          </ul>
          <CardBody className="flex flex-wrap items-center gap-3 border-t border-slate-100">
            <SubmitButton>{t('Save')}</SubmitButton>
            <FormMessage />
          </CardBody>
        </ActionForm>
      </Card>
    </>
  );
}
