import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { MapPin, Megaphone, UserRound } from 'lucide-react';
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
  formatCents,
  fullName,
  getOrderHeader,
  getOrderProgress,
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
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, MENU_ITEM_DANGER, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { NewsAlert } from '@/components/customer-news';
import { OrderPricing } from '@/components/order-pricing';
import { ProgressLinesCard } from '@/components/job-lines';
import { orderRelatedLinks } from '@/components/related';
import { MilestoneLine, StatusChip } from '@/components/status';
import { Alert, Badge, Card, EmptyState, Input, Label, LinkButton, RecordHeader, Select, Tabs, Textarea, cx } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly, inputDate, sentenceGap } from '@/lib/fmt';
import { one, withParams } from '@/lib/params';
import { pageTitle, requireSession } from '@/lib/session';
import { assignOneAction, cancelOrderAction, dismissDuplicateAction, holdAction, intentAction, leadOriginAction, markLostAction, openJobAction, restoreCancelledAction, restoreLostAction, resumeAction, sayBalancePaidAction, unsayBalancePaidAction } from './actions';
import { DealTab } from './deal';
import { DocumentsTab } from './documents';
import { EmailTab } from './email';
import { HandoffTab } from './handoff';
import { HistoryTab } from './history';
import { OperationsTab } from './operations';
import { OverviewTab } from './overview';

export const generateMetadata = pageTitle('Order');

