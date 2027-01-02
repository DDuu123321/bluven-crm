import { notFound } from 'next/navigation';
import { AU_STATES, FORMALITY_CHOICES, NOTICE_FIELDS, NOTICE_KINDS, NOTICE_KIND_LABEL, WAIT_KEYS, WAIT_LABEL, WAIT_THEN, can, getOperationsSettings, type NoticeKind } from '@bluven/core';
import { t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Alert, Card, CardBody, CardHeader, Checkbox, Input, Label, PageHeader, Select, Textarea } from '@/components/ui';
import { pageTitle, requireSession } from '@/lib/session';
import { updateOperationsAction } from '../actions';

export const generateMetadata = pageTitle('Operations and customer e-mails');

const WHEN: Record<NoticeKind, string> = {
  WELCOME: 'Goes out a few minutes after operations accepts an order for the first time, so that an acceptance taken back in that time is never seen by the customer.',
  SCHEDULE: 'Goes out when operations presses “Send the dates to the customer”, once the installation date and the delivery are settled, and again whenever they send changed dates.',
  JOB_DONE: 'Goes out a few minutes after operations marks the job as done. It thanks the customer and asks for the balance: keep {{balance}} and {{payment_details}} in the text. Without {{balance}}, or with this e-mail switched off, nobody asks the customer, and the balance goes to the salesperson at once.',
  INVOICE: 'Goes out with the invoice as a PDF when the final payment is confirmed. Unticked, it never goes out by itself; finance can still send an invoice by hand, with this text.',
};

