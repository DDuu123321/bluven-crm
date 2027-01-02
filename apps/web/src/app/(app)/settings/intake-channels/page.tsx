import { notFound } from 'next/navigation';
import { can, getConfig, hostOf } from '@bluven/core';
import { getBluvenPullState, lastChatEnquiryAt } from '@bluven/integrations';
import { retell, rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { Badge, Card, CardBody, CardHeader, Checkbox, Input, Label, PageHeader, Select, Table, Td } from '@/components/ui';
import { fmtDate, fmtDateTime, sentenceGap } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { createLeadSourceAction, revokePreviousTokenAction, rotateTokenAction, updateLeadSourceAction } from '../actions';
import { TokenButton } from './token-button';

export const generateMetadata = pageTitle('Intake channels');

const KIND_LABEL = { BLUVEN: 'Bluven website', EXTERNAL: 'External system', CSV: 'File import', MANUAL: 'Manual entry' } as const;

export default async function IntakeChannelsPage() {
  const { user, ctx } = await requireSession();
  if (!can(user, 'admin.leadSources')) notFound();
  const sources = await ctx.db.leadSource.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }], include: { _count: { select: { orders: true } } } });
  const endpoint = `${getConfig().appUrl}/api/intake/leads`;
  const now = new Date();
  const website = getConfig().bluvenLeads;
  const pulling = !!(website.url && website.key);
  const pull = pulling ? await getBluvenPullState(ctx.db) : null;
  const lastChat = await lastChatEnquiryAt(ctx.db);
  // The worker asks once a minute. Several minutes of silence mean it is not running.
  const stale = !!pull?.lastRunAt && now.getTime() - new Date(pull.lastRunAt).getTime() > 5 * 60_000;

  return (
    <>
      <PageHeader
        title={t('Intake channels')}
        description={t('How leads get into the CRM: from the Bluven website, from other systems, from files and by hand. Systems that send leads automatically each get their own token, so one channel can be switched off without affecting the others. Where a customer came from is a different list: the managers keep it under Lead sources, and set there which of them a channel fills in by itself.')}
        actions={
          <Modal trigger={t('Add channel')} title={t('Add an intake channel')} variant="primary" size="md">
            <ActionForm action={createLeadSourceAction} className="space-y-4">
              <div>
                <Label htmlFor="src-name">{t('Name')}</Label>
                <Input id="src-name" name="name" required placeholder={t('For example: Facebook campaign, Partner referrals')} />
                <FieldError name="name" />
              </div>
              <div>
                <Label htmlFor="src-kind">{t('How do the leads arrive?')}</Label>
                <Select id="src-kind" name="kind" defaultValue="EXTERNAL">
                  <option value="EXTERNAL">{t('Sent by another system over the API')}</option>
                  <option value="CSV">{t('Uploaded as CSV files')}</option>
                </Select>
                <FieldError name="kind" />
                <p className="mt-1.5 text-xs text-slate-500">
                  {t('Another company’s system gets its own token and can only hand leads in. When one of its leads is a repeat of a customer you already have, it is told so but not which order, and the details it sent go on the timeline without changing the customer’s contact details. Previews and history loads are reserved for the Bluven website.')}
                </p>
              </div>
              <FormMessage />
              <div className="flex justify-end gap-2">
                <CancelButton />
                <SubmitButton>{t('Add channel')}</SubmitButton>
              </div>
            </ActionForm>
          </Modal>
        }
      />

      <Card className="mb-4">
        <CardHeader
          title={
            <span className="flex flex-wrap items-center gap-2">
              {t('Bluven website')}
              {!pulling ? <Badge>{t('Not connected')}</Badge> : !pull ? <Badge tone="amber">{t('Waiting for the first check')}</Badge> : pull.lastError ? <Badge tone="red">{t('Failing')}</Badge> : stale ? <Badge tone="amber">{t('Not checking')}</Badge> : <Badge tone="green">{t('Connected')}</Badge>}
            </span>
          }
          description={t('The CRM collects new quote requests and assessments from the website once a minute. The website keeps every lead, so nothing is lost while the CRM is offline.')}
        />
        <CardBody className="space-y-1.5 text-sm text-slate-600">
          {!pulling ? (
            <p>
              {rich(t('To connect, set <code>BLUVEN_LEADS_URL</code> and <code>BLUVEN_LEADS_KEY</code> on the CRM server, with the key equal to <code>CRM_SYNC_KEY</code> on the website. The steps are in docs/deployment-guide.md.'), {
                code: (text) => <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">{text}</code>,
              })}
            </p>
          ) : (
            <>
              <p>
                {rich(t('Collecting from <code>{host}</code>', { host: hostOf(website.url) }), { code: (text) => <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">{text}</code> })}
                {pull?.lastOkAt ? ` · ${t('last successful check {date}', { date: fmtDateTime(new Date(pull.lastOkAt)) })}` : ''}
                {pull?.lastLeadAt ? ` · ${t('last lead received {date}', { date: fmtDateTime(new Date(pull.lastLeadAt)) })}` : ''}
                {pull ? (pull.imported === 1 ? t(' · {imported} lead taken over so far', { imported: pull.imported }) : t(' · {imported} leads taken over so far', { imported: pull.imported })) : ''}
              </p>
              {pull?.lastError && (
                <p className="font-medium text-red-700">
                  {pull.consecutiveFailures === 1 ? t('{lastError} ({consecutiveFailures} failed check in a row)', { lastError: retell(pull.lastError), consecutiveFailures: pull.consecutiveFailures }) : t('{lastError} ({consecutiveFailures} failed checks in a row)', { lastError: retell(pull.lastError), consecutiveFailures: pull.consecutiveFailures })}
                </p>
              )}
              {!pull?.lastError && stale && <p className="font-medium text-amber-700">{t('No check for more than five minutes. Is the worker process running?')}</p>}
            </>
          )}
          <p>
            {t('Chat visitors who leave an e-mail address and no phone number come in by e-mail: from the message the website sends to its Lead Notification Email. That mailbox has to be connected to the CRM.')}
            {sentenceGap()}
            {lastChat ? t('Last one received {date}.', { date: fmtDateTime(lastChat) }) : t('None so far.')}
          </p>
        </CardBody>
      </Card>

      <Card className="mb-4">
        <CardHeader title={t('Sending leads to the CRM')} description={t('For other systems, and as an alternative way for the website to hand leads over.')} />
        <CardBody className="space-y-1.5 text-sm text-slate-600">
          <p>
            {t('Endpoint:')}{' '}<code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">POST {endpoint}</code>
          </p>
          <p>
            {t('Header:')}{' '}<code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">Authorization: Bearer &lt;token&gt;</code>
          </p>
          <p>{t('The full contract, including the fields, limits and retry rules, is in docs/bluven-lead-forwarding-spec.md in the repository.')}</p>
        </CardBody>
      </Card>

      <Card>
        <Table head={[t('Channel'), t('Type'), t('Leads'), t('Token'), t('Status'), '']}>
          {sources.map((s) => {
            const api = s.kind === 'BLUVEN' || s.kind === 'EXTERNAL';
            const overlap = s.prevTokenHash && s.prevTokenExpiresAt && s.prevTokenExpiresAt > now;
            return (
              <tr key={s.id}>
                <Td>
                  <div className="font-medium text-slate-900">{t(s.name)}</div>
                  <div className="font-mono text-xs text-slate-400">{s.key}</div>
                </Td>
                <Td className="text-slate-600">{t(KIND_LABEL[s.kind])}</Td>
                <Td className="tabular-nums text-slate-600">{s._count.orders}</Td>
                <Td className="text-slate-600">
                  {!api ? (
                    <span className="text-slate-300">{t('not needed')}</span>
                  ) : s.tokenHash ? (
                    <>
                      <span className="font-mono text-xs">…{s.tokenLast4}</span>
                      <div className="text-xs text-slate-500">{t('issued {date}', { date: fmtDate(s.tokenCreatedAt) })}</div>
                      {overlap && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-amber-700">
                          {t('Previous token valid until {date}', { date: fmtDateTime(s.prevTokenExpiresAt) })}
                          <ActionButton action={revokePreviousTokenAction.bind(null, s.id)} size="sm" variant="ghost" confirm={t('Stop accepting the previous token now?')}>
                            {t('Revoke now')}
                          </ActionButton>
                        </div>
                      )}
                    </>
                  ) : (
                    <Badge tone="amber">{t('No token yet')}</Badge>
                  )}
                </Td>
                <Td>{s.isActive ? <Badge tone="green">{t('Active')}</Badge> : <Badge tone="red">{t('Switched off')}</Badge>}</Td>
                <Td>
                  <div className="flex flex-wrap items-start justify-end gap-1.5">
                    {api && <TokenButton action={rotateTokenAction.bind(null, s.id)} hasToken={!!s.tokenHash} sourceName={t(s.name)} />}
                    <Modal trigger={t('Edit')} title={t('Edit {name}', { name: t(s.name) })} size="sm">
                      <ActionForm action={updateLeadSourceAction.bind(null, s.id)} keepValues className="space-y-4">
                        <div>
                          <Label htmlFor={`src-${s.id}`}>{t('Name')}</Label>
                          <Input id={`src-${s.id}`} name="name" defaultValue={s.name} required />
                          <FieldError name="name" />
                        </div>
                        <Checkbox name="isActive" defaultChecked={s.isActive} disabled={s.kind === 'MANUAL'} label={t('Active. Untick to stop accepting leads from this source; its token is refused at once.')} />
                        {s.kind === 'MANUAL' && <input type="hidden" name="isActive" value="on" />}
                        <FormMessage />
                        <div className="flex justify-end gap-2">
                          <CancelButton />
                          <SubmitButton>{t('Save')}</SubmitButton>
                        </div>
                      </ActionForm>
                    </Modal>
                  </div>
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
