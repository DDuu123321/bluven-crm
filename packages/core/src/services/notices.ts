// The e-mails the CRM sends to a customer by itself: the welcome when operations accepts the
// order, the dates of the installation, the thank-you when it is done, and the invoice. Here they
// are written out and queued; the background process sends them through the operations mailbox.
import type { DbOrTx, EmailAccount, Prisma, Tx } from '@bluven/db';
import { actorId, inTx, nowOf, type Ctx } from '../context';
import {
  AU_STATES,
  DEFAULT_WAIT_LIMITS,
  NOTICE_FIELDS,
  NOTICE_KINDS,
  NOTICE_KIND_LABEL,
  WAIT_DAYS_MAX,
  WAIT_DAYS_MIN,
  WAIT_KEYS,
  can,
  formalityKindOf,
  type FormalityKind,
  deliveryState,
  fillTemplate,
  formatAddress,
  formatDateOnly,
  fullName,
  unfilledTemplateFields,
  unknownTemplateFields,
  type NoticeField,
  type NoticeKind,
  type OpsJobFacts,
  type WaitKey,
  type WaitLimits,
} from '../domain';

/** The states and territories an installation address can be in. */
export type AuState = (typeof AU_STATES)[number];

/** A welcome text of its own for the customers in one state. */
export interface StateText {
  subject: string;
  body: string;
}
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { customerPageSentence } from './links';
import { supplyOfJob } from './supply';

export interface NoticeText {
  /** Off: nothing of this kind is sent. */
  enabled: boolean;
  subject: string;
  body: string;
}

export interface OperationsSettings {
  /** Working days after the job is done before operations is reminded to apply for the rebate. */
  rebateReminderDays: number;
  /**
   * Working days the customer is given to pay the balance, counted from the day the job is done:
   * the thank-you e-mail asks for it then. On the day they end, a balance that has not come in
   * goes to the salesperson to collect.
   */
  balanceDays: number;
  /** Working days each wait without a day of its own may take, before asking after it is operations' to do. */
  waits: WaitLimits;
  /** The user whose connected mailbox sends these e-mails. Null: the mailbox of whoever does the step. */
  mailboxUserId: string | null;
  notices: Record<NoticeKind, NoticeText>;
  /**
   * Welcome texts for single states, where what the customer should be told differs from state
   * to state. A state that has none gets the general welcome text. Whether the welcome goes out
   * at all is decided by the general one.
   */
  welcomeByState: Partial<Record<AuState, StateText>>;
  /** What a job in a state needs from somebody outside besides what every job has: put on its list when operations accepts the order. */
  formalitiesByState: Partial<Record<AuState, FormalityKind[]>>;
  /** Years the company stands for its own work, counted from the day the system was switched on. */
  workmanshipYears: number;
}

export const DEFAULT_OPERATIONS_SETTINGS: OperationsSettings = {
  rebateReminderDays: 2,
  balanceDays: 5,
  waits: DEFAULT_WAIT_LIMITS,
  mailboxUserId: null,
  notices: {
    WELCOME: {
      enabled: true,
      subject: 'Welcome to Bluven: your order {{order_no}}',
      body: `Hi {{first_name}},

Thank you for choosing Bluven. We have received your deposit, and your order {{order_no}} for {{address}} is now with our operations team.

What happens next:

- Where your installation needs it, we apply to the network for approval to connect your system.
- We get your equipment ready and book your installer.
- We write to you again as soon as the date of your installation is set.

{{customer_page}}

If you have any questions in the meantime, just reply to this e-mail.

Regards,
Bluven Operations`,
    },
    SCHEDULE: {
      enabled: true,
      subject: 'Your Bluven installation is booked for {{install_date}}',
      body: `Hi {{first_name}},

Your installation at {{address}} is booked for {{install_date}}.

{{delivery}}

The work will be carried out by {{installer}}. Please make sure that someone is home on the day, and that the meter box and the place where the system goes can be reached.

{{customer_page}}

You can also simply reply to this e-mail. If the date does not suit you, tell us as soon as you can and we will find another one.

Regards,
Bluven Operations`,
    },
    JOB_DONE: {
      enabled: true,
      subject: 'Your Bluven installation is complete',
      body: `Hi {{first_name}},

Your installation at {{address}} is complete. Thank you for choosing Bluven. We hope you enjoy your new system.

{{balance}}

{{payment_details}}

{{customer_page}}

Your tax invoice follows as soon as the payment has arrived, and the certificate of compliance as soon as it is issued. If anything about your installation is not right, or you have a question about the payment, reply to this e-mail and we will look into it straight away.

Regards,
Bluven Operations`,
    },
    INVOICE: {
      enabled: true,
      subject: 'Your Bluven tax invoice {{invoice_no}}',
      body: `Hi {{first_name}},

Attached is the tax invoice {{invoice_no}} for your installation at {{address}}. The total is {{invoice_total}}, including GST. {{invoice_balance}}

{{customer_page}}

Please keep it with the papers of your system. If anything on it is not right, reply to this e-mail and we will put it right.

Regards,
Bluven Operations`,
    },
  },
  welcomeByState: {},
  // The one that was looked up with the network itself. What the other states ask for is for the company to say.
  formalitiesByState: { QLD: ['EWR'] },
  workmanshipYears: 5,
};

