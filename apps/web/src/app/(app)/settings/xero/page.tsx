import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, getConfig, getXeroConnection, type XeroConnectionView } from '@bluven/core';
import { xeroSettings } from '@bluven/integrations';
import { retell, rich, t } from '#i18n';
import { ActionButton } from '@/components/client';
import { Alert, Badge, Card, CardBody, CardHeader, Dl, PageHeader, buttonClass } from '@/components/ui';
import { fmtDateTime } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { disconnectXeroAction, readXeroListsAction } from './actions';
import { XeroChoicesForm } from './choices';

export const generateMetadata = pageTitle('Xero');

const PROBLEMS: Record<string, string> = {
  state: 'The answer from Xero did not match a request from this browser. Please try again.',
  declined: 'Access was not allowed in Xero. Nothing was connected.',
  refused: 'Xero did not accept the sign-in. Please try again.',
  none: 'No organisation was chosen in Xero. Connect again and choose the company’s organisation.',
  rights: 'Xero does not let the person who signed in do this. Connect as somebody who is Standard, Adviser or Administrator there and may use connected apps.',
  settings: 'Xero does not accept the client id or the client secret of this server. Trying again will not help: check XERO_CLIENT_ID and XERO_CLIENT_SECRET.',
  later: 'Xero could not be reached, or asked us to wait. Please connect again in a few minutes.',
  failed: 'Something went wrong while connecting. Please try again.',
};

