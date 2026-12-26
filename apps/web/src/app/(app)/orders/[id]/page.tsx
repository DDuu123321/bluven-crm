import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  NotFoundError,
  REFUND_LABEL,
  STAGE_HINT,
  can,
  canCancel,
  canEditOrder,
  canHold,
  canMarkLost,
  editBlockReason,
  formatAddress,
  fullName,
  getOrderHeader,
  getSettings,
  idleDays,
  isIdleTrackedStage,
  isManager,
  isOrderStaff,
  isSalesEditableStage,
  isWithOperations,
  listSalespeople,
  orderNews,
  seesOperations,
  seesPricing,
  type OrderHeader,
} from '@bluven/core';
import { rich, t } from '#i18n';
import { ClaimLead } from '@/components/claim-lead';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { NewsAlert } from '@/components/customer-news';
import { OrderPricing } from '@/components/order-pricing';
import { Alert, Badge, Card, Input, Label, LinkButton, PageHeader, Select, StageBadge, StageTracker, Tabs, Textarea } from '@/components/ui';
import { fmtDate, fmtDateTime, inputDate, sentenceGap } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { assignOneAction, cancelOrderAction, dismissDuplicateAction, holdAction, intentAction, leadOriginAction, markLostAction, openJobAction, restoreLostAction, resumeAction } from './actions';
import { DealTab } from './deal';
import { DocumentsTab } from './documents';
import { EmailTab } from './email';
import { HandoffTab } from './handoff';
import { HistoryTab } from './history';
import { OperationsTab } from './operations';
import { OverviewTab } from './overview';

export const generateMetadata = pageTitle('Order');

