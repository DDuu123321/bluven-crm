import { can } from '@bluven/core';
import { MAILBOX_SCOPE_LABEL, getOwnMailbox, zohoSettings } from '@bluven/integrations';
import { retell, t } from '#i18n';
import { ActionButton, ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Alert, Badge, Card, CardBody, CardHeader, Dl, Input, Label, PageHeader, buttonClass } from '@/components/ui';
import { fmtDateTime, sentenceGap } from '@/lib/fmt';
import { one } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { checkSenderAction, disconnectMailboxAction, setMailboxScopeAction } from './actions';
import { MailCheckResult } from './check';

export const generateMetadata = pageTitle('Your mailbox');

const PROBLEMS: Record<string, string> = {
  setup: 'E-mail is not set up on this server yet. An administrator has to add the Zoho client id and secret first.',
  role: 'Only sales, managers and operations connect a mailbox.',
  state: 'The answer from Zoho did not match a request from this browser. Please try again.',
  declined: 'Zoho did not grant access. Nothing was connected.',
  taken: 'That mailbox is already connected by another user of the CRM.',
  refused: 'Zoho did not accept the sign-in. Please try again.',
  incomplete: 'Zoho did not grant lasting access. Please try again and accept the request.',
  settings: 'Zoho does not accept the settings this server has for it: the client id, the client secret or the address of the data centre. Trying again will not help. Please tell your administrator.',
  wait: 'Zoho asked us to wait before trying again. Please connect in about ten minutes.',
  failed: 'Something went wrong while connecting. Please try again.',
};

