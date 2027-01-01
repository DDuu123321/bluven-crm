import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  AU_STATES,
  BEST_TIME_LABEL,
  MAX_CONTACT_POINTS,
  PHASES,
  PROPERTY_FIELD_NAMES,
  PROPERTY_TYPES,
  TIMELINE_LABEL,
  formatAddress,
  getOrderTasks,
  getOrderTimeline,
  orderStatuses,
  readFieldSources,
  requestsOf,
  taskOpensAgainByHand,
  type Ctx,
  type LeadDetails,
  type OrderHeader,
} from '@bluven/core';
import { assistantConfigured, getOrderBills, getOrderSummary } from '@bluven/integrations';
import { pageLanguage, t } from '#i18n';
import { BillsCard, SummaryCard } from '@/components/assistant';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { RequestsCard } from '@/components/requests';
import { StandingBadge } from '@/components/status';
import { Timeline } from '@/components/timeline';
import { Card, CardBody, CardHeader, FilledDl, Input, Label, Select, Textarea, cx } from '@/components/ui';
import { fmtDateTime, inputDateTime, taskWords } from '@/lib/fmt';
import { completeTaskAction, createTaskAction, reopenTaskAction } from '../../tasks/actions';
import { balancePaidTaskAction, confirmEmailAction, logActivityAction, movePropertyAction, readBillAction, summariseAction, summaryHintAction, updateCustomerAction, updatePropertyAction, billValueAction } from './actions';
import { ActivityFields } from './activity-fields';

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

