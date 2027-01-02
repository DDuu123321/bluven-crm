import Link from 'next/link';
import {
  REBATE_METHODS,
  REBATE_METHOD_LABEL,
  dateOnlyString,
  listDevices,
  listInstallers,
  rebateShiftWords,
  type JobTrack,
  type JobTrackKey,
  type OperationsView,
} from '@bluven/core';
import { retell, rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { CorrectFinalPaymentModal, FinalPaymentModal, ReopenFinalPaymentModal } from '@/components/final-payment';
import { JobLine as Line, JobLineGroup as Group, JobLinesCard, jobLineWords } from '@/components/job-lines';
import { VisitSheetWindow } from '@/components/outside-pages';
import { Badge, Card, CardHeader, Input, Label, LinkButton, Select, Textarea, type ButtonVariant } from '@/components/ui';
import { ArrangeVisit, InstallerSelect, MoveFields, NoteForElectrician, SaidOutside, VisitList, VisitMoves } from '@/components/visits';
import { fmtDateTime, formatDateOnly, inputDate } from '@/lib/fmt';
import {
  addInstallerToJobAction,
  askForBalanceAction,
  balanceNotArrivedAction,
  confirmInstallDateAction,
  rebateAppliedAction,
  rebateNotAppliedAction,
  rebateReceivedAction,
  sendScheduleNoticeAction,
  setRebatePeriodOkAction,
  takeBalanceBackAction,
  updateOpsJobAction,
} from '../../actions';
import { JobDoneModal } from './decisions';
import { DeliverySteps } from './delivery';
import type { OpsOrder } from './order';
import { ConnectionWindow, PlatformWindow, SaveRow } from './windows';

/**
 * The job as the lines that run side by side on it, each with a light: what is settled, what is to
 * do now, what is waited for and what is not on yet. Every line is changed from its own window,
 * which sends nothing but its own fields, so two people on two lines do not undo each other.
 */
export async function TracksCard({ o, view, base, description }: { o: OpsOrder; view: OperationsView; base: string; description?: string }) {
  const { ctx, order, arranging, installed } = o;
  const { job, waitsForGoods, rebate, balance } = view;
  // The balance closes the job, and the day and the delivery with it. What may still be open then can be recorded.
  const closed = o.active && order.stage === 'COMPLETED';
  const done = !!view.jobDoneAt;
  const track = (key: JobTrackKey): JobTrack => view.tracks.find((tr) => tr.key === key)!;
  const words = jobLineWords(view);
  const toDo = view.todo.filter((i) => i.state !== 'WAITING').length;
  const waiting = view.todo.length - toDo;
  // One button on the page stands out: that of the first line with something to do, what is overdue before the rest.
  const lead = view.tracks.find((tr) => tr.light === 'LATE') ?? view.tracks.find((tr) => tr.light === 'NOW');
  const look = (key: JobTrackKey): ButtonVariant => (lead?.key === key ? 'primary' : 'secondary');
  /** What the button of a window says: the step while it is to take, and no more than "Change" once the line is settled. */
  const opens = (key: JobTrackKey, step: string): string => (track(key).light === 'DONE' ? t('Change') : step);
  const save = updateOpsJobAction.bind(null, order.id);

  const install = view.visits.find((v) => v.kind === 'INSTALL');
  const further = view.visits.filter((v) => v.kind !== 'INSTALL');
  const [installers, devices] = await Promise.all([listInstallers(ctx.db), done ? listDevices(ctx, { orderId: order.id }) : []]);
  const choices = { installers, devices: devices.filter((d) => d.state === 'IN_USE'), address: o.snap.property.address, today: o.today };
  // Before the goods, a list that is still to be checked against the quote holds the job up as well.
  const listFirst = waitsForGoods && view.supply.state === 'TO_CHECK';
  const heldBack = listFirst ? t('The list is to be checked against the quote') : t('The goods are not all here');
  const booked = !!job.installerId || !!job.installDate;
  // The dates e-mail needs the date and the delivery, and goes out only while the job is being arranged.
  const canSendDates = arranging && view.datesEmail !== 'OFF' && view.datesSettled;
  const sendDates = (variant: ButtonVariant) => (
    <ActionButton action={sendScheduleNoticeAction.bind(null, order.id)} size="sm" variant={variant} confirm={t('Send the customer the installation date and the delivery as they stand now?')}>
      {t('Send the dates to the customer')}
    </ActionButton>
  );
  const unsent = view.todo.find((i) => i.key === 'notice');

  // Somebody asked for another day on their own page: the day is moved from where that is said.
  const wish = install?.state === 'BOOKED' ? install.wish : null;
  // Booking waits for the goods. What was booked before can still be taken off.
  const book = (!waitsForGoods || booked) && (
    <Modal
      // Once it is done only the electrician and the day it was switched on are left to note. Before that: booked in full it can be moved, and until then it is still to book.
      trigger={done ? (job.installerId ? t('Change') : t('Record the electrician')) : job.installerId && job.installDate ? t('Move or change') : t('Book the installation')}
      title={done ? t('Who did the installation, and when') : t('The day and the electrician')}
      size="sm"
      variant={wish ? 'primary' : (done ? job.installerId : job.installerId && job.installDate) ? 'secondary' : look('install')}
      description={
        closed
          ? t('The job is closed: its day stays as it is on record. Who did the installation can still be noted.')
          : waitsForGoods
            ? t('{heldBack}: what is booked can be taken off, not changed.', { heldBack })
            : done
              ? undefined
              : t('Once the customer has agreed to the day, say so on the job. A day that moves has to be agreed again.')
      }
    >
      {/* Remounted when the record changes, so that an electrician added from the other window shows as chosen. */}
      <ActionForm key={`${dateOnlyString(job.installDate)}-${job.installerId ?? ''}-${dateOnlyString(job.commissionedOn)}`} action={save} className="space-y-4">
        {!closed && (
          <div>
            <Label htmlFor="job-date">{t('Installation date')}</Label>
            <Input id="job-date" name="installDate" type="date" defaultValue={dateOnlyString(wish?.day ?? job.installDate)} />
            <FieldError name="installDate" />
            {!done && view.rebateAhead && <p className="mt-1 text-xs text-slate-500">{retell(rebateShiftWords(view.rebateAhead))}</p>}
          </div>
        )}
        <div>
          <Label htmlFor="job-installer">{t('Installer')}</Label>
          <InstallerSelect id="job-installer" value={job.installerId} current={install?.installer ?? null} installers={installers} />
          <FieldError name="installerId" />
        </div>
        {done && (
          <div>
            <Label htmlFor="job-switched-on">{t('Switched on')}</Label>
            <Input id="job-switched-on" name="commissionedOn" type="date" required max={o.today} defaultValue={dateOnlyString(job.commissionedOn)} />
            <p className="mt-1 text-xs text-slate-500">{t('The warranties and the rebate count from this day.')}</p>
            <FieldError name="commissionedOn" />
          </div>
        )}
        {!done && job.installDate && <MoveFields id="job" wish={wish} />}
        <SaveRow />
      </ActionForm>
    </Modal>
  );
  const shift = view.rebateShift;
  const aboutRebate = view.todo.find((i) => i.key === 'rebatePeriod');
  const dates = job.installDate && arranging;

  return (
    <Card id="job" className="mb-4 overflow-hidden">
      <CardHeader
        title={t('The job, line by line')}
        description={description}
        actions={
          <>
            {waiting > 0 && <Badge tone="blue">{t('{n} waiting', { n: waiting })}</Badge>}
            {toDo > 0 ? <Badge tone="amber">{t('{n} to do', { n: toDo })}</Badge> : waiting === 0 ? <Badge tone="green">{t('All settled')}</Badge> : null}
          </>
        }
      />
      {unsent && (
        <Link href={`${base}?tab=email#notices`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-red-100 bg-red-50 px-5 py-2.5 text-sm text-red-800 hover:bg-red-100/70">
          <span className="font-medium">{t(unsent.title)}</span>
          <span className="text-red-700">{retell(unsent.detail)}</span>
        </Link>
      )}

      <Group title={t('Up to the installation')}>
        <Line id="job-item-goods" track={track('goods')} {...words.goods}>
          {view.supply.tracked && (
            <LinkButton href={`${base}?tab=goods#equipment`} size="sm" variant={look('goods')}>
              {t('See the goods')}
            </LinkButton>
          )}
        </Line>

        <Line id="job-item-ca" track={track('ca')} {...words.ca}>
          <ConnectionWindow o={o} view={view} trigger={opens('ca', t('Update'))} variant={look('ca')} />
        </Line>

        <Line id="job-item-stc" track={track('stc')} {...words.stc}>
          <PlatformWindow o={o} view={view} trigger={opens('stc', t('Record the platform'))} variant={look('stc')} />
        </Line>

        <Line id="job-item-delivery" track={track('delivery')} {...words.delivery}>
          {/* Once the installation is done the goods are in the customer's house: nothing is left to say about their way there. */}
          {arranging && <DeliverySteps orderId={order.id} view={view} look={look('delivery')} />}
        </Line>

        <Line
          id="job-item-install"
          track={track('install')}
          {...words.install}
          // What the smaller rebate comes to is said under the line, beside the button.
          plain={(i) => i.key === 'rebatePeriod' || words.install.plain!(i)}
          extra={
            install && (wish || (install.state === 'BOOKED' && install.said) || dates || shift || (arranging && booked) || install.moves.length > 0) ? (
              <div className="space-y-2.5">
                <SaidOutside visit={install} canChange>
                  {wish ? book : install.said && !install.said.comeBack && <JobDoneModal o={o} view={view} size="sm" />}
                </SaidOutside>
                {shift && (
                  <div className={shift.accepted ? 'flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500' : 'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-amber-50 px-3.5 py-3 text-sm text-amber-900 ring-1 ring-amber-600/20 ring-inset'}>
                    <span className="min-w-0 flex-1 basis-64">{retell((!shift.accepted && aboutRebate?.detail) || rebateShiftWords(shift))}</span>
                    <ActionButton action={setRebatePeriodOkAction.bind(null, order.id, shift.accepted ? 'no' : 'yes')} size="sm" variant={shift.accepted ? 'link' : 'secondary'} className={shift.accepted ? 'text-xs' : undefined}>
                      {shift.accepted ? t('Not settled after all') : t('It goes ahead on this day')}
                    </ActionButton>
                  </div>
                )}
                {dates && (view.installDateConfirmedAt && !(canSendDates && view.datesEmail === 'DELIVERY_MOVED') ? (
                // Agreed, and nothing to tell them: said quietly, with the way back.
                <div id="job-dates" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span>{rich(t('The customer agreed to {date} <small>({confirmed})</small>.', { date: formatDateOnly(job.installDate), confirmed: fmtDateTime(view.installDateConfirmedAt) }), { small: (text) => <span>{text}</span> })}</span>
                  <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'no')} variant="link" confirm={t('Mark the installation date as not confirmed with the customer?')}>
                    {t('Not confirmed after all')}
                  </ActionButton>
                  {/* A customer who has agreed knows the date: the e-mail is not asked for, and can still go out. */}
                  {canSendDates && view.datesEmail === 'SENT' && <span>{t('The customer has been told the dates as they stand now.')}</span>}
                  {canSendDates && view.datesEmail === 'TO_SEND' && (
                    <>
                      <span>{t('The customer has agreed, so no dates e-mail is needed. It can still be sent.')}</span>
                      <ActionButton action={sendScheduleNoticeAction.bind(null, order.id)} variant="link" confirm={t('Send the customer the installation date and the delivery as they stand now?')}>
                        {t('Send the dates to the customer')}
                      </ActionButton>
                    </>
                  )}
                </div>
              ) : (
                <div id="job-dates" className="space-y-2 rounded-lg bg-slate-50 px-3.5 py-3 text-sm text-slate-700 ring-1 ring-slate-200/70 ring-inset">
                  {view.installDateConfirmedAt ? (
                    // They agreed, and were told of a delivery that has changed since.
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <span className="font-medium text-slate-800">{t('The delivery has changed since the customer was sent the dates.')}</span>
                      {sendDates('primary')}
                      <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'no')} size="sm" variant="link" confirm={t('Mark the installation date as not confirmed with the customer?')}>
                        {t('Not confirmed after all')}
                      </ActionButton>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className="font-medium text-slate-800">{t('Has the customer agreed to {date}?', { date: formatDateOnly(job.installDate) })}</span>
                        {/* Two ways to the same end: the e-mail asks them, or they were asked another way and have agreed. */}
                        {canSendDates && view.datesEmail !== 'SENT' && sendDates('secondary')}
                        <ActionButton action={confirmInstallDateAction.bind(null, order.id, 'yes')} size="sm" variant="secondary">
                          {t('The customer has confirmed the date')}
                        </ActionButton>
                      </div>
                      {canSendDates && (
                        <p className="text-xs leading-relaxed text-slate-500">
                          {view.datesEmail === 'SENT'
                            ? t('The dates e-mail has gone out. Mark the date as confirmed once the customer agrees.')
                            : t('The e-mail tells the customer the date and how the equipment arrives, and asks them to reply if the date does not suit. If you asked them another way, mark the date as confirmed once they agree: no e-mail is needed then.')}
                        </p>
                      )}
                    </>
                  )}
                </div>
                ))}
                {arranging && booked && (
                  <div className="flex flex-wrap items-center gap-2">
                    <VisitSheetWindow visit={install} address={o.snap.property.address} size="sm" />
                    <NoteForElectrician visit={install} />
                    {install.takenAt && <Badge tone="blue">{t('The electrician comes')}</Badge>}
                  </div>
                )}
                {install.task && <p className="text-xs whitespace-pre-wrap text-slate-600">{t('For the electrician: {note}', { note: install.task })}</p>}
                <VisitMoves moves={install.moves} />
              </div>
            ) : null
          }
        >
          {!wish && book}
          {!waitsForGoods && (
            <Modal trigger={t('Add an electrician')} title={t('Add an electrician')} size="sm" variant="ghost" description={t('For somebody who is not on the list yet. They go onto the list for every job, and onto this job.')}>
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
                <div className="flex items-center justify-between gap-2">
                  <Link href="/ops/installers" className="text-sm font-medium text-brand-700 hover:underline">
                    {t('The list of electricians')}
                  </Link>
                  <span className="flex gap-2">
                    <CancelButton />
                    <SubmitButton pendingLabel={t('Adding…')}>{t('Add to the list and to this job')}</SubmitButton>
                  </span>
                </div>
              </ActionForm>
            </Modal>
          )}
        </Line>
      </Group>

      {/* Named as the card was that stood here before: notifications written then still lead to it. */}
      <Group id="after" title={t('After the installation')}>
        {(done || further.length > 0) && (
          <Line id="job-item-visits" track={track('visits')} {...words.visits} extra={further.length > 0 ? <VisitList visits={further} choices={choices} /> : undefined}>
            {done && <ArrangeVisit orderId={order.id} choices={choices} />}
          </Line>
        )}
        {view.formalities.length > 0 && (
          <Line id="job-item-formalities" track={track('formalities')} {...words.formalities}>
            <LinkButton href={`${base}?tab=formalities`} size="sm" variant={look('formalities')}>
              {t('See the formalities')}
            </LinkButton>
          </Line>
        )}
        <Line
          id="job-item-rebate"
          track={track('rebate')}
          {...words.rebate}
        >
          {done && rebate.applies && (
            <>
              {rebate.appliedAt && !rebate.receivedAt && (
                <ActionButton action={rebateReceivedAction.bind(null, order.id, 'yes')} size="sm" variant="secondary">
                  {t('Rebate received')}
                </ActionButton>
              )}
              <Modal
                trigger={rebate.appliedAt ? t('Rebate details') : t('Rebate applied for')}
                title={rebate.appliedAt ? t('What was applied for') : t('The rebate has been applied for')}
                size="sm"
                variant={rebate.appliedAt ? 'secondary' : look('rebate')}
                description={t('The application itself is made on the platform. Here you note that it is done, and what you want to keep about it.')}
              >
                <ActionForm action={rebateAppliedAction.bind(null, order.id)} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="rebate-amount" optional>
                        {t('Amount ($)')}
                      </Label>
                      <Input id="rebate-amount" name="amount" inputMode="decimal" defaultValue={rebate.amountCents !== null ? (rebate.amountCents / 100).toFixed(2) : ''} />
                      <FieldError name="amount" />
                    </div>
                    <div>
                      <Label htmlFor="rebate-method" optional>
                        {t('Applied for|how')}
                      </Label>
                      <Select id="rebate-method" name="method" defaultValue={rebate.method ?? ''}>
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
                    <SubmitButton>{rebate.appliedAt ? t('Save') : t('Rebate applied for')}</SubmitButton>
                  </div>
                </ActionForm>
              </Modal>
              {/* What takes a step on this line back, out of the way until it is needed. */}
              {rebate.appliedAt && (
                <MoreMenu label={t('More on the rebate')} words={t('More')} size="sm">
                  {rebate.receivedAt && (
                    <ActionButton inMenu action={rebateReceivedAction.bind(null, order.id, 'no')} confirm={t('Mark the rebate as not received yet?')}>
                      {t('Rebate not received after all')}
                    </ActionButton>
                  )}
                  <ActionButton inMenu action={rebateNotAppliedAction.bind(null, order.id)} confirm={t('Mark the rebate as not applied for yet?')}>
                    {t('Rebate not applied for after all')}
                  </ActionButton>
                </MoreMenu>
              )}
            </>
          )}
        </Line>

        <Line id="job-item-certificate" track={track('certificate')} {...words.certificate}>
          {done && (
            <LinkButton href={`${base}?tab=documents#folder-compliance_certificate`} size="sm" variant={balance.certificateOnFile ? 'secondary' : look('certificate')}>
              {balance.certificateOnFile ? t('Open the folder') : t('File it')}
            </LinkButton>
          )}
        </Line>

        <Line
          id="job-item-balance"
          track={track('balance')}
          {...words.balance}
        >
          {installed && (
            <>
              {balance.paidSaidAt && <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={o.today} outlook={o.invoices?.outlook} expectedCents={balance.askedCents ?? balance.expected.balanceCents} variant={look('balance')} />}
              {balance.paidSaidAt && (
                <Modal trigger={t('Payment not arrived')} title={t('The payment has not arrived')} size="sm" description={t('For when you have looked at the account and the money the salesperson spoke of is not there. The balance goes back to the salesperson, with a new reminder to ask the customer.')}>
                  <ActionForm action={balanceNotArrivedAction.bind(null, order.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="not-arrived-note" optional>
                        {t('Anything they should know')}
                      </Label>
                      <Textarea id="not-arrived-note" name="note" rows={3} placeholder={t('For example which account you looked at, and up to which day')} />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Back to the salesperson')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
              {!balance.paidSaidAt && balance.askedCents !== 0 && (
                <Modal
                  trigger={balance.withSalesAt ? t('Ask sales again') : t('Hand to sales now')}
                  title={balance.withSalesAt ? t('Ask the salesperson again') : t('Hand the balance to the salesperson')}
                  size="sm"
                  description={
                    balance.withSalesAt
                      ? t('For when the balance has still not arrived. The salesperson is told again, and their reminder to collect it stays open.')
                      : t('The balance goes to the salesperson by itself on {date} if it is not paid by then. Hand it over now only if they should ask the customer earlier.', { date: formatDateOnly(balance.dueOn) })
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
                      <SubmitButton>{balance.withSalesAt ? t('Ask sales again') : t('Hand to sales now')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
              {balance.canTakeBack && !balance.paidSaidAt && (
                <MoreMenu label={t('More on the balance')} words={t('More')} size="sm">
                  <ActionButton inMenu action={takeBalanceBackAction.bind(null, order.id)} confirm={t('Take the balance back from the salesperson? Their reminder is cancelled, and the customer has until {date} to pay.', { date: formatDateOnly(balance.dueOn) })}>
                    {t('Take back from sales')}
                  </ActionButton>
                </MoreMenu>
              )}
            </>
          )}
          {closed && (
            <MoreMenu label={t('More on the balance')} words={t('More')} size="sm">
              <CorrectFinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={o.today} amountCents={balance.amountCents} receivedOn={balance.receivedOn ? inputDate(balance.receivedOn) : undefined} note={balance.note} triggerClassName={MENU_ITEM} />
              <ReopenFinalPaymentModal orderId={order.id} orderNo={order.orderNo} triggerClassName={MENU_ITEM} />
            </MoreMenu>
          )}
        </Line>
      </Group>
    </Card>
  );
}

/** The job of an order that is not with operations at the moment: cancelled, or back with sales. What was arranged, to read. */
export function JobRecordCard({ view }: { view: OperationsView }) {
  return <JobLinesCard view={view} title={t('The job')} description={t('What was arranged for this job.')} />;
}