/**
 * Texts that were the ready-made ones before. A stored text that is still one of them was never
 * rewritten by the company, so the ready-made text of today takes its place. The thank-you used to
 * announce that the salesperson would ask for the balance once the certificate of compliance was
 * ready, and none of them spoke of the customer's own page.
 */
const SUPERSEDED_BODIES: Partial<Record<NoticeKind, readonly string[]>> = {
  WELCOME: [
    `Hi {{first_name}},

Thank you for choosing Bluven. We have received your deposit, and your order {{order_no}} for {{address}} is now with our operations team.

What happens next:

- Where your installation needs it, we apply to the network for approval to connect your system.
- We get your equipment ready and book your installer.
- We write to you again as soon as the date of your installation is set.

If you have any questions in the meantime, just reply to this e-mail.

Regards,
Bluven Operations`,
  ],
  SCHEDULE: [
    `Hi {{first_name}},

Your installation at {{address}} is booked for {{install_date}}.

{{delivery}}

The work will be carried out by {{installer}}. Please make sure that someone is home on the day, and that the meter box and the place where the system goes can be reached.

If the date does not suit you, reply to this e-mail as soon as you can and we will find another one.

Regards,
Bluven Operations`,
  ],
  JOB_DONE: [
    `Hi {{first_name}},

Your installation at {{address}} is complete. Thank you for choosing Bluven. We hope you enjoy your new system.

We are now completing the paperwork for your installation. As soon as the certificate of compliance is ready, {{salesperson}} will send it to you, together with the request for the remaining balance. If anything is not right in the meantime, reply to this e-mail and we will look into it straight away.

Regards,
Bluven Operations`,
    `Hi {{first_name}},

Your installation at {{address}} is complete. Thank you for choosing Bluven. We hope you enjoy your new system.

{{balance}}

{{payment_details}}

Your tax invoice follows as soon as the payment has arrived, and the certificate of compliance as soon as it is issued. If anything about your installation is not right, or you have a question about the payment, reply to this e-mail and we will look into it straight away.

Regards,
Bluven Operations`,
  ],
  INVOICE: [
    `Hi {{first_name}},

Attached is the tax invoice {{invoice_no}} for your installation at {{address}}. The total is {{invoice_total}}, including GST. {{invoice_balance}}

Please keep it with the papers of your system. If anything on it is not right, reply to this e-mail and we will put it right.

Regards,
Bluven Operations`,
  ],
};

/** What only one of the e-mails can say, and how the settings page calls that e-mail. */
const OWN_FIELDS: { kind: NoticeKind; called: string; fields: Partial<Record<NoticeField, string>> }[] = [
  { kind: 'INVOICE', called: 'the invoice e-mail', fields: { invoice_no: '', invoice_total: '', invoice_balance: '' } },
  { kind: 'JOB_DONE', called: 'the thank-you e-mail', fields: { balance: '', payment_details: '' } },
];

const KEY = 'operations';

/** A limit on a wait: a whole number of working days, within what the rules page takes. */
const waitDays = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= WAIT_DAYS_MIN && n <= WAIT_DAYS_MAX;

/** Years of a warranty: a whole number that a person would name. */
const warrantyYears = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 40;

