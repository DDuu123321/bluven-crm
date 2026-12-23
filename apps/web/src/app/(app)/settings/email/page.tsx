import { notFound } from 'next/navigation';
import { getConfig, isManager } from '@bluven/core';
import { MAILBOX_SCOPE_LABEL, ZOHO_SCOPES, getMailPause, listMailboxes, zohoSettings } from '@bluven/integrations';
import { t } from '#i18n';
import { ActionButton } from '@/components/client';
import { Alert, Badge, Card, CardBody, CardHeader, Dl, EmptyState, PageHeader, Table, Td } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { disconnectMailboxAction } from '../../account/email/actions';

export const generateMetadata = pageTitle('Email');

export default async function EmailSettingsPage() {
  const { user, ctx } = await requireSession();
  if (!isManager(user)) notFound();
  const config = getConfig();
  const settings = zohoSettings();
  const [mailboxes, pause] = await Promise.all([listMailboxes(ctx), getMailPause(ctx.db)]);
  const paused = pause && pause.until > new Date() ? pause : null;

  return (
    <>
      <PageHeader title={t('Email')} description={t('Everybody who writes to customers connects their own Zoho mailbox. E-mail with known customers then appears on their orders, and messages written in the CRM go out from the writer’s own address. What customers write to the after-sales mailbox opens a request.')} />
      {!settings && (
        <div className="mb-4">
          <Alert tone="amber" title={t('E-mail is not set up yet')}>
            {t('Set ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET in the server environment and restart the web and worker processes. Until then nobody can connect a mailbox; everything else works as before.')}
          </Alert>
        </div>
      )}
      {paused && (
        <div className="mb-4">
          <Alert tone="amber" title={t('Reading mailboxes is paused until {date}', { date: fmtDateTime(paused.until) })}>
            {t('{reason} Nothing is lost: when reading starts again it picks up where it stopped. What people write in the CRM still goes out; the e-mails customers receive by themselves wait until then.', { reason: paused.reason || t('The mail service asked the CRM to wait.') })}
          </Alert>
        </div>
      )}
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('Connection')} />
          <CardBody>
            <Dl
              rows={[
                [t('Client id and secret'), settings ? <Badge key="a" tone="green">{t('Entered')}</Badge> : <Badge key="a" tone="amber">{t('Missing')}</Badge>],
                [t('Zoho sign-in'), config.zoho.accountsUrl],
                [t('Zoho Mail'), config.zoho.mailUrl],
                [t('Mailboxes connected'), String(mailboxes.length)],
                [t('Requests to Zoho'), t('at most {requestsPerMinute} a minute', { requestsPerMinute: config.zoho.requestsPerMinute })],
              ]}
            />
            {settings && <p className="mt-3 text-xs text-slate-500">{t('“Entered” means both values are set on the server. Whether Zoho accepts them shows when the first person connects a mailbox.')}</p>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('Setting it up in Zoho')} />
          <CardBody className="space-y-2 text-sm text-slate-600">
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>
                {t('Open Zoho’s API console for the Australian data centre (api-console.zoho.com.au) and add a client of the type “Server-based Applications”.')}
              </li>
              <li>
                {t('As the authorised redirect address enter')}
                <code className="mt-1 block rounded bg-slate-100 px-2 py-1 font-mono text-xs break-all text-slate-900">{config.appUrl}/api/zoho/callback</code>
              </li>
              <li>{t('Put the client id and the client secret Zoho shows in ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET.')}</li>
              <li>{t('Everyone in sales and operations, and every manager, then opens their name at the top right, chooses “Mailbox” and connects their own.')}</li>
              <li>{t('Whoever looks after customers after the sale connects the mailbox customers write to, support@ for example, in the same way. If that address is an alias of their own mailbox or a group, they enter it on that page.')}</li>
            </ol>
            <p>
              {t('The CRM asks each person for these permissions and no others:')}{' '}<span className="font-mono text-xs text-slate-900">{ZOHO_SCOPES.join(', ')}</span>.
            </p>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader title={t('Connected mailboxes')} />
        {mailboxes.length === 0 ? (
          <EmptyState title={t('Nobody has connected a mailbox yet')}>{t('Salespeople connect their own under their name at the top right.')}</EmptyState>
        ) : (
          <Table head={[t('Person'), t('Mailbox'), t('Keeps'), t('Connected'), t('Last read'), t('Status'), '']}>
            {mailboxes.map((m) => (
              <tr key={m.userId}>
                <Td className="font-medium text-slate-900">{m.userName}</Td>
                <Td>
                  {m.address}
                  {m.supportAddress && <div className="text-xs text-slate-500">{m.supportAddress === m.address ? t('For after-sales') : t('For after-sales: {address}', { address: m.supportAddress })}</div>}
                </Td>
                <Td className="text-slate-600">{t(MAILBOX_SCOPE_LABEL[m.scope])}</Td>
                <Td className="whitespace-nowrap text-slate-600">{fmtDateTime(m.connectedAt)}</Td>
                <Td className="whitespace-nowrap text-slate-600">{m.lastOkAt ? fmtDateTime(m.lastOkAt) : t('not yet')}</Td>
                <Td>
                  {m.needsReconnect ? <Badge tone="red">{t('Needs connecting again')}</Badge> : m.lastError ? <Badge tone="amber">{t('Last read failed')}</Badge> : <Badge tone="green">{t('Working')}</Badge>}
                  {m.lastError && <div className="mt-1 max-w-xs text-xs text-slate-500">{m.lastError}</div>}
                  {m.unreadable.length > 0 && (
                    <div className="mt-1 max-w-xs text-xs text-amber-700">
                      {m.unreadable.length === 1 ? t('{n} message could not be read and was left in the mailbox.', { n: m.unreadable.length }) : t('{n} messages could not be read and were left in the mailbox.', { n: m.unreadable.length })}
                    </div>
                  )}
                </Td>
                <Td className="text-right">
                  <ActionButton action={disconnectMailboxAction.bind(null, m.userId)} variant="link" confirm={t('Disconnect {address}? {userName} will have to connect it again to read or send customer e-mail in the CRM.', { address: m.address, userName: m.userName })}>
                    {t('Disconnect')}
                  </ActionButton>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
