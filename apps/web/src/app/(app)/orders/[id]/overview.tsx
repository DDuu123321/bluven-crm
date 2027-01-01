import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  BEST_TIME_LABEL,
  MAX_CONTACT_POINTS,
  TIMELINE_LABEL,
  getOrderTimeline,
  orderStatuses,
  requestsOf,
  taskOpensAgainByHand,
  type Ctx,
  type LeadDetails,
  type OrderHeader,
  type getOrderTasks,
} from '@bluven/core';
import { assistantConfigured, foundAddresses, getOrderBills, getOrderSummary } from '@bluven/integrations';
import { pageLanguage, t } from '#i18n';
import { BillsCard, SummaryCard } from '@/components/assistant';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { OpenStory } from '@/components/open-story';
import { RequestsCard } from '@/components/requests';
import { StandingBadge } from '@/components/status';
import { Timeline } from '@/components/timeline';
import { Card, CardBody, CardHeader, FilledDl, Input, Label, Textarea } from '@/components/ui';
import { fmtDateTime, inputDateTime, taskWords } from '@/lib/fmt';
import { ReminderDay } from './reminders';
import { completeTaskAction, createTaskAction, reopenTaskAction } from '../../tasks/actions';
import { balancePaidTaskAction, billValueAction, confirmEmailAction, logActivityAction, readBillAction, summariseAction, summaryHintAction, updateCustomerAction } from './actions';
import { ActivityFields } from './activity-fields';
import { PropertyCard } from './property';

/**
 * The fields of a customer's phone numbers or e-mail addresses: every one on record, then empty
 * ones to add more, at least four fields in all and no more than a customer can have.
 * Each field is an autofill section of its own: a browser fills fields of one section together,
 * so one click would put the same address into all of them, and "off" does not stop it.
 */
function contactFields(values: string[]): string[] {
  const empty = Math.max(4 - values.length, values.length < MAX_CONTACT_POINTS ? 1 : 0);
  return [...values, ...Array<string>(empty).fill('')];
}