function sanitize(value: unknown): OperationsSettings {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof OperationsSettings, unknown>>;
  const days = (n: unknown, fallback: number) => (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 60 ? n : fallback);
  const stored = (typeof v.notices === 'object' && v.notices !== null ? v.notices : {}) as Partial<Record<NoticeKind, Partial<NoticeText>>>;
  const notices = {} as Record<NoticeKind, NoticeText>;
  for (const kind of NOTICE_KINDS) {
    const d = DEFAULT_OPERATIONS_SETTINGS.notices[kind];
    const s = stored[kind] ?? {};
    const outdated = typeof s.body === 'string' && (SUPERSEDED_BODIES[kind] ?? []).includes(s.body.replace(/\r\n?/g, '\n').trim());
    notices[kind] = {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : d.enabled,
      subject: typeof s.subject === 'string' && s.subject.trim() ? s.subject : d.subject,
      body: typeof s.body === 'string' && s.body.trim() && !outdated ? s.body : d.body,
    };
  }
  const storedByState = (typeof v.welcomeByState === 'object' && v.welcomeByState !== null ? v.welcomeByState : {}) as Partial<Record<string, Partial<StateText>>>;
  const welcomeByState: Partial<Record<AuState, StateText>> = {};
  for (const state of AU_STATES) {
    const s = storedByState[state];
    // Half a text is no text: the general one is used.
    if (s && typeof s.subject === 'string' && s.subject.trim() && typeof s.body === 'string' && s.body.trim()) welcomeByState[state] = { subject: s.subject, body: s.body };
  }
  const storedFormalities = typeof v.formalitiesByState === 'object' && v.formalitiesByState !== null ? (v.formalitiesByState as Partial<Record<string, unknown>>) : null;
  const formalitiesByState: Partial<Record<AuState, FormalityKind[]>> = {};
  for (const state of AU_STATES) {
    const stored = storedFormalities ? storedFormalities[state] : DEFAULT_OPERATIONS_SETTINGS.formalitiesByState[state];
    const kinds = Array.isArray(stored) ? [...new Set(stored.flatMap((k) => (typeof k === 'string' ? (formalityKindOf(k) ?? []) : [])))] : [];
    if (kinds.length > 0) formalitiesByState[state] = kinds;
  }
  const storedWaits = (typeof v.waits === 'object' && v.waits !== null ? v.waits : {}) as Partial<Record<WaitKey, unknown>>;
  const waits = Object.fromEntries(WAIT_KEYS.map((key) => [key, waitDays(storedWaits[key]) ? storedWaits[key] : DEFAULT_WAIT_LIMITS[key]])) as WaitLimits;
  return {
    rebateReminderDays: days(v.rebateReminderDays, DEFAULT_OPERATIONS_SETTINGS.rebateReminderDays),
    balanceDays: days(v.balanceDays, DEFAULT_OPERATIONS_SETTINGS.balanceDays),
    waits,
    mailboxUserId: typeof v.mailboxUserId === 'string' && v.mailboxUserId ? v.mailboxUserId : null,
    notices,
    welcomeByState,
    formalitiesByState,
    workmanshipYears: warrantyYears(v.workmanshipYears) ? v.workmanshipYears : DEFAULT_OPERATIONS_SETTINGS.workmanshipYears,
  };
}

/** The welcome text for an installation address: the one of its state where there is one, otherwise the general one. */
export function welcomeTextFor(settings: OperationsSettings, state: string): StateText {
  const own = settings.welcomeByState[state.trim().toUpperCase() as AuState];
  return own ?? settings.notices.WELCOME;
}

export async function getOperationsSettings(db: DbOrTx): Promise<OperationsSettings> {
  const row = await db.setting.findUnique({ where: { key: KEY } });
  return sanitize(row?.value);
}

