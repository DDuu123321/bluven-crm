import { notFound } from 'next/navigation';
import { Check } from 'lucide-react';
import { CLEAR_WORDS, dataClearedAt, heldData, mayClearData } from '@bluven/core';
import { pageLanguage, t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Alert, Card, CardBody, CardHeader, Checkbox, Dl, Input, Label, PageHeader } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { clearDataAction } from '../actions';

export const generateMetadata = pageTitle('Clear the data');

/** Emptying the system to start over. There is no such page unless the server permits it. */
export default async function ClearDataPage() {
  const { user, ctx } = await requireSession();
  if (!mayClearData(user)) notFound();
  const [held, clearedAt] = await Promise.all([heldData(ctx.db), dataClearedAt(ctx.db)]);
  const word = CLEAR_WORDS[pageLanguage() === 'zh' ? 1 : 0];
  const stays = [
    t('Accounts, roles and passwords'),
    t('Connected mailboxes and signatures'),
    t('Lead sources, handoff checklist, lost reasons and email templates'),
    t('Rules, waiting times, company details and the figures of the pricing'),
    t('Suppliers, equipment, warehouses and electricians, unless they are ticked below'),
    t('What is in the mailboxes, in Pylon and on the website'),
    ...(held.inXero > 0 ? [held.inXero === 1 ? t('{n} invoice in Xero. Remove it there by hand', { n: held.inXero }) : t('{n} invoices in Xero. Remove them there by hand', { n: held.inXero })] : []),
  ];

  return (
    <>
      <PageHeader title={t('Clear the data')} description={t('Empties the CRM so that testing can begin again. This cannot be undone.')} />
      <div className="max-w-4xl space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader title={t('What goes')} />
            <CardBody className="space-y-3">
              <Dl
                rows={[
                  [t('Customers'), held.customers],
                  [t('Orders'), held.fromWebsite > 0 ? t('{value}, of which {website} came from the website', { value: held.orders, website: held.fromWebsite }) : held.orders],
                  [t('E-mails'), held.emails],
                  [t('Purchase orders'), held.purchaseOrders],
                  [t('Stock entries'), held.stockEntries],
                  [t('Invoices'), held.invoices],
                  [t('After-sales requests'), held.requests],
                  [t('Files'), held.files],
                ]}
              />
              <p className="text-xs leading-relaxed text-slate-500">{t('With everything recorded on them: quotes, deposits, costs, reminders, notifications and what the audit log says about them.')}</p>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('What stays')} />
            <CardBody>
              <ul className="space-y-2.5 text-sm text-slate-700">
                {stays.map((what) => (
                  <li key={what} className="flex items-start gap-2">
                    <Check aria-hidden strokeWidth={2} className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                    <span>{what}</span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </div>
        <Card>
          <CardHeader title={t('Clear it now')} description={clearedAt ? t('Last cleared {date}.', { date: fmtDateTime(clearedAt) }) : undefined} />
          <CardBody>
            <ActionForm action={clearDataAction} stayOpen className="space-y-4">
              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
                <li>{t('What came before is not read in again: old emails, enquiries from the website and events from Pylon. What arrives from now on comes in as usual.')}</li>
                <li>{t('The numbers of orders, invoices and requests go on from where they are.')}</li>
                <li>{t('To be able to go back, make a backup of the database and of the files first.')}</li>
              </ul>
              <Checkbox
                name="lists"
                label={
                  <>
                    {t('Clear the suppliers, equipment, warehouses and electricians too')}
                    <span className="block text-xs text-slate-500">{t('Suppliers {suppliers}, equipment {equipment}, warehouses {warehouses}, electricians {installers}', held.lists)}</span>
                  </>
                }
              />
              <div>
                <Label htmlFor="word">{t('Type “{word}” to confirm', { word })}</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input id="word" name="word" autoComplete="off" className="w-48" />
                  <SubmitButton variant="danger" pendingLabel={t('Clearing…')}>
                    {t('Clear the data')}
                  </SubmitButton>
                </div>
                <FieldError name="word" />
              </div>
              <FormMessage />
            </ActionForm>
          </CardBody>
        </Card>
        <Alert tone="amber">{t('This page is there because ALLOW_CLEARING_DATA is switched on for the server. Remove that variable before the CRM is used for real customers, and the page is gone.')}</Alert>
      </div>
    </>
  );
}
