import { notFound } from 'next/navigation';
import { can, listFormerOwners, listSalespeople } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, FormMessage, SubmitButton } from '@/components/client';
import { Card, CardBody, CardHeader, Checkbox, Label, LinkButton, PageHeader, Select, Table, Td } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { transferAction } from '../orders/actions';

export const generateMetadata = pageTitle('Team');

export default async function TeamPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'orders.assign')) notFound();
  const [salespeople, former] = await Promise.all([listSalespeople(ctx.db), listFormerOwners(ctx.db)]);

  return (
    <>
      <PageHeader title={t('Team')} description={t("Who is carrying what, and a way to move a person's orders to a colleague when they leave or go on holiday.")} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('Salespeople')} />
          {salespeople.length === 0 ? (
            <CardBody>
              <p className="text-sm text-slate-500">{t('No active salespeople yet. An administrator can add users under Users.')}</p>
            </CardBody>
          ) : (
            <Table head={[t('Name|person'), t('Orders in progress'), '']}>
              {salespeople.map((s) => (
                <tr key={s.id}>
                  <Td className="font-medium text-slate-900">{s.name}</Td>
                  <Td className="tabular-nums text-slate-600">{s.openOrders}</Td>
                  <Td className="text-right">
                    <LinkButton href={`/orders?owner=${s.id}`} size="sm" variant="ghost">
                      {t('View orders')}
                    </LinkButton>
                  </Td>
                </tr>
              ))}
              {former.map((f) => (
                <tr key={f.id}>
                  <Td className="text-slate-500">
                    {f.name} <span className="text-xs">({f.isDeleted ? t('deleted') : f.isActive ? t('no longer in sales') : t('deactivated')})</span>
                  </Td>
                  <Td className="tabular-nums text-slate-600">{t('{orders} in total', { orders: f.orders })}</Td>
                  <Td className="text-right">
                    <LinkButton href={`/orders?owner=${f.id}&view=all`} size="sm" variant="ghost">
                      {t('View orders')}
                    </LinkButton>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title={t('Transfer orders')} description={t('Open reminders move with the orders, and both people are notified.')} />
          <CardBody>
            <ActionForm action={transferAction} className="space-y-4" confirm={t('Transfer these orders now?')}>
              <div>
                <Label htmlFor="fromUserId">{t('From')}</Label>
                <Select id="fromUserId" name="fromUserId" required defaultValue="">
                  <option value="" disabled>
                    {t('Choose a person')}
                  </option>
                  {[...salespeople.map((s) => ({ id: s.id, label: t('{name} ({openOrders} in progress)', { name: s.name, openOrders: s.openOrders }) })), ...former.map((f) => ({ id: f.id, label: t('{name} ({orders} in total)', { name: f.name, orders: f.orders }) }))].map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="toUserId">{t('To')}</Label>
                <Select id="toUserId" name="toUserId" required defaultValue="">
                  <option value="" disabled>
                    {t('Choose a salesperson')}
                  </option>
                  {salespeople.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Checkbox name="onlyOpen" defaultChecked label={t('Only orders in progress. Leave lost, cancelled and handed-over orders where they are.')} />
              <FormMessage />
              <SubmitButton pendingLabel={t('Transferring…')}>{t('Transfer')}</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