export async function updateOperationsSettings(ctx: Ctx, next: OperationsSettings): Promise<OperationsSettings> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'admin.settings')) throw new ForbiddenError();
  const errors = new FieldErrors();
  const days = (n: number) => Number.isInteger(n) && n >= 1 && n <= 60;
  if (!days(next.rebateReminderDays)) errors.add('rebateReminderDays', 'Enter a whole number of working days between 1 and 60.');
  if (!days(next.balanceDays)) errors.add('balanceDays', 'Enter a whole number of working days between 1 and 60.');
  if (!warrantyYears(next.workmanshipYears)) errors.add('workmanshipYears', 'Enter a whole number of years between 1 and 40.');
  for (const key of WAIT_KEYS) if (!waitDays(next.waits?.[key])) errors.add(`waits.${key}`, 'Enter a whole number of working days between 1 and 90.');
  for (const kind of NOTICE_KINDS) {
    const text = next.notices[kind];
    const subject = text.subject.trim();
    const body = text.body.replace(/\r\n?/g, '\n').trim();
    if (!subject) errors.add(`${kind}.subject`, 'Enter a subject.');
    else if (subject.length > 200) errors.add(`${kind}.subject`, 'Use at most 200 characters.');
    if (!body) errors.add(`${kind}.body`, 'Enter the text.');
    else if (body.length > 10_000) errors.add(`${kind}.body`, 'Use at most 10,000 characters.');
    const unknownInSubject = unknownTemplateFields(subject, NOTICE_FIELDS);
    const unknownInBody = unknownTemplateFields(body, NOTICE_FIELDS);
    // A field nobody fills in would reach the customer in its braces.
    if (unknownInSubject.length > 0) errors.add(`${kind}.subject`, `“{{${unknownInSubject[0]}}}” is not one of the fields. See the list below the texts.`);
    if (unknownInBody.length > 0) errors.add(`${kind}.body`, `“{{${unknownInBody[0]}}}” is not one of the fields. See the list below the texts.`);
    for (const own of OWN_FIELDS) {
      if (own.kind === kind) continue;
      const [inSubject] = unfilledTemplateFields(subject, own.fields);
      const [inBody] = unfilledTemplateFields(body, own.fields);
      if (inSubject) errors.add(`${kind}.subject`, `“{{${inSubject}}}” can only be used in ${own.called}.`);
      if (inBody) errors.add(`${kind}.body`, `“{{${inBody}}}” can only be used in ${own.called}.`);
    }
  }
  // A state's own welcome is left empty altogether, or has both a subject and a text.
  const byState: Partial<Record<AuState, StateText>> = {};
  for (const state of AU_STATES) {
    const text = next.welcomeByState?.[state];
    const subject = (text?.subject ?? '').trim();
    const body = (text?.body ?? '').replace(/\r\n?/g, '\n').trim();
    if (!subject && !body) continue;
    if (!subject) errors.add(`WELCOME.${state}.subject`, 'Enter a subject, or clear the text to use the general welcome.');
    else if (subject.length > 200) errors.add(`WELCOME.${state}.subject`, 'Use at most 200 characters.');
    if (!body) errors.add(`WELCOME.${state}.body`, 'Enter the text, or clear the subject to use the general welcome.');
    else if (body.length > 10_000) errors.add(`WELCOME.${state}.body`, 'Use at most 10,000 characters.');
    const unknownInSubject = unknownTemplateFields(subject, NOTICE_FIELDS);
    const unknownInBody = unknownTemplateFields(body, NOTICE_FIELDS);
    if (unknownInSubject.length > 0) errors.add(`WELCOME.${state}.subject`, `“{{${unknownInSubject[0]}}}” is not one of the fields. See the list below the texts.`);
    if (unknownInBody.length > 0) errors.add(`WELCOME.${state}.body`, `“{{${unknownInBody[0]}}}” is not one of the fields. See the list below the texts.`);
    for (const own of OWN_FIELDS) {
      const [inSubject] = unfilledTemplateFields(subject, own.fields);
      const [inBody] = unfilledTemplateFields(body, own.fields);
      if (inSubject) errors.add(`WELCOME.${state}.subject`, `“{{${inSubject}}}” can only be used in ${own.called}.`);
      if (inBody) errors.add(`WELCOME.${state}.body`, `“{{${inBody}}}” can only be used in ${own.called}.`);
    }
    byState[state] = { subject, body };
  }
  if (next.mailboxUserId) {
    const mailbox = await ctx.db.emailAccount.findUnique({ where: { userId: next.mailboxUserId }, select: { id: true } });
    if (!mailbox) errors.add('mailboxUserId', 'This person has not connected a mailbox.');
  }
  errors.throwIfAny();

  return inTx(ctx.db, async (tx) => {
    const before = await getOperationsSettings(tx);
    const saved = sanitize({
      ...next,
      welcomeByState: byState,
      notices: Object.fromEntries(NOTICE_KINDS.map((kind) => [kind, { enabled: next.notices[kind].enabled, subject: next.notices[kind].subject.trim(), body: next.notices[kind].body.replace(/\r\n?/g, '\n').trim() }])),
    });
    const value = saved as unknown as Prisma.InputJsonValue;
    await tx.setting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedById: actorId(ctx) }, update: { value, updatedById: actorId(ctx) } });
    await audit(tx, ctx, { action: 'settings.update', entityType: 'Setting', entityId: KEY, summary: 'Updated the settings for operations and the e-mails to customers', before, after: saved });
    return saved;
  });
}