export async function OverviewTab({ ctx, header, tasks, editable, staff, opened }: { ctx: Ctx; header: OrderHeader; tasks: Awaited<ReturnType<typeof getOrderTasks>>; editable: boolean; staff: boolean; opened: boolean }) {
  const { order } = header;
  const [timeline, summary, bills, requests, siblingStatuses, found] = await Promise.all([
    getOrderTimeline(ctx, order.id),
    getOrderSummary(ctx, order.id, pageLanguage()),
    getOrderBills(ctx, order.id, pageLanguage()),
    requestsOf(ctx, { orderId: order.id }),
    // The customer's other orders are ones this person may open: how far each is.
    orderStatuses(ctx.db, header.siblings.map((s) => s.id), new Date()),
    editable ? foundAddresses(ctx, order.id) : [],
  ]);
  const assistant = assistantConfigured();
  const now = new Date();
  const details = order.leadDetails as LeadDetails;
  const attribution = order.attribution as Record<string, string>;
  const c = order.customer;
  const p = order.property;
  const openTasks = tasks.filter((task) => task.status === 'OPEN');
  const doneTasks = tasks.filter((task) => task.status === 'DONE').slice(0, 3);
  // Tomorrow at 9 am, as a sensible default due time.
  const tomorrowNine = `${inputDateTime(new Date(now.getTime() + 86_400_000)).slice(0, 10)}T09:00`;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <SummaryCard summary={summary} available={assistant} write={staff ? summariseAction.bind(null, order.id) : undefined} hintAction={editable ? summaryHintAction.bind(null, order.id) : undefined} orderId={order.id} />
        <Card>
          <CardHeader
            title={t('Timeline')}
            actions={
              <>
                <OpenStory />
                {staff && opened && (
                  <Modal trigger={t('Log activity')} title={t('Log activity')} size="sm" variant="secondary" description={t('Calls and messages are not captured automatically. Record them here so the timeline tells the whole story.')}>
                    <ActionForm action={logActivityAction.bind(null, order.id)} className="space-y-4">
                      <ActivityFields nowLocal={inputDateTime(now)} />
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton pendingLabel={t('Saving…')}>{t('Add to timeline')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                )}
              </>
            }
          />
          <Timeline entries={timeline} />
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader
            title={t('Reminders')}
            actions={
              staff && (
                <Modal trigger={t('Add reminder')} title={t('Add a reminder')} size="sm" description={t('On its day the order comes up on your workbench with it.')}>
                  <ActionForm action={createTaskAction.bind(null, order.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="task-title">{t('What to remind you of')}</Label>
                      <Input id="task-title" name="title" required maxLength={200} placeholder={t('Call back about the battery option')} />
                      <FieldError name="title" />
                    </div>
                    <div>
                      <Label htmlFor="task-due">{t('When')}</Label>
                      <Input id="task-due" name="dueAt" type="datetime-local" required defaultValue={tomorrowNine} className="max-w-60" />
                      <FieldError name="dueAt" />
                    </div>
                    <div>
                      <Label htmlFor="task-notes" optional>
                        {t('Notes')}
                      </Label>
                      <Textarea id="task-notes" name="notes" rows={2} />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Add reminder')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )
            }
          />
          {openTasks.length === 0 && doneTasks.length === 0 ? (
            <CardBody>
              <p className="text-sm text-slate-500">{t('None. Add one for what you want to be reminded of on a day.')}</p>
            </CardBody>
          ) : (
            <ul className="divide-y divide-slate-100">
              {openTasks.map((task) => (
                <li key={task.id} className="flex items-start justify-between gap-3 px-5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900">{taskWords(task).title}</p>
                    {task.notes && <p className="mt-0.5 text-xs whitespace-pre-wrap text-slate-500">{taskWords(task).notes}</p>}
                    <ReminderDay dueAt={task.dueAt} now={now} />
                  </div>
                  {staff &&
                    (task.kind === 'BALANCE' ? (
                      <ActionButton action={balancePaidTaskAction.bind(null, order.id)} size="sm" confirm={t('Has the customer told you that the balance is paid? Operations and finance are asked to check the account.')}>
                        {t('The customer says it is paid')}
                      </ActionButton>
                    ) : (
                      <ActionButton action={completeTaskAction.bind(null, task.id)} size="sm">
                        {t('Done')}
                      </ActionButton>
                    ))}
                </li>
              ))}
              {doneTasks.map((task) => (
                <li key={task.id} className="flex items-center justify-between gap-3 px-5 py-2 text-sm">
                  <span className="min-w-0 text-slate-400 line-through">{taskWords(task).title}</span>
                  {/* Ticked by mistake. The tasks that follow the order, such as the one the payment closes, open again with it. */}
                  {staff && taskOpensAgainByHand(task) && (
                    <ActionButton action={reopenTaskAction.bind(null, task.id)} variant="link" className="shrink-0">
                      {t('Open it again')}
                    </ActionButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {requests.length > 0 && <RequestsCard requests={requests} />}

        <Card>
          <CardHeader
            title={t('Customer')}
            actions={
              editable && (
                <Modal trigger={t('Edit')} title={t('Edit customer')} size="sm">
                  <ActionForm action={updateCustomerAction.bind(null, order.id)} keepValues className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="c-first">{t('First name')}</Label>
                        <Input id="c-first" name="firstName" defaultValue={c.firstName} required />
                        <FieldError name="firstName" />
                      </div>
                      <div>
                        <Label htmlFor="c-last">{t('Last name')}</Label>
                        <Input id="c-last" name="lastName" defaultValue={c.lastName} />
                      </div>
                    </div>
                    <fieldset>
                      <legend className="mb-1 text-xs font-medium text-slate-600">{t('Phone numbers (the first is the main one)')}</legend>
                      <div className="space-y-2">
                        {contactFields(c.phones.map((ph) => ph.raw)).map((value, i) => (
                          <div key={i}>
                            <Input name="phone" type="tel" autoComplete={`section-phone${i + 1} tel`} defaultValue={value} aria-label={t('Phone {n}', { n: i + 1 })} placeholder={value ? undefined : t('Add another number')} />
                            <FieldError name={`phones.${i}`} />
                          </div>
                        ))}
                      </div>
                    </fieldset>
                    <fieldset>
                      <legend className="mb-1 text-xs font-medium text-slate-600">{t('Email addresses (the first is the main one)')}</legend>
                      <p className="mb-2 text-xs text-slate-500">{t('Mail from any of these addresses is filed on this customer’s orders. One added now also brings in the last 14 days of mail with it.')}</p>
                      <div className="space-y-2">
                        {contactFields(c.emails.map((e) => e.email)).map((value, i) => (
                          <div key={i}>
                            <Input name="email" type="email" autoComplete={`section-email${i + 1} email`} defaultValue={value} aria-label={t('Email {n}', { n: i + 1 })} placeholder={value ? undefined : t('Add another address')} />
                            <FieldError name={`emails.${i}`} />
                          </div>
                        ))}
                      </div>
                    </fieldset>
                    <div>
                      <Label htmlFor="c-notes" optional>
                        {t('Notes about the customer')}
                      </Label>
                      <Textarea id="c-notes" name="notes" rows={3} defaultValue={c.notes} />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Save')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )
            }
          />
          <CardBody>
            <FilledDl
              rows={[
                [t('Phone'), c.phones.length ? <ContactList items={c.phones.map((ph) => ({ key: ph.id, text: ph.raw, href: `tel:${ph.normalized}` }))} /> : null],
                [
                  t('Email'),
                  c.emails.length ? (
                    <ContactList
                      items={c.emails.map((e) => ({
                        key: e.id,
                        text: e.email,
                        href: `mailto:${e.email}`,
                        extra: e.unconfirmed ? (
                          <span className="ml-1.5 inline-flex flex-wrap items-center gap-1.5 text-xs text-amber-700">
                            {t('came with a website enquiry, not confirmed')}
                            {staff && (
                              <ActionButton action={confirmEmailAction.bind(null, order.id, e.id)} variant="link" size="sm" confirm={t('Is {email} really this customer’s address? Anyone can type an address into the website form.', { email: e.email })}>
                                {t('Confirm')}
                              </ActionButton>
                            )}
                          </span>
                        ) : undefined,
                      }))}
                    />
                  ) : null,
                ],
                [t('Notes'), c.notes ? <span className="whitespace-pre-wrap">{c.notes}</span> : null],
              ]}
            />
          </CardBody>
        </Card>

        <PropertyCard orderId={order.id} p={p} found={found} editable={editable} />

        <BillsCard
          bills={bills}
          available={assistant}
          read={staff ? (documentId) => readBillAction.bind(null, documentId) : undefined}
          takeValue={editable ? (readingId, field) => billValueAction.bind(null, readingId, field) : undefined}
        />

        <Card>
          <CardHeader title={t('Enquiry')} />
          <CardBody>
            <FilledDl
              rows={[
                [t('Came in through'), `${t(order.source.name)}${order.sourceDetail ? ` · ${order.sourceDetail}` : ''}`],
                [t('Received|date'), fmtDateTime(order.leadCreatedAt)],
                [t('Interested in'), details.components?.map((c) => t(c)).join(t(', '))],
                [t('Solar wanted'), details.systemKw !== undefined ? t('{systemKw} kW', { systemKw: details.systemKw }) : null],
                [t('Battery wanted'), details.batteryKwh !== undefined ? t('{batteryKwh} kWh', { batteryKwh: details.batteryKwh }) : null],
                [t('Monthly bill'), details.monthlyBill !== undefined ? `$${details.monthlyBill}` : null],
                [t('Timeline|wish'), details.timeline ? (t(TIMELINE_LABEL[details.timeline as keyof typeof TIMELINE_LABEL]) ?? details.timeline) : null],
                [t('Best time'), details.bestTime ? (t(BEST_TIME_LABEL[details.bestTime as keyof typeof BEST_TIME_LABEL]) ?? details.bestTime) : null],
                [t('Household'), details.householdSize],
                [t('Goals'), details.goals],
                [t('Preference'), details.productPreference],
                [t('Their notes'), details.notes ? <span className="whitespace-pre-wrap">{details.notes}</span> : null],
                ...(attribution.utmSource || attribution.utmCampaign ? [[t('Campaign'), [attribution.utmSource, attribution.utmMedium, attribution.utmCampaign].filter(Boolean).join(' / ')] as [string, string]] : []),
              ]}
            />
          </CardBody>
        </Card>

        {header.siblings.length > 0 && (
          <Card>
            <CardHeader title={t('Other orders of this customer')} />
            <ul className="divide-y divide-slate-100">
              {header.siblings.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                  <Link href={`/orders/${s.id}`} className="font-medium text-brand-700 hover:underline">
                    {s.orderNo}
                  </Link>
                  <span className="text-slate-500">{s.address}</span>
                  <StandingBadge status={siblingStatuses.get(s.id)} stage={s.stage} sideState={s.sideState} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function ContactList({ items }: { items: { key: string; text: string; href: string; extra?: ReactNode }[] }) {
  return (
    <ul>
      {items.map((item, i) => (
        <li key={item.key}>
          <a href={item.href} className="text-brand-700 hover:underline">
            {item.text}
          </a>
          {i === 0 && items.length > 1 && <span className="ml-1.5 text-xs text-slate-400">{t('main')}</span>}
          {item.extra}
        </li>
      ))}
    </ul>
  );
}
