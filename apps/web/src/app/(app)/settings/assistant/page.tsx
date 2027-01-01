import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AI_KEY_VARIABLE, AI_PROVIDER_LABEL, can, getConfig, isManager, type AppConfig } from '@bluven/core';
import { AI_KIND_LABEL, AUTOMATIC_REQUESTS_PER_ORDER_PER_DAY, WRITES_IN, WRITES_IN_LABEL, assistantConfigured, getAssistantSettings, getAssistantUsage, servicePause } from '@bluven/integrations';
import { retell, t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Alert, Badge, Card, CardBody, CardHeader, Checkbox, Dl, EmptyState, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { updateAssistantAction } from '../actions';

export const generateMetadata = pageTitle('AI assistant');

const count = (n: number): string => n.toLocaleString('en-AU');
const usd = (n: number | null): string => (n === null ? t('not known') : n < 0.005 ? t('under US$0.01') : t('about US${amount}', { amount: n.toFixed(2) }));

/** What an administrator has to do to switch the assistant on. */
function switchOnText(ai: AppConfig['ai']): string {
  // A setting that cannot be used: AI_PROVIDER names neither service, or the key cannot be a key.
  if (!ai.provider || ai.problem) return `${retell(ai.problem)} ${t('Then restart the web and worker processes.')}`;
  const other = ai.provider === 'gemini' ? t('To use Anthropic instead, set ANTHROPIC_API_KEY and AI_PROVIDER=anthropic.') : t('To use Google Gemini instead, set GEMINI_API_KEY and AI_PROVIDER=gemini.');
  return t('Set {variable} in the server environment and restart the web and worker processes. {other} Until then the buttons for it do not appear and everything else works as before.', { variable: AI_KEY_VARIABLE[ai.provider], other });
}

const FAILURE_WORD: Record<string, string> = {
  refused: 'Declined by the model',
  unavailable: 'Service not reachable or busy',
  rejected: 'Material not accepted',
  unreadable: 'Answer not usable',
  setup: 'Key or account problem',
};

export default async function AssistantSettingsPage() {
  const { user, ctx } = await requireSession();
  if (!isManager(user)) notFound();
  const config = getConfig();
  const configured = assistantConfigured();
  const canEdit = can(user, 'admin.settings');
  const [settings, usage, pause] = await Promise.all([getAssistantSettings(ctx.db), getAssistantUsage(ctx, 30), servicePause(ctx.db, new Date())]);

  return (
    <>
      <PageHeader
        title={t('AI assistant')}
        description={t('Summaries of orders, drafts for e-mails, a first look at what customers attach, reading electricity bills, the brief operations get with each order, and reading the quote the customer accepted for the job’s list. Everything it writes or reads is marked as such and is checked by a person before it is used.')}
      />
      <div className="mb-4 space-y-2">
        {!configured && (
          <Alert tone="amber" title={t('The assistant is switched off')}>
            {switchOnText(config.ai)}
          </Alert>
        )}
        {configured && pause?.reason === 'setup' && (
          <Alert tone="red" title={t('The assistant is not working')}>
            {t('The service did not accept the key or the account: {detail}. Automatic work is paused and tried again every quarter of an hour.', { detail: retell(pause.detail) })}
          </Alert>
        )}
        {configured && pause?.reason === 'unavailable' && (
          <Alert tone="amber" title={t('The service could not be reached a moment ago')}>
            {t('{detail}. Automatic work waits a few minutes and then carries on; nothing is lost. The buttons still work if the service does.', { detail: retell(pause.detail) })}
          </Alert>
        )}
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('Connection')} />
          <CardBody>
            <Dl
              rows={[
                [t('Key'), configured ? <Badge key="k" tone="green">{t('Configured')}</Badge> : config.ai.provider && config.ai.problem ? <Badge key="k" tone="amber">{t('Not usable')}</Badge> : <Badge key="k" tone="amber">{t('Missing')}</Badge>],
                [t('Service'), config.ai.provider ? t(AI_PROVIDER_LABEL[config.ai.provider]) : <Badge key="s" tone="amber">{t('AI_PROVIDER not recognised')}</Badge>],
                [t('Model'), config.ai.model || t('not set')],
                [t('Automatic requests, last 24 hours'), t('{value} of at most {value2}', { value: count(usage.automaticLast24h), value2: count(settings.dailyAutomaticLimit) })],
              ]}
            />
            <p className="mt-3 text-xs text-slate-500">
              {t('What is sent to the model: the record of the one order being worked on (enquiry, notes, timeline, e-mails with that customer, quote figures) and, for a bill or an attachment, the file itself. To read the quote a customer accepted, that quote or the contract they signed is sent, with the names in the equipment catalogue. The phone numbers and e-mail addresses on the customer’s record are left out, though an e-mail, a bill or a quote can of course contain them. Nothing about other customers is sent.')}
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('What it does by itself')} description={canEdit ? t('Work a person asks for with a button is always available and does not count towards the daily limit.') : t('Only an administrator can change these.')} />
          <CardBody>
            <ActionForm action={updateAssistantAction} keepValues stayOpen className="space-y-3">
              <fieldset disabled={!canEdit} className="space-y-3">
                <Checkbox name="autoBrief" defaultChecked={settings.autoBrief} label={t('Write the brief for operations when an order is pushed')} />
                <Checkbox name="readQuotes" defaultChecked={settings.readQuotes} label={t('Read the quote the customer accepted when an order is pushed, for the job’s list')} />
                <Checkbox name="readAttachments" defaultChecked={settings.readAttachments} label={t('Look at what customers attach to their e-mails and suggest the folder')} />
                <Checkbox name="readBills" defaultChecked={settings.readBills} label={t('Read electricity bills as they are filed, and fill in an empty NMI and retailer')} />
                <Checkbox name="autoSummary" defaultChecked={settings.autoSummary} label={t('Keep each order’s summary up to date: a few minutes after something was recorded, and at once when the order goes to operations')} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="writesIn">{t('Summaries, briefs and notes are written in')}</Label>
                    <Select id="writesIn" name="writesIn" defaultValue={settings.writesIn}>
                      {WRITES_IN.map((key) => (
                        <option key={key} value={key}>
                          {t(WRITES_IN_LABEL[key])}
                        </option>
                      ))}
                    </Select>
                    <p className="mt-1 text-xs text-slate-500">{t('Written in both, everyone reads them in the language they use the CRM in. Drafts for e-mails follow the customer’s language.')}</p>
                    <FieldError name="writesIn" />
                  </div>
                  <div>
                    <Label htmlFor="dailyAutomaticLimit">{t('Automatic requests in 24 hours, at most')}</Label>
                    <Input id="dailyAutomaticLimit" name="dailyAutomaticLimit" inputMode="numeric" defaultValue={settings.dailyAutomaticLimit} className="w-28" />
                    <p className="mt-1 text-xs text-slate-500">{t('A ceiling on what it may spend unattended. Of these, one order gets at most {AUTOMATIC_REQUESTS_PER_ORDER_PER_DAY} a day, so that a customer who sends a great many files does not hold up everyone else’s orders.', { AUTOMATIC_REQUESTS_PER_ORDER_PER_DAY })}</p>
                    <FieldError name="dailyAutomaticLimit" />
                  </div>
                </div>
              </fieldset>
              <FormMessage />
              {canEdit && <SubmitButton>{t('Save')}</SubmitButton>}
            </ActionForm>
          </CardBody>
        </Card>
      </div>

      <Card className="mb-4">
        <CardHeader title={t('Use in the last 30 days')} description={t('Tokens are what the service charges by. The cost is a rough figure from list prices; the bill from the provider is what counts.')} />
        <Table head={[t('Work'), t('Requests'), t('Failed'), t('Tokens read'), t('Tokens written'), t('Cost')]}>
          {[...usage.byKind.map((k) => ({ ...k, label: t(AI_KIND_LABEL[k.kind]), total: false })), { ...usage.total, label: t('All together'), total: true }].map((row) => (
            <tr key={row.label} className={row.total ? 'font-medium' : undefined}>
              <Td className="text-slate-900">{row.label}</Td>
              <Td className="tabular-nums">{count(row.requests)}</Td>
              <Td className="tabular-nums">{row.failed > 0 ? <span className="text-amber-700">{count(row.failed)}</span> : '0'}</Td>
              <Td className="tabular-nums">{count(row.inputTokens)}</Td>
              <Td className="tabular-nums">{count(row.outputTokens)}</Td>
              <Td className="tabular-nums">{row.requests === 0 ? '' : usd(row.costUsd)}</Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card>
        <CardHeader title={t('Requests that did not succeed')} description={t('The latest of the last 30 days.')} />
        {usage.recentFailures.length === 0 ? (
          <EmptyState title={t('None')} />
        ) : (
          <Table head={[t('When'), t('Work'), t('Order'), t('What went wrong'), t('Detail')]}>
            {usage.recentFailures.map((f) => (
              <tr key={f.id}>
                <Td className="whitespace-nowrap text-slate-600">{fmtDateTime(f.at)}</Td>
                <Td>
                  {t(AI_KIND_LABEL[f.kind as keyof typeof AI_KIND_LABEL]) ?? f.kind}
                  <div className="text-xs text-slate-500">{f.automatic ? t('automatic') : t('asked for by a person')}</div>
                </Td>
                <Td>
                  {f.orderId && f.orderNo ? (
                    <Link href={`/orders/${f.orderId}`} className="text-brand-700 hover:underline">
                      {f.orderNo}
                    </Link>
                  ) : (
                    ''
                  )}
                </Td>
                <Td>{t(FAILURE_WORD[f.failure ?? ''] ?? 'Failed')}</Td>
                <Td className="max-w-md text-xs break-words text-slate-600">{f.error && retell(f.error)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