/**
 * The address an automatic e-mail goes to: the customer's main one, as long as somebody has
 * confirmed that it is theirs. An address that only came with a website enquiry is not written
 * to: anybody can type any address into that form. `waiting` is such an address, when there is one.
 */
async function recipientOf(tx: Tx, customerId: string): Promise<{ to: string | null; waiting: string | null }> {
  const emails = await tx.customerEmail.findMany({ where: { customerId }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], select: { email: true, unconfirmed: true } });
  return { to: emails.find((e) => !e.unconfirmed)?.email ?? null, waiting: emails.find((e) => e.unconfirmed)?.email ?? null };
}

export type QueueOutcome = 'queued' | 'off' | 'no_address' | 'incomplete';

/** Whether a thank-you text asks for the balance. One of the company's own may thank the customer and leave it at that. */
export const asksForBalance = (body: string): boolean => /\{\{\s*balance\s*\}\}/i.test(body);

/**
 * Whether the customer has been asked for the balance in writing since the job was done: the
 * thank-you e-mail did, or will once it goes out. An e-mail that failed, was held back, or never
 * mentioned the balance has asked nobody. Nor has one from before the balance was asked for this
 * way, which only announced that the salesperson would be in touch.
 */
export async function customerAskedForBalance(db: DbOrTx, orderId: string, jobDoneAt: Date | null): Promise<boolean> {
  if (!jobDoneAt) return false;
  const notices = await db.customerNotice.findMany({ where: { orderId, kind: 'JOB_DONE', status: { in: ['SENT', 'PENDING'] }, createdAt: { gte: jobDoneAt } }, select: { payload: true } });
  return notices.some((n) => (n.payload as { balance?: unknown } | null)?.balance === 'asked');
}

/**
 * How long an e-mail that follows a step waits before it goes out: the welcome after an order is
 * accepted, the thank-you after a job is marked as done. A step taken by mistake can be taken
 * back in that time without the customer having heard of it.
 */
export const NOTICE_DELAY_MINUTES = 10;

/** When an e-mail queued at `now` goes out, where it waits for its step to stand. */
export const afterNoticeDelay = (now: Date): Date => new Date(now.getTime() + NOTICE_DELAY_MINUTES * 60_000);

/** What a welcome that did not go out says once the acceptance it followed is taken back. The next acceptance writes a new one. */
export const WELCOME_TAKEN_BACK = 'Operations took the acceptance of the order back before this went out.';
/** The same for the thank-you of a job that turned out not to be done. */
export const THANK_YOU_TAKEN_BACK = 'The job was marked as not done after all before this went out.';

/** What an e-mail that was waiting to go out says once its order is cancelled. */
export const HELD_BY_CANCELLATION = 'The order was cancelled before this went out.';

/** What a thank-you that asks for the balance says once the balance arrived before it went out. */
export const BALANCE_ARRIVED_FIRST = 'The balance arrived before this went out, and this e-mail asks for it.';

/** The note of an e-mail that was held back because the step it followed was taken back. Such a one is not sent again: a new one is written when the step is taken again. */
export const noticeTakenBack = (note: string): boolean => note === WELCOME_TAKEN_BACK || note === THANK_YOU_TAKEN_BACK;

/** An e-mail nobody sends again by hand: its step was taken back, or it asks for a balance that has arrived. */
export const noticeStaysBack = (note: string): boolean => noticeTakenBack(note) || note === BALANCE_ARRIVED_FIRST;

export interface QueueOptions {
  /** Somebody asked for this very e-mail: it goes out although its kind is switched off. */
  byHand?: boolean;
  /** Whose mailbox it goes out from when none is chosen in the settings, and who hears about it when it fails. Left out: whoever takes the step. */
  senderId?: string | null;
  /** What it is about, beyond the order. */
  payload?: Record<string, string>;
  /** Fields only this e-mail has. */
  values?: Partial<Record<NoticeField, string>>;
  /** It goes out at this moment and not before, so that the step it follows can still be taken back unseen. Left out: at once. */
  sendAt?: Date;
}

