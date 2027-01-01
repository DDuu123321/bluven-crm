import { notFound } from 'next/navigation';
import { can, getSettings } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Card, CardBody, CardHeader, Checkbox, Input, Label, PageHeader } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { updateRulesAction } from '../actions';

export const generateMetadata = pageTitle('Rules');

export default async function RulesPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'admin.settings')) notFound();
  const settings = await getSettings(ctx.db);

  return (
    <>
      <PageHeader title={t('Rules')} description={t('The numbers behind the automatic reminders and suggestions.')} />
      <ActionForm action={updateRulesAction} keepValues stayOpen className="max-w-2xl space-y-4">
        <Card>
          <CardHeader
            title={t('Idle orders')}
            description={t('Counted from the last thing the salesperson or a manager did on the order. Customer emails and system reminders do not reset the clock. Time an order spends with operations is not counted.')}
          />
          <CardBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="remindOwnerDays">{t('Remind the salesperson after')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="remindOwnerDays" name="remindOwnerDays" inputMode="numeric" defaultValue={settings.idle.remindOwnerDays} className="w-20" />
                  <span className="text-sm text-slate-500">{t('days')}</span>
                </div>
                <FieldError name="remindOwnerDays" />
              </div>
              <div>
                <Label htmlFor="remindManagerDays">{t('Tell the managers after')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="remindManagerDays" name="remindManagerDays" inputMode="numeric" defaultValue={settings.idle.remindManagerDays} className="w-20" />
                  <span className="text-sm text-slate-500">{t('days')}</span>
                </div>
                <FieldError name="remindManagerDays" />
              </div>
              <div>
                <Label htmlFor="returnToPoolDays">{t('Return to the pool after')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="returnToPoolDays" name="returnToPoolDays" inputMode="numeric" defaultValue={settings.idle.returnToPoolDays} className="w-20" />
                  <span className="text-sm text-slate-500">{t('days')}</span>
                </div>
                <FieldError name="returnToPoolDays" />
              </div>
            </div>
            <p className="text-xs text-slate-500">{t('Only orders without a deposit are returned to the pool automatically. Once the deposit is paid an order is never taken away from its salesperson: the reminders continue and a manager decides.')}</p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title={t('Following customers up')}
            description={t('A customer who has the proposal and does not answer comes up again by itself, with the number of the follow-up. Counted from the last contact: a call, a letter, or a result that was pressed on the order.')}
          />
          <CardBody>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="followUpFirstDays">{t('First follow-up, after the proposal went out')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="followUpFirstDays" name="followUpFirstDays" inputMode="numeric" defaultValue={settings.followUp.firstDays} className="w-20" />
                  <span className="text-sm text-slate-500">{t('working days')}</span>
                </div>
                <FieldError name="followUpFirstDays" />
              </div>
              <div>
                <Label htmlFor="followUpEveryDays">{t('The next ones, after the last contact')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="followUpEveryDays" name="followUpEveryDays" inputMode="numeric" defaultValue={settings.followUp.everyDays} className="w-20" />
                  <span className="text-sm text-slate-500">{t('working days')}</span>
                </div>
                <FieldError name="followUpEveryDays" />
              </div>
              <div>
                <Label htmlFor="followUpDecideAfter">{t('The salesperson decides after')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="followUpDecideAfter" name="followUpDecideAfter" inputMode="numeric" defaultValue={settings.followUp.decideAfter} className="w-20" />
                  <span className="text-sm text-slate-500">{t('follow-ups without a result')}</span>
                </div>
                <FieldError name="followUpDecideAfter" />
              </div>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('Deposit')} description={t('Suggested when sales records a deposit and the proposal does not state one.')} />
          <CardBody>
            <Label htmlFor="defaultDepositPercent">{t('Suggested deposit')}</Label>
            <div className="flex items-center gap-2">
              <Input id="defaultDepositPercent" name="defaultDepositPercent" inputMode="decimal" defaultValue={settings.defaultDepositPercent} className="w-20" />
              <span className="text-sm text-slate-500">{t('% of the total price')}</span>
            </div>
            <FieldError name="defaultDepositPercent" />
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title={t('Keeping documents')}
            description={t('Counted from the day an order ended: the job was closed with the final payment, or the order was lost or cancelled. Nothing of an open order ever expires. Signed contracts, deposit proofs and every document type marked “never delete automatically” are kept for good.')}
          />
          <CardBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="retentionYears">{t('Keep documents for')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="retentionYears" name="retentionYears" inputMode="numeric" defaultValue={settings.retention.years} className="w-20" />
                  <span className="text-sm text-slate-500">{t('years after the order ended')}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{t('A document type can have a period of its own, set under Handoff checklist.')}</p>
                <FieldError name="retentionYears" />
              </div>
              <div>
                <Label htmlFor="retentionReminderDays">{t('Remind the salesperson and the managers')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="retentionReminderDays" name="retentionReminderDays" inputMode="numeric" defaultValue={settings.retention.reminderDays} className="w-20" />
                  <span className="text-sm text-slate-500">{t('days before the end')}</span>
                </div>
                <FieldError name="retentionReminderDays" />
              </div>
            </div>
            <Checkbox
              name="retentionAutoDelete"
              defaultChecked={settings.retention.autoDelete}
              label={t('Delete automatically at the end of the period when nobody has decided. Left off, nothing is deleted until a person chooses to, and the managers are reminded every week.')}
            />
            <FieldError name="retentionAutoDelete" />
            <p className="text-xs text-slate-500">{t('A deleted document disappears from the order at once. Its file is removed from the server 30 days later; until then a mistake can still be undone by a developer.')}</p>
          </CardBody>
        </Card>
        <FormMessage />
        <SubmitButton>{t('Save rules')}</SubmitButton>
      </ActionForm>
    </>
  );
}