export async function OverviewTab({ ctx, header, editable, staff, opened }: { ctx: Ctx; header: OrderHeader; editable: boolean; staff: boolean; opened: boolean }) {
  const { order } = header;
  const [timeline, tasks, summary, bills, requests, siblingStatuses] = await Promise.all([
    getOrderTimeline(ctx, order.id),
    getOrderTasks(ctx, order.id),
    getOrderSummary(ctx, order.id, pageLanguage()),
    getOrderBills(ctx, order.id, pageLanguage()),
    requestsOf(ctx, { orderId: order.id }),
    // The customer's other orders are ones this person may open: how far each is.
    orderStatuses(ctx.db, header.siblings.map((s) => s.id), new Date()),
  ]);
  const assistant = assistantConfigured();
  const sources = readFieldSources(order.property.fieldSources);
  /** A property value with a mark saying it was not typed by a person, when that is the case. */
  const sourced = (field: string, value: string) =>
    value && sources[field] ? (
      <span key={field}>
        {value}{' '}
        <span className="text-xs text-violet-700" title={sources[field].source === 'bill' ? t('Read from the electricity bill by the assistant') : t('Suggested by the assistant from the correspondence and taken over by a colleague')}>
          · {sources[field].source === 'bill' ? t('from the bill') : t('from the summary')}
        </span>
      </span>
    ) : (
      value
    );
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
        {staff && opened && (
          <Card>
            <CardHeader title={t('Log activity')} description={t('Calls and messages are not captured automatically. Record them here so the timeline tells the whole story.')} />
            <CardBody>
              <ActionForm action={logActivityAction.bind(null, order.id)} className="space-y-3">
                <ActivityFields nowLocal={inputDateTime(now)} />
                <FormMessage />
                <SubmitButton pendingLabel={t('Saving…')}>{t('Add to timeline')}</SubmitButton>
              </ActionForm>
            </CardBody>
          </Card>
        )}
        <Card>
          <CardHeader title={t('Timeline')} />
          <Timeline entries={timeline} />
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader
            title={t('Tasks')}
            actions={
              staff && (
                <Modal trigger={t('Add task')} title={t('Add a follow-up task')} size="sm">
                  <ActionForm action={createTaskAction.bind(null, order.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="task-title">{t('What needs doing?')}</Label>
                      <Input id="task-title" name="title" required maxLength={200} placeholder={t('Call back about the battery option')} />
                      <FieldError name="title" />
                    </div>
                    <div>
                      <Label htmlFor="task-due">{t('Due')}</Label>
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
                      <SubmitButton>{t('Add task')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )
            }
          />
          {openTasks.length === 0 && doneTasks.length === 0 ? (
            <CardBody>
              <p className="text-sm text-slate-500">{t('No tasks. Add one to be reminded when it is due.')}</p>
            </CardBody>
          ) : (
            <ul className="divide-y divide-slate-100">
              {openTasks.map((task) => (
                <li key={task.id} className="flex items-start justify-between gap-3 px-5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900">{taskWords(task).title}</p>
                    {task.notes && <p className="mt-0.5 text-xs whitespace-pre-wrap text-slate-500">{taskWords(task).notes}</p>}
                    <p className={cx('mt-0.5 text-xs', task.dueAt <= now ? 'font-medium text-red-600' : 'text-slate-500')}>
                      {task.dueAt <= now ? t('Overdue since') : t('Due')} {fmtDateTime(task.dueAt)}
                    </p>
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

        <Card>
          <CardHeader
            title={t('Property')}
            description={t('Shared by every order at this address.')}
            actions={
              editable && (
                <Modal trigger={t('Edit')} title={t('Edit property')} size="sm">
                  <ActionForm action={updatePropertyAction.bind(null, order.id)} keepValues className="space-y-4">
                    {/* What the form shows now goes back with it, so that a field left as it is is not written over something filled in meanwhile. */}
                    {PROPERTY_FIELD_NAMES.map((field) => (
                      <input key={field} type="hidden" name={`shown.${field}`} value={p[field]} />
                    ))}
                    <PropertyFields p={p} full />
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
                [t('Address'), formatAddress(p)],
                [t('Type'), sourced('propertyType', p.propertyType && t(p.propertyType))],
                ['NMI', sourced('nmi', p.nmi)],
                [t('Retailer'), sourced('retailer', p.retailer)],
                [t('Supply'), sourced('phase', p.phase && t(p.phase))],
                [t('Roof'), sourced('roofType', p.roofType && t(p.roofType))],
                [t('Storeys'), sourced('storeys', p.storeys)],
                [t('Notes'), p.notes ? <span className="whitespace-pre-wrap">{p.notes}</span> : null],
              ]}
            />
            {editable && (
              <div className="mt-3 border-t border-slate-100 pt-3">
                <Modal
                  trigger={t('This order is for a different address')}
                  title={t('Move this order to another address')}
                  description={t("Use this when the enquiry was attached to an address the customer already had on file but is really for another property. The existing address stays with the customer's other orders.")}
                  variant="link"
                  triggerClassName="text-xs font-medium text-brand-700 hover:underline"
                >
                  <ActionForm action={movePropertyAction.bind(null, order.id)} keepValues className="space-y-4">
                    <PropertyFields p={null} />
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Move order')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              </div>
            )}
          </CardBody>
        </Card>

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

type PropertyValues = { addressLine1: string; addressLine2: string; suburb: string; state: string; postcode: string; propertyType: string; nmi: string; retailer: string; phase: string; roofType: string; storeys: string; notes: string };

function PropertyFields({ p, full }: { p: PropertyValues | null; full?: boolean }) {
  return (
    <>
      <div>
        <Label htmlFor={`p-line1-${full}`}>{t('Street address')}</Label>
        <Input id={`p-line1-${full}`} name="addressLine1" defaultValue={p?.addressLine1} />
        <FieldError name="addressLine1" />
      </div>
      <div>
        <Label htmlFor={`p-line2-${full}`} optional>
          {t('Unit, building or lot')}
        </Label>
        <Input id={`p-line2-${full}`} name="addressLine2" defaultValue={p?.addressLine2} />
      </div>
      <div className="grid grid-cols-6 gap-3">
        <div className="col-span-3">
          <Label htmlFor={`p-suburb-${full}`}>{t('Suburb')}</Label>
          <Input id={`p-suburb-${full}`} name="suburb" defaultValue={p?.suburb} />
        </div>
        <div className="col-span-1">
          <Label htmlFor={`p-state-${full}`}>{t('State')}</Label>
          <Select id={`p-state-${full}`} name="state" defaultValue={p?.state ?? ''} className="px-1.5">
            <option value=""></option>
            {AU_STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
          <FieldError name="state" />
        </div>
        <div className="col-span-2">
          <Label htmlFor={`p-postcode-${full}`}>{t('Postcode')}</Label>
          <Input id={`p-postcode-${full}`} name="postcode" defaultValue={p?.postcode} inputMode="numeric" maxLength={4} />
          <FieldError name="postcode" />
        </div>
      </div>
      <div>
        <Label htmlFor={`p-type-${full}`} optional>
          {t('Property type')}
        </Label>
        <Select id={`p-type-${full}`} name="propertyType" defaultValue={p?.propertyType ?? ''}>
          <option value=""></option>
          {PROPERTY_TYPES.map((task) => (
            <option key={task} value={task}>
              {t(task)}
            </option>
          ))}
        </Select>
        <FieldError name="propertyType" />
      </div>
      {full && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="p-nmi" optional>
                {t('NMI (meter number)')}
              </Label>
              <Input id="p-nmi" name="nmi" defaultValue={p?.nmi} />
              <FieldError name="nmi" />
            </div>
            <div>
              <Label htmlFor="p-retailer" optional>
                {t('Electricity retailer')}
              </Label>
              <Input id="p-retailer" name="retailer" defaultValue={p?.retailer} />
            </div>
            <div>
              <Label htmlFor="p-phase" optional>
                {t('Supply')}
              </Label>
              <Select id="p-phase" name="phase" defaultValue={p?.phase ?? ''}>
                <option value=""></option>
                {PHASES.map((ph) => (
                  <option key={ph} value={ph}>
                    {t(ph)}
                  </option>
                ))}
              </Select>
              <FieldError name="phase" />
            </div>
            <div>
              <Label htmlFor="p-storeys" optional>
                {t('Storeys')}
              </Label>
              <Input id="p-storeys" name="storeys" defaultValue={p?.storeys} placeholder={t('Single, double…')} />
            </div>
          </div>
          <div>
            <Label htmlFor="p-roof" optional>
              {t('Roof')}
            </Label>
            <Input id="p-roof" name="roofType" defaultValue={p?.roofType} placeholder={t('Tile, tin, flat…')} />
          </div>
          <div>
            <Label htmlFor="p-notes" optional>
              {t('Site notes')}
            </Label>
            <Textarea id="p-notes" name="notes" rows={3} defaultValue={p?.notes} placeholder={t('Access, pets, shading, anything the installers should know')} />
          </div>
        </>
      )}
    </>
  );
}