/**
 * Writes one of the automatic e-mails for an order and queues it, inside the caller's
 * transaction. The text is fixed at this moment, so that what the customer receives is what
 * was true when the step was taken. Nothing is queued when that kind of e-mail is switched off.
 * When it cannot be sent at all (no address, something the text needs is not on record), a row
 * says so, for operations to see on the order.
 */
export async function queueNotice(tx: Tx, ctx: Ctx, orderId: string, kind: NoticeKind, options: QueueOptions = {}): Promise<QueueOutcome> {
  const settings = await getOperationsSettings(tx);
  if (!settings.notices[kind].enabled && !options.byHand) return 'off';
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { id: true, orderNo: true, customerId: true, customer: { select: { firstName: true, lastName: true } }, property: true, owner: { select: { name: true } }, opsJob: { include: { installer: { select: { name: true } } } } },
  });
  // The welcome can differ from state to state; the others read the same everywhere.
  const text = kind === 'WELCOME' ? welcomeTextFor(settings, order.property.state) : settings.notices[kind];
  const job = order.opsJob;
  const delivery = job ? deliverySentence({ supply: await supplyOfJob(tx, job), deliveryMode: job.deliveryMode, deliveryEta: job.deliveryEta, deliveredOn: job.deliveredOn }) : '';
  const values: Partial<Record<NoticeField, string>> = {
    first_name: order.customer.firstName,
    full_name: fullName(order.customer),
    address: formatAddress(order.property),
    order_no: order.orderNo,
    salesperson: order.owner?.name ?? 'your Bluven salesperson',
    install_date: job?.installDate ? formatDateOnly(job.installDate) : '',
    delivery,
    installer: job?.installer?.name.trim() || 'one of our accredited installers',
    balance_days: String(settings.balanceDays),
    // Made with the first letter that speaks of it.
    ...(unfilledTemplateFields(`${text.subject}\n${text.body}`, { customer_page: '' }).length > 0 ? { customer_page: await customerPageSentence(tx, ctx, order.id, kind) } : {}),
    ...options.values,
  };
  const subject = fillTemplate(text.subject, values).slice(0, 250);
  const body = fillTemplate(text.body, values);
  const { to, waiting } = await recipientOf(tx, order.customerId);
  const missing = unfilledTemplateFields(`${subject}\n${body}`, NOTICE_FIELDS);
  const note = !to
    ? waiting
      ? `Nobody has confirmed that ${waiting} is the customer’s address: it came with the website enquiry. Confirm it on the order, then send this again.`
      : 'The customer has no e-mail address on record. Add one to the customer, then send this again.'
    : missing.length > 0
      ? `The text needs something that is not on record yet: ${missing.map((f) => NOTICE_FIELDS[f as NoticeField].replace(/ \(.*\)$/, '').toLowerCase()).join(', ')}.`
      : '';
  const now = nowOf(ctx);
  await tx.customerNotice.create({
    data: {
      id: newId('ntc'),
      orderId: order.id,
      kind,
      status: note ? 'SKIPPED' : 'PENDING',
      toAddress: to ?? '',
      subject,
      body,
      payload: (kind === 'SCHEDULE' ? { installDate: job?.installDate?.toISOString().slice(0, 10) ?? null, deliveryMode: job?.deliveryMode ?? null, deliveryEta: job?.deliveryEta?.toISOString().slice(0, 10) ?? null } : (options.payload ?? {})) as Prisma.InputJsonValue,
      nextAttemptAt: note ? null : (options.sendAt ?? now),
      note,
      createdById: options.senderId === undefined ? actorId(ctx) : options.senderId,
      createdAt: now,
    },
  });
  return !to ? 'no_address' : missing.length > 0 ? 'incomplete' : 'queued';
}

/**
 * Holds back the e-mails of one kind that a step queued for an order and that have not gone out,
 * because the step was taken back: those that wait, and those that could not be sent and wait for
 * somebody to send them again. `since` is when the step was taken: what an earlier step queued is
 * that step's, and is left alone. Returns how many it held back, and how many had gone out
 * already: those cannot be recalled.
 */
