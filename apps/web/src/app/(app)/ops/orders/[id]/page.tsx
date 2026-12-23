import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BEST_TIME_LABEL, CA_STATUSES, CA_STATUS_LABEL, DELIVERY_MODES, DELIVERY_MODE_LABEL, DEPOSIT_METHOD_LABEL, NotFoundError, REBATE_METHODS, REBATE_METHOD_LABEL, REFUND_LABEL, STC_PLATFORMS, STC_PLATFORM_LABEL, can, dateOnlyString, formatCents, formatKw, formatKwh, getJobCost, getOperationsSettings, getOperationsView, getOrderDocuments, getOrderHandoff, getOrderHeader, getOrderTimeline, latestQuoteReading, listEquipment, listInstallers, listStock, listWarehouses, opsFolderBlockReason, parseDateOnly, quoteDifferences, rebateApplies, replySubject, type HandoffSnapshot, type LeadDetails, type OrderHeader } from '@bluven/core';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { assistantConfigured, getAssistantSettings, getMailPause, getOrderBills, getOrderMail, getOrderSummary, getOwnMailbox, getQuoteReading, storedBrief, zohoSettings } from '@bluven/integrations';
import { pageLanguage, retell, rich, t } from '#i18n';
import { BillsCard, BriefCard, SummaryCard } from '@/components/assistant';
import { DocTile } from '@/components/doc-tile';
import { EmailList } from '@/components/email-list';
import { Compose, composeUpload, type ComposeData } from '@/components/mail-compose';
import { AfterInstallation, NoticeList, OpsItemList, OpsNotes } from '@/components/operations';
import { Timeline } from '@/components/timeline';
import { Uploader } from '@/components/uploader';
import { Alert, Badge, Card, CardBody, CardHeader, Checkbox, Dl, EmptyState, Input, Label, PageHeader, Select, StageBadge, Textarea, buttonClass } from '@/components/ui';
import { fmtDateTime, formatDateOnly, inputDate, sentenceGap } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { cancelOrderAction, confirmEmailAction, deleteDocumentAction, writeBriefAction } from '../../../orders/[id]/actions';
import {
  acceptHandoffAction,
  addInstallerToJobAction,
  addOpsNoteAction,
  askForBalanceAction,
  confirmInstallDateAction,
  finalPaymentAction,
  hasRebateAction,
  markJobDoneAction,
  rebateAppliedAction,
  rebateNotAppliedAction,
  rebateReceivedAction,
  retryNoticeAction,
  returnHandoffAction,
  sendCustomerEmailAction,
  sendScheduleNoticeAction,
  updateOpsJobAction,
} from '../../actions';
import { OpsJobCost } from './cost';
import { JobListCard, type FreeStock } from './equipment';
import { QuoteReader, QuoteToAccept } from './quote';

export const generateMetadata = pageTitle('Order with operations');