const TABS = ['overview', 'email', 'documents', 'deal', 'pricing', 'handoff', 'operations', 'history'] as const;
type Tab = (typeof TABS)[number];

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  const { id } = await params;
  const sp = await searchParams;

  let header: OrderHeader;
  try {
    header = await getOrderHeader(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  // Operations, after-sales and finance have their own, narrower pages for an order.
  if (header.view === 'OPS') redirect(withParams(can(user, 'ops.handoffs') ? `/ops/orders/${id}` : `/support/orders/${id}`, { tab: one(sp.tab) }));
  if (header.view === 'FINANCE') redirect('/finance');

  const { order } = header;
  const access = { ownerId: order.ownerId, stage: order.stage, sideState: order.sideState, firstPushedAt: order.firstPushedAt, hasDepositRecord: header.deposit !== 'NONE' };
  const staff = isOrderStaff(user, order);
  const editable = canEditOrder(user, access);
  // Correcting a lead's details needs no more than that. Working on it needs the job to be open.
  const opened = !!order.openedAt;
  const workable = editable && opened;
  const withOps = isWithOperations(order.stage);
  // A manager who sells as well can take a lead from its own page, not only from the list.
  const claimable = !order.ownerId && !withOps && order.sideState !== 'LOST' && order.sideState !== 'CANCELLED' && can(user, 'leads.claim');
  // What operations has arranged is there to read from the first acceptance on, for the managers.
  // The salesperson does not follow it: they hear what they have to act on.
  const showOperations = !!order.handedOverAt && seesOperations(user);
  const manager = isManager(user);
  const showHistory = can(user, 'audit.view');
  // Whoever has only sold the job does not see what it costs, or what is left of it.
  const showPricing = seesPricing(user);
  const requested = one(sp.tab) as Tab | undefined;
  const tab: Tab = requested && TABS.includes(requested) && (requested !== 'history' || showHistory) && (requested !== 'pricing' || showPricing) && (requested !== 'operations' || showOperations) ? requested : 'overview';
  const base = `/orders/${order.id}`;
  const stateInput = { stage: order.stage, sideState: order.sideState, deposit: header.deposit };
  const now = new Date();
  const idle = order.ownerId && order.sideState === 'NONE' && isIdleTrackedStage(order.stage) ? Math.floor(idleDays(order.lastStaffActivityAt, now)) : 0;

  const idleThreshold = (await getSettings(ctx.db)).idle.remindOwnerDays;
  const [news, salespeople, lostReasons, origins, lastReturn] = await Promise.all([
    // What the customer sent that this person was told about and has not looked at. Being here is looking at it.
    orderNews(ctx, [order.id]).then((found) => found.get(order.id)),
    manager ? listSalespeople(ctx.db) : Promise.resolve([]),
    staff ? ctx.db.lostReason.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }) : Promise.resolve([]),
    staff ? ctx.db.leadOrigin.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }) : Promise.resolve([]),
    order.stage === 'RETURNED' ? ctx.db.handoffPackage.findFirst({ where: { orderId: order.id, decision: 'RETURNED' }, orderBy: { version: 'desc' }, include: { decidedBy: { select: { name: true } } } }) : Promise.resolve(null),
  ]);
  const tomorrow = inputDate(new Date(now.getTime() + 86_400_000));

  return (
    <>
      <PageHeader
        back={{ href: order.ownerId || !manager ? '/orders' : '/orders/unassigned', label: order.ownerId || !manager ? t('Orders') : t('Unassigned leads') }}
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {fullName(order.customer)}
            <span className="text-sm font-normal text-slate-500">{order.orderNo}</span>
            <StageBadge stage={order.stage} sideState={order.sideState} />
          </span>
        }
        description={
          <>
            {[
              formatAddress(order.property) || t('No address yet'),
              order.owner ? t('Salesperson: {name}', { name: order.owner.name }) : t('Unassigned'),
              t('Lead source: {source}', { source: order.leadOrigin ? `${t(order.leadOrigin.label)}${order.leadOriginNote ? ` (${order.leadOriginNote})` : ''}` : opened ? t('not recorded') : t('asked for when the job is opened') }),
            ].join(' · ')}
          </>
        }
        actions={
          staff && (
            <>
              {manager && (
                <Modal trigger={order.ownerId ? t('Reassign') : t('Assign')} title={order.ownerId ? t('Reassign this order') : t('Assign this lead')} variant={order.ownerId ? 'secondary' : 'primary'}>
                  <ActionForm action={assignOneAction.bind(null, order.id)} className="space-y-4">
                    {!order.ownerId && <input type="hidden" name="fromPool" value="1" />}
                    <div>
                      <Label htmlFor="assign-owner">{t('Salesperson')}</Label>
                      <Select id="assign-owner" name="ownerId" required defaultValue="">
                        <option value="" disabled>
                          {t('Choose a salesperson')}
                        </option>
                        {salespeople
                          .filter((s) => s.id !== order.ownerId)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {t('{name} ({openOrders} open)', { name: s.name, openOrders: s.openOrders })}
                            </option>
                          ))}
                        {order.ownerId && <option value="__pool__">{t('Return to the unassigned pool')}</option>}
                      </Select>
                      <FieldError name="ownerId" />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{order.ownerId ? t('Reassign') : t('Assign')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
              {claimable && <ClaimLead id={order.id} name={fullName(order.customer)} opened={opened} origins={origins} variant="secondary" size="md" />}
              {opened && editable && (
                <Modal trigger={order.leadOrigin ? t('Lead source') : t('Record the lead source')} title={t('Where this customer came from')} description={t('Partners are paid by this. Correct it when it turns out to be wrong.')}>
                  <ActionForm action={leadOriginAction.bind(null, order.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="origin-id">{t('Lead source')}</Label>
                      <Select id="origin-id" name="leadOriginId" required defaultValue={origins.some((o) => o.id === order.leadOriginId) ? (order.leadOriginId ?? '') : ''}>
                        <option value="" disabled>
                          {t('Choose where the customer came from')}
                        </option>
                        {origins.map((o) => (
                          <option key={o.id} value={o.id}>
                            {t(o.label)}
                          </option>
                        ))}
                      </Select>
                      <FieldError name="leadOriginId" />
                    </div>
                    <div>
                      <Label htmlFor="origin-note" optional>
                        {t('Who exactly')}
                      </Label>
                      <Input id="origin-note" name="leadOriginNote" maxLength={200} defaultValue={order.leadOriginNote} placeholder={t('The partner, or the person who referred them')} />
                      <FieldError name="leadOriginNote" />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Save')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
              {order.sideState === 'ON_HOLD' && <ActionButton action={resumeAction.bind(null, order.id)}>{t('Take off hold')}</ActionButton>}
              {order.sideState === 'LOST' && can(user, 'orders.restoreLost') && <ActionButton action={restoreLostAction.bind(null, order.id)}>{t('Restore')}</ActionButton>}
              {canHold(stateInput).ok && (
                <Modal trigger={t('Put on hold')} title={t('Put this order on hold')} description={t('For a customer who asks to be contacted later. Idle reminders pause until the date you set.')}>
                  <ActionForm action={holdAction.bind(null, order.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="hold-until">{t('Follow up on')}</Label>
                      <Input id="hold-until" name="until" type="date" required min={tomorrow} className="max-w-48" />
                      <p className="mt-1 text-xs text-slate-500">{t('On this day the order comes off hold and you get a task to follow up.')}</p>
                      <FieldError name="until" />
                    </div>
                    <div>
                      <Label htmlFor="hold-note" optional>
                        {t('Why')}
                      </Label>
                      <Textarea id="hold-note" name="note" rows={2} />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Put on hold')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
              {canMarkLost(stateInput).ok && (
                <Modal trigger={t('Mark as lost')} title={t('Mark this order as lost')} variant="danger">
                  <ActionForm action={markLostAction.bind(null, order.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="lost-reason">{t('Reason')}</Label>
                      <Select id="lost-reason" name="reasonId" required defaultValue="">
                        <option value="" disabled>
                          {t('Choose a reason')}
                        </option>
                        {lostReasons.map((r) => (
                          <option key={r.id} value={r.id}>
                            {t(r.label)}
                          </option>
                        ))}
                      </Select>
                      <FieldError name="reasonId" />
                    </div>
                    <div>
                      <Label htmlFor="lost-note" optional>
                        {t('Details')}
                      </Label>
                      <Textarea id="lost-note" name="note" rows={3} placeholder={t('Anything worth knowing if the customer comes back')} />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton variant="danger">{t('Mark as lost')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
              {canCancel(stateInput).ok && (!withOps || manager) && (
                <Modal trigger={t('Cancel order')} title={t('Cancel this order')} variant="danger" description={t('For a customer who pulls out after paying a deposit.')}>
                  <ActionForm action={cancelOrderAction.bind(null, order.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="cancel-note">{t('Why is the order being cancelled?')}</Label>
                      <Textarea id="cancel-note" name="note" rows={3} required />
                      <FieldError name="note" />
                    </div>
                    <div>
                      <Label htmlFor="cancel-refund">{t('Deposit refund')}</Label>
                      <Select id="cancel-refund" name="refundStatus" required defaultValue="">
                        <option value="" disabled>
                          {t('Choose')}
                        </option>
                        <option value="PENDING">{t('{status} (finance will be notified)', { status: t(REFUND_LABEL.PENDING) })}</option>
                        <option value="NOT_REQUIRED">{t(REFUND_LABEL.NOT_REQUIRED)}</option>
                        <option value="REFUNDED">{t(REFUND_LABEL.REFUNDED)}</option>
                      </Select>
                      <FieldError name="refundStatus" />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton>{t('Keep the order')}</CancelButton>
                      <SubmitButton variant="danger">{t('Cancel order')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
            </>
          )
        }
      />

      <div className="mb-4 space-y-2">
        <Card className="px-4 py-3">
          <StageTracker stage={order.stage} />
        </Card>
        <NewsAlert news={news} mailHref={tab === 'email' ? undefined : `${base}?tab=email`} />
        {one(sp.notice) === 'merged' && <Alert tone="blue">{t('This enquiry matched an order that is already in progress, so it was added to this order’s timeline instead of creating a second one.')}</Alert>}
        {!order.ownerId && manager && order.sideState === 'NONE' && !withOps && <Alert tone="amber">{opened
              ? claimable ? t('Nobody is working on this order yet. Assign it to a salesperson, or take it over yourself.') : t('Nobody is working on this order yet. Assign it to a salesperson.')
              : claimable ? t('Nobody is working on this lead yet. Assign it to a salesperson, or open the job and it is yours.') : t('Nobody is working on this lead yet. Assign it to a salesperson.')}</Alert>}
        {staff && !opened && order.ownerId && order.sideState === 'NONE' && (
          <Card className="px-4 py-4 ring-2 ring-brand-200">
            <h2 className="text-sm font-semibold text-slate-900">{t('Open this job')}</h2>
            <p className="mt-0.5 max-w-3xl text-sm text-slate-600">
              {order.ownerId === user.id ? t('Until it is opened this is only a lead: nothing can be recorded on it. Opening it makes it your job, and asks where the customer came from. Partners are paid by that, so choose with care.') : t('Until it is opened this is only a lead: nothing can be recorded on it. Opening it makes it {name}’s job, and asks where the customer came from. Partners are paid by that, so choose with care.', { name: order.owner?.name ?? t('the salesperson') })}
            </p>
            <ActionForm action={openJobAction.bind(null, order.id)} className="mt-3 flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor="open-origin">{t('Lead source')}</Label>
                <Select id="open-origin" name="leadOriginId" required defaultValue="" className="min-w-56">
                  <option value="" disabled>
                    {t('Choose where the customer came from')}
                  </option>
                  {origins.map((o) => (
                    <option key={o.id} value={o.id}>
                      {t(o.label)}
                    </option>
                  ))}
                </Select>
                <FieldError name="leadOriginId" />
              </div>
              <div className="min-w-56 flex-1">
                <Label htmlFor="open-note" optional>
                  {t('Who exactly')}
                </Label>
                <Input id="open-note" name="leadOriginNote" maxLength={200} placeholder={t('The partner, or the person who referred them')} />
                <FieldError name="leadOriginNote" />
              </div>
              <SubmitButton>{t('Open job')}</SubmitButton>
              <FormMessage className="basis-full" />
            </ActionForm>
          </Card>
        )}
        {staff && opened && order.sideState === 'NONE' && isSalesEditableStage(order.stage) && order.stage !== 'RETURNED' && order.stage !== 'NEW' && (
          <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className="text-sm text-slate-700">
              <span className="font-medium text-slate-900">{t('Next:')}</span>
              {sentenceGap()}
              {t(STAGE_HINT[order.stage])}
            </p>
            <div className="flex flex-wrap gap-2">
              {order.stage === 'FOLLOW_UP' && (
                <ActionButton action={intentAction.bind(null, order.id, 'DESIGN')} variant="primary" size="sm">
                  {t('The customer wants a proposal')}
                </ActionButton>
              )}
              {order.stage === 'DESIGN' && (
                <>
                  <LinkButton href={`${base}?tab=deal`} variant="primary" size="sm">
                    {t('Design and proposal')}
                  </LinkButton>
                  <ActionButton action={intentAction.bind(null, order.id, 'FOLLOW_UP')} size="sm">
                    {t('Back to following up')}
                  </ActionButton>
                </>
              )}
              {order.stage === 'PROPOSAL_SENT' && (
                <LinkButton href={`${base}?tab=deal`} variant="primary" size="sm">
                  {t('Record the deposit')}
                </LinkButton>
              )}
              {order.stage === 'DEPOSIT_PAID' && (
                <LinkButton href={`${base}?tab=handoff`} variant="primary" size="sm">
                  {t('Complete the folder and push')}
                </LinkButton>
              )}
            </div>
          </Card>
        )}
        {manager && order.possibleDuplicateOf && !order.duplicateDismissedAt && (
          <Alert tone="amber" title={t('Possible duplicate')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {rich(t('Looks related to <a>{orderNo}</a> ({name}, {owner}): same address or shared contact details, but not clearly the same person.', { orderNo: order.possibleDuplicateOf.orderNo, name: fullName(order.possibleDuplicateOf.customer), owner: order.possibleDuplicateOf.owner?.name ?? t('unassigned') }), {
                  a: (text) => (
                <Link href={`/orders/${order.possibleDuplicateOf!.id}`} className="font-medium underline">
                  {text}
                </Link>
              ),
                })}
              </span>
              <ActionButton action={dismissDuplicateAction.bind(null, order.id)} size="sm">
                {t('Not a duplicate')}
              </ActionButton>
            </div>
          </Alert>
        )}
        {order.stage === 'RETURNED' && order.sideState === 'NONE' && lastReturn && (
          <Alert tone="red" title={lastReturn.acceptedAt ? lastReturn.decidedBy ? t('Returned by operations ({name}) on {date}', { name: lastReturn.decidedBy.name, date: fmtDate(lastReturn.decidedAt) }) : t('Returned by operations on {date}', { date: fmtDate(lastReturn.decidedAt) }) : lastReturn.decidedBy ? t('Refused by operations ({name}) on {date}', { name: lastReturn.decidedBy.name, date: fmtDate(lastReturn.decidedAt) }) : t('Refused by operations on {date}', { date: fmtDate(lastReturn.decidedAt) })}>
            <p className="whitespace-pre-wrap">{lastReturn.returnReason}</p>
            <p className="mt-1">
              {rich(t('Sort it out, then push again from the <a>Handoff</a> tab.'), {
                a: (text) => (
                <Link href={`${base}?tab=handoff`} className="font-medium underline">
                  {text}
                </Link>
              ),
              })}
            </p>
          </Alert>
        )}
        {order.stage === 'PUSHED' && order.sideState === 'NONE' && <Alert tone="amber">{t('Pushed to operations on {date}, who have not accepted it yet. It can be changed again if they refuse it.', { date: fmtDateTime(order.pushedAt) })}</Alert>}
        {withOps && order.sideState === 'NONE' && (
          <Alert tone={order.stage === 'INSTALLED' ? 'amber' : 'green'}>
            {order.stage === 'IN_PROGRESS' && t('Accepted by operations on {date}. They arrange the installation with the customer from here.', { date: fmtDate(order.handedOverAt) })}
            {order.stage === 'INSTALLED' &&
              (showOperations ? t('The installation was done on {date}. The balance is asked for once the certificate of compliance is on file.', { date: fmtDate(order.jobDoneAt) }) : t('The installation was done on {date}. The balance is asked for once the certificate of compliance is on file: you are told then, and find the certificate under Documents to pass on to the customer.', { date: fmtDate(order.jobDoneAt) }))}
            {order.stage === 'COMPLETED' && t('The final payment arrived and the job was closed on {date}.', { date: fmtDate(order.completedAt) })}
            {sentenceGap()}
            {showOperations && (
              <>
                {rich(t('<a>See how it stands with operations</a>.'), {
                  a: (text) => (
                    <Link href={`${base}?tab=operations`} className="font-medium underline">
                      {text}
                    </Link>
                  ),
                })}
                {sentenceGap()}
              </>
            )}
            {t('You can still add notes and write to the customer.')}
          </Alert>
        )}
        {order.sideState === 'ON_HOLD' && (
          <Alert tone="amber" title={t('On hold until {date}', { date: fmtDate(order.onHoldUntil) })}>
            {order.onHoldNote}
          </Alert>
        )}
        {order.sideState === 'LOST' && (
          <Alert tone="red" title={t('Lost: {label}', { label: t(order.lostReason?.label ?? 'no reason recorded') })}>
            {order.lostNote}
            {!can(user, 'orders.restoreLost') && <p className="mt-1">{t('A manager can restore it if the customer comes back.')}</p>}
          </Alert>
        )}
        {order.sideState === 'CANCELLED' && (
          <Alert tone="red" title={t('Cancelled on {date}', { date: fmtDate(order.cancelledAt) })}>
            <p className="whitespace-pre-wrap">{order.cancelNote}</p>
            <p className="mt-1">
              {t('Refund:')}{' '}<Badge tone={order.refundStatus === 'PENDING' ? 'amber' : 'slate'}>{t(REFUND_LABEL[order.refundStatus])}</Badge>
            </p>
          </Alert>
        )}
        {idle >= idleThreshold && <Alert tone="amber">{t('No activity has been recorded on this order for {idle} days.', { idle })}</Alert>}
        {staff && !editable && order.stage !== 'PUSHED' && !withOps && order.sideState === 'NONE' && <Alert tone="slate">{editBlockReason(order)}</Alert>}
      </div>

      <Tabs
        current={tab}
        tabs={[
          { key: 'overview', label: t('Overview'), href: base },
          { key: 'email', label: t('Email|letters'), href: `${base}?tab=email`, fresh: news?.mail, freshTitle: t('Unread e-mail from the customer') },
          { key: 'documents', label: t('Documents'), href: `${base}?tab=documents` },
          { key: 'deal', label: t('Proposal & deposit'), href: `${base}?tab=deal` },
          ...(showPricing ? [{ key: 'pricing', label: t('Pricing'), href: `${base}?tab=pricing` }] : []),
          { key: 'handoff', label: t('Handoff'), href: `${base}?tab=handoff` },
          ...(showOperations ? [{ key: 'operations', label: t('Operations'), href: `${base}?tab=operations` }] : []),
          ...(showHistory ? [{ key: 'history', label: t('History'), href: `${base}?tab=history` }] : []),
        ]}
      />

      {tab === 'overview' && <OverviewTab ctx={ctx} header={header} editable={editable} staff={staff} opened={opened} />}
      {tab === 'email' && <EmailTab ctx={ctx} header={header} staff={staff && opened} editable={workable} />}
      {tab === 'documents' && <DocumentsTab ctx={ctx} header={header} editable={workable} staff={staff} />}
      {tab === 'deal' && <DealTab ctx={ctx} header={header} editable={workable} staff={staff} manager={manager} />}
      {tab === 'pricing' && showPricing && <OrderPricing ctx={ctx} orderId={order.id} />}
      {tab === 'handoff' && <HandoffTab ctx={ctx} header={header} editable={workable} staff={staff} />}
      {tab === 'operations' && showOperations && <OperationsTab ctx={ctx} user={user} orderId={order.id} />}
      {tab === 'history' && showHistory && <HistoryTab ctx={ctx} orderId={order.id} />}
    </>
  );
}