const TABS = ['overview', 'progress', 'email', 'documents', 'deal', 'pricing', 'handoff', 'operations', 'history'] as const;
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
  // What operations has arranged is there to read from the first acceptance on. The managers read
  // all of it, with the notes and what the job costs. Whoever sold the job reads how far it is,
  // so that they can answer the customer: the goods, the date, the balance.
  const showOperations = !!order.handedOverAt && seesOperations(user);
  const showProgress = !!order.handedOverAt && !showOperations;
  const manager = isManager(user);
  const showHistory = can(user, 'audit.view');
  // Whoever has only sold the job does not see what it costs, or what is left of it.
  const showPricing = seesPricing(user);
  const requested = one(sp.tab) as Tab | undefined;
  const tab: Tab = requested && TABS.includes(requested) && (requested !== 'history' || showHistory) && (requested !== 'pricing' || showPricing) && (requested !== 'operations' || showOperations) && (requested !== 'progress' || showProgress) ? requested : 'overview';
  const base = `/orders/${order.id}`;
  const stateInput = { stage: order.stage, sideState: order.sideState, deposit: header.deposit };
  const now = new Date();
  const idle = order.ownerId && order.sideState === 'NONE' && isIdleTrackedStage(order.stage) ? Math.floor(idleDays(order.lastStaffActivityAt, now)) : 0;

  const idleThreshold = (await getSettings(ctx.db)).idle.remindOwnerDays;
  const [progress, related, news, salespeople, lostReasons, origins, lastReturn] = await Promise.all([
    getOrderProgress(ctx, order.id),
    orderRelatedLinks(ctx, order.id, 'SALES'),
    // What the customer sent that this person was told about and has not looked at. Being here is looking at it.
    orderNews(ctx, [order.id]).then((found) => found.get(order.id)),
    manager ? listSalespeople(ctx.db) : Promise.resolve([]),
    staff ? ctx.db.lostReason.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }) : Promise.resolve([]),
    staff ? ctx.db.leadOrigin.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }) : Promise.resolve([]),
    order.stage === 'RETURNED' ? ctx.db.handoffPackage.findFirst({ where: { orderId: order.id, decision: 'RETURNED' }, orderBy: { version: 'desc' }, include: { decidedBy: { select: { name: true } } } }) : Promise.resolve(null),
  ]);
  const tomorrow = inputDate(new Date(now.getTime() + 86_400_000));
  // The step that moves the order on, where it is the salesperson's own. It stands on the card at
  // the top, under the milestones and whose move it is: a lead to open, a stage with one button
  // that takes the next step, a balance that came to the salesperson to collect.
  const openStep = staff && !opened && Boolean(order.ownerId) && order.sideState === 'NONE';
  const nextStep = staff && opened && order.sideState === 'NONE' && isSalesEditableStage(order.stage) && order.stage !== 'RETURNED' && order.stage !== 'NEW';
  const balanceStep = order.stage === 'INSTALLED' && order.sideState === 'NONE' && progress.job !== null && balanceIsWithSales(progress.job);
  // Whether anything stands behind "More": giving the order to somebody else, where the customer came from, and the ways an order is set aside.
  const rare = (manager && !!order.ownerId) || (opened && editable) || canHold(stateInput).ok || canMarkLost(stateInput).ok || (canCancel(stateInput).ok && (!withOps || manager));

  return (
    <>
      <RecordHeader
        back={{ href: order.ownerId || !manager ? '/orders' : '/orders/unassigned', label: order.ownerId || !manager ? t('Orders') : t('Unassigned leads') }}
        title={fullName(order.customer)}
        code={order.orderNo}
        status={<StatusChip status={progress.status} />}
        facts={[
          { icon: <MapPin />, label: t('Address'), text: formatAddress(order.property) || t('No address yet') },
          { icon: <UserRound />, label: t('Salesperson'), named: !!order.owner, text: order.owner ? t('Salesperson: {name}', { name: order.owner.name }) : t('Unassigned') },
          { icon: <Megaphone />, label: t('Lead source'), named: true, text: t('Lead source: {source}', { source: order.leadOrigin ? `${t(order.leadOrigin.label)}${order.leadOriginNote ? ` (${order.leadOriginNote})` : ''}` : opened ? t('not recorded') : t('asked for when the job is opened') }) },
        ]}
        related={related}
        actions={
          staff && (
            <>
              {manager && !order.ownerId && (
                <Modal trigger={t('Assign')} title={t('Assign this lead')} variant="primary">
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
              {order.sideState === 'ON_HOLD' && <ActionButton action={resumeAction.bind(null, order.id)}>{t('Take off hold')}</ActionButton>}
              {order.sideState === 'LOST' && staff && (
                <ActionButton saysOnPage action={restoreLostAction.bind(null, order.id)}>
                  {t('Restore')}
                </ActionButton>
              )}
              {/* Whoever could cancel it can take that back: the salesperson or a manager, and once operations had accepted it, operations or a manager. */}
              {order.sideState === 'CANCELLED' && order.refundStatus !== 'REFUNDED' && (withOps ? manager || can(user, 'ops.handoffs') : staff) && (
                <ActionButton
                  saysOnPage
                  action={restoreCancelledAction.bind(null, order.id)}
                  confirm={t('Take the cancellation of {orderNo} back? The order stands where it stood, and its goods come back to it as far as they are still there.', { orderNo: order.orderNo })}
                >
                  {t('Take the cancellation back')}
                </ActionButton>
              )}
              {/* What is rarely done to an order, and what ends it, behind one button. */}
              {rare && (
                <MoreMenu label={t('More')}>
                  {manager && order.ownerId && (
                    <Modal trigger={t('Reassign')} title={t('Reassign this order')} triggerClassName={MENU_ITEM}>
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
                  {opened && editable && (
                    <Modal trigger={order.leadOrigin ? t('Lead source') : t('Record the lead source')} title={t('Where this customer came from')} description={t('Partners are paid by this. Correct it when it turns out to be wrong.')} triggerClassName={MENU_ITEM}>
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
                  {canHold(stateInput).ok && (
                    <Modal trigger={t('Put on hold')} title={t('Put this order on hold')} description={t('For a customer who asks to be contacted later. Idle reminders pause until the date you set.')} triggerClassName={MENU_ITEM}>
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
                    <Modal trigger={t('Mark as lost')} title={t('Mark this order as lost')} triggerClassName={MENU_ITEM_DANGER}>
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
                    <Modal trigger={t('Cancel order')} title={t('Cancel this order')} triggerClassName={MENU_ITEM_DANGER} description={t('For a customer who pulls out after paying a deposit.')}>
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
                </MoreMenu>
              )}
            </>
          )
        }
      />

      <div className="mb-4 space-y-2">
        {/* Where the order stands, whose move it is, and under that the step that moves it on: one place to look. */}
        <Card className="overflow-hidden">
          <div className="px-5 py-4">
            <MilestoneLine status={progress.status} milestones={progress.milestones} />
          </div>
          {openStep && (
            <NextStep>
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
            </NextStep>
          )}
          {nextStep && (
            <NextStep className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="min-w-0 flex-1 text-sm text-slate-800">{t(STAGE_HINT[order.stage])}</p>
              <div className="flex flex-wrap gap-2">
                {order.stage === 'FOLLOW_UP' && (
                  <ActionButton action={intentAction.bind(null, order.id, 'DESIGN')} variant="primary">
                    {t('The customer wants a proposal')}
                  </ActionButton>
                )}
                {order.stage === 'DESIGN' && (
                  <>
                    <LinkButton href={`${base}?tab=deal`} variant="primary">
                      {t('Design and proposal')}
                    </LinkButton>
                    <ActionButton action={intentAction.bind(null, order.id, 'FOLLOW_UP')}>
                      {t('Back to following up')}
                    </ActionButton>
                  </>
                )}
                {order.stage === 'PROPOSAL_SENT' && (
                  <LinkButton href={`${base}?tab=deal`} variant="primary">
                    {t('Record the deposit')}
                  </LinkButton>
                )}
                {order.stage === 'DEPOSIT_PAID' && (
                  <LinkButton href={`${base}?tab=handoff`} variant="primary">
                    {t('Complete the folder and push')}
                  </LinkButton>
                )}
              </div>
            </NextStep>
          )}
          {balanceStep && progress.job && (
            <NextStep tone="amber">
              <BalanceWithSales orderId={order.id} base={base} job={progress.job} staff={staff} />
            </NextStep>
          )}
        </Card>
        <NewsAlert news={news} mailHref={tab === 'email' ? undefined : `${base}?tab=email`} />
        {one(sp.notice) === 'merged' && <Alert tone="blue">{t('This enquiry matched an order that is already in progress, so it was added to this order’s timeline instead of creating a second one.')}</Alert>}
        {!order.ownerId && manager && order.sideState === 'NONE' && !withOps && <Alert tone="amber">{opened
              ? claimable ? t('Nobody is working on this order yet. Assign it to a salesperson, or take it over yourself.') : t('Nobody is working on this order yet. Assign it to a salesperson.')
              : claimable ? t('Nobody is working on this lead yet. Assign it to a salesperson, or open the job and it is yours.') : t('Nobody is working on this lead yet. Assign it to a salesperson.')}</Alert>}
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
        {withOps && order.sideState === 'NONE' && order.stage !== 'INSTALLED' && (
          <Alert tone="green">
            {order.stage === 'IN_PROGRESS' && t('Accepted by operations on {date}. They arrange the installation with the customer from here.', { date: fmtDate(order.handedOverAt) })}
            {order.stage === 'COMPLETED' && t('The final payment arrived and the job was closed on {date}.', { date: fmtDate(order.completedAt) })}
            {sentenceGap()}
            {(showOperations || showProgress) && (
              <>
                {rich(t('<a>See how it stands with operations</a>.'), {
                  a: (text) => (
                    <Link href={`${base}?tab=${showOperations ? 'operations' : 'progress'}`} className="font-medium underline">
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
        {order.stage === 'INSTALLED' && order.sideState === 'NONE' && progress.job && !balanceStep && <BalanceCard orderId={order.id} job={progress.job} staff={staff} />}
        {order.sideState === 'ON_HOLD' && (
          <Alert tone="amber" title={t('On hold until {date}', { date: fmtDate(order.onHoldUntil) })}>
            {order.onHoldNote}
          </Alert>
        )}
        {order.sideState === 'LOST' && (
          <Alert tone="red" title={t('Lost: {label}', { label: t(order.lostReason?.label ?? 'no reason recorded') })}>
            {order.lostNote}
          </Alert>
        )}
        {order.sideState === 'CANCELLED' && (
          <Alert tone="red" title={t('Cancelled on {date}', { date: fmtDate(order.cancelledAt) })}>
            <p className="whitespace-pre-wrap">{order.cancelNote}</p>
            <p className="mt-1">
              {t('Refund:')}{' '}<Badge tone={order.refundStatus === 'PENDING' ? 'amber' : 'slate'}>{t(REFUND_LABEL[order.refundStatus])}</Badge>
            </p>
            {order.refundStatus === 'REFUNDED' && <p className="mt-1">{t('The deposit is marked as refunded, so the order stays cancelled. If it was not paid back, finance sets that right first.')}</p>}
          </Alert>
        )}
        {idle >= idleThreshold && <Alert tone="amber">{t('No activity has been recorded on this order for {idle} days.', { idle })}</Alert>}
        {staff && !editable && order.stage !== 'PUSHED' && !withOps && order.sideState === 'NONE' && <Alert tone="slate">{editBlockReason(order)}</Alert>}
      </div>

      <Tabs
        current={tab}
        tabs={[
          { key: 'overview', label: t('Overview'), href: base },
          ...(showProgress ? [{ key: 'progress', label: t('Progress'), href: `${base}?tab=progress` }] : []),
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
      {tab === 'progress' &&
        showProgress &&
        (progress.job ? (
          <ProgressLinesCard job={progress.job} yours={balanceStep} />
        ) : (
          <Card>
            <EmptyState title={t('Nothing from operations yet')}>{t('What operations arranges for this job appears here once they have accepted the order.')}</EmptyState>
          </Card>
        ))}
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

type Job = NonNullable<Awaited<ReturnType<typeof getOrderProgress>>['job']>;

/** The lower part of the card at the top of an order: the step that moves it on, set off from where the order stands. */
function NextStep({ tone = 'brand', className, children }: { tone?: 'brand' | 'amber'; className?: string; children: ReactNode }) {
  return (
    <div id="next" className={cx('border-t px-5 py-3.5', tone === 'amber' ? 'border-amber-200 bg-amber-50/70' : 'border-brand-100 bg-brand-50/60', className)}>
      {children}
    </div>
  );
}

/** The balance came to the salesperson, and nobody has said yet that it is paid: theirs to collect. */
function balanceIsWithSales(job: Job): boolean {
  const b = job.balance;
  return Boolean(b.withSalesAt) && !b.paidSaidAt && b.askedCents !== 0;
}

/** Says that the customer has paid, so that operations or finance look for it in the account. */
function SaysPaid({ orderId, primary }: { orderId: string; primary: boolean }) {
  return (
    <Modal trigger={t('The customer says it is paid')} title={t('The customer says the balance is paid')} size={primary ? 'md' : 'sm'} variant={primary ? 'primary' : 'secondary'} description={t('Operations and finance are asked to look for the payment in the account. They close the job once it is there.')}>
      <ActionForm action={sayBalancePaidAction.bind(null, orderId)} className="space-y-4">
        <div>
          <Label htmlFor="paid-note" optional>
            {t('What the customer told you')}
          </Label>
          <Textarea id="paid-note" name="note" rows={2} placeholder={t('For example: paid by transfer on Monday')} />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton>{t('Ask for the account to be checked')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}

/**
 * The balance of an installed job once it has come to whoever sold it. The customer was asked by
 * the thank-you e-mail; what is not paid by its day comes to the salesperson, who says here when
 * the customer has paid. Only operations and finance see the account and close the job.
 */
function BalanceWithSales({ orderId, base, job, staff }: { orderId: string; base: string; job: Job; staff: boolean }) {
  const b = job.balance;
  const amount = b.askedCents !== null ? formatCents(b.askedCents) : null;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="max-w-3xl">
        <h2 className="text-sm font-semibold text-slate-900">{t('The balance is with you to collect')}</h2>
        <p className="mt-0.5 text-sm text-slate-600">
          {!b.customerAsked
            ? amount
              ? t('Nobody has asked the customer for it by e-mail. Ask them for {amount}, and say here once they tell you it is paid.', { amount })
              : t('Nobody has asked the customer for it by e-mail. Ask them for the balance, and say here once they tell you it is paid.')
            : amount
              ? t('The customer was asked for {amount} by {date} and it has not been confirmed as paid. Ask them, and say here once they tell you it is paid.', { amount, date: formatDateOnly(b.dueOn) })
              : t('The customer was asked to pay the balance by {date} and it has not been confirmed as paid. Ask them, and say here once they tell you it is paid.', { date: formatDateOnly(b.dueOn) })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkButton href={`${base}?tab=email`}>
          {t('Write to the customer')}
        </LinkButton>
        {staff && <SaysPaid orderId={orderId} primary />}
      </div>
    </div>
  );
}

/** The balance of an installed job while it is not the salesperson's to collect: nothing left to pay, said to be paid, or still within its day. */
function BalanceCard({ orderId, job, staff }: { orderId: string; job: Job; staff: boolean }) {
  const b = job.balance;
  const amount = b.askedCents !== null ? formatCents(b.askedCents) : null;
  const done = fmtDate(job.jobDoneAt);
  if (b.askedCents === 0 && !b.paidSaidAt) return <Alert tone="green">{t('The installation was done on {date}. Nothing is left to pay: operations or finance close the job.', { date: done })}</Alert>;
  if (b.paidSaidAt) {
    return (
      <Alert tone="blue" title={t('Said to be paid on {date}: being checked', { date: fmtDate(b.paidSaidAt) })}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('Operations or finance look for the payment in the account and close the job. If it is not there, the balance comes back to the salesperson.')}</span>
          {staff && (
            <ActionButton action={unsayBalancePaidAction.bind(null, orderId)} size="sm" confirm={t('Take back that the customer has paid? The balance is open again.')}>
              {t('Not paid after all')}
            </ActionButton>
          )}
        </div>
      </Alert>
    );
  }
  return (
    <Alert tone="amber">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {amount ? t('The installation was done on {done}. The customer was asked by e-mail for the balance of {amount}, to be paid by {date}. What is not paid by then comes to you to collect.', { done, amount, date: formatDateOnly(b.dueOn) }) : t('The installation was done on {done}. The customer was asked by e-mail for the balance, to be paid by {date}. What is not paid by then comes to you to collect.', { done, date: formatDateOnly(b.dueOn) })}
        </span>
        {staff && <SaysPaid orderId={orderId} primary={false} />}
      </div>
    </Alert>
  );
}