export default async function OperationsSettingsPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'admin.settings')) notFound();
  const [settings, mailboxes] = await Promise.all([
    getOperationsSettings(ctx.db),
    ctx.db.emailAccount.findMany({ select: { userId: true, address: true, user: { select: { name: true } } }, orderBy: { address: 'asc' } }),
  ]);
  const chosenGone = !!settings.mailboxUserId && !mailboxes.some((m) => m.userId === settings.mailboxUserId);

  return (
    <>
      <PageHeader
        title={t('Operations and customer e-mails')}
        description={t('The reminders that follow a finished job, and the e-mails customers receive by themselves while operations has their order.')}
      />
      <ActionForm action={updateOperationsAction} keepValues stayOpen className="max-w-3xl space-y-4">
        <Card>
          <CardHeader title={t('After the job is done')} description={t('Counted in working days from the day operations marks the job as done. Saturdays and Sundays are skipped; public holidays are not.')} />
          <CardBody>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="rebateReminderDays">{t('Remind operations to apply for the rebate after')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="rebateReminderDays" name="rebateReminderDays" inputMode="numeric" defaultValue={settings.rebateReminderDays} className="w-20" />
                  <span className="text-sm whitespace-nowrap text-slate-500">{t('working days')}</span>
                </div>
                <FieldError name="rebateReminderDays" />
              </div>
              <div>
                <Label htmlFor="balanceDays">{t('The customer has to pay the balance within')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="balanceDays" name="balanceDays" inputMode="numeric" defaultValue={settings.balanceDays} className="w-20" />
                  <span className="text-sm whitespace-nowrap text-slate-500">{t('working days')}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {t('The thank-you e-mail names the day. A working day before it, operations and finance are reminded to look at the account. A balance that is still open on the day goes to the salesperson to collect. The certificate of compliance holds none of this up.')}
                </p>
                <FieldError name="balanceDays" />
              </div>
              <div>
                <Label htmlFor="workmanshipYears">{t('We stand for our own work for')}</Label>
                <div className="flex items-center gap-2">
                  <Input id="workmanshipYears" name="workmanshipYears" inputMode="numeric" defaultValue={settings.workmanshipYears} className="w-20" />
                  <span className="text-sm whitespace-nowrap text-slate-500">{t('years')}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{t('From the day a system was switched on. After-sales and the customer read it beside the makers’ warranties.')}</p>
                <FieldError name="workmanshipYears" />
              </div>
            </div>
          </CardBody>
        </Card>

        <Card id="formalities-by-state">
          <CardHeader
            title={t('What each state asks for besides')}
            description={t('What is ticked here goes onto the list of formalities by itself when operations accepts a job in that state. The connection approval and the certificates are on every job already.')}
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th scope="col" className="py-2.5 pr-3 pl-5 font-medium">
                    {t('State')}
                  </th>
                  {FORMALITY_CHOICES.map((c) => (
                    <th key={c.kind} scope="col" className="px-3 py-2.5 font-medium">
                      {t(c.label)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {AU_STATES.map((state) => (
                  <tr key={state} className="border-b border-slate-100 last:border-0">
                    <th scope="row" className="py-2 pr-3 pl-5 font-medium text-slate-900">
                      {state}
                    </th>
                    {FORMALITY_CHOICES.map((c) => (
                      <td key={c.kind} className="px-3 py-2">
                        <input
                          type="checkbox"
                          name={`formalities.${state}`}
                          value={c.kind}
                          defaultChecked={!!settings.formalitiesByState[state]?.includes(c.kind)}
                          aria-label={t('{label} in {state}', { label: t(c.label), state })}
                          className="size-4 rounded border-slate-300 accent-brand-600"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card id="waits">
          <CardHeader
            title={t('How long a wait may last')}
            description={t(
              'Nothing is waited for without an end. Each of these is counted in working days from the day the wait began. Once they are up, the order or the line of the job turns red, asking after it is the first thing on operations’ list, and the managers see it among the orders to look at.',
            )}
          />
          <CardBody>
            <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              {WAIT_KEYS.map((key) => (
                <div key={key}>
                  <Label htmlFor={`waits.${key}`}>{t(WAIT_LABEL[key])}</Label>
                  <div className="flex items-center gap-2">
                    <Input id={`waits.${key}`} name={`waits.${key}`} inputMode="numeric" defaultValue={settings.waits[key]} className="w-20" />
                    <span className="text-sm whitespace-nowrap text-slate-500">{t('working days')}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{t(WAIT_THEN[key])}</p>
                  <FieldError name={`waits.${key}`} />
                </div>
              ))}
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('Which mailbox sends them')} description={t('The e-mails go out through a mailbox that is connected to the CRM, so replies arrive there and appear on the order.')} />
          <CardBody className="space-y-2">
            <Label htmlFor="mailboxUserId">{t('Send from')}</Label>
            <Select id="mailboxUserId" name="mailboxUserId" defaultValue={chosenGone ? '' : (settings.mailboxUserId ?? '')} className="max-w-md">
              <option value="">{t('The mailbox of whoever takes the step')}</option>
              {mailboxes.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.address} ({m.user.name})
                </option>
              ))}
            </Select>
            <FieldError name="mailboxUserId" />
            {chosenGone && <Alert tone="amber">{t('The mailbox chosen before is no longer connected. Until another one is chosen, the e-mails go out from the mailbox of whoever takes the step.')}</Alert>}
            {mailboxes.length === 0 && (
              <p className="text-xs text-slate-500">{t('Nobody has connected a mailbox yet. Until someone in operations does, these e-mails are written and kept on the order with the reason they were not sent, and can be sent from there later.')}</p>
            )}
            <p className="text-xs text-slate-500">{t('A shared operations address works best: sign in as the person who looks after it, connect it under their name at the top right, “Mailbox”, then choose it here.')}</p>
          </CardBody>
        </Card>

        {NOTICE_KINDS.map((kind) => (
          <Card key={kind}>
            <CardHeader title={t('E-mail: {label}', { label: t(NOTICE_KIND_LABEL[kind]) })} description={t(WHEN[kind])} />
            <CardBody className="space-y-3">
              <Checkbox name={`${kind}.enabled`} defaultChecked={settings.notices[kind].enabled} label={t('Send this e-mail')} />
              <div>
                <Label htmlFor={`${kind}-subject`}>{t('Subject')}</Label>
                <Input id={`${kind}-subject`} name={`${kind}.subject`} defaultValue={settings.notices[kind].subject} maxLength={200} />
                <FieldError name={`${kind}.subject`} />
              </div>
              <div>
                <Label htmlFor={`${kind}-body`}>{t('Text')}</Label>
                <Textarea id={`${kind}-body`} name={`${kind}.body`} rows={12} defaultValue={settings.notices[kind].body} className="font-mono text-[13px]" />
                <FieldError name={`${kind}.body`} />
              </div>
              {kind === 'WELCOME' && (
                <div id="welcome-by-state" className="border-t border-slate-100 pt-3">
                  <p className="text-sm font-medium text-slate-900">{t('A different welcome for one state')}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {t('Where customers in one state should be told something else, write that state’s own subject and text here. It is chosen by the state of the installation address. A state left empty gets the text above. To go back to the text above, clear both fields.')}
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {AU_STATES.map((state) => {
                      const own = settings.welcomeByState[state];
                      return (
                        <details key={state} open={!!own} className="rounded-md border border-slate-200 px-3 py-2">
                          <summary className="cursor-pointer text-sm text-slate-800">
                            {state}
                            <span className="ml-2 text-xs text-slate-500">{own ? t('Has its own text') : t('Uses the text above')}</span>
                          </summary>
                          <div className="mt-2 space-y-3">
                            <div>
                              <Label htmlFor={`welcome-${state}-subject`}>{t('Subject for {state}', { state })}</Label>
                              <Input id={`welcome-${state}-subject`} name={`WELCOME.${state}.subject`} defaultValue={own?.subject ?? ''} maxLength={200} />
                              <FieldError name={`WELCOME.${state}.subject`} />
                            </div>
                            <div>
                              <Label htmlFor={`welcome-${state}-body`}>{t('Text for {state}', { state })}</Label>
                              <Textarea id={`welcome-${state}-body`} name={`WELCOME.${state}.body`} rows={10} defaultValue={own?.body ?? ''} className="font-mono text-[13px]" />
                              <FieldError name={`WELCOME.${state}.body`} />
                            </div>
                          </div>
                        </details>
                      );
                    })}
                  </div>
                </div>
              )}
            </CardBody>
          </Card>
        ))}

        <Card>
          <CardHeader title={t('Fields')} description={t('Written in double braces, they are replaced with the order’s own details when the e-mail is written. The text is fixed at that moment: a later change here does not alter an e-mail that is already on an order.')} />
          <CardBody>
            <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              {Object.entries(NOTICE_FIELDS).map(([field, meaning]) => (
                <div key={field} className="contents">
                  <dt className="font-mono text-[13px] text-slate-900">{`{{${field}}}`}</dt>
                  <dd className="text-slate-600">{t(meaning)}</dd>
                </div>
              ))}
            </dl>
          </CardBody>
        </Card>

        <FormMessage />
        <SubmitButton>{t('Save')}</SubmitButton>
      </ActionForm>
    </>
  );
}