export default async function EmailAccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  const sp = await searchParams;
  const configured = !!zohoSettings();
  const allowed = can(user, 'mail.connect');
  const operations = can(user, 'ops.handoffs');
  // Whatever the person's role is now: a mailbox that is still connected is theirs to see and to disconnect.
  const mailbox = await getOwnMailbox(ctx);
  const problem = PROBLEMS[one(sp.problem) ?? ''];

  return (
    <>
      <PageHeader
        title={t('Your mailbox')}
        description={t('Connect your own Zoho mailbox and your e-mail with customers appears on their orders. You write from the CRM, the message goes out from your address and sits in your sent folder as usual.')}
      />
      <div className="mb-4 space-y-2">
        {one(sp.connected) && mailbox && <Alert tone="green">{t('Connected. E-mail with your customers from the last two weeks appears on their orders within a few minutes.')}</Alert>}
        {problem && <Alert tone="red">{t(problem)}</Alert>}
        {!configured && <Alert tone="amber">{t('E-mail is not set up on this server yet. An administrator has to add the Zoho client id and secret (Administration, then Email).')}</Alert>}
        {mailbox?.needsReconnect && (
          <Alert tone="red" title={t('Your mailbox has to be connected again')}>
            {t('Zoho no longer accepts the CRM’s access to {address}. Customer e-mails are not reaching their orders until you connect it again.', { address: mailbox.address })}
          </Alert>
        )}
      </div>

      <Card className="max-w-2xl">
        <CardHeader title={mailbox ? mailbox.address : t('No mailbox connected')} />
        <CardBody className="space-y-4">
          {mailbox ? (
            <Dl
              rows={[
                [t('Status'), mailbox.needsReconnect ? <Badge key="s" tone="red">{t('Needs connecting again')}</Badge> : mailbox.lastError ? <Badge key="s" tone="amber">{t('Last read failed')}</Badge> : <Badge key="s" tone="green">{t('Connected')}</Badge>],
                [t('Connected'), fmtDateTime(mailbox.connectedAt)],
                [t('Last read'), mailbox.lastOkAt ? fmtDateTime(mailbox.lastOkAt) : t('not yet, the first read starts within a minute')],
                ...(mailbox.lastError && !mailbox.needsReconnect ? [[t('Problem'), <span key="e" className="text-amber-700">{retell(mailbox.lastError)}</span>] as [string, React.ReactNode]] : []),
              ]}
            />
          ) : (
            <p className="text-sm text-slate-600">{t('Nothing is read and nothing can be sent from the CRM until you connect your mailbox.')}</p>
          )}
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
            <li>{t('Only e-mail to or from customers who are in the CRM is kept. Everything else in your mailbox is left alone and is not stored.')}</li>
            <li>{t('The CRM reads your inbox, your sent folder and folders of your own. It does not delete, move or mark anything.')}</li>
            <li>{t('You can disconnect at any time. What is already on customers’ orders stays there.')}</li>
          </ul>
          {((allowed && configured) || mailbox) && (
            <div className="flex flex-wrap items-center gap-3">
              {allowed && configured && (
                /* A plain link: the browser has to leave for Zoho's own sign-in page. */
                <a href="/api/zoho/connect" className={buttonClass(mailbox && !mailbox.needsReconnect ? 'secondary' : 'primary')}>
                  {mailbox ? t('Connect again') : t('Connect Zoho Mail')}
                </a>
              )}
              {mailbox && (
                <ActionButton action={disconnectMailboxAction.bind(null, undefined)} variant="link" confirm={t('Disconnect {address}? New e-mails will no longer reach the CRM and you will not be able to send from it.', { address: mailbox.address })}>
                  {t('Disconnect')}
                </ActionButton>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      {mailbox && (
        <Card className="mt-4 max-w-2xl">
          <CardHeader title={t('What is kept from this mailbox')} description={t('Your choice. It decides whose customers’ mail leaves your mailbox for the CRM, where the people working on those orders can read it.')} />
          <CardBody className="space-y-3 text-sm text-slate-700">
            <p>
              <span className="font-medium text-slate-900">{t('Now: {label}.', { label: t(MAILBOX_SCOPE_LABEL[mailbox.scope]) })}</span>
              {sentenceGap()}
              {mailbox.scope === 'OWN'
                ? operations
                  ? t('Only e-mail with customers whose order operations has accepted, or whom you have written to from the CRM. E-mail with anyone else stays in your mailbox.')
                  : t('Only e-mail with customers whose orders are or were yours, or whom you have written to from the CRM. E-mail with other salespeople’s customers stays in your mailbox.')
                : t('E-mail with anyone who is on a customer’s record, including customers other people work with. This is meant for a mailbox several people share.')}
            </p>
            {mailbox.scope === 'OWN' ? (
              <ActionButton
                action={setMailboxScopeAction.bind(null, 'ALL')}
                variant="secondary"
                size="sm"
                confirm={t('Keep e-mail with every customer in the CRM? Whoever works on a customer’s order will be able to read your e-mail with any address on that customer’s record, including addresses a colleague added. Choose this only for a mailbox that is shared anyway.')}
              >
                {t('Keep e-mail with every customer')}
              </ActionButton>
            ) : (
              <ActionButton action={setMailboxScopeAction.bind(null, 'OWN')} variant="secondary" size="sm" confirm={t('Keep only e-mail with the customers you work with from now on? What is already on other customers’ orders stays there.')}>
                {t('Keep only e-mail with the customers I work with')}
              </ActionButton>
            )}
          </CardBody>
        </Card>
      )}

      {mailbox && !mailbox.needsReconnect && (
        <Card className="mt-4 max-w-2xl">
          <CardHeader title={t('Is a customer’s e-mail missing?')} description={t('Enter the address it came from. The CRM looks in your mailbox, says where each message is or why it was left out, and goes through the last two weeks again.')} />
          <CardBody>
            <ActionForm action={checkSenderAction} keepValues className="space-y-3">
              <div>
                <Label htmlFor="check-address">{t('The customer’s e-mail address')}</Label>
                <div className="flex gap-2">
                  <Input id="check-address" name="address" type="email" autoComplete="off" required className="max-w-80" />
                  <SubmitButton variant="secondary" pendingLabel={t('Looking…')}>
                    {t('Look for it')}
                  </SubmitButton>
                </div>
                <FieldError name="address" />
              </div>
              <FormMessage />
              <MailCheckResult />
            </ActionForm>
          </CardBody>
        </Card>
      )}

      {mailbox && mailbox.unreadable.length > 0 && (
        <Card className="mt-4 max-w-2xl">
          <CardHeader title={t('Messages the CRM could not read')} description={t('They are still in your mailbox. The CRM tried several times and has stopped trying.')} />
          <ul className="divide-y divide-slate-100 text-sm">
            {mailbox.unreadable.slice(0, 20).map((m, i) => (
              <li key={i} className="px-4 py-2">
                <span className="font-medium text-slate-900">{m.subject || t('(no subject)')}</span>
                {m.at && <span className="ml-2 text-xs text-slate-500">{fmtDateTime(m.at)}</span>}
                <div className="text-xs text-slate-500">{m.error}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