export default async function OpsOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const { id } = await params;
  let header: OrderHeader;
  try {
    header = await getOrderHeader(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { order } = header;
  const [{ packages }, { documents, types }, timeline, mail, summary, bills, view, settings, mailPause] = await Promise.all([
    getOrderHandoff(ctx, id),
    getOrderDocuments(ctx, id),
    getOrderTimeline(ctx, id),
    getOrderMail(ctx, id, pageLanguage()),
    getOrderSummary(ctx, id, pageLanguage()),
    getOrderBills(ctx, id, pageLanguage()),
    getOperationsView(ctx, id),
    getOperationsSettings(ctx.db),
    getMailPause(ctx.db),
  ]);
  const latest = packages.find((p) => p.decision !== 'WITHDRAWN') ?? packages[0];
  if (!latest) notFound();
  const snap = latest.snapshot as unknown as HandoffSnapshot;
  const active = order.sideState === 'NONE';
  const pending = latest.decision === 'PENDING' && active;
  // After acceptance: being arranged, then installed and waiting for the balance, then closed.
  const arranging = active && order.stage === 'IN_PROGRESS';
  const installed = active && order.stage === 'INSTALLED';
  const canChange = !!view && (arranging || installed);
  // From the push until the job is closed operations add to the folder themselves.
  const canAddFiles = opsFolderBlockReason(order) === null;
  const job = view?.job;
  const openItems = view ? view.items.filter((i) => !i.done) : [];
  // What is still on order for the job becomes stock when it is marked done. Said before, in case it went to the site unmarked.
  const stillOnOrder = view ? stillOnOrderWords(view.supply.purchaseOrders) : '';
  const datesSettled = !!view && view.datesSettled;
  // The electricians to choose from. One who was switched off since stays a choice on the job that has them.
  const installers = canChange ? await listInstallers(ctx.db) : [];
  const chosen = job?.installerId && !installers.some((i) => i.id === job.installerId) ? { id: job.installerId, name: `${view!.items.find((i) => i.key === 'installer')!.detail} (no longer on the list)` } : null;
  // What can be listed on the job, while it is being arranged, and what is free in stock to take.
  const [catalogue, warehouses, stock] = arranging && view ? await Promise.all([listEquipment(ctx.db), listWarehouses(ctx.db), listStock(ctx)]) : [[], [], []];
  const freeStock: FreeStock = new Map();
  for (const w of stock) {
    if (!w.warehouse.isActive) continue;
    for (const item of w.items) freeStock.set(item.equipmentId, [...(freeStock.get(item.equipmentId) ?? []), { warehouseId: w.warehouse.id, warehouse: w.warehouse.name, free: item.free }]);
  }
  // The quote operations accepted, as it was read, and where the list differs from it. Before they accept, what the quote lists.
  // A line in doubt shows only while the list is to be checked: marking it as checked settles it,
  // or a quote with a summary and its detail would show one for good.
  const quote = view ? await quoteDifferences(ctx.db, order.id, { unsure: view.supply.checkDue }) : { reading: null, differences: [] };
  const quoteToAccept = pending ? await latestQuoteReading(ctx.db, order.id) : null;
  // What the job costs us, once operations has taken it on.
  const cost = view ? await getJobCost(ctx, order.id) : null;
  // The goods come first: until they are all here, nobody is booked and no date is set. What is booked already can still be taken back.
  // Before the goods, a list that is still to be checked against the quote holds the job up as well.
  const waitsForGoods = !!view && view.waitsForGoods;
  const listFirst = !!view && view.waitsForGoods && view.supply.state === 'TO_CHECK';
  const goodsFirst = listFirst ? t('Once the list is checked against the quote and everything has arrived.') : t('Once everything this job needs has arrived.');
  const heldBack = listFirst ? t('The list is to be checked against the quote') : t('The goods are not all here');
  // Sales says before the push whether the job comes with a rebate. Operations can correct it while the order is with them.
  const hasRebate = order.hasRebate;
  const withRebate = rebateApplies(hasRebate);
  const dep = snap.deposit;
  const depositProof = snap.documents.find((d) => d.typeKey === 'deposit_proof');
  const depositLine = dep
    ? dep.method === 'FINANCE'
      ? t('The finance approval for the deposit of {amount} is in order', { amount: formatCents(dep.amountCents, dep.currency) })
      : dep.method === 'GATEWAY'
        ? t('The deposit of {amount}, paid through Pylon, has arrived', { amount: formatCents(dep.amountCents, dep.currency) })
        : t('The deposit of {amount} has arrived in the account', { amount: formatCents(dep.amountCents, dep.currency) })
    : t('The deposit has arrived in the account');
  // The e-mails that go to the customer by themselves need an address somebody has confirmed.
  const addresses = order.customer.emails;
  const noConfirmedAddress = !addresses.some((a) => !a.unconfirmed);
  // While the order is with them, operations write to the customer themselves, from their own mailbox.
  const mailSetUp = !!zohoSettings();
  const mailbox = canAddFiles && mailSetUp ? await getOwnMailbox(ctx) : null;
  const compose: ComposeData | null =
    mailbox && !mailbox.needsReconnect
      ? {
          send: sendCustomerEmailAction.bind(null, order.id),
          to: addresses.find((a) => !a.unconfirmed)?.email ?? '',
          documents: documents.map((d) => ({ id: d.id, fileName: d.fileName, label: t(types.find((type) => type.id === d.typeId)?.label ?? ''), sizeBytes: d.sizeBytes })),
          // The mailbox is only offered while operations may add to the folder, so a file from the computer can always be filed.
          upload: composeUpload(order.id, types),
          templates: [],
        }
      : null;
  const today = inputDate(new Date());
  const lead = snap.order.leadDetails as LeadDetails;
  const earlierReturns = packages.filter((p) => p.decision === 'RETURNED' && p.id !== latest.id);
  const labelFor = new Map(snap.checklist.map((i) => [i.key, i.label]));
  const assistant = assistantConfigured();
  // Shortly after a push the brief is on its way; later, a missing one has to be asked for.
  const now = new Date();
  const assistantSettings = await getAssistantSettings(ctx.db);
  const briefOnItsWay = assistant && latest.decision === 'PENDING' && now.getTime() - latest.pushedAt.getTime() < 10 * 60_000 && assistantSettings.autoBrief;
  // The assistant reads the quote soon after the push. Operations can have it read again, before they accept and while they arrange the job.
  const quoteState = assistant && (pending || (arranging && !!view)) ? await getQuoteReading(ctx, order.id, pageLanguage()) : null;
  const quoteReader = quoteState ? <QuoteReader orderId={order.id} read={!!quoteState.reading} waiting={quoteState.waiting} /> : undefined;

  return (
    <>
      <PageHeader
        back={{ href: arranging ? '/ops?tab=jobs' : installed ? '/ops?tab=installed' : order.stage === 'COMPLETED' ? '/ops?tab=closed' : '/ops', label: t('Operations') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {snap.customer.name}
            <span className="text-sm font-normal text-slate-500">{order.orderNo}</span>
            <StageBadge stage={order.stage} sideState={order.sideState} />
          </span>
        }
        description={t('{address} · Salesperson: {name} · Submission {version}, pushed {date}', { address: snap.property.address, name: snap.owner?.name ?? t('unassigned'), version: latest.version, date: fmtDateTime(latest.pushedAt) })}
        actions={
          <>
            {(pending || arranging) && (
              <Modal
                trigger={pending ? t('Refuse') : t('Return to sales')}
                title={pending ? t('Refuse this order') : t('Return this order to sales')}
                variant={pending ? 'danger' : 'secondary'}
                description={
                  arranging
                    ? t('For what you cannot settle without the salesperson, for example a customer you cannot reach. What you have arranged is kept, and the order comes back when sales pushes it again.')
                    : t('For an order you cannot take on as it stands. Sales is notified, sorts it out and pushes the order again, or cancels it. A file that is missing is quicker to ask for directly.')
                }
              >
                <ActionForm action={returnHandoffAction.bind(null, order.id)} className="space-y-4">
                  <div>
                    <Label htmlFor="return-reason">{pending ? t('Why do you refuse it?') : t('Why is the salesperson needed?')}</Label>
                    <Textarea
                      id="return-reason"
                      name="reason"
                      rows={4}
                      required
                      placeholder={pending ? t('Be specific, for example: the proposal on file is for a different address') : t('Be specific, for example: the customer does not answer calls or e-mails since Monday')}
                    />
                    <FieldError name="reason" />
                  </div>
                  <fieldset>
                    <legend className="mb-1.5 text-xs font-medium text-slate-600">{t('Which items does this concern? (optional)')}</legend>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {snap.checklist.map((item) => (
                        <Checkbox key={item.key} name="missing" value={item.key} label={t(item.label)} />
                      ))}
                    </div>
                  </fieldset>
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton variant="danger" pendingLabel={pending ? t('Refusing…') : t('Returning…')}>
                      {pending ? t('Refuse') : t('Return to sales')}
                    </SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {arranging && (
              <Modal trigger={t('Cancel order')} title={t('Cancel this order')} variant="danger" description={t('For a job that cannot go ahead. The salesperson and the managers are told.')}>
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
            {pending && (
              <Modal
                trigger={t('Accept order')}
                title={t('Accept {orderNo}', { orderNo: order.orderNo })}
                variant="primary"
                description={t('Accepting makes the job yours. Finance is told that the deposit has arrived, sales is told that you have taken the order on, and the customer gets the welcome e-mail.')}
              >
                <ActionForm action={acceptHandoffAction.bind(null, order.id)} className="space-y-4">
                  {dep && (
                    <Dl
                      rows={[
                        [t('Deposit'), `${formatCents(dep.amountCents, dep.currency)} · ${t(DEPOSIT_METHOD_LABEL[dep.method as keyof typeof DEPOSIT_METHOD_LABEL]) ?? dep.method}`],
                        ...(dep.note ? ([[t('Note from sales'), <span key="n" className="whitespace-pre-wrap">{dep.note}</span>]] as [string, ReactNode][]) : []),
                        ...(depositProof
                          ? ([
                              [
                                t('Proof'),
                                <a key="p" href={`/api/documents/${depositProof.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                                  {depositProof.fileName}
                                </a>,
                              ],
                            ] as [string, ReactNode][])
                          : []),
                      ]}
                    />
                  )}
                  <div>
                    <Checkbox name="depositReceived" required defaultChecked={header.deposit === 'CONFIRMED'} label={depositLine} />
                    <FieldError name="depositReceived" />
                    <p className="mt-1 text-xs text-slate-500">
                      {header.deposit === 'CONFIRMED' ? t('Confirmed when this order was accepted before.') : t('Check the account first. If the money is not there yet, leave the order waiting.')}
                    </p>
                  </div>
                  {noConfirmedAddress && !view && settings.notices.WELCOME.enabled && (
                    <Alert tone="amber">
                      {addresses.length > 0
                        ? t('Nobody has confirmed that {email} is the customer’s address, so the welcome e-mail will be held back. You can confirm the address and send it afterwards, further down this page.', { email: addresses[0]!.email })
                        : t('The customer has no e-mail address on record, so the welcome e-mail cannot go out.')}
                    </Alert>
                  )}
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton pendingLabel={t('Accepting…')}>{t('Accept order')}</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {arranging && (
              <ActionButton
                action={markJobDoneAction.bind(null, order.id)}
                variant="primary"
                confirm={settings.notices.JOB_DONE.enabled ? openItems.length > 0 ? stillOnOrder ? t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', '), stillOnOrder }) : t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', ') }) : stillOnOrder ? t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, stillOnOrder }) : t('Mark the installation for {orderNo} as done? The customer is thanked. The balance is asked for later, once the certificate of compliance is on file.', { orderNo: order.orderNo }) : openItems.length > 0 ? stillOnOrder ? t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', '), stillOnOrder }) : t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file. Still open on the job: {openItems}.', { orderNo: order.orderNo, openItems: openItems.map((i) => i.label.toLowerCase()).join(', ') }) : stillOnOrder ? t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file. Still on order for this job: {stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.', { orderNo: order.orderNo, stillOnOrder }) : t('Mark the installation for {orderNo} as done? The balance is asked for later, once the certificate of compliance is on file.', { orderNo: order.orderNo })}
              >
                {t('Job done')}
              </ActionButton>
            )}
            {installed && <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={today} variant="primary" />}
          </>
        }
      />

      <div className="mb-4 space-y-2">
        {order.sideState === 'CANCELLED' && <Alert tone="red" title={t('This order was cancelled')}>{order.cancelNote}</Alert>}
        {latest.decision === 'ACCEPTED' && active && (
          <Alert tone={order.stage === 'COMPLETED' ? 'green' : 'blue'}>
            {latest.decidedBy ? order.stage === 'COMPLETED' ? t('Accepted {date} by {name}. The final payment has arrived and the job was closed {date2}.', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name, date2: fmtDateTime(order.completedAt) }) : order.stage === 'INSTALLED' ? t('Accepted {date} by {name}. The job was done {date2}. It closes when the final payment has arrived.', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name, date2: fmtDateTime(order.jobDoneAt) }) : t('Accepted {date} by {name}. Arrange the items below in any order, tell the customer the dates, and mark the job as done after the installation.', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : order.stage === 'COMPLETED' ? t('Accepted {date}. The final payment has arrived and the job was closed {date2}.', { date: fmtDateTime(latest.decidedAt), date2: fmtDateTime(order.completedAt) }) : order.stage === 'INSTALLED' ? t('Accepted {date}. The job was done {date2}. It closes when the final payment has arrived.', { date: fmtDateTime(latest.decidedAt), date2: fmtDateTime(order.jobDoneAt) }) : t('Accepted {date}. Arrange the items below in any order, tell the customer the dates, and mark the job as done after the installation.', { date: fmtDateTime(latest.decidedAt) })}
          </Alert>
        )}
        {latest.decision === 'RETURNED' && (
          <Alert tone="amber" title={latest.acceptedAt ? latest.decidedBy ? t('Returned to sales {date} by {name}', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : t('Returned to sales {date}', { date: fmtDateTime(latest.decidedAt) }) : latest.decidedBy ? t('Refused {date} by {name}', { date: fmtDateTime(latest.decidedAt), name: latest.decidedBy.name }) : t('Refused {date}', { date: fmtDateTime(latest.decidedAt) })}>
            <p className="whitespace-pre-wrap">{latest.returnReason}</p>
            <p className="mt-1">{t('It will reappear under “To accept” once sales pushes it again.')}</p>
          </Alert>
        )}
        {earlierReturns.length > 0 && (
          <Alert tone="blue" title={earlierReturns.length === 1 ? t('Back with sales {n} time before', { n: earlierReturns.length }) : t('Back with sales {n} times before', { n: earlierReturns.length })}>
            <ul className="mt-1 space-y-1">
              {earlierReturns.map((p) => (
                <li key={p.id}>
                  <span className="font-medium">
                    {p.acceptedAt ? t('Submission {version}, returned after it was accepted:', { version: p.version }) : t('Submission {version}, refused:', { version: p.version })}
                  </span>{' '}
                  <span className="whitespace-pre-wrap">{p.returnReason}</span>
                  {p.returnMissing.length > 0 && <span className="text-slate-600"> {t('({items})', { items: p.returnMissing.map((k) => t(labelFor.get(k) ?? k)).join(t(', ')) })}</span>}
                </li>
              ))}
            </ul>
          </Alert>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {pending && (quoteToAccept || quoteReader) && <QuoteToAccept reading={quoteToAccept} reader={quoteReader} hasList={!!view && view.supply.lines.length > 0} />}
          {view && (
            <JobListCard
              orderId={order.id}
              view={view}
              canChange={arranging}
              catalogue={catalogue}
              warehouses={warehouses}
              freeStock={freeStock}
              quote={quote}
              reader={quoteReader}
              legacyStock={view.items.find((i) => i.key === 'purchase')!.detail}
            />
          )}
          {view && job && (
            <Card id="job">
              <CardHeader
                title={t('The job')}
                description={
                  canChange
                    ? t('What you have arranged. The items stand side by side: fill in whichever is settled, in any order. Only the electrician and the installation date wait, until the goods are here. The managers read this; sales does not.')
                    : t('What was arranged for this job.')
                }
                actions={openItems.length === 0 ? <Badge tone="green">{t('All settled')}</Badge> : <Badge tone="slate">{t('{n} open', { n: openItems.length })}</Badge>}
              />
              {canChange ? (
                <CardBody>
                  <ActionForm action={updateOpsJobAction.bind(null, order.id)} keepValues className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="job-ca">{t('Connection approval')}</Label>
                        <Select id="job-ca" name="caStatus" defaultValue={job.caStatus}>
                          {CA_STATUSES.map((v) => (
                            <option key={v} value={v}>
                              {t(CA_STATUS_LABEL[v])}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="caStatus" />
                      </div>
                      <div>
                        <Label htmlFor="job-ca-ref" optional>
                          {t('Application number')}
                        </Label>
                        <Input id="job-ca-ref" name="caReference" defaultValue={job.caReference} maxLength={100} />
                        <FieldError name="caReference" />
                      </div>
                      <div>
                        <Label htmlFor="job-stc">{t('Job assigned on')}</Label>
                        <Select id="job-stc" name="stcPlatform" defaultValue={job.stcPlatform ?? ''}>
                          <option value="">{t('Not assigned yet')}</option>
                          {STC_PLATFORMS.map((v) => (
                            <option key={v} value={v}>
                              {t(STC_PLATFORM_LABEL[v])}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="stcPlatform" />
                      </div>
                      <div>
                        <Label htmlFor="job-stc-ref" optional>
                          {t('Job number there')}
                        </Label>
                        <Input id="job-stc-ref" name="stcReference" defaultValue={job.stcReference} maxLength={100} />
                        <FieldError name="stcReference" />
                      </div>
                      <div>
                        <Label htmlFor="job-installer">{t('Installer')}</Label>
                        {/* Remounted when the record changes, so that an electrician added from the dialog below shows as chosen. */}
                        <Select key={job.installerId ?? ''} id="job-installer" name="installerId" defaultValue={job.installerId ?? ''} disabled={waitsForGoods && !job.installerId}>
                          <option value="">{t('Not chosen yet')}</option>
                          {chosen && <option value={chosen.id}>{chosen.name}</option>}
                          {installers.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                        </Select>
                        {waitsForGoods && <p className="mt-1 text-xs text-slate-500">{job.installerId ? t('{heldBack}: the electrician can be taken off, not changed.', { heldBack }) : goodsFirst}</p>}
                        <FieldError name="installerId" />
                      </div>
                      <div>
                        <Label htmlFor="job-date">{t('Installation date')}</Label>
                        <Input id="job-date" name="installDate" type="date" defaultValue={dateOnlyString(job.installDate)} disabled={waitsForGoods && !job.installDate} />
                        <p className="mt-1 text-xs text-slate-500">
                          {waitsForGoods ? (job.installDate ? t('{heldBack}: the date can be taken off, not moved.', { heldBack }) : goodsFirst) : t('Once the customer has agreed to it, say so below. A date that moves has to be agreed again.')}
                        </p>
                        <FieldError name="installDate" />
                      </div>
                      <div>
                        <Label htmlFor="job-delivery">{t('Delivery')}</Label>
                        <Select id="job-delivery" name="deliveryMode" defaultValue={job.deliveryMode ?? ''}>
                          <option value="">{t('Not arranged yet')}</option>
                          {DELIVERY_MODES.map((v) => (
                            <option key={v} value={v}>
                              {t(DELIVERY_MODE_LABEL[v])}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="deliveryMode" />
                      </div>
                      <div>
                        <Label htmlFor="job-eta" optional>
                          {t('Expected on site')}
                        </Label>
                        <Input id="job-eta" name="deliveryEta" type="date" defaultValue={dateOnlyString(job.deliveryEta)} />
                        <p className="mt-1 text-xs text-slate-500">{t('For a delivery. Not kept when the installer picks the equipment up.')}</p>
                        <FieldError name="deliveryEta" />
                      </div>
                    </div>
                    <FormMessage />
                    <SubmitButton pendingLabel={t('Saving…')}>{t('Save')}</SubmitButton>
                  </ActionForm>
                  <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
                    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700${waitsForGoods ? ' hidden' : ''}`}>
                      <span>{t('The electrician is not on the list?')}</span>
                      <Modal trigger={t('Add an electrician')} title={t('Add an electrician')} size="sm" description={t('They go onto the list for every job, and onto this job. Save what you have changed above first.')}>
                        <ActionForm action={addInstallerToJobAction.bind(null, order.id)} className="space-y-4">
                          <div>
                            <Label htmlFor="new-installer-name">{t('Name')}</Label>
                            <Input id="new-installer-name" name="name" required maxLength={100} />
                            <FieldError name="name" />
                          </div>
                          <div>
                            <Label htmlFor="new-installer-contact" optional>
                              {t('Phone or e-mail')}
                            </Label>
                            <Input id="new-installer-contact" name="contact" maxLength={200} />
                            <FieldError name="contact" />
                          </div>
                          <FormMessage />
                          <div className="flex justify-end gap-2">
                            <CancelButton />
                            <SubmitButton pendingLabel={t('Adding…')}>{t('Add to the list and to this job')}</SubmitButton>
                          </div>
                        </ActionForm>
                      </Modal>
                      <Link href="/ops/installers" className="font-medium text-brand-700 hover:underline">
                        {t('The list of electricians')}
                      </Link>
                    </div>
                    {job.installDate && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700">
                        {view.installDateConfirmedAt ? (
                          <>
                            <span>
                              {rich(t('The customer agreed to {date} <small>({confirmed})</small>.', { date: formatDateOnly(job.installDate), confirmed: fmtDateTime(view.installDateConfirmedAt) }), { small: (text) => <span className="text-slate-500">{text}</span> })}
                            </span>
                            <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'no')} size="sm" confirm={t('Mark the installation date as not confirmed with the customer?')}>
                              {t('Not confirmed after all')}
                            </ActionButton>
                          </>
                        ) : (
                          <>
                            <span>{t('Has the customer agreed to {date}?', { date: formatDateOnly(job.installDate) })}</span>
                            <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'yes')} size="sm" variant="primary">
                              {t('The customer has confirmed the date')}
                            </ActionButton>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </CardBody>
              ) : (
                <OpsItemList items={view.items} />
              )}
            </Card>
          )}
          {view && arranging && settings.notices.SCHEDULE.enabled && (
            <Card>
              <CardHeader title={t('Tell the customer the dates')} description={t('An e-mail with the installation date and how the equipment arrives. Send it when both are settled, and again when either changes.')} />
              <CardBody className="space-y-3">
                {!datesSettled ? (
                  <p className="text-sm text-slate-500">{t('Fill in the installation date and the delivery first.')}</p>
                ) : view.scheduleUpToDate ? (
                  <p className="text-sm text-slate-700">{t('The customer has been told the dates as they stand now.')}</p>
                ) : (
                  <>
                    <Dl rows={view.items.filter((i) => i.key === 'installDate' || i.key === 'delivery').map((i) => [i.label, i.detail])} />
                    <ActionButton action={sendScheduleNoticeAction.bind(null, order.id)} variant="primary" confirm={t('Send the customer the installation date and the delivery as they stand now?')}>
                      {t('Send the dates to the customer')}
                    </ActionButton>
                  </>
                )}
              </CardBody>
            </Card>
          )}
          {view && view.jobDoneAt && (
            <Card id="after">
              <CardHeader
                title={t('After the installation')}
                description={withRebate ? t('You are reminded to apply for the rebate. The balance is asked for once the certificate of compliance is on file: the salesperson passes it on to the customer and collects the final payment.') : t('This job comes without a rebate. The balance is asked for once the certificate of compliance is on file: the salesperson passes it on to the customer and collects the final payment.')}
              />
              <CardBody className="space-y-3">
                <AfterInstallation view={view} />
                {active && (
                  <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                    {withRebate && (
                      <Modal
                        trigger={view.rebate.appliedAt ? t('Rebate details') : t('Rebate applied for')}
                        title={view.rebate.appliedAt ? t('What was applied for') : t('The rebate has been applied for')}
                        size="sm"
                        variant={view.rebate.overdue ? 'primary' : 'secondary'}
                        description={t('The application itself is made on the platform. Here you note that it is done, and what you want to keep about it.')}
                      >
                        <ActionForm action={rebateAppliedAction.bind(null, order.id)} className="space-y-4">
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <Label htmlFor="rebate-amount" optional>
                                {t('Amount ($)')}
                              </Label>
                              <Input id="rebate-amount" name="amount" inputMode="decimal" defaultValue={view.rebate.amountCents !== null ? (view.rebate.amountCents / 100).toFixed(2) : ''} />
                              <FieldError name="amount" />
                            </div>
                            <div>
                              <Label htmlFor="rebate-method" optional>
                                {t('Applied for|how')}
                              </Label>
                              <Select id="rebate-method" name="method" defaultValue={view.rebate.method ?? ''}>
                                <option value="">{t('Not noted')}</option>
                                {REBATE_METHODS.map((m) => (
                                  <option key={m} value={m}>
                                    {t(REBATE_METHOD_LABEL[m])}
                                  </option>
                                ))}
                              </Select>
                              <FieldError name="method" />
                            </div>
                          </div>
                          <FormMessage />
                          <div className="flex justify-end gap-2">
                            <CancelButton />
                            <SubmitButton>{view.rebate.appliedAt ? t('Save') : t('Rebate applied for')}</SubmitButton>
                          </div>
                        </ActionForm>
                      </Modal>
                    )}
                    {view.rebate.appliedAt && !view.rebate.receivedAt && (
                      <ActionButton action={rebateReceivedAction.bind(null, order.id, 'yes')} size="sm">
                        {t('Rebate received')}
                      </ActionButton>
                    )}
                    {view.rebate.receivedAt && (
                      <ActionButton action={rebateReceivedAction.bind(null, order.id, 'no')} size="sm" confirm={t('Mark the rebate as not received yet?')}>
                        {t('Rebate not received after all')}
                      </ActionButton>
                    )}
                    {view.rebate.appliedAt && (
                      <ActionButton action={rebateNotAppliedAction.bind(null, order.id)} size="sm" confirm={t('Mark the rebate as not applied for yet?')}>
                        {t('Rebate not applied for after all')}
                      </ActionButton>
                    )}
                    {installed && (
                      <>
                        {view.balance.certificateOnFile ? (
                          <Modal
                            trigger={view.balance.askedAt ? t('Ask sales again') : t('Ask for the balance')}
                            title={view.balance.askedAt ? t('Ask the salesperson again') : t('Ask for the balance')}
                            size="sm"
                            variant={view.balance.askedAt ? 'secondary' : 'primary'}
                            description={
                              view.balance.askedAt
                                ? t('For when the balance has not arrived. The salesperson gets a new task and a notification, and the customer’s days start afresh.')
                                : t('The salesperson gets a task and a notification: to pass the certificate of compliance on to the customer and to ask for the final payment.')
                            }
                          >
                            <ActionForm action={askForBalanceAction.bind(null, order.id)} className="space-y-4">
                              <div>
                                <Label htmlFor="chase-note" optional>
                                  {t('Anything they should know')}
                                </Label>
                                <Textarea id="chase-note" name="note" rows={3} placeholder={t('For example the amount that is still open')} />
                              </div>
                              <FormMessage />
                              <div className="flex justify-end gap-2">
                                <CancelButton />
                                <SubmitButton>{view.balance.askedAt ? t('Ask sales again') : t('Ask for the balance')}</SubmitButton>
                              </div>
                            </ActionForm>
                          </Modal>
                        ) : (
                          <a href="#folder-compliance_certificate" className={buttonClass('secondary', 'sm')}>
                            {t('File the certificate of compliance to ask for the balance')}
                          </a>
                        )}
                        <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={today} idPrefix="after" />
                      </>
                    )}
                  </div>
                )}
              </CardBody>
            </Card>
          )}
          {view && (
            <Card id="notes">
              <CardHeader title={t('Notes on the job')} description={t('Anything out of the ordinary about this job. The managers read them on the order; sales does not.')} />
              <CardBody className="space-y-3">
                {active && (
                  <ActionForm action={addOpsNoteAction.bind(null, order.id)} className="space-y-2">
                    <Label htmlFor="ops-note">{t('Add a note')}</Label>
                    <Textarea id="ops-note" name="body" rows={2} required />
                    <FieldError name="body" />
                    <FormMessage />
                    <SubmitButton pendingLabel={t('Saving…')}>{t('Add note')}</SubmitButton>
                  </ActionForm>
                )}
                <OpsNotes notes={view.notes} />
              </CardBody>
            </Card>
          )}
          {view && (
            <Card id="notices">
              <CardHeader title={t('E-mails to the customer')} description={t('They go out by themselves: the welcome when you accept, the dates when you send them, and the thank-you when the job is done.')} />
              {addresses.some((a) => a.unconfirmed) && active && (
                <div className="border-b border-slate-100 px-4 py-3">
                  <p className="text-sm text-slate-700">{noConfirmedAddress ? t('Nobody has confirmed the customer’s e-mail address yet, so nothing can be sent.') : t('One of the customer’s addresses has not been confirmed.')}</p>
                  <ul className="mt-2 space-y-1.5">
                    {addresses
                      .filter((a) => a.unconfirmed)
                      .map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="text-slate-900">{a.email}</span>
                          <ActionButton action={confirmEmailAction.bind(null, order.id, a.id)} size="sm" confirm={t('Confirm that {email} is the customer’s own address?', { email: a.email })}>
                            {t('This is the customer’s address')}
                          </ActionButton>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
              <NoticeList notices={view.notices} pausedUntil={mailPause?.until ?? null} retry={active ? (noticeId) => retryNoticeAction.bind(null, noticeId) : undefined} />
            </Card>
          )}
          <BriefCard brief={storedBrief(latest.brief, pageLanguage())} writtenAt={latest.briefAt} available={assistant} automatic={briefOnItsWay} writesIn={assistantSettings.writesIn} write={writeBriefAction.bind(null, order.id)} />
          {snap.order.notes && (
            <Card>
              <CardHeader title={t('Notes from sales')} />
              <CardBody>
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-slate-800">{snap.order.notes}</p>
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title={t('Customer')} />
            <CardBody>
              <Dl
                rows={[
                  [t('Name|person'), snap.customer.name],
                  [t('Phone'), snap.customer.phones.join(', ')],
                  [t('Email'), snap.customer.emails.join(', ')],
                  [t('Best time to contact'), lead.bestTime ? (t(BEST_TIME_LABEL[lead.bestTime as keyof typeof BEST_TIME_LABEL]) ?? lead.bestTime) : null],
                  [t('Notes'), snap.customer.notes ? <span key="n" className="whitespace-pre-wrap">{snap.customer.notes}</span> : null],
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('Site')} />
            <CardBody>
              <Dl
                rows={[
                  [t('Address'), snap.property.address],
                  [t('Property type'), snap.property.propertyType && t(snap.property.propertyType)],
                  ['NMI', snap.property.nmi],
                  [t('Retailer'), snap.property.retailer],
                  [t('Supply'), snap.property.phase && t(snap.property.phase)],
                  [t('Roof'), snap.property.roofType && t(snap.property.roofType)],
                  [t('Storeys'), snap.property.storeys],
                  [t('Site notes'), snap.property.notes ? <span key="n" className="whitespace-pre-wrap">{snap.property.notes}</span> : null],
                ]}
              />
            </CardBody>
          </Card>
          <BillsCard bills={bills} available={false} />
          <Card>
            <CardHeader title={t('What was sold')} />
            <CardBody>
              <Dl
                rows={[
                  [t('System|solar'), snap.quote ? [formatKw(snap.quote.dcWatts), snap.quote.storageWh ? t('{power} battery', { power: formatKwh(snap.quote.storageWh) }) : ''].filter(Boolean).join(' + ') : null],
                  [t('Description'), snap.quote?.title],
                  [t('Quote version'), snap.quote ? `v${snap.quote.version}` : null],
                  [t('Total price'), snap.quote ? formatCents(snap.quote.totalCents, snap.quote.currency) : null],
                  ...(snap.contract ? ([[t('Signed copy on file'), t('signed {date}', { date: formatDateOnly(parseDateOnly(snap.contract.signedOn)) })]] as [string, ReactNode][]) : []),
                  [
                    t('Deposit'),
                    dep ? (
                      <span key="d" className="flex flex-wrap items-center gap-2">
                        {formatCents(dep.amountCents, dep.currency)} · {t(DEPOSIT_METHOD_LABEL[dep.method as keyof typeof DEPOSIT_METHOD_LABEL]) ?? dep.method}
                        {header.deposit === 'CONFIRMED' ? <Badge tone="green">{t('Confirmed as received')}</Badge> : <Badge tone="amber">{t('To be confirmed when you accept')}</Badge>}
                      </span>
                    ) : null,
                  ],
                  ...(dep?.note ? ([[t('Note on the deposit'), <span key="n" className="whitespace-pre-wrap">{dep.note}</span>]] as [string, ReactNode][]) : []),
                  [t('Balance to collect'), snap.quote?.totalCents != null && dep ? formatCents(Math.max(0, snap.quote.totalCents - dep.amountCents), snap.quote.currency) : null],
                  [
                    t('Rebate'),
                    <span key="r" className="flex flex-wrap items-center gap-2">
                      {hasRebate === null ? t('Sales did not say. Handled as a job with a rebate.') : hasRebate ? t('The job comes with a rebate') : t('No rebate on this job')}
                      {canAddFiles && !view?.rebate.appliedAt && (
                        <ActionButton
                          action={hasRebateAction.bind(null, order.id, hasRebate === false ? 'yes' : 'no')}
                          variant="link"
                          confirm={hasRebate === false ? t('Change this job to one with a rebate? You will be reminded to apply for it after the installation.') : t('Change this job to one without a rebate? The step of applying for it is left out.')}
                        >
                          {hasRebate === false ? t('There is one after all') : t('There is none')}
                        </ActionButton>
                      )}
                    </span>,
                  ],
                ]}
              />
            </CardBody>
          </Card>
          {cost && <OpsJobCost orderId={order.id} cost={cost} />}
          <Card>
            <CardHeader title={t('Checklist at the time of the push')} />
            <ul className="divide-y divide-slate-100">
              {snap.checklist.map((item) => (
                <li key={item.key} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">{t(item.label)}</p>
                    <p className="text-slate-500">{retell(item.detail)}</p>
                  </div>
                  {latest.returnMissing.includes(item.key) ? <Badge tone="red">{t('Flagged')}</Badge> : <Badge tone="green">{t('Provided')}</Badge>}
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-4">
          <SummaryCard summary={summary} available={false} />
          <Card id="documents">
            <CardHeader
              title={t('Documents')}
              description={
                canAddFiles
                  ? t('The files as they are now. While the order is with you, add what you get from the customer or the installer here: what is missing is quicker to ask for directly than to send the order back. Files from sales stay as they are. What you add is not shown to sales, except the certificate of compliance.')
                  : t('These are the files as they are now. If sales adds or replaces a file after a return, you see the new one.')
              }
            />
            <CardBody className="space-y-4">
              {types
                .filter((type) => documents.some((d) => d.typeId === type.id) || (canAddFiles && !type.isSystem))
                .map((type) => (
                  <div key={type.id} id={`folder-${type.key}`}>
                    <p className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">{t(type.label)}</p>
                    <ul className="space-y-2">
                      {documents
                        .filter((d) => d.typeId === type.id)
                        .map((d) => (
                          <DocTile
                            key={d.id}
                            doc={{ id: d.id, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, hasThumb: !!d.thumbKey, createdAt: d.createdAt, takenAt: d.takenAt, uploadedBy: d.uploadedBy?.name, source: d.source, note: d.note }}
                            actions={
                              canAddFiles && !type.isSystem && d.uploadedById === user.id ? (
                                <ActionButton action={deleteDocumentAction.bind(null, d.id)} variant="link-danger" confirm={t('Remove “{fileName}” from this order?', { fileName: d.fileName })}>
                                  {t('Remove')}
                                </ActionButton>
                              ) : undefined
                            }
                          />
                        ))}
                    </ul>
                    {canAddFiles && !type.isSystem && (
                      <div className="mt-2">
                        <Uploader endpoint={`/api/orders/${order.id}/documents?typeId=${type.id}`} compact />
                      </div>
                    )}
                  </div>
                ))}
              {documents.length === 0 && !canAddFiles && <p className="text-sm text-slate-500">{t('No files.')}</p>}
            </CardBody>
          </Card>
          {(mail.emails.length > 0 || (canAddFiles && mailSetUp)) && (
            <Card id="mail">
              <CardHeader
                title={t('Email with the customer')}
                description={t('What sales, you and the customer wrote to each other, newest first. While the order is with you, you write to the customer from here and their answers arrive here. Sales does not see what you write or receive.')}
                actions={
                  compose ? (
                    <Modal trigger={t('Write an email')} title={t('Write to {name}', { name: snap.customer.name })} variant="primary" size="sm" description={t('Sent from {address}. It also appears in that mailbox’s sent folder.', { address: mailbox!.address })}>
                      <Compose data={compose} idPrefix="ops-mail" />
                    </Modal>
                  ) : canAddFiles && mailSetUp && !mailbox ? (
                    <Link href="/account/email" className={buttonClass('secondary', 'sm')}>
                      {t('Connect your mailbox')}
                    </Link>
                  ) : null
                }
              />
              {mailbox?.needsReconnect && (
                <div className="px-4 pt-3">
                  <Alert tone="red" title={t('Your mailbox has to be connected again')}>
                    {t('You cannot write from here and new e-mails are not arriving.')}
                    {sentenceGap()}
                    <Link href="/account/email" className="font-medium underline">
                      {t('Connect it again')}
                    </Link>
                  </Alert>
                </div>
              )}
              {mail.emails.length === 0 ? (
                <EmptyState title={t('No email yet')}>{mailbox ? t('Messages to and from this customer appear here within a minute or two of being sent or received.') : t('Connect your mailbox to write to the customer from here.')}</EmptyState>
              ) : (
                <EmailList
                  emails={mail.emails}
                  reply={
                    compose
                      ? (email) => (
                          <Modal trigger={t('Reply')} title={t('Reply to {fromName}', { fromName: email.fromName || email.fromAddress })} size="sm" variant="secondary">
                            <Compose data={{ ...compose, to: email.unknownSender ? compose.to : email.fromAddress }} idPrefix={`reply-${email.id}`} subject={replySubject(email.subject)} replyTo={email.id} />
                          </Modal>
                        )
                      : undefined
                  }
                />
              )}
            </Card>
          )}
          <Card>
            <CardHeader title={t('Timeline')} description={t('The full history of the sale, for context.')} />
            <Timeline entries={timeline} />
          </Card>
        </div>
      </div>
    </>
  );
}

/**
 * What is still on order for a job, for the confirm before it is marked done: each item once, all
 * of it added up, with the purchase orders it is on, oldest first. The items are set apart by
 * semicolons, as an item's purchase orders are listed with commas. Empty when everything ordered
 * for the job has come in.
 */
function stillOnOrderWords(purchaseOrders: readonly { poNumber: string; lines: readonly { equipment: string; quantity: number; arrivedOn: Date | null }[] }[]): string {
  const items = new Map<string, { quantity: number; orders: string[] }>();
  // The purchase orders come latest first.
  for (const po of [...purchaseOrders].reverse()) {
    for (const l of po.lines) {
      if (l.arrivedOn) continue;
      const item = items.get(l.equipment) ?? { quantity: 0, orders: [] };
      item.quantity += l.quantity;
      if (!item.orders.includes(po.poNumber)) item.orders.push(po.poNumber);
      items.set(l.equipment, item);
    }
  }
  const and = (xs: string[]) => (xs.length > 1 ? t('{first} and {last}', { first: xs.slice(0, -1).join(t(', ')), last: xs[xs.length - 1] }) : (xs[0] ?? ''));
  return [...items].map(([name, item]) => t('{quantity} × {name} on {orders}', { quantity: item.quantity, name, orders: and(item.orders.map((n) => t('PO {poNumber}', { poNumber: n }))) })).join(t('; '));
}

/** The balance is in the account: closing the job, with what arrived if that is known. */
function FinalPaymentModal({ orderId, orderNo, today, variant, idPrefix = 'final' }: { orderId: string; orderNo: string; today: string; variant?: 'primary'; idPrefix?: string }) {
  return (
    <Modal
      trigger={t('Final payment received')}
      title={t('Final payment for {orderNo}', { orderNo })}
      size="sm"
      variant={variant}
      description={t('Say this once the balance is in the account. The job is closed, and finance, the salesperson and the managers are told.')}
    >
      <ActionForm action={finalPaymentAction.bind(null, orderId)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={`${idPrefix}-amount`} optional>
              {t('Amount received ($)')}
            </Label>
            <Input id={`${idPrefix}-amount`} name="amount" inputMode="decimal" />
            <FieldError name="amount" />
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-on`}>{t('Received on')}</Label>
            <Input id={`${idPrefix}-on`} name="receivedOn" type="date" required defaultValue={today} max={today} />
            <FieldError name="receivedOn" />
          </div>
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-note`} optional>
            {t('Note')}
          </Label>
          <Textarea id={`${idPrefix}-note`} name="note" rows={2} placeholder={t('Bank reference, or anything unusual about the payment')} />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel={t('Closing…')}>{t('Close the job')}</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
