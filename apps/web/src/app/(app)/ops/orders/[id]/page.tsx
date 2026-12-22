import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  BEST_TIME_LABEL,
  CA_STATUSES,
  CA_STATUS_LABEL,
  DELIVERY_MODES,
  DELIVERY_MODE_LABEL,
  DEPOSIT_METHOD_LABEL,
  NotFoundError,
  REBATE_METHODS,
  REBATE_METHOD_LABEL,
  REFUND_LABEL,
  STC_PLATFORMS,
  STC_PLATFORM_LABEL,
  can,
  dateOnlyString,
  formatCents,
  formatDateOnly,
  formatKw,
  formatKwh,
  getJobCost,
  getOperationsSettings,
  getOperationsView,
  getOrderDocuments,
  getOrderHandoff,
  getOrderHeader,
  getOrderTimeline,
  latestQuoteReading,
  listEquipment,
  listInstallers,
  listStock,
  listWarehouses,
  opsFolderBlockReason,
  parseDateOnly,
  quoteDifferences,
  rebateApplies,
  replySubject,
  type HandoffSnapshot,
  type LeadDetails,
  type OrderHeader,
} from '@bluven/core';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { assistantConfigured, getAssistantSettings, getMailPause, getOrderBills, getOrderMail, getOrderSummary, getOwnMailbox, getQuoteReading, storedBrief, zohoSettings } from '@bluven/integrations';
import { BillsCard, BriefCard, SummaryCard } from '@/components/assistant';
import { DocTile } from '@/components/doc-tile';
import { EmailList } from '@/components/email-list';
import { Compose, composeUpload, type ComposeData } from '@/components/mail-compose';
import { AfterInstallation, NoticeList, OpsItemList, OpsNotes } from '@/components/operations';
import { Timeline } from '@/components/timeline';
import { Uploader } from '@/components/uploader';
import { Alert, Badge, Card, CardBody, CardHeader, Checkbox, Dl, EmptyState, Input, Label, PageHeader, Select, StageBadge, Textarea, buttonClass } from '@/components/ui';
import { fmtDateTime, inputDate } from '@/lib/fmt';
import { requireSession } from '@/lib/session';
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

