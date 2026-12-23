import { notFound } from 'next/navigation';
import { can, formatAbn, formatBsb, getCompanyDetails } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Card, CardBody, CardHeader, Input, Label, PageHeader, Textarea } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { updateCompanyAction } from '../actions';

export const generateMetadata = pageTitle('Company details');

/** What stands on every invoice about the company itself. */
export default async function CompanySettingsPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'admin.settings')) notFound();
  const company = await getCompanyDetails(ctx.db);

  return (
    <>
      <PageHeader title={t('Company details')} description={t('Printed on every tax invoice. An invoice that is already made keeps the details it was made with.')} />
      <ActionForm action={updateCompanyAction} keepValues stayOpen className="max-w-3xl space-y-4">
        <Card>
          <CardHeader title={t('Who issues the invoice')} description={t('The name and the ABN are what a tax invoice has to carry. Without them no invoice can be made.')} />
          <CardBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="legalName">{t('Registered name of the company')}</Label>
                <Input id="legalName" name="legalName" required maxLength={120} defaultValue={company.legalName} />
                <FieldError name="legalName" />
              </div>
              <div>
                <Label htmlFor="abn">{t('ABN')}</Label>
                <Input id="abn" name="abn" required inputMode="numeric" maxLength={20} defaultValue={formatAbn(company.abn)} />
                <FieldError name="abn" />
              </div>
            </div>
            <div>
              <Label htmlFor="address" optional>
                {t('Address')}
              </Label>
              <Textarea id="address" name="address" rows={2} maxLength={300} defaultValue={company.address} />
              <FieldError name="address" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="email" optional>
                  {t('E-mail for questions about an invoice')}
                </Label>
                <Input id="email" name="email" type="email" maxLength={200} defaultValue={company.email} />
                <FieldError name="email" />
              </div>
              <div>
                <Label htmlFor="phone" optional>
                  {t('Phone')}
                </Label>
                <Input id="phone" name="phone" maxLength={40} defaultValue={company.phone} />
                <FieldError name="phone" />
              </div>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('Bank account')} description={t('Printed only on an invoice on which something is still open. Leave all three empty to print none.')} />
          <CardBody>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="accountName" optional>
                  {t('Account name')}
                </Label>
                <Input id="accountName" name="accountName" maxLength={120} defaultValue={company.accountName} />
                <FieldError name="accountName" />
              </div>
              <div>
                <Label htmlFor="bsb" optional>
                  {t('BSB')}
                </Label>
                <Input id="bsb" name="bsb" inputMode="numeric" maxLength={10} defaultValue={formatBsb(company.bsb)} />
                <FieldError name="bsb" />
              </div>
              <div>
                <Label htmlFor="accountNumber" optional>
                  {t('Account number')}
                </Label>
                <Input id="accountNumber" name="accountNumber" inputMode="numeric" maxLength={20} defaultValue={company.accountNumber} />
                <FieldError name="accountNumber" />
              </div>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('At the foot of the invoice')} description={t('For example the company’s licence numbers, or what the warranty covers. In English: the customer reads it.')} />
          <CardBody>
            <Label htmlFor="footer" optional>
              {t('Text')}
            </Label>
            <Textarea id="footer" name="footer" rows={3} maxLength={600} defaultValue={company.footer} />
            <FieldError name="footer" />
          </CardBody>
        </Card>
        <FormMessage />
        <SubmitButton>{t('Save')}</SubmitButton>
      </ActionForm>
    </>
  );
}