export async function withdrawNotices(tx: Tx, orderId: string, kind: NoticeKind, why: string, since: Date | null): Promise<{ withdrawn: number; sent: number }> {
  const ofTheStep = { orderId, kind, ...(since ? { createdAt: { gte: since } } : {}) };
  const { count: withdrawn } = await tx.customerNotice.updateMany({ where: { ...ofTheStep, status: { in: ['PENDING', 'FAILED', 'SKIPPED'] } }, data: { status: 'SKIPPED', nextAttemptAt: null, note: why } });
  const sent = await tx.customerNotice.count({ where: { ...ofTheStep, status: 'SENT' } });
  return { withdrawn, sent };
}

export interface NoticeView {
  id: string;
  kind: NoticeKind;
  kindLabel: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  toAddress: string;
  subject: string;
  body: string;
  note: string;
  createdAt: Date;
  /** While it waits: when it is to go out, or to be tried again. */
  dueAt: Date | null;
  sentAt: Date | null;
  /** For the dates e-mail: what it announced. For an invoice: which one. */
  payload: { installDate?: string | null; deliveryMode?: string | null; deliveryEta?: string | null; invoiceId?: string };
}

/** The automatic e-mails of an order, newest first. */
export async function listNotices(db: DbOrTx, orderId: string): Promise<NoticeView[]> {
  const rows = await db.customerNotice.findMany({ where: { orderId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as NoticeKind,
    kindLabel: NOTICE_KIND_LABEL[r.kind as NoticeKind] ?? r.kind,
    status: r.status as NoticeView['status'],
    toAddress: r.toAddress,
    subject: r.subject,
    body: r.body,
    note: r.note,
    createdAt: r.createdAt,
    dueAt: r.status === 'PENDING' ? r.nextAttemptAt : null,
    sentAt: r.sentAt,
    payload: (typeof r.payload === 'object' && r.payload !== null ? r.payload : {}) as NoticeView['payload'],
  }));
}

/** The mailbox these e-mails go out from: the one chosen in the settings, otherwise that of whoever took the step. */
export async function noticeMailbox(db: DbOrTx, userId: string | null): Promise<EmailAccount | null> {
  const settings = await getOperationsSettings(db);
  for (const id of [settings.mailboxUserId, userId]) {
    if (!id) continue;
    const mailbox = await db.emailAccount.findUnique({ where: { userId: id } });
    if (mailbox && !mailbox.needsReconnect) return mailbox;
  }
  return null;
}

/** Finance sends the invoices and has no mailbox of its own here. */
export const NO_INVOICE_MAILBOX =
  'There is no mailbox to send it from. An administrator chooses one under Administration, “Operations and customer e-mails”; otherwise it goes out from the mailbox of whoever in operations took the order on, once they have connected it. Then send the invoice again.';

export const NO_NOTICE_MAILBOX =
  'There is no mailbox to send it from. Connect yours under your name at the top right, “Mailbox”, or have an administrator choose one under Administration, “Operations and customer e-mails”. Then send it again from here.';

/**
 * Queues again the e-mails a cancellation held back, now that the cancellation itself is taken
 * back: the order goes ahead, and what was on its way to the customer goes after all. They wait as
 * long as an e-mail that follows a step does, so that there is time to look. `ids` are those the
 * cancellation held back; one that was dealt with since is left alone. Returns how many go.
 */
export async function requeueNotices(tx: Tx, orderId: string, ids: readonly string[], sendAt: Date): Promise<number> {
  if (ids.length === 0) return 0;
  const { count } = await tx.customerNotice.updateMany({ where: { id: { in: [...ids] }, orderId, status: 'SKIPPED', note: HELD_BY_CANCELLATION }, data: { status: 'PENDING', attempts: 0, nextAttemptAt: sendAt, note: '' } });
  return count;
}

/**
 * The final payment is recorded: a thank-you that has not gone out yet, and asks for the balance,
 * would ask the customer for what they have just paid. It is held back, whether it was waiting or
 * had been set aside for somebody to send again. One that only thanks goes out as it was written.
 * Returns how many it held back.
 */
export async function holdBalanceRequests(tx: Tx, orderId: string, jobDoneAt: Date | null): Promise<number> {
  const waiting = await tx.customerNotice.findMany({
    where: { orderId, kind: 'JOB_DONE', status: { in: ['PENDING', 'FAILED', 'SKIPPED'] }, ...(jobDoneAt ? { createdAt: { gte: jobDoneAt } } : {}) },
    select: { id: true, payload: true, note: true },
  });
  const asking = waiting.filter((n) => (n.payload as { balance?: unknown } | null)?.balance === 'asked' && !noticeStaysBack(n.note)).map((n) => n.id);
  if (asking.length === 0) return 0;
  const { count } = await tx.customerNotice.updateMany({ where: { id: { in: asking } }, data: { status: 'SKIPPED', nextAttemptAt: null, note: BALANCE_ARRIVED_FIRST } });
  return count;
}

