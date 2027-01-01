import type { ReactNode } from 'react';
import Link from 'next/link';
import { Check, Clock, Minus } from 'lucide-react';
import {
  CA_STATUSES,
  CA_STATUS_LABEL,
  DELIVERY_MODES,
  DELIVERY_MODE_LABEL,
  REBATE_METHODS,
  REBATE_METHOD_LABEL,
  STC_PLATFORMS,
  STC_PLATFORM_LABEL,
  dateOnlyString,
  formatCents,
  listInstallers,
  type JobTrack,
  type JobTrackKey,
  type OperationsView,
  type OpsItemKey,
  type OpsTodo,
  type TrackLight,
} from '@bluven/core';
import { retell, rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { CorrectFinalPaymentModal, FinalPaymentModal, ReopenFinalPaymentModal } from '@/components/final-payment';
import { AfterInstallation, OpsItemList } from '@/components/operations';
import { Badge, Card, CardBody, CardHeader, Input, Label, LinkButton, Select, Textarea, cx, type ButtonVariant } from '@/components/ui';
import { fmtDate, fmtDateTime, formatDateOnly, inputDate } from '@/lib/fmt';
import {
  addInstallerToJobAction,
  askForBalanceAction,
  balanceNotArrivedAction,
  confirmInstallDateAction,
  rebateAppliedAction,
  rebateNotAppliedAction,
  rebateReceivedAction,
  sendScheduleNoticeAction,
  takeBalanceBackAction,
  updateOpsJobAction,
} from '../../actions';
import type { OpsOrder } from './order';

/** How a light is drawn, and what it is called for whoever cannot see it. */
const LIGHT: Record<TrackLight, { look: string; words: string }> = {
  LATE: { look: 'bg-red-100 text-red-700 ring-red-600/20', words: 'Do this first' },
  NOW: { look: 'bg-amber-100 text-amber-700 ring-amber-600/25', words: 'To do' },
  WAITING: { look: 'bg-blue-50 text-blue-700 ring-blue-600/20', words: 'Waiting' },
  DONE: { look: 'bg-emerald-100 text-emerald-700 ring-emerald-600/20', words: 'Settled' },
  LATER: { look: 'bg-slate-100 text-slate-400 ring-slate-500/15', words: 'Not yet' },
};

function Light({ light }: { light: TrackLight }) {
  const { look, words } = LIGHT[light];
  return (
    <span title={t(words)} className={cx('flex size-6 shrink-0 items-center justify-center rounded-full ring-1 ring-inset', look)}>
      {light === 'DONE' ? (
        <Check aria-hidden className="size-3.5" strokeWidth={3} />
      ) : light === 'WAITING' ? (
        <Clock aria-hidden className="size-3.5" strokeWidth={2.25} />
      ) : light === 'LATER' ? (
        <Minus aria-hidden className="size-3.5" strokeWidth={2.25} />
      ) : (
        <span aria-hidden className="size-2 rounded-full bg-current" />
      )}
      <span className="sr-only">{t(words)}</span>
    </span>
  );
}

/**
 * One line of the job: its light, what is on record, what is to do on it or waited for, and on the
 * right the way to do it. The workbench and the notifications lead to a line by its name, which
 * marks it.
 */
function Line({
  id,
  track,
  label,
  record,
  said,
  plain,
  later,
  children,
  extra,
}: {
  id: string;
  track: JobTrack;
  label: string;
  record: ReactNode;
  /** The record as the list of things to do words it, where that is what it adds to its own words: it is not said twice. */
  said?: string;
  /** The things to do whose few words more the line says itself, in its record or under it. */
  plain?: (todo: OpsTodo) => boolean;
  /** For a line with nothing on it: why not. */
  later?: string;
  /** The buttons of the line. */
  children?: ReactNode;
  /** What belongs to the line and needs more room than a row has. */
  extra?: ReactNode;
}) {
  return (
    <li id={id} className="scroll-mt-24 px-5 py-3.5 transition-colors target:bg-brand-50/70">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 md:flex-nowrap">
        <div className="flex w-full items-center gap-2.5 md:w-44 md:shrink-0">
          <Light light={track.light} />
          <h3 className="text-sm font-medium text-slate-900">{label}</h3>
        </div>
        <div className="min-w-0 flex-1 md:pt-0.5">
          {record && <div className={cx('text-sm', track.light === 'LATER' ? 'text-slate-500' : 'text-slate-800')}>{record}</div>}
          {track.todo.length > 0 && (
            <ul className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs leading-relaxed">
              {track.todo.map((i) => {
                const detail = i.detail && i.detail !== said && !plain?.(i) ? retell(i.detail) : '';
                return (
                  <li key={i.key} className="text-slate-500">
                    {i.state === 'WAITING' ? (
                      <span data-todo={i.state} className="font-medium text-blue-700">
                        {t('Waiting for {what}', { what: lower(t(i.title)) })}
                      </span>
                    ) : (
                      <span data-todo={i.state} className={cx('font-medium', i.state === 'URGENT' ? 'text-red-700' : 'text-amber-800')}>
                        {t(i.title)}
                      </span>
                    )}
                    {i.state === 'URGENT' && (
                      <span className="ml-1.5">
                        <Badge tone="red">{t('Do this first')}</Badge>
                      </span>
                    )}
                    {detail && ` · ${detail}`}
                  </li>
                );
              })}
            </ul>
          )}
          {track.todo.length === 0 && later && <p className={cx('text-xs text-slate-500', !!record && 'mt-0.5')}>{later}</p>}
        </div>
        {children && <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">{children}</div>}
      </div>
      {/* Under the row and as wide as it, starting where the record starts. */}
      {extra && <div className="mt-2.5 md:ml-48">{extra}</div>}
    </li>
  );
}

/** A name in the middle of a sentence. Chinese has no capitals, so nothing changes there. */
const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

function Group({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-24">
      <p className="border-y border-slate-100 bg-slate-50/70 px-5 py-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{title}</p>
      <ul className="divide-y divide-slate-100">{children}</ul>
    </section>
  );
}

/** The foot of a window that saves one line of the job. */
function SaveRow() {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={t('Saving…')}>{t('Save')}</SubmitButton>
      </div>
    </>
  );
}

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
  const item = (key: OpsItemKey) => view.items.find((i) => i.key === key)!;
  const toDo = view.todo.filter((i) => i.state !== 'WAITING').length;
  const waiting = view.todo.length - toDo;
  // One button on the page stands out: that of the first line with something to do, what is overdue before the rest.
  const lead = view.tracks.find((tr) => tr.light === 'LATE') ?? view.tracks.find((tr) => tr.light === 'NOW');
  const look = (key: JobTrackKey): ButtonVariant => (lead?.key === key ? 'primary' : 'secondary');
  /** What the button of a window says: the step while it is to take, and no more than "Change" once the line is settled. */
  const opens = (key: JobTrackKey, step: string): string => (track(key).light === 'DONE' ? t('Change') : step);
  const save = updateOpsJobAction.bind(null, order.id);

  // The electricians to choose from. One who was switched off since stays a choice on the job that has them.
  const installers = await listInstallers(ctx.db);
  const chosen = job.installerId && !installers.some((i) => i.id === job.installerId) ? { id: job.installerId, name: t('{name} (no longer on the list)', { name: item('installer').detail }) } : null;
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
        <Line id="job-item-goods" track={track('goods')} label={t(item('purchase').label)} record={retell(item('purchase').detail)} said={item('purchase').detail}>
          {view.supply.tracked && (
            <LinkButton href={`${base}?tab=goods#equipment`} size="sm" variant={look('goods')}>
              {t('Goods & cost')}
            </LinkButton>
          )}
        </Line>

        <Line id="job-item-ca" track={track('ca')} label={t(item('ca').label)} record={retell(item('ca').detail)} said={item('ca').detail}>
          <Modal trigger={opens('ca', t('Update'))} title={t('The connection approval')} size="sm" variant={look('ca')} description={t('The application is made with the network. Here you note how it stands.')}>
            <ActionForm action={save} className="space-y-4">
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
              <SaveRow />
            </ActionForm>
          </Modal>
        </Line>

        <Line id="job-item-stc" track={track('stc')} label={t('Platform for the certificates')} record={retell(item('stc').detail)}>
          <Modal trigger={opens('stc', t('Record the platform'))} title={t('Where the job is assigned for its certificates')} size="sm" variant={look('stc')} description={t('The job is assigned on the platform itself. Here you note which one, and its number there.')}>
            <ActionForm action={save} className="space-y-4">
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
              <SaveRow />
            </ActionForm>
          </Modal>
        </Line>

        <Line id="job-item-delivery" track={track('delivery')} label={t(item('delivery').label)} record={retell(item('delivery').detail)} said={item('delivery').detail}>
          {/* A closed job keeps its delivery as it is on record. */}
          {!closed && (
            <Modal trigger={opens('delivery', t('Arrange the delivery'))} title={t('How the equipment gets to the site')} size="sm" variant={look('delivery')}>
              <ActionForm action={save} className="space-y-4">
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
                <SaveRow />
              </ActionForm>
            </Modal>
          )}
        </Line>

        <Line
          id="job-item-install"
          track={track('install')}
          label={t('Installation')}
          plain={(i) => i.key === 'confirmDate' || i.key === 'tellDates'}
          record={
            done ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {t('Done {date}', { date: fmtDate(view.jobDoneAt) })}
                {job.installerId && <span className="text-slate-500">{item('installer').detail}</span>}
              </span>
            ) : booked ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={job.installDate ? undefined : 'text-slate-500'}>{job.installDate ? formatDateOnly(job.installDate) : t('No day yet')}</span>
                <span aria-hidden className="text-slate-300">
                  ·
                </span>
                <span className={job.installerId ? undefined : 'text-slate-500'}>{job.installerId ? item('installer').detail : t('No electrician yet')}</span>
                {job.installDate && <Badge tone={view.installDateConfirmedAt ? 'green' : 'amber'}>{view.installDateConfirmedAt ? t('Confirmed by the customer') : t('Not confirmed yet')}</Badge>}
              </span>
            ) : (
              <span className="text-slate-500">{t('Not booked yet')}</span>
            )
          }
          extra={
            job.installDate && arranging ? (
              view.installDateConfirmedAt && !(canSendDates && view.datesEmail === 'DELIVERY_MOVED') ? (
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
              )
            ) : null
          }
        >
          {/* Booking waits for the goods. What was booked before can still be taken off. */}
          {(!waitsForGoods || booked) && (
            <Modal
              // Once it is done only the electrician is left to note. Before that: booked in full it can be moved, and until then it is still to book.
              trigger={done ? (job.installerId ? t('Change') : t('Record the electrician')) : job.installerId && job.installDate ? t('Move or change') : t('Book the installation')}
              title={done ? t('Who did the installation') : t('The day and the electrician')}
              size="sm"
              variant={(done ? job.installerId : job.installerId && job.installDate) ? 'secondary' : look('install')}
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
              <ActionForm key={`${dateOnlyString(job.installDate)}-${job.installerId ?? ''}`} action={save} className="space-y-4">
                {!closed && (
                  <div>
                    <Label htmlFor="job-date">{t('Installation date')}</Label>
                    <Input id="job-date" name="installDate" type="date" defaultValue={dateOnlyString(job.installDate)} />
                    <FieldError name="installDate" />
                  </div>
                )}
                <div>
                  <Label htmlFor="job-installer">{t('Installer')}</Label>
                  <Select id="job-installer" name="installerId" defaultValue={job.installerId ?? ''}>
                    <option value="">{t('Not chosen yet')}</option>
                    {chosen && <option value={chosen.id}>{chosen.name}</option>}
                    {installers.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </Select>
                  <FieldError name="installerId" />
                </div>
                <SaveRow />
              </ActionForm>
            </Modal>
          )}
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
        <Line
          id="job-item-rebate"
          track={track('rebate')}
          label={t('Rebate')}
          plain={(i) => i.state === 'WAITING'}
          record={
            !rebate.applies ? (
              t('No rebate on this job')
            ) : !done ? null : rebate.appliedAt ? (
              <span className="flex flex-wrap items-center gap-2">
                {[t('Applied for on {date}', { date: fmtDate(rebate.appliedAt) }), rebate.amountCents !== null ? formatCents(rebate.amountCents) : null, rebate.method ? t(REBATE_METHOD_LABEL[rebate.method]).toLowerCase() : null].filter(Boolean).join(' · ')}
                {rebate.receivedAt ? <Badge tone="green">{t('Received {date}', { date: fmtDate(rebate.receivedAt) })}</Badge> : <Badge>{t('Not received yet')}</Badge>}
              </span>
            ) : (
              t('Not applied for yet')
            )
          }
          later={rebate.applies && !done ? t('Applied for once the job is installed.') : undefined}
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

        <Line id="job-item-certificate" track={track('certificate')} label={t('Certificate of compliance')} record={done ? (balance.certificateOnFile ? t('On file') : t('Not filed yet')) : null} later={done ? undefined : t('Filed once the job is installed.')}>
          {done && (
            <LinkButton href={`${base}?tab=documents#folder-compliance_certificate`} size="sm" variant={balance.certificateOnFile ? 'secondary' : look('certificate')}>
              {balance.certificateOnFile ? t('Open the folder') : t('File it')}
            </LinkButton>
          )}
        </Line>

        <Line
          id="job-item-balance"
          track={track('balance')}
          label={t('Balance')}
          plain={() => true}
          record={
            !done ? null : view.completedAt ? (
              <span className="block">
                {balance.amountCents !== null ? (balance.receivedOn ? t('Received: {amount} on {date}', { amount: formatCents(balance.amountCents), date: formatDateOnly(balance.receivedOn) }) : t('Received: {amount}', { amount: formatCents(balance.amountCents) })) : t('Received')}
                {balance.note && <span className="mt-0.5 block text-xs whitespace-pre-wrap text-slate-500">{balance.note}</span>}
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-2">
                {balance.askedCents === 0
                  ? t('Nothing is left to pay')
                  : balance.askedCents !== null
                    ? t('{amount}, due by {date}', { amount: formatCents(balance.askedCents), date: formatDateOnly(balance.dueOn) })
                    : t('Due by {date}', { date: formatDateOnly(balance.dueOn) })}
                {balance.paidSaidAt ? (
                  <Badge tone="amber">{balance.paidSaidBy ? t('To check: {name} says it is paid', { name: balance.paidSaidBy }) : t('To check: sales says it is paid')}</Badge>
                ) : balance.askedCents === 0 ? null : balance.withSalesAt ? (
                  <Badge tone={balance.overdue ? 'red' : 'blue'}>{t('With the salesperson since {date}', { date: fmtDate(balance.withSalesAt) })}</Badge>
                ) : (
                  <Badge>{t('The customer has been asked')}</Badge>
                )}
              </span>
            )
          }
          later={done ? undefined : t('Asked of the customer once the job is installed.')}
        >
          {installed && (
            <>
              {balance.paidSaidAt && <FinalPaymentModal orderId={order.id} orderNo={order.orderNo} today={o.today} outlook={o.invoices?.outlook} expectedCents={balance.askedCents ?? balance.expected.balanceCents} variant={look('balance')} />}
              {balance.paidSaidAt && (
                <Modal trigger={t('Payment not arrived')} title={t('The payment has not arrived')} size="sm" description={t('For when you have looked at the account and the money the salesperson spoke of is not there. The balance goes back to the salesperson, with a new task to ask the customer.')}>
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
                      ? t('For when the balance has still not arrived. The salesperson is told again, and their task to collect it stays open.')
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
                  <ActionButton inMenu action={takeBalanceBackAction.bind(null, order.id)} confirm={t('Take the balance back from the salesperson? Their task is cancelled, and the customer has until {date} to pay.', { date: formatDateOnly(balance.dueOn) })}>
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
  return (
    <Card id="job">
      <CardHeader title={t('The job')} description={t('What was arranged for this job.')} />
      <OpsItemList items={view.items} />
      {view.jobDoneAt && (
        <CardBody className="border-t border-slate-100">
          <AfterInstallation view={view} />
        </CardBody>
      )}
    </Card>
  );
}
