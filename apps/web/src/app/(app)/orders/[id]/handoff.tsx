import Link from 'next/link';
import { getOrderHandoff, isWithOperations, readsOpsSide, type Ctx, type OrderHeader } from '@bluven/core';
import { assistantConfigured, foundAddresses, getAssistantSettings, storedBrief } from '@bluven/integrations';
import { pageLanguage, retell, rich, t } from '#i18n';
import { BriefCard } from '@/components/assistant';
import { ActionButton, ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { Alert, Badge, Card, CardBody, CardHeader, Label, Select, Textarea, cx } from '@/components/ui';
import { fmtDateTime, sentenceGap } from '@/lib/fmt';
import { handoffAction, withdrawPushAction, writeBriefAction } from './actions';
import { FoundLine } from './property';

export async function HandoffTab({ ctx, header, editable, staff }: { ctx: Ctx; header: OrderHeader; editable: boolean; staff: boolean }) {
  const { order } = header;
  const { checklist, packages } = await getOrderHandoff(ctx, order.id);
  const base = `/orders/${order.id}`;
  const accepted = isWithOperations(order.stage);
  const withOps = order.stage === 'PUSHED' || accepted;
  // Whether the job comes with a rebate is answered in the form that pushes, so it does not hold the button back.
  const folderComplete = checklist.items.every((i) => i.ok || i.key === 'rebate');
  const canPush = staff && editable && folderComplete && order.sideState === 'NONE' && (order.stage === 'DEPOSIT_PAID' || order.stage === 'RETURNED');
  // The e-mails that go to the customer once operations has the order need an address somebody has confirmed.
  const addresses = withOps ? [] : await ctx.db.customerEmail.findMany({ where: { customerId: order.customerId }, select: { email: true, unconfirmed: true } });
  const noConfirmedAddress = !withOps && !addresses.some((a) => !a.unconfirmed);
  // An address that was read in Pylon or on the bill only needs somebody to say that it is the one.
  const found = editable && checklist.items.some((i) => i.key === 'address' && !i.ok) ? (await foundAddresses(ctx, order.id)).filter((f) => f.whole && f.standing === 'FILLS') : [];
  const labelFor = new Map(checklist.items.map((i) => [i.key, i.label]));
  const latest = packages[0];
  const assistant = assistantConfigured();
  // Shortly after a push the brief is on its way; later, a missing one has to be asked for.
  const now = new Date();
  const assistantSettings = await getAssistantSettings(ctx.db);
  const briefOnItsWay = !!latest && assistant && latest.decision === 'PENDING' && now.getTime() - latest.pushedAt.getTime() < 10 * 60_000 && assistantSettings.autoBrief;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader
          title={t('The folder')}
          description={t('What has to be on file before the order can go to operations: the proposal the customer accepted, the proof of the deposit, the bill and the photos. And one answer: whether the job comes with a rebate.')}
          actions={checklist.complete ? <Badge tone="green">{t('Complete')}</Badge> : <Badge tone="amber">{t('{n} to go', { n: checklist.items.filter((i) => !i.ok).length })}</Badge>}
        />
        <ul className="divide-y divide-slate-100">
          {checklist.items.map((item) => {
            const href = item.key === 'address' || item.key === 'phone' ? base : item.key === 'rebate' ? `${base}?tab=handoff#handoff-rebate` : item.typeId ? `${base}?tab=documents#type-${item.key.replace('doc:', '')}` : `${base}?tab=deal`;
            return (
              <li key={item.key} className="flex items-start gap-3 px-5 py-3">
                <span
                  aria-hidden
                  className={cx('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold', item.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700')}
                >
                  {item.ok ? '✓' : '!'}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">
                    {t(item.label)}
                    <span className="sr-only">{item.ok ? t(': done') : t(': missing')}</span>
                  </p>
                  <p className="text-sm text-slate-500">{retell(item.detail)}</p>
                  {item.key === 'address' && !item.ok && found.map((f) => <FoundLine key={f.text} orderId={order.id} found={f} />)}
                </div>
                {!item.ok && editable && (
                  <Link href={href} className="shrink-0 text-xs font-medium text-brand-700 hover:underline">
                    {t('Fix')}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader
            title={t('Send to operations')}
            description={t('Operations cannot see this order until you push it. When they accept it they confirm that the deposit has arrived, and the customer gets a welcome e-mail. They send an order back only when they cannot sort something out without you.')}
          />
          <CardBody>
            {withOps ? (
              <Alert tone={accepted ? 'green' : 'amber'}>
                {accepted ? (
                  <>
                    {t('Accepted by operations on {date}.', { date: fmtDateTime(order.handedOverAt) })}
                    {sentenceGap()}
                    {readsOpsSide(ctx)
                      ? rich(t('<a>See how the job stands</a>.'), {
                          a: (text) => (
                            <Link href={`${base}?tab=operations`} className="font-medium underline">
                              {text}
                            </Link>
                          ),
                        })
                      : t('They arrange the installation with the customer from here.')}
                  </>
                ) : (
                  <>
                    {t('Pushed on {date}. Waiting for operations to accept it.', { date: fmtDateTime(order.pushedAt) })}
                    {/* Until they decide, the push can be taken back: it went too early, or it was the wrong order. */}
                    {staff && order.sideState === 'NONE' && (
                      <div className="mt-2">
                        <ActionButton size="sm" saysOnPage action={withdrawPushAction.bind(null, order.id)} confirm={t('Take {orderNo} back from operations? They are told, and you can push it again when it is ready.', { orderNo: order.orderNo })}>
                          {t('Withdraw the push')}
                        </ActionButton>
                      </div>
                    )}
                  </>
                )}
              </Alert>
            ) : !staff || !editable ? (
              <p className="text-sm text-slate-500">{t('This order cannot be pushed in its current state.')}</p>
            ) : (
              <ActionForm action={handoffAction.bind(null, order.id)} keepValues className="space-y-4">
                <div id="handoff-rebate">
                  <Label htmlFor="handoff-has-rebate">{t('Does this job come with a rebate?')}</Label>
                  <Select id="handoff-has-rebate" name="hasRebate" defaultValue={order.hasRebate === null ? '' : order.hasRebate ? 'yes' : 'no'}>
                    <option value="" disabled>
                      {t('Choose')}
                    </option>
                    <option value="yes">{t('Yes, there is a rebate to apply for')}</option>
                    <option value="no">{t('No rebate')}</option>
                  </Select>
                  <p className="mt-1 text-xs text-slate-500">{t('Operations plans what follows the installation by it.')}</p>
                  <FieldError name="hasRebate" />
                </div>
                <div>
                  <Label htmlFor="handoff-notes" optional>
                    {t('Notes for operations')}
                  </Label>
                  <Textarea
                    id="handoff-notes"
                    name="notes"
                    rows={5}
                    defaultValue={order.handoffNotes}
                    placeholder={t('Preferred install times, access, pets, anything promised to the customer, anything unusual about the site')}
                  />
                </div>
                {!folderComplete && <Alert tone="amber">{t('Complete the folder to enable the push.')}</Alert>}
                {noConfirmedAddress && (
                  <Alert tone="amber">
                    {addresses.length > 0
                      ? t('Nobody has confirmed that {email} is the customer’s address. Confirm it on the Overview tab, or the welcome e-mail will not go out when operations accepts.', { email: addresses[0]!.email })
                      : t('The customer has no e-mail address on record, so the welcome e-mail cannot go out when operations accepts. Add one on the Overview tab if they have one.')}
                  </Alert>
                )}
                {folderComplete && order.sideState === 'ON_HOLD' && <Alert tone="amber">{t('Take the order off hold before pushing it.')}</Alert>}
                <FormMessage />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton name="intent" value="push" pendingLabel={t('Sending…')} disabled={!canPush} title={canPush ? undefined : t('Complete the folder first')}>
                    {order.stage === 'RETURNED' ? t('Push to operations again') : t('Push to operations')}
                  </SubmitButton>
                  <SubmitButton name="intent" value="save" variant="secondary">
                    {t('Save without pushing')}
                  </SubmitButton>
                </div>
              </ActionForm>
            )}
          </CardBody>
        </Card>

        {latest && <BriefCard brief={storedBrief(latest.brief, pageLanguage())} writtenAt={latest.briefAt} available={assistant} automatic={briefOnItsWay} writesIn={assistantSettings.writesIn} write={staff ? writeBriefAction.bind(null, order.id) : undefined} orderId={order.id} />}

        {packages.length > 0 && (
          <Card>
            <CardHeader title={t('Submissions')} />
            <ul className="divide-y divide-slate-100">
              {packages.map((p) => (
                <li key={p.id} className="px-5 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{t('Submission {version}', { version: p.version })}</span>
                    <Badge tone={p.decision === 'ACCEPTED' ? 'green' : p.decision === 'RETURNED' ? 'red' : p.decision === 'PENDING' ? 'amber' : 'slate'}>
                      {p.decision === 'ACCEPTED' ? t('Accepted') : p.decision === 'RETURNED' ? t('Returned') : p.decision === 'PENDING' ? t('Waiting') : t('Withdrawn')}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {p.pushedBy ? p.decidedAt ? p.decision === 'ACCEPTED' ? p.decidedBy ? t('Pushed {date} by {name} · accepted {date2} by {name2}', { date: fmtDateTime(p.pushedAt), name: p.pushedBy.name, date2: fmtDateTime(p.decidedAt), name2: p.decidedBy.name }) : t('Pushed {date} by {name} · accepted {date2}', { date: fmtDateTime(p.pushedAt), name: p.pushedBy.name, date2: fmtDateTime(p.decidedAt) }) : p.decision === 'RETURNED' ? p.decidedBy ? t('Pushed {date} by {name} · returned {date2} by {name2}', { date: fmtDateTime(p.pushedAt), name: p.pushedBy.name, date2: fmtDateTime(p.decidedAt), name2: p.decidedBy.name }) : t('Pushed {date} by {name} · returned {date2}', { date: fmtDateTime(p.pushedAt), name: p.pushedBy.name, date2: fmtDateTime(p.decidedAt) }) : p.decidedBy ? t('Pushed {date} by {name} · withdrawn {date2} by {name2}', { date: fmtDateTime(p.pushedAt), name: p.pushedBy.name, date2: fmtDateTime(p.decidedAt), name2: p.decidedBy.name }) : t('Pushed {date} by {name} · withdrawn {date2}', { date: fmtDateTime(p.pushedAt), name: p.pushedBy.name, date2: fmtDateTime(p.decidedAt) }) : t('Pushed {date} by {name}', { date: fmtDateTime(p.pushedAt), name: p.pushedBy.name }) : p.decidedAt ? p.decision === 'ACCEPTED' ? p.decidedBy ? t('Pushed {date} · accepted {date2} by {name}', { date: fmtDateTime(p.pushedAt), date2: fmtDateTime(p.decidedAt), name: p.decidedBy.name }) : t('Pushed {date} · accepted {date2}', { date: fmtDateTime(p.pushedAt), date2: fmtDateTime(p.decidedAt) }) : p.decision === 'RETURNED' ? p.decidedBy ? t('Pushed {date} · returned {date2} by {name}', { date: fmtDateTime(p.pushedAt), date2: fmtDateTime(p.decidedAt), name: p.decidedBy.name }) : t('Pushed {date} · returned {date2}', { date: fmtDateTime(p.pushedAt), date2: fmtDateTime(p.decidedAt) }) : p.decidedBy ? t('Pushed {date} · withdrawn {date2} by {name}', { date: fmtDateTime(p.pushedAt), date2: fmtDateTime(p.decidedAt), name: p.decidedBy.name }) : t('Pushed {date} · withdrawn {date2}', { date: fmtDateTime(p.pushedAt), date2: fmtDateTime(p.decidedAt) }) : t('Pushed {date}', { date: fmtDateTime(p.pushedAt) })}
                  </p>
                  {p.returnReason && <p className="mt-1.5 rounded-md bg-red-50 px-3 py-2 whitespace-pre-wrap text-red-800">{p.returnReason}</p>}
                  {p.returnMissing.length > 0 && <p className="mt-1 text-xs text-slate-600">{t('Flagged: {returnMissing}', { returnMissing: p.returnMissing.map((k) => t(labelFor.get(k) ?? k)).join(t(', ')) })}</p>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