/**
 * The final payment was taken back: the balance is owed after all, so the thank-you that was held
 * back for it goes out, after the wait an e-mail that follows a step has. Returns how many go.
 */
export async function releaseBalanceRequests(tx: Tx, orderId: string, sendAt: Date): Promise<number> {
  const { count } = await tx.customerNotice.updateMany({ where: { orderId, kind: 'JOB_DONE', status: 'SKIPPED', note: BALANCE_ARRIVED_FIRST }, data: { status: 'PENDING', attempts: 0, nextAttemptAt: sendAt, note: '' } });
  return count;
}

/**
 * Puts an e-mail that did not go out back in the queue, as it was written. For operations, after
 * whatever stopped it has been put right: a mailbox connected, an address added to the customer.
 * Whoever sends it again has now taken the step: it goes out from their mailbox, unless one is
 * chosen in the settings, and they hear about it when it fails. An invoice is sent again by
 * finance, from the page of its order.
 */
export async function retryNotice(ctx: Ctx, input: { noticeId: string }): Promise<void> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can send these e-mails.');
  await inTx(ctx.db, async (tx) => {
    const notice = await tx.customerNotice.findUnique({ where: { id: input.noticeId }, include: { order: { select: { orderNo: true, customerId: true, sideState: true } } } });
    if (!notice) throw new NotFoundError('E-mail not found.');
    if (notice.status !== 'FAILED' && notice.status !== 'SKIPPED') throw new ConflictError(notice.status === 'SENT' ? 'This e-mail has already been sent.' : 'This e-mail is already waiting to be sent.');
    if (notice.order.sideState === 'CANCELLED') throw new ConflictError('This order has been cancelled.');
    if (noticeTakenBack(notice.note)) throw new ConflictError('The step this e-mail followed was taken back. A new one is written when the step is taken again.');
    if (notice.note === BALANCE_ARRIVED_FIRST) throw new ConflictError('The balance has arrived, and this e-mail asks for it. It is not sent again.');
    if (notice.kind === 'INVOICE') throw new ConflictError('Finance sends the invoice again, from the page of its order.');
    const to = notice.toAddress || (await recipientOf(tx, notice.order.customerId)).to;
    if (!to) throw new ConflictError('The customer still has no confirmed e-mail address on record.');
    if (unfilledTemplateFields(`${notice.subject}\n${notice.body}`, NOTICE_FIELDS).length > 0) throw new ConflictError('This text was written while something it needs was missing. Send the e-mail afresh instead.');
    if (!(await noticeMailbox(tx, actorId(ctx)))) throw new ConflictError(NO_NOTICE_MAILBOX);
    await tx.customerNotice.update({ where: { id: notice.id }, data: { status: 'PENDING', toAddress: to, attempts: 0, nextAttemptAt: nowOf(ctx), note: '', createdById: actorId(ctx) } });
    await audit(tx, ctx, { action: 'notice.retry', entityType: 'CustomerNotice', entityId: notice.id, orderId: notice.orderId, customerId: notice.order.customerId, summary: `${notice.order.orderNo}: queued the ${NOTICE_KIND_LABEL[notice.kind as NoticeKind]?.toLowerCase() ?? notice.kind} e-mail again` });
  });
}

/** What the dates e-mail says about the equipment. Empty while nobody has arranged how it gets there. */
export function deliverySentence(job: Pick<OpsJobFacts, 'supply' | 'deliveryMode' | 'deliveryEta' | 'deliveredOn'>): string {
  switch (deliveryState(job)) {
    // Whatever is still needed comes with the installer: there is nothing for the customer to take in.
    case 'NOTHING':
    case 'PICKUP':
      return 'Your installer brings the equipment on the day.';
    case 'DELIVERED':
      return job.deliveryMode === 'PICKUP' ? 'Your installer brings the equipment on the day.' : 'Your equipment has been delivered.';
    case 'PLANNED':
      return `Your equipment is expected to arrive on ${formatDateOnly(job.deliveryEta!)}.`;
    default:
      return '';
  }
}