export const metadata: Metadata = { title: 'Order with operations' };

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
    getOrderMail(ctx, id),
    getOrderSummary(ctx, id),
    getOrderBills(ctx, id),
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
  const goodsFirst = listFirst ? 'Once the list is checked against the quote and everything has arrived.' : 'Once everything this job needs has arrived.';
  const heldBack = listFirst ? 'The list is to be checked against the quote' : 'The goods are not all here';
  // Sales says before the push whether the job comes with a rebate. Operations can correct it while the order is with them.
  const hasRebate = order.hasRebate;
  const withRebate = rebateApplies(hasRebate);
  const dep = snap.deposit;
  const depositProof = snap.documents.find((d) => d.typeKey === 'deposit_proof');
  const depositLine = dep
    ? dep.method === 'FINANCE'
      ? `The finance approval for the deposit of ${formatCents(dep.amountCents, dep.currency)} is in order`
      : dep.method === 'GATEWAY'
        ? `The deposit of ${formatCents(dep.amountCents, dep.currency)}, paid through Pylon, has arrived`
        : `The deposit of ${formatCents(dep.amountCents, dep.currency)} has arrived in the account`
    : 'The deposit has arrived in the account';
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
          documents: documents.map((d) => ({ id: d.id, fileName: d.fileName, label: types.find((t) => t.id === d.typeId)?.label ?? '', sizeBytes: d.sizeBytes })),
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
  const briefOnItsWay = assistant && latest.decision === 'PENDING' && now.getTime() - latest.pushedAt.getTime() < 10 * 60_000 && (await getAssistantSettings(ctx.db)).autoBrief;
  // The assistant reads the quote soon after the push. Operations can have it read again, before they accept and while they arrange the job.
  const quoteState = assistant && (pending || (arranging && !!view)) ? await getQuoteReading(ctx, order.id) : null;
  const quoteReader = quoteState ? <QuoteReader orderId={order.id} read={!!quoteState.reading} waiting={quoteState.waiting} /> : undefined;

  return (
    <>
      <PageHeader
        back={{ href: arranging ? '/ops?tab=jobs' : installed ? '/ops?tab=installed' : order.stage === 'COMPLETED' ? '/ops?tab=closed' : '/ops', label: 'Operations' }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {snap.customer.name}
            <span className="text-sm font-normal text-slate-500">{order.orderNo}</span>
            <StageBadge stage={order.stage} sideState={order.sideState} />
          </span>
        }
        description={`${snap.property.address} · Salesperson: ${snap.owner?.name ?? 'unassigned'} · Submission ${latest.version}, pushed ${fmtDateTime(latest.pushedAt)}`}
        actions={
          <>
            {(pending || arranging) && (
              <Modal
                trigger={pending ? 'Refuse' : 'Return to sales'}
                title={pending ? 'Refuse this order' : 'Return this order to sales'}
                variant={pending ? 'danger' : 'secondary'}
                description={
                  arranging
                    ? 'For what you cannot settle without the salesperson, for example a customer you cannot reach. What you have arranged is kept, and the order comes back when sales pushes it again.'
                    : 'For an order you cannot take on as it stands. Sales is notified, sorts it out and pushes the order again, or cancels it. A file that is missing is quicker to ask for directly.'
                }
              >
                <ActionForm action={returnHandoffAction.bind(null, order.id)} className="space-y-4">
                  <div>
                    <Label htmlFor="return-reason">{pending ? 'Why do you refuse it?' : 'Why is the salesperson needed?'}</Label>
                    <Textarea
                      id="return-reason"
                      name="reason"
                      rows={4}
                      required
                      placeholder={pending ? 'Be specific, for example: the proposal on file is for a different address' : 'Be specific, for example: the customer does not answer calls or e-mails since Monday'}
                    />
                    <FieldError name="reason" />
                  </div>
                  <fieldset>
                    <legend className="mb-1.5 text-xs font-medium text-slate-600">Which items does this concern? (optional)</legend>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {snap.checklist.map((item) => (
                        <Checkbox key={item.key} name="missing" value={item.key} label={item.label} />
                      ))}
                    </div>
                  </fieldset>
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton variant="danger" pendingLabel={pending ? 'Refusing…' : 'Returning…'}>
                      {pending ? 'Refuse' : 'Return to sales'}
                    </SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {arranging && (
              <Modal trigger="Cancel order" title="Cancel this order" variant="danger" description="For a job that cannot go ahead. The salesperson and the managers are told.">
                <ActionForm action={cancelOrderAction.bind(null, order.id)} className="space-y-4">
                  <div>
                    <Label htmlFor="cancel-note">Why is the order being cancelled?</Label>
                    <Textarea id="cancel-note" name="note" rows={3} required />
                    <FieldError name="note" />
                  </div>
                  <div>
                    <Label htmlFor="cancel-refund">Deposit refund</Label>
                    <Select id="cancel-refund" name="refundStatus" required defaultValue="">
                      <option value="" disabled>
                        Choose
                      </option>
                      <option value="PENDING">{REFUND_LABEL.PENDING} (finance will be notified)</option>
                      <option value="NOT_REQUIRED">{REFUND_LABEL.NOT_REQUIRED}</option>
                      <option value="REFUNDED">{REFUND_LABEL.REFUNDED}</option>
                    </Select>
                    <FieldError name="refundStatus" />
                  </div>
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton>Keep the order</CancelButton>
                    <SubmitButton variant="danger">Cancel order</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {pending && (
              <Modal
                trigger="Accept order"
                title={`Accept ${order.orderNo}`}
                variant="primary"
                description="Accepting makes the job yours. Finance is told that the deposit has arrived, sales is told that you have taken the order on, and the customer gets the welcome e-mail."
              >
                <ActionForm action={acceptHandoffAction.bind(null, order.id)} className="space-y-4">
                  {dep && (
                    <Dl
                      rows={[
                        ['Deposit', `${formatCents(dep.amountCents, dep.currency)} · ${DEPOSIT_METHOD_LABEL[dep.method as keyof typeof DEPOSIT_METHOD_LABEL] ?? dep.method}`],
                        ...(dep.note ? ([['Note from sales', <span key="n" className="whitespace-pre-wrap">{dep.note}</span>]] as [string, ReactNode][]) : []),
                        ...(depositProof
                          ? ([
                              [
                                'Proof',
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
                      {header.deposit === 'CONFIRMED' ? 'Confirmed when this order was accepted before.' : 'Check the account first. If the money is not there yet, leave the order waiting.'}
                    </p>
                  </div>
                  {noConfirmedAddress && !view && settings.notices.WELCOME.enabled && (
                    <Alert tone="amber">
                      {addresses.length > 0
                        ? `Nobody has confirmed that ${addresses[0]!.email} is the customer’s address, so the welcome e-mail will be held back. You can confirm the address and send it afterwards, further down this page.`
                        : 'The customer has no e-mail address on record, so the welcome e-mail cannot go out.'}
                    </Alert>
                  )}
                  <FormMessage />
                  <div className="flex justify-end gap-2">
                    <CancelButton />
                    <SubmitButton pendingLabel="Accepting…">Accept order</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
            )}
            {arranging && (
              <ActionButton
                action={markJobDoneAction.bind(null, order.id)}
                variant="primary"
                confirm={`Mark the installation for ${order.orderNo} as done?${settings.notices.JOB_DONE.enabled ? ' The customer is thanked.' : ''} The balance is asked for later, once the certificate of compliance is on file.${openItems.length > 0 ? ` Still open on the job: ${openItems.map((i) => i.label.toLowerCase()).join(', ')}.` : ''}${stillOnOrder ? ` Still on order for this job: ${stillOnOrder}. Once it is done, they are for stock. If they went to the site, mark them as arrived there first.` : ''}`}
              >
                Job done
              </ActionButton>
            )}
            {installed && <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={today} variant="primary" />}
          </>
        }
      />

      <div className="mb-4 space-y-2">
        {order.sideState === 'CANCELLED' && <Alert tone="red" title="This order was cancelled">{order.cancelNote}</Alert>}
        {latest.decision === 'ACCEPTED' && active && (
          <Alert tone={order.stage === 'COMPLETED' ? 'green' : 'blue'}>
            Accepted {fmtDateTime(latest.decidedAt)}
            {latest.decidedBy ? ` by ${latest.decidedBy.name}` : ''}.{' '}
            {order.stage === 'COMPLETED'
              ? `The final payment has arrived and the job was closed ${fmtDateTime(order.completedAt)}.`
              : order.stage === 'INSTALLED'
                ? `The job was done ${fmtDateTime(order.jobDoneAt)}. It closes when the final payment has arrived.`
                : 'Arrange the items below in any order, tell the customer the dates, and mark the job as done after the installation.'}
          </Alert>
        )}
        {latest.decision === 'RETURNED' && (
          <Alert tone="amber" title={`${latest.acceptedAt ? 'Returned to sales' : 'Refused'} ${fmtDateTime(latest.decidedAt)}${latest.decidedBy ? ` by ${latest.decidedBy.name}` : ''}`}>
            <p className="whitespace-pre-wrap">{latest.returnReason}</p>
            <p className="mt-1">It will reappear under “To accept” once sales pushes it again.</p>
          </Alert>
        )}
        {earlierReturns.length > 0 && (
          <Alert tone="blue" title={`Back with sales ${earlierReturns.length} time${earlierReturns.length === 1 ? '' : 's'} before`}>
            <ul className="mt-1 space-y-1">
              {earlierReturns.map((p) => (
                <li key={p.id}>
                  <span className="font-medium">
                    Submission {p.version}, {p.acceptedAt ? 'returned after it was accepted' : 'refused'}:
                  </span>{' '}
                  <span className="whitespace-pre-wrap">{p.returnReason}</span>
                  {p.returnMissing.length > 0 && <span className="text-slate-600"> ({p.returnMissing.map((k) => labelFor.get(k) ?? k).join(', ')})</span>}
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
                title="The job"
                description={
                  canChange
                    ? 'What you have arranged. The items stand side by side: fill in whichever is settled, in any order. Only the electrician and the installation date wait, until the goods are here. The managers read this; sales does not.'
                    : 'What was arranged for this job.'
                }
                actions={openItems.length === 0 ? <Badge tone="green">All settled</Badge> : <Badge tone="slate">{openItems.length} open</Badge>}
              />
              {canChange ? (
                <CardBody>
                  <ActionForm action={updateOpsJobAction.bind(null, order.id)} keepValues className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="job-ca">Connection approval</Label>
                        <Select id="job-ca" name="caStatus" defaultValue={job.caStatus}>
                          {CA_STATUSES.map((v) => (
                            <option key={v} value={v}>
                              {CA_STATUS_LABEL[v]}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="caStatus" />
                      </div>
                      <div>
                        <Label htmlFor="job-ca-ref" optional>
                          Application number
                        </Label>
                        <Input id="job-ca-ref" name="caReference" defaultValue={job.caReference} maxLength={100} />
                        <FieldError name="caReference" />
                      </div>
                      <div>
                        <Label htmlFor="job-stc">Job assigned on</Label>
                        <Select id="job-stc" name="stcPlatform" defaultValue={job.stcPlatform ?? ''}>
                          <option value="">Not assigned yet</option>
                          {STC_PLATFORMS.map((v) => (
                            <option key={v} value={v}>
                              {STC_PLATFORM_LABEL[v]}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="stcPlatform" />
                      </div>
                      <div>
                        <Label htmlFor="job-stc-ref" optional>
                          Job number there
                        </Label>
                        <Input id="job-stc-ref" name="stcReference" defaultValue={job.stcReference} maxLength={100} />
                        <FieldError name="stcReference" />
                      </div>
                      <div>
                        <Label htmlFor="job-installer">Installer</Label>
                        {/* Remounted when the record changes, so that an electrician added from the dialog below shows as chosen. */}
                        <Select key={job.installerId ?? ''} id="job-installer" name="installerId" defaultValue={job.installerId ?? ''} disabled={waitsForGoods && !job.installerId}>
                          <option value="">Not chosen yet</option>
                          {chosen && <option value={chosen.id}>{chosen.name}</option>}
                          {installers.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                        </Select>
                        {waitsForGoods && <p className="mt-1 text-xs text-slate-500">{job.installerId ? `${heldBack}: the electrician can be taken off, not changed.` : goodsFirst}</p>}
                        <FieldError name="installerId" />
                      </div>
                      <div>
                        <Label htmlFor="job-date">Installation date</Label>
                        <Input id="job-date" name="installDate" type="date" defaultValue={dateOnlyString(job.installDate)} disabled={waitsForGoods && !job.installDate} />
                        <p className="mt-1 text-xs text-slate-500">
                          {waitsForGoods ? (job.installDate ? `${heldBack}: the date can be taken off, not moved.` : goodsFirst) : 'Once the customer has agreed to it, say so below. A date that moves has to be agreed again.'}
                        </p>
                        <FieldError name="installDate" />
                      </div>
                      <div>
                        <Label htmlFor="job-delivery">Delivery</Label>
                        <Select id="job-delivery" name="deliveryMode" defaultValue={job.deliveryMode ?? ''}>
                          <option value="">Not arranged yet</option>
                          {DELIVERY_MODES.map((v) => (
                            <option key={v} value={v}>
                              {DELIVERY_MODE_LABEL[v]}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="deliveryMode" />
                      </div>
                      <div>
                        <Label htmlFor="job-eta" optional>
                          Expected on site
                        </Label>
                        <Input id="job-eta" name="deliveryEta" type="date" defaultValue={dateOnlyString(job.deliveryEta)} />
                        <p className="mt-1 text-xs text-slate-500">For a delivery. Not kept when the installer picks the equipment up.</p>
                        <FieldError name="deliveryEta" />
                      </div>
                    </div>
                    <FormMessage />
                    <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
                  </ActionForm>
                  <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
                    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700${waitsForGoods ? ' hidden' : ''}`}>
                      <span>The electrician is not on the list?</span>
                      <Modal trigger="Add an electrician" title="Add an electrician" size="sm" description="They go onto the list for every job, and onto this job. Save what you have changed above first.">
                        <ActionForm action={addInstallerToJobAction.bind(null, order.id)} className="space-y-4">
                          <div>
                            <Label htmlFor="new-installer-name">Name</Label>
                            <Input id="new-installer-name" name="name" required maxLength={100} />
                            <FieldError name="name" />
                          </div>
                          <div>
                            <Label htmlFor="new-installer-contact" optional>
                              Phone or e-mail
                            </Label>
                            <Input id="new-installer-contact" name="contact" maxLength={200} />
                            <FieldError name="contact" />
                          </div>
                          <FormMessage />
                          <div className="flex justify-end gap-2">
                            <CancelButton />
                            <SubmitButton pendingLabel="Adding…">Add to the list and to this job</SubmitButton>
                          </div>
                        </ActionForm>
                      </Modal>
                      <Link href="/ops/installers" className="font-medium text-brand-700 hover:underline">
                        The list of electricians
                      </Link>
                    </div>
                    {job.installDate && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700">
                        {view.installDateConfirmedAt ? (
                          <>
                            <span>
                              The customer agreed to {formatDateOnly(job.installDate)} <span className="text-slate-500">({fmtDateTime(view.installDateConfirmedAt)})</span>.
                            </span>
                            <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'no')} size="sm" confirm="Mark the installation date as not confirmed with the customer?">
                              Not confirmed after all
                            </ActionButton>
                          </>
                        ) : (
                          <>
                            <span>Has the customer agreed to {formatDateOnly(job.installDate)}?</span>
                            <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'yes')} size="sm" variant="primary">
                              The customer has confirmed the date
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
              <CardHeader title="Tell the customer the dates" description="An e-mail with the installation date and how the equipment arrives. Send it when both are settled, and again when either changes." />
              <CardBody className="space-y-3">
                {!datesSettled ? (
                  <p className="text-sm text-slate-500">Fill in the installation date and the delivery first.</p>
                ) : view.scheduleUpToDate ? (
                  <p className="text-sm text-slate-700">The customer has been told the dates as they stand now.</p>
                ) : (
                  <>
                    <Dl rows={view.items.filter((i) => i.key === 'installDate' || i.key === 'delivery').map((i) => [i.label, i.detail])} />
                    <ActionButton action={sendScheduleNoticeAction.bind(null, order.id)} variant="primary" confirm="Send the customer the installation date and the delivery as they stand now?">
                      Send the dates to the customer
                    </ActionButton>
                  </>
                )}
              </CardBody>
            </Card>
          )}
          {view && view.jobDoneAt && (
            <Card id="after">
              <CardHeader
                title="After the installation"
                description={`${withRebate ? 'You are reminded to apply for the rebate.' : 'This job comes without a rebate.'} The balance is asked for once the certificate of compliance is on file: the salesperson passes it on to the customer and collects the final payment.`}
              />
              <CardBody className="space-y-3">
                <AfterInstallation view={view} />
                {active && (
                  <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                    {withRebate && (
                      <Modal
                        trigger={view.rebate.appliedAt ? 'Rebate details' : 'Rebate applied for'}
                        title={view.rebate.appliedAt ? 'What was applied for' : 'The rebate has been applied for'}
                        size="sm"
                        variant={view.rebate.overdue ? 'primary' : 'secondary'}
                        description="The application itself is made on the platform. Here you note that it is done, and what you want to keep about it."
                      >
                        <ActionForm action={rebateAppliedAction.bind(null, order.id)} className="space-y-4">
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <Label htmlFor="rebate-amount" optional>
                                Amount ($)
                              </Label>
                              <Input id="rebate-amount" name="amount" inputMode="decimal" defaultValue={view.rebate.amountCents !== null ? (view.rebate.amountCents / 100).toFixed(2) : ''} />
                              <FieldError name="amount" />
                            </div>
                            <div>
                              <Label htmlFor="rebate-method" optional>
                                Applied for
                              </Label>
                              <Select id="rebate-method" name="method" defaultValue={view.rebate.method ?? ''}>
                                <option value="">Not noted</option>
                                {REBATE_METHODS.map((m) => (
                                  <option key={m} value={m}>
                                    {REBATE_METHOD_LABEL[m]}
                                  </option>
                                ))}
                              </Select>
                              <FieldError name="method" />
                            </div>
                          </div>
                          <FormMessage />
                          <div className="flex justify-end gap-2">
                            <CancelButton />
                            <SubmitButton>{view.rebate.appliedAt ? 'Save' : 'Rebate applied for'}</SubmitButton>
                          </div>
                        </ActionForm>
                      </Modal>
                    )}
                    {view.rebate.appliedAt && !view.rebate.receivedAt && (
                      <ActionButton action={rebateReceivedAction.bind(null, order.id, 'yes')} size="sm">
                        Rebate received
                      </ActionButton>
                    )}
                    {view.rebate.receivedAt && (
                      <ActionButton action={rebateReceivedAction.bind(null, order.id, 'no')} size="sm" confirm="Mark the rebate as not received yet?">
                        Rebate not received after all
                      </ActionButton>
                    )}
                    {view.rebate.appliedAt && (
                      <ActionButton action={rebateNotAppliedAction.bind(null, order.id)} size="sm" confirm="Mark the rebate as not applied for yet?">
                        Rebate not applied for after all
                      </ActionButton>
                    )}
                    {installed && (
                      <>
                        {view.balance.certificateOnFile ? (
                          <Modal
                            trigger={view.balance.askedAt ? 'Ask sales again' : 'Ask for the balance'}
                            title={view.balance.askedAt ? 'Ask the salesperson again' : 'Ask for the balance'}
                            size="sm"
                            variant={view.balance.askedAt ? 'secondary' : 'primary'}
                            description={
                              view.balance.askedAt
                                ? 'For when the balance has not arrived. The salesperson gets a new task and a notification, and the customer’s days start afresh.'
                                : 'The salesperson gets a task and a notification: to pass the certificate of compliance on to the customer and to ask for the final payment.'
                            }
                          >
                            <ActionForm action={askForBalanceAction.bind(null, order.id)} className="space-y-4">
                              <div>
                                <Label htmlFor="chase-note" optional>
                                  Anything they should know
                                </Label>
                                <Textarea id="chase-note" name="note" rows={3} placeholder="For example the amount that is still open" />
                              </div>
                              <FormMessage />
                              <div className="flex justify-end gap-2">
                                <CancelButton />
                                <SubmitButton>{view.balance.askedAt ? 'Ask sales again' : 'Ask for the balance'}</SubmitButton>
                              </div>
                            </ActionForm>
                          </Modal>
                        ) : (
                          <a href="#folder-compliance_certificate" className={buttonClass('secondary', 'sm')}>
                            File the certificate of compliance to ask for the balance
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
              <CardHeader title="Notes on the job" description="Anything out of the ordinary about this job. The managers read them on the order; sales does not." />
              <CardBody className="space-y-3">
                {active && (
                  <ActionForm action={addOpsNoteAction.bind(null, order.id)} className="space-y-2">
                    <Label htmlFor="ops-note">Add a note</Label>
                    <Textarea id="ops-note" name="body" rows={2} required />
                    <FieldError name="body" />
                    <FormMessage />
                    <SubmitButton pendingLabel="Saving…">Add note</SubmitButton>
                  </ActionForm>
                )}
                <OpsNotes notes={view.notes} />
              </CardBody>
            </Card>
          )}
          {view && (
            <Card id="notices">
              <CardHeader title="E-mails to the customer" description="They go out by themselves: the welcome when you accept, the dates when you send them, and the thank-you when the job is done." />
              {addresses.some((a) => a.unconfirmed) && active && (
                <div className="border-b border-slate-100 px-4 py-3">
                  <p className="text-sm text-slate-700">{noConfirmedAddress ? 'Nobody has confirmed the customer’s e-mail address yet, so nothing can be sent.' : 'One of the customer’s addresses has not been confirmed.'}</p>
                  <ul className="mt-2 space-y-1.5">
                    {addresses
                      .filter((a) => a.unconfirmed)
                      .map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="text-slate-900">{a.email}</span>
                          <ActionButton action={confirmEmailAction.bind(null, order.id, a.id)} size="sm" confirm={`Confirm that ${a.email} is the customer’s own address?`}>
                            This is the customer’s address
                          </ActionButton>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
              <NoticeList notices={view.notices} pausedUntil={mailPause?.until ?? null} retry={active ? (noticeId) => retryNoticeAction.bind(null, noticeId) : undefined} />
            </Card>
          )}
          <BriefCard brief={storedBrief(latest.brief)} writtenAt={latest.briefAt} available={assistant} automatic={briefOnItsWay} write={writeBriefAction.bind(null, order.id)} />
          {snap.order.notes && (
            <Card>
              <CardHeader title="Notes from sales" />
              <CardBody>
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-slate-800">{snap.order.notes}</p>
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="Customer" />
            <CardBody>
              <Dl
                rows={[
                  ['Name', snap.customer.name],
                  ['Phone', snap.customer.phones.join(', ')],
                  ['Email', snap.customer.emails.join(', ')],
                  ['Best time to contact', lead.bestTime ? (BEST_TIME_LABEL[lead.bestTime as keyof typeof BEST_TIME_LABEL] ?? lead.bestTime) : null],
                  ['Notes', snap.customer.notes ? <span key="n" className="whitespace-pre-wrap">{snap.customer.notes}</span> : null],
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Site" />
            <CardBody>
              <Dl
                rows={[
                  ['Address', snap.property.address],
                  ['Property type', snap.property.propertyType],
                  ['NMI', snap.property.nmi],
                  ['Retailer', snap.property.retailer],
                  ['Supply', snap.property.phase],
                  ['Roof', snap.property.roofType],
                  ['Storeys', snap.property.storeys],
                  ['Site notes', snap.property.notes ? <span key="n" className="whitespace-pre-wrap">{snap.property.notes}</span> : null],
                ]}
              />
            </CardBody>
          </Card>
          <BillsCard bills={bills} available={false} />
          <Card>
            <CardHeader title="What was sold" />
            <CardBody>
              <Dl
                rows={[
                  ['System', snap.quote ? [formatKw(snap.quote.dcWatts), snap.quote.storageWh ? `${formatKwh(snap.quote.storageWh)} battery` : ''].filter(Boolean).join(' + ') : null],
                  ['Description', snap.quote?.title],
                  ['Quote version', snap.quote ? `v${snap.quote.version}` : null],
                  ['Total price', snap.quote ? formatCents(snap.quote.totalCents, snap.quote.currency) : null],
                  ...(snap.contract ? ([['Signed copy on file', `signed ${formatDateOnly(parseDateOnly(snap.contract.signedOn))}`]] as [string, ReactNode][]) : []),
                  [
                    'Deposit',
                    dep ? (
                      <span key="d" className="flex flex-wrap items-center gap-2">
                        {formatCents(dep.amountCents, dep.currency)} · {DEPOSIT_METHOD_LABEL[dep.method as keyof typeof DEPOSIT_METHOD_LABEL] ?? dep.method}
                        {header.deposit === 'CONFIRMED' ? <Badge tone="green">Confirmed as received</Badge> : <Badge tone="amber">To be confirmed when you accept</Badge>}
                      </span>
                    ) : null,
                  ],
                  ...(dep?.note ? ([['Note on the deposit', <span key="n" className="whitespace-pre-wrap">{dep.note}</span>]] as [string, ReactNode][]) : []),
                  ['Balance to collect', snap.quote?.totalCents != null && dep ? formatCents(Math.max(0, snap.quote.totalCents - dep.amountCents), snap.quote.currency) : null],
                  [
                    'Rebate',
                    <span key="r" className="flex flex-wrap items-center gap-2">
                      {hasRebate === null ? 'Sales did not say. Handled as a job with a rebate.' : hasRebate ? 'The job comes with a rebate' : 'No rebate on this job'}
                      {canAddFiles && !view?.rebate.appliedAt && (
                        <ActionButton
                          action={hasRebateAction.bind(null, order.id, hasRebate === false ? 'yes' : 'no')}
                          variant="link"
                          confirm={hasRebate === false ? 'Change this job to one with a rebate? You will be reminded to apply for it after the installation.' : 'Change this job to one without a rebate? The step of applying for it is left out.'}
                        >
                          {hasRebate === false ? 'There is one after all' : 'There is none'}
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
            <CardHeader title="Checklist at the time of the push" />
            <ul className="divide-y divide-slate-100">
              {snap.checklist.map((item) => (
                <li key={item.key} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">{item.label}</p>
                    <p className="text-slate-500">{item.detail}</p>
                  </div>
                  {latest.returnMissing.includes(item.key) ? <Badge tone="red">Flagged</Badge> : <Badge tone="green">Provided</Badge>}
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-4">
          <SummaryCard summary={summary} available={false} />
          <Card id="documents">
            <CardHeader
              title="Documents"
              description={
                canAddFiles
                  ? 'The files as they are now. While the order is with you, add what you get from the customer or the installer here: what is missing is quicker to ask for directly than to send the order back. Files from sales stay as they are. What you add is not shown to sales, except the certificate of compliance.'
                  : 'These are the files as they are now. If sales adds or replaces a file after a return, you see the new one.'
              }
            />
            <CardBody className="space-y-4">
              {types
                .filter((t) => documents.some((d) => d.typeId === t.id) || (canAddFiles && !t.isSystem))
                .map((t) => (
                  <div key={t.id} id={`folder-${t.key}`}>
                    <p className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">{t.label}</p>
                    <ul className="space-y-2">
                      {documents
                        .filter((d) => d.typeId === t.id)
                        .map((d) => (
                          <DocTile
                            key={d.id}
                            doc={{ id: d.id, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, hasThumb: !!d.thumbKey, createdAt: d.createdAt, takenAt: d.takenAt, uploadedBy: d.uploadedBy?.name, source: d.source, note: d.note }}
                            actions={
                              canAddFiles && !t.isSystem && d.uploadedById === user.id ? (
                                <ActionButton action={deleteDocumentAction.bind(null, d.id)} variant="link-danger" confirm={`Remove “${d.fileName}” from this order?`}>
                                  Remove
                                </ActionButton>
                              ) : undefined
                            }
                          />
                        ))}
                    </ul>
                    {canAddFiles && !t.isSystem && (
                      <div className="mt-2">
                        <Uploader endpoint={`/api/orders/${order.id}/documents?typeId=${t.id}`} compact />
                      </div>
                    )}
                  </div>
                ))}
              {documents.length === 0 && !canAddFiles && <p className="text-sm text-slate-500">No files.</p>}
            </CardBody>
          </Card>
          {(mail.emails.length > 0 || (canAddFiles && mailSetUp)) && (
            <Card id="mail">
              <CardHeader
                title="Email with the customer"
                description="What sales, you and the customer wrote to each other, newest first. While the order is with you, you write to the customer from here and their answers arrive here. Sales does not see what you write or receive."
                actions={
                  compose ? (
                    <Modal trigger="Write an email" title={`Write to ${snap.customer.name}`} variant="primary" size="sm" description={`Sent from ${mailbox!.address}. It also appears in that mailbox’s sent folder.`}>
                      <Compose data={compose} idPrefix="ops-mail" />
                    </Modal>
                  ) : canAddFiles && mailSetUp && !mailbox ? (
                    <Link href="/account/email" className={buttonClass('secondary', 'sm')}>
                      Connect your mailbox
                    </Link>
                  ) : null
                }
              />
              {mailbox?.needsReconnect && (
                <div className="px-4 pt-3">
                  <Alert tone="red" title="Your mailbox has to be connected again">
                    You cannot write from here and new e-mails are not arriving.{' '}
                    <Link href="/account/email" className="font-medium underline">
                      Connect it again
                    </Link>
                  </Alert>
                </div>
              )}
              {mail.emails.length === 0 ? (
                <EmptyState title="No email yet">{mailbox ? 'Messages to and from this customer appear here within a minute or two of being sent or received.' : 'Connect your mailbox to write to the customer from here.'}</EmptyState>
              ) : (
                <EmailList
                  emails={mail.emails}
                  reply={
                    compose
                      ? (email) => (
                          <Modal trigger="Reply" title={`Reply to ${email.fromName || email.fromAddress}`} size="sm" variant="secondary">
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
            <CardHeader title="Timeline" description="The full history of the sale, for context." />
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
  const and = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? ''));
  return [...items].map(([name, item]) => `${item.quantity} × ${name} on ${and(item.orders.map((n) => `PO ${n}`))}`).join('; ');
}

/** The balance is in the account: closing the job, with what arrived if that is known. */
function FinalPaymentModal({ orderId, orderNo, today, variant, idPrefix = 'final' }: { orderId: string; orderNo: string; today: string; variant?: 'primary'; idPrefix?: string }) {
  return (
    <Modal
      trigger="Final payment received"
      title={`Final payment for ${orderNo}`}
      size="sm"
      variant={variant}
      description="Say this once the balance is in the account. The job is closed, and finance, the salesperson and the managers are told."
    >
      <ActionForm action={finalPaymentAction.bind(null, orderId)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={`${idPrefix}-amount`} optional>
              Amount received ($)
            </Label>
            <Input id={`${idPrefix}-amount`} name="amount" inputMode="decimal" />
            <FieldError name="amount" />
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-on`}>Received on</Label>
            <Input id={`${idPrefix}-on`} name="receivedOn" type="date" required defaultValue={today} max={today} />
            <FieldError name="receivedOn" />
          </div>
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-note`} optional>
            Note
          </Label>
          <Textarea id={`${idPrefix}-note`} name="note" rows={2} placeholder="Bank reference, or anything unusual about the payment" />
        </div>
        <FormMessage />
        <div className="flex justify-end gap-2">
          <CancelButton />
          <SubmitButton pendingLabel="Closing…">Close the job</SubmitButton>
        </div>
      </ActionForm>
    </Modal>
  );
}