/** The company's accounts in Xero: the connection, and where the invoices of the CRM are booked there. */
export default async function XeroSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'admin.settings')) notFound();
  const sp = await searchParams;
  const configured = xeroSettings() !== null;
  const connection = await getXeroConnection(ctx);
  const connected = connection !== null && connection.connected;
  const problem = PROBLEMS[one(sp.problem) ?? ''];

  return (
    <>
      <PageHeader title="Xero" description={t('The invoices of the CRM are made in the company’s accounts in Xero as well, so that nobody types them again.')} />
      <div className="max-w-3xl space-y-4">
        {problem && <Alert tone="red">{t(problem)}</Alert>}
        {one(sp.connected) && connected && !connection.ready && <Alert tone="green">{t('Connected. Choose below where the invoices are booked. Until then none goes over.')}</Alert>}
        {one(sp.connected) && connected && connection.ready && <Alert tone="green">{t('Connected. What was waiting goes over within a few minutes.')}</Alert>}
        {configured && connected && connection.needsReconnect && (
          <Alert tone="red" title={t('Xero has to be connected again')}>
            {t('Xero no longer accepts the permission it gave. New invoices are noted and go over once it is connected again. The customers get theirs as before.')}
          </Alert>
        )}
        {connected && connection.isDemo && <Alert tone="amber">{t('This is Xero’s demo company, for trying things out. Connect the company’s own organisation before real invoices are made.')}</Alert>}
        {connected && connection.currency !== '' && connection.currency !== 'AUD' && (
          <Alert tone="amber">{t('This organisation keeps its accounts in {currency}. The invoices of the CRM are in Australian dollars.', { currency: connection.currency })}</Alert>
        )}

        {!configured ? <SetUp connection={connection} /> : <Connection connection={connection} />}

        {connected && (
          <Card id="booking">
            <CardHeader
              title={t('Where the invoices are booked')}
              description={t('Ask your accountant for the two accounts and tax rates.')}
              actions={
                configured && !connection.needsReconnect ? (
                  <ActionButton action={readXeroListsAction} size="sm">
                    {t('Read the accounts again')}
                  </ActionButton>
                ) : undefined
              }
            />
            <CardBody>
              {/* A new organisation, or new lists: the form starts anew. */}
              <XeroChoicesForm key={`${connection.connectedAt.getTime()}-${connection.listsReadAt?.getTime() ?? 0}`} lists={connection.lists} choices={connection.choices} />
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title={t('How it works')} />
          <CardBody>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-600">
              <li>{t('An invoice made in the CRM is in Xero a minute later, with the same number, date and amounts. Do not type it there by hand as well.')}</li>
              <li>{t('One that is voided in the CRM is deleted in Xero while it is a draft, and voided once it is approved.')}</li>
              <li>{t('The customer gets the invoice from the CRM. Xero does not send it, and payments are matched to the bank in Xero as before.')}</li>
              <li>{t('Invoices from before the connection stay where they are. Finance can have each of them made in Xero, on the order’s page.')}</li>
            </ul>
          </CardBody>
        </Card>
      </div>
    </>
  );
}

/** What somebody has to do once at Xero and on the server, while the server has no access to Xero. */
function SetUp({ connection }: { connection: XeroConnectionView | null }) {
  const code = (text: React.ReactNode) => <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs break-all text-slate-900">{text}</code>;
  return (
    <Card>
      <CardHeader title={t('Setting it up')} description={connection ? t('The server had access to Xero before, and its settings are gone.') : t('Once, before the first connection.')} />
      <CardBody>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-600">
          <li>
            {rich(t('At <a>developer.xero.com</a>, under My Apps, add an app for your own organisation: a web app on the free plan, with this redirect address:'), {
              a: (text) => (
                <a href="https://developer.xero.com/app/manage" target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                  {text}
                </a>
              ),
            })}
            <span className="mt-1 block">{code(`${getConfig().appUrl}/api/xero/callback`)}</span>
          </li>
          <li>{rich(t('Put its client id and client secret into the server’s settings as <code>XERO_CLIENT_ID</code> and <code>XERO_CLIENT_SECRET</code>, and start the server again. Xero shows the secret once.'), { code })}</li>
          <li>{t('Come back to this page and connect.')}</li>
        </ol>
      </CardBody>
    </Card>
  );
}

/** The organisation that is connected, or the button that connects one. */
function Connection({ connection }: { connection: XeroConnectionView | null }) {
  // A plain link: the browser has to leave for Xero's own sign-in page.
  const connect = (label: string, variant: 'primary' | 'secondary') => (
    <a href="/api/xero/connect" className={buttonClass(variant)}>
      {label}
    </a>
  );
  if (!connection?.connected) {
    return (
      <Card>
        <CardHeader title={t('No organisation is connected')} />
        <CardBody className="space-y-4">
          <p className="text-sm text-slate-600">{t('Sign in to Xero, choose the company’s organisation and allow access. Whoever does it has to be Standard, Adviser or Administrator there and may use connected apps.')}</p>
          <p className="text-sm text-slate-600">{t('The CRM reads the accounts and tax rates, and makes invoices and the customers they are for. It does not see the bank.')}</p>
          {connection && connection.counts.waiting > 0 && <p className="text-sm text-amber-700">{connection.counts.waiting === 1 ? t('{n} invoice waits for the connection.', { n: connection.counts.waiting }) : t('{n} invoices wait for the connection.', { n: connection.counts.waiting })}</p>}
          {connect(t('Connect Xero'), 'primary')}
        </CardBody>
      </Card>
    );
  }
  const { counts } = connection;
  return (
    <Card>
      <CardHeader title={connection.name} />
      <CardBody className="space-y-4">
        <Dl
          rows={[
            [
              t('Status'),
              connection.needsReconnect ? (
                <Badge key="s" tone="red">{t('Needs connecting again')}</Badge>
              ) : connection.lastError ? (
                <Badge key="s" tone="amber">{t('Last try failed')}</Badge>
              ) : connection.ready ? (
                <Badge key="s" tone="green">{t('Connected')}</Badge>
              ) : (
                <Badge key="s" tone="amber">{t('Accounts not chosen')}</Badge>
              ),
            ],
            [t('Connected on'), connection.connectedBy ? t('{date}, by {name}', { date: fmtDateTime(connection.connectedAt), name: connection.connectedBy }) : fmtDateTime(connection.connectedAt)],
            ...(connection.lastError ? [[t('Problem'), <span key="e" className="text-amber-700">{retell(connection.lastError)}</span>] as [string, React.ReactNode]] : []),
            [
              t('Invoices'),
              <span key="i">
                {t('{there} in Xero, {waiting} on their way', { there: counts.there, waiting: counts.waiting })}
                {counts.stopped > 0 && (
                  <>
                    {' · '}
                    <Link href="/invoices?tab=made" className="font-medium text-red-700 hover:underline">
                      {counts.stopped === 1 ? t('{n} needs finance', { n: counts.stopped }) : t('{n} need finance', { n: counts.stopped })}
                    </Link>
                  </>
                )}
              </span>,
            ],
          ]}
        />
        <div className="flex flex-wrap items-center gap-3">
          {connect(t('Connect again'), connection.needsReconnect ? 'primary' : 'secondary')}
          <ActionButton action={disconnectXeroAction} variant="link" confirm={t('Disconnect {name}? New invoices no longer go to Xero. Those that are there stay there.', { name: connection.name })}>
            {t('Disconnect')}
          </ActionButton>
        </div>
      </CardBody>
    </Card>
  );
}
