// A customer gets in touch: a request is opened, by the after-sales mailbox or by hand, and
// somebody sees to it. After-sales does, and passes on to operations or to a salesperson what is
// theirs. It is closed with a word on what was done.
import { Prisma, type DbOrTx, type RequestChannel, type RequestLine, type RequestState, type Tx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, inTx, nowOf, requireUser, type Ctx, type UserActor } from '../context';
import {
  REQUEST_CHANNELS,
  REQUEST_LINES,
  baseSubject,
  can,
  formatAddress,
  fullName,
  handlesRequest,
  hasRole,
  identifiersIn,
  isActiveOrder,
  normalizeEmail,
  normalizePhone,
  pressingVisit,
  seesRequest,
  stateAfterMessage,
  todayDateOnly,
  type RequestFacts,
  type RequestList,
  type VisitStep,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { getStorage } from '../storage';
import { addActivity } from './activity';
import { audit } from './audit';
import { addContactPoints } from './customers';
import { managerIds, notifyUsers, userIdsWithRoles, type NotificationInput } from './notify';
import { withOrderNo } from './order-numbers';
import { lockOrder, nextYearlyNo } from './orders';
import { customerOrdersWhere, searchWhere, type Paged, type TimelineEntry } from './queries';
import { VISIT_FACTS_SELECT } from './reference';
import { checkEntry, type EntryInput } from './timeline';
import { visitFacts } from './visits';

export const requestHref = (requestId: string): string => `/support/${requestId}`;

const MAX_SUBJECT = 200;
const MAX_TEXT = 10_000;

const requestSelect = {
  id: true,
  requestNo: true,
  customerId: true,
  orderId: true,
  channel: true,
  line: true,
  assigneeId: true,
  state: true,
  stateAt: true,
  subject: true,
  contactName: true,
  contactEmail: true,
  contactPhone: true,
  openedAt: true,
  lastAt: true,
  closedAt: true,
  closedById: true,
  resolution: true,
  deviceId: true,
  createdById: true,
  createdAt: true,
  customer: { select: { id: true, firstName: true, lastName: true } },
  order: { select: { id: true, orderNo: true, stage: true, sideState: true, firstPushedAt: true, ownerId: true } },
  assignee: { select: { id: true, name: true } },
  visits: { where: { state: 'BOOKED' }, select: VISIT_FACTS_SELECT },
} satisfies Prisma.ServiceRequestSelect;

export type RequestRow = Prisma.ServiceRequestGetPayload<{ select: typeof requestSelect }>;

export const requestFacts = (r: RequestRow): RequestFacts => ({ line: r.line, assigneeId: r.assigneeId, createdById: r.createdById, orderPushed: !!r.order?.firstPushedAt });

/** Who got in touch: the customer once that is known, until then the name or address they gave. */
export const requestWho = (r: Pick<RequestRow, 'customer' | 'contactName' | 'contactEmail' | 'contactPhone'>): string =>
  r.customer ? fullName(r.customer) : r.contactName || r.contactEmail || r.contactPhone;

/**
 * Whether what is said about a request stays off the salesperson's order. Once an order has been
 * with operations its salesperson does not follow it any further, after-sales included. While
 * they are still selling, what the customer told a colleague is theirs to know.
 */
export const offSalesSide = (order: { firstPushedAt: Date | null } | null): boolean => !order || !!order.firstPushedAt;

// ---------------------------------------------------------------------------
// Who sees which
// ---------------------------------------------------------------------------

/** The database form of seesRequest(). */
export function requestsVisibleWhere(actor: UserActor): Prisma.ServiceRequestWhereInput {
  if (can(actor, 'support.work')) return {};
  if (!can(actor, 'customers.view')) return { id: '__nothing__' };
  const or: Prisma.ServiceRequestWhereInput[] = [{ createdById: actor.id }];
  if (hasRole(actor, 'OPS')) or.push({ line: 'OPERATIONS' }, { order: { is: { firstPushedAt: { not: null } } } });
  if (hasRole(actor, 'SALES')) or.push({ line: 'SALES', assigneeId: actor.id });
  return { OR: or };
}

/** The request, for somebody who may see it, and whether they work on it. */
export async function requireRequest(db: DbOrTx, ctx: Ctx, requestId: string): Promise<{ request: RequestRow; handles: boolean }> {
  const request = await db.serviceRequest.findUnique({ where: { id: requestId }, select: requestSelect });
  if (!request || (ctx.actor.kind === 'user' && !seesRequest(ctx.actor, requestFacts(request)))) throw new NotFoundError('Request not found.');
  return { request, handles: ctx.actor.kind !== 'user' || handlesRequest(ctx.actor, request) };
}

/**
 * Locks a request for the rest of the transaction and returns it, for somebody who works on it or,
 * with `anybody`, who may at least see it. The order it is about is locked first, as it is
 * wherever mail is filed: two that take both locks can then not wait for each other.
 */
export async function lockRequest(tx: Tx, ctx: Ctx, requestId: string, opts: { anybody?: boolean; orders?: (string | null)[] } = {}): Promise<RequestRow> {
  const before = await tx.serviceRequest.findUnique({ where: { id: requestId }, select: { orderId: true } });
  for (const orderId of [...new Set([before?.orderId, ...(opts.orders ?? [])].filter((id): id is string => !!id))].sort()) await lockOrder(tx, orderId);
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "ServiceRequest" WHERE "id" = ${requestId} FOR UPDATE`);
  const { request, handles } = await requireRequest(tx, ctx, requestId);
  if (!handles && !opts.anybody) throw new ForbiddenError('This request is with somebody else. Add a note if there is something they should know.');
  return request;
}

/** Whom a request is with. While nobody is in after-sales, and for one passed on to a salesperson who cannot take it, that is the managers. */
export async function requestAudience(db: DbOrTx, r: Pick<RequestRow, 'line' | 'assigneeId'>): Promise<string[]> {
  if (r.line === 'SALES') {
    const able = r.assigneeId ? await db.user.count({ where: { id: r.assigneeId, isActive: true, roles: { has: 'SALES' } } }) : 0;
    return able ? [r.assigneeId!] : managerIds(db);
  }
  const people = await userIdsWithRoles(db, [r.line === 'OPERATIONS' ? 'OPS' : 'SUPPORT']);
  return people.length > 0 ? people : managerIds(db);
}

/** Tells those a request is with, unless whoever did it is one of them: a team does not need to hear what it does itself. */
async function tellAudience(tx: Tx, ctx: Ctx, r: RequestRow, n: NotificationInput): Promise<void> {
  const people = await requestAudience(tx, r);
  const self = actorId(ctx);
  if (self && people.includes(self)) return;
  await notifyUsers(tx, ctx, people, { href: requestHref(r.id), ...n });
}

// ---------------------------------------------------------------------------
// Opening one, and what is said and done about it
// ---------------------------------------------------------------------------

/**
 * Which order something from a customer is about: the one it is known to be about; otherwise their
 * only order that is still being worked on, by sales or by operations; with none, their latest
 * order, so that what comes after a job is closed is still seen there. With several a person
 * decides.
 */
export async function pickOrder(tx: DbOrTx, customerId: string, knownOrderId: string | null): Promise<string | null> {
  const orders = await tx.order.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' }, select: { id: true, stage: true, sideState: true } });
  if (knownOrderId && orders.some((o) => o.id === knownOrderId)) return knownOrderId;
  const open = orders.filter(isActiveOrder);
  if (open.length === 1) return open[0]!.id;
  if (open.length === 0) return orders[0]?.id ?? null;
  return null;
}

interface NewRequest {
  customerId: string | null;
  /** Whose it is to start with. Left out: after-sales. */
  line?: RequestLine;
  deviceId?: string | null;
  orderId: string | null;
  channel: RequestChannel;
  subject: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  openedAt: Date;
}

async function insertRequest(tx: Tx, ctx: Ctx, r: NewRequest): Promise<RequestRow> {
  const now = nowOf(ctx);
  const id = newId('srq');
  await tx.serviceRequest.create({
    data: { id, requestNo: await nextYearlyNo(tx, now, 'SR', 'requestNo'), ...r, state: 'OPEN', stateAt: r.openedAt, lastAt: r.openedAt, createdById: actorId(ctx), createdAt: now },
  });
  return tx.serviceRequest.findUniqueOrThrow({ where: { id }, select: requestSelect });
}

/** Writes on a request's timeline, and so on that of its order and of its customer. */
async function noteOnRequest(tx: Tx, ctx: Ctx, r: RequestRow, entry: { type: 'NOTE' | 'CALL' | 'MEETING' | 'MESSAGE' | 'REQUEST'; summary: string; body?: string; payload?: unknown; occurredAt?: Date }): Promise<void> {
  await addActivity(tx, ctx, { customerId: r.customerId, orderId: r.orderId, requestId: r.id, opsSide: offSalesSide(r.order), ...entry });
  const at = entry.occurredAt ?? nowOf(ctx);
  if (at > r.lastAt) await tx.serviceRequest.update({ where: { id: r.id }, data: { lastAt: at } });
}

const auditOf = (r: RequestRow, action: string, summary: string) => ({ action, entityType: 'ServiceRequest', entityId: r.id, orderId: r.orderId, customerId: r.customerId, summary: `${r.requestNo}: ${summary}` });

/** The heading of the entry that says how the customer got in touch, when somebody took it down. */
const OPENED: Record<RequestChannel, (subject: string) => string> = {
  PHONE: (subject) => `Customer called: ${subject}`,
  EMAIL: (subject) => `Customer wrote: ${subject}`,
  WEBSITE: (subject) => `Customer wrote on the website: ${subject}`,
  PAGE: (subject) => `Customer wrote on their own page: ${subject}`,
  OTHER: (subject) => `Customer got in touch: ${subject}`,
};

export interface CreateRequestInput {
  /** Empty when it is not known yet who this is. */
  customerId?: string | null;
  /** The order it is about. Left out, it is chosen when there is no doubt. */
  orderId?: string | null;
  channel: string;
  subject: string;
  /** What they said. */
  body?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
}

/**
 * Takes down that a customer got in touch. Whoever knows the customer can do it, and it goes to
 * after-sales. Only after-sales and the managers take down somebody who is not on record yet.
 */
export async function createRequest(ctx: Ctx, input: CreateRequestInput): Promise<{ id: string; requestNo: string }> {
  const actor = requireUser(ctx);
  if (!can(actor, 'customers.view')) throw new ForbiddenError();
  const errors = new FieldErrors();
  const channel = (REQUEST_CHANNELS as readonly string[]).includes(input.channel) ? (input.channel as RequestChannel) : null;
  if (!channel) errors.add('channel', 'Choose how they got in touch.');
  const subject = input.subject.trim();
  if (!subject) errors.add('subject', 'Say in a few words what it is about.');
  if (subject.length > MAX_SUBJECT) errors.add('subject', `Use at most ${MAX_SUBJECT} characters.`);
  const body = (input.body ?? '').trim();
  if (body.length > MAX_TEXT) errors.add('body', 'Use at most 10,000 characters.');
  const contactName = (input.contactName ?? '').trim().slice(0, 200);
  const contactPhone = (input.contactPhone ?? '').trim();
  const typedEmail = (input.contactEmail ?? '').trim();
  const contactEmail = typedEmail ? normalizeEmail(typedEmail) : '';
  if (contactPhone && !normalizePhone(contactPhone).valid) errors.add('contactPhone', `“${contactPhone}” is not a valid phone number.`);
  if (contactEmail === null) errors.add('contactEmail', `“${typedEmail}” is not a valid email address.`);
  if (!input.customerId && !contactName && !contactPhone && !typedEmail) errors.add('contactName', 'Say who got in touch, or choose the customer.');
  errors.throwIfAny();
  if (!input.customerId && !can(actor, 'support.work')) throw new ForbiddenError('Choose the customer first. Only after-sales and the managers enter a request of somebody who is not on record.');

  return inTx(ctx.db, async (tx) => {
    const customerId = input.customerId || null;
    let orderId: string | null = null;
    if (customerId) {
      const known = customerOrdersWhere(actor);
      const orders = await tx.order.findMany({ where: { AND: [{ customerId }, known] }, select: { id: true } });
      if (orders.length === 0 && !(can(actor, 'support.work') && (await tx.customer.count({ where: { id: customerId } })))) throw new NotFoundError('Customer not found.');
      if (input.orderId && !orders.some((o) => o.id === input.orderId)) throw new ValidationError('Choose one of this customer’s orders.', { orderId: 'Choose one of this customer’s orders.' });
      orderId = input.orderId || (await pickOrder(tx, customerId, null));
      if (orderId && !orders.some((o) => o.id === orderId)) orderId = null;
    }
    const r = await insertRequest(tx, ctx, { customerId, orderId, channel: channel!, subject, contactName, contactEmail: contactEmail ?? '', contactPhone, openedAt: nowOf(ctx) });
    await noteOnRequest(tx, ctx, r, { type: 'REQUEST', summary: OPENED[channel!](subject), body });
    await tellAudience(tx, ctx, r, { type: 'support.new', title: `New request ${r.requestNo} from ${requestWho(r)}`, body: subject, orderId });
    await audit(tx, ctx, { ...auditOf(r, 'support.create', `entered: ${subject}`), after: { channel, subject, body, contactName, contactPhone, contactEmail: contactEmail ?? '', orderId } });
    return { id: r.id, requestNo: r.requestNo };
  });
}

/** Adds a note, a call, a visit or a message. A note can be added by everybody who sees the request; those it is with are told. */
export async function logOnRequest(ctx: Ctx, input: EntryInput & { requestId: string }): Promise<void> {
  const entry = checkEntry(ctx, input);
  await inTx(ctx.db, async (tx) => {
    const r = await lockRequest(tx, ctx, input.requestId, { anybody: entry.type === 'NOTE' });
    await noteOnRequest(tx, ctx, r, { type: entry.type, summary: entry.summary, body: entry.body, occurredAt: entry.occurredAt, payload: entry.type === 'CALL' ? { outcome: entry.outcome, direction: entry.direction } : {} });
    if (r.state !== 'CLOSED') await tellAudience(tx, ctx, r, { type: 'support.note', title: `New note on ${r.requestNo} from a colleague`, body: `${requestWho(r)}: ${r.subject}\n${entry.body.slice(0, 500)}`, orderId: r.orderId, inAppOnly: true });
    await audit(tx, ctx, { ...auditOf(r, 'support.log', `logged ${entry.summary.toLowerCase()}`), after: { type: entry.type, occurredAt: entry.occurredAt, outcome: entry.outcome, body: entry.body } });
  });
}

// ---------------------------------------------------------------------------
// Passing it on, and closing it
// ---------------------------------------------------------------------------

/** The salesperson to suggest for a customer: whoever has their latest order and can still be given work. */
export async function salespersonFor(db: DbOrTx, customerId: string): Promise<string | null> {
  const orders = await db.order.findMany({ where: { customerId, ownerId: { not: null } }, orderBy: { createdAt: 'desc' }, select: { owner: { select: { id: true, isActive: true, roles: true } } } });
  const owner = orders[0]?.owner;
  return owner?.isActive && owner.roles.includes('SALES') ? owner.id : null;
}

export interface PassRequestInput {
  requestId: string;
  line: string;
  /** For sales: which salesperson. Left empty, the managers decide. */
  assigneeId?: string | null;
  note?: string;
}

/** Hands a request to operations, to a salesperson, or back to after-sales. It is theirs to do from then on. */
export async function passRequest(ctx: Ctx, input: PassRequestInput): Promise<void> {
  const errors = new FieldErrors();
  const line = (REQUEST_LINES as readonly string[]).includes(input.line) ? (input.line as RequestLine) : null;
  if (!line) errors.add('line', 'Choose who it goes to.');
  const note = (input.note ?? '').trim();
  if (note.length > MAX_TEXT) errors.add('note', 'Use at most 10,000 characters.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const r = await lockRequest(tx, ctx, input.requestId);
    if (r.state === 'CLOSED') throw new ConflictError('This request is closed. Open it again first.');
    let to: { id: string; name: string } | null = null;
    if (line === 'SALES' && input.assigneeId) {
      const person = await tx.user.findUnique({ where: { id: input.assigneeId }, select: { id: true, name: true, isActive: true, roles: true } });
      if (!person?.isActive || !person.roles.includes('SALES')) throw new ValidationError('Choose an active salesperson.', { assigneeId: 'Choose an active salesperson.' });
      to = person;
    }
    if (r.line === line && (line !== 'SALES' || r.assigneeId === (to?.id ?? null))) throw new ConflictError('The request is with them already.');
    const now = nowOf(ctx);
    await tx.serviceRequest.update({ where: { id: r.id }, data: { line: line!, assigneeId: to?.id ?? null, state: 'OPEN', stateAt: now } });
    const summary = line === 'OPERATIONS' ? 'Request passed on to operations' : line === 'SUPPORT' ? 'Request passed on to after-sales' : to ? `Request passed on to ${to.name}` : 'Request passed on to the managers';
    const next: RequestRow = { ...r, line: line!, assigneeId: to?.id ?? null };
    await noteOnRequest(tx, ctx, next, { type: 'REQUEST', summary, body: note });
    await notifyUsers(tx, ctx, await requestAudience(tx, next), {
      type: 'support.passed',
      title: `Request ${r.requestNo} passed on to you`,
      body: `${requestWho(r)}: ${r.subject}${note ? `\n${note}` : ''}`,
      href: requestHref(r.id),
      orderId: r.orderId,
    });
    await audit(tx, ctx, { ...auditOf(r, 'support.pass', `${summary.charAt(0).toLowerCase()}${summary.slice(1)}`), before: { line: r.line, assigneeId: r.assigneeId }, after: { line, assigneeId: to?.id ?? null, note } });
  });
}

/** Says whose move it is: ours, or the customer's. Making a closed request something to do opens it again. */
export async function setRequestState(ctx: Ctx, input: { requestId: string; state: 'OPEN' | 'WAITING' }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const r = await lockRequest(tx, ctx, input.requestId);
    if (r.state === input.state) return;
    if (r.state === 'CLOSED' && input.state === 'WAITING') throw new ConflictError('This request is closed. Open it again first.');
    await tx.serviceRequest.update({ where: { id: r.id }, data: { state: input.state, stateAt: nowOf(ctx), closedAt: null, closedById: null, resolution: '' } });
    const summary = r.state === 'CLOSED' ? 'Request opened again' : input.state === 'WAITING' ? 'Waiting for the customer' : 'To do again';
    await noteOnRequest(tx, ctx, r, { type: 'REQUEST', summary });
    await audit(tx, ctx, { ...auditOf(r, r.state === 'CLOSED' ? 'support.reopen' : 'support.state', `${summary.charAt(0).toLowerCase()}${summary.slice(1)}`), before: { state: r.state, resolution: r.resolution }, after: { state: input.state } });
  });
}

/**
 * The day of a visit is agreed with the customer: until it comes, nothing is to be done on its
 * request. A letter that comes in the meantime makes it something to do again, as always.
 */
export async function requestWaitsForVisit(tx: Tx, ctx: Ctx, requestId: string | null): Promise<void> {
  if (requestId) await tx.serviceRequest.updateMany({ where: { id: requestId, state: 'OPEN' }, data: { state: 'WAITING', stateAt: nowOf(ctx) } });
}

/** The last visit of a request is over or called off: somebody answers the customer now, or closes it. */
export async function requestAfterVisit(tx: Tx, ctx: Ctx, requestId: string | null): Promise<void> {
  if (!requestId || (await tx.visit.count({ where: { requestId, state: 'BOOKED' } })) > 0) return;
  await tx.serviceRequest.updateMany({ where: { id: requestId, state: 'WAITING' }, data: { state: 'OPEN', stateAt: nowOf(ctx) } });
}

/** Closes a request with a word on what was done. Whoever entered it, when that was a colleague, hears how it went. */
export async function closeRequest(ctx: Ctx, input: { requestId: string; resolution: string }): Promise<void> {
  const resolution = input.resolution.trim();
  if (!resolution) throw new ValidationError('Say what was done.', { resolution: 'Say what was done.' });
  if (resolution.length > MAX_TEXT) throw new ValidationError('Use at most 10,000 characters.', { resolution: 'Use at most 10,000 characters.' });
  await inTx(ctx.db, async (tx) => {
    const r = await lockRequest(tx, ctx, input.requestId);
    if (r.state === 'CLOSED') throw new ConflictError('This request is closed already.');
    // Somebody would still go there, and nobody would hear how it went.
    if (await tx.visit.count({ where: { requestId: r.id, state: 'BOOKED' } })) throw new ConflictError('A visit for this request is still open. Say what came of it, or call it off, and close the request then.');
    const now = nowOf(ctx);
    await tx.serviceRequest.update({ where: { id: r.id }, data: { state: 'CLOSED', stateAt: now, closedAt: now, closedById: actorId(ctx), resolution } });
    await noteOnRequest(tx, ctx, r, { type: 'REQUEST', summary: 'Request closed', body: resolution });
    await notifyUsers(tx, ctx, [r.createdById], { type: 'support.closed', title: `Request ${r.requestNo} is closed`, body: `${requestWho(r)}: ${r.subject}\n${resolution.slice(0, 500)}`, href: requestHref(r.id), orderId: r.orderId, inAppOnly: true });
    await audit(tx, ctx, { ...auditOf(r, 'support.close', 'closed'), before: { state: r.state }, after: { state: 'CLOSED', resolution } });
  });
}

// ---------------------------------------------------------------------------
// Whose request it is
// ---------------------------------------------------------------------------

/**
 * Puts a request, and everything said and written in it, on a customer and an order. What took place
 * at the former address stays there; while somebody is still to go there, the request stays as well.
 */
async function placeRequest(tx: Tx, r: RequestRow, customerId: string, orderId: string | null): Promise<RequestRow> {
  if (await tx.visit.count({ where: { requestId: r.id, state: 'BOOKED', orderId: { not: orderId ?? '' } } })) throw new ConflictError('Somebody is still to go to the address this request is about now. Say what came of that visit, or call it off, before you move the request.');
  const atHand = r.deviceId ? await tx.installedDevice.count({ where: { id: r.deviceId, property: { is: { customerId } } } }) : 0;
  const placed = await tx.serviceRequest.update({ where: { id: r.id }, data: { customerId, orderId, ...(atHand === 0 ? { deviceId: null } : {}) }, select: requestSelect });
  const opsSide = offSalesSide(placed.order);
  await tx.emailMessage.updateMany({ where: { requestId: r.id }, data: { customerId, orderId, opsSide } });
  await tx.activity.updateMany({ where: { requestId: r.id }, data: { customerId, orderId, opsSide } });
  // A sender is marked as unknown exactly while their address is not on the customer's record.
  const known = (await tx.customerEmail.findMany({ where: { customerId, unconfirmed: false }, select: { email: true } })).map((e) => e.email);
  await tx.emailMessage.updateMany({ where: { requestId: r.id, unknownSender: { in: known } }, data: { unknownSender: null } });
  const strangers = await tx.emailMessage.findMany({ where: { requestId: r.id, direction: 'IN', unknownSender: null, fromAddress: { notIn: [...known, ''] } }, distinct: ['fromAddress'], select: { fromAddress: true } });
  for (const { fromAddress } of strangers) await tx.emailMessage.updateMany({ where: { requestId: r.id, direction: 'IN', fromAddress }, data: { unknownSender: fromAddress } });
  return placed;
}

export interface MatchRequestInput {
  requestId: string;
  customerId: string;
  /** Put the address they wrote from on the customer's record, so that mail from it is recognised from now on. */
  keepAddress: boolean;
}

/**
 * Says which customer a request is from, or corrects it. Everything in it moves to that customer.
 * With the address kept, whatever else came from it and has no customer yet moves along; and an
 * address that a wrong choice had put on another customer's record is taken off again.
 *
 * Returns why the address was not put on the record, when that was asked for and could not be.
 */
export async function matchRequest(ctx: Ctx, input: MatchRequestInput): Promise<{ addressProblem: string | null }> {
  if (ctx.actor.kind === 'user' && !can(ctx.actor, 'support.work')) throw new ForbiddenError();
  return inTx(ctx.db, async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId }, select: { id: true, firstName: true, lastName: true } });
    if (!customer) throw new NotFoundError('Customer not found.');
    const orderId = await pickOrder(tx, customer.id, null);
    const r = await lockRequest(tx, ctx, input.requestId, { orders: [orderId] });
    if (r.customerId === customer.id) throw new ConflictError('The request is with this customer already.');
    const address = input.keepAddress ? r.contactEmail : '';

    let addressProblem: string | null = null;
    let moved = false;
    if (address) {
      // Put there since the request came in, so by the choice that is being corrected.
      if (r.customerId) moved = (await tx.customerEmail.deleteMany({ where: { customerId: r.customerId, email: address, createdAt: { gte: r.createdAt } } })).count > 0;
      addressProblem = (await addContactPoints(tx, ctx, { customerId: customer.id, email: address })).email ?? null;
    }
    const alike = address && !addressProblem ? await tx.serviceRequest.findMany({ where: { id: { not: r.id }, contactEmail: address, visits: { none: { state: 'BOOKED' } }, OR: [{ customerId: null }, ...(moved ? [{ customerId: r.customerId }] : [])] }, select: requestSelect }) : [];
    for (const one of [r, ...alike]) {
      const placed = await placeRequest(tx, one, customer.id, orderId);
      await noteOnRequest(tx, ctx, placed, { type: 'REQUEST', summary: `Request matched to ${fullName(customer)}` });
      await audit(tx, ctx, {
        ...auditOf(placed, 'support.match', `matched to ${fullName(customer)}`),
        before: { customerId: one.customerId, orderId: one.orderId },
        after: { customerId: customer.id, orderId, ...(address && !addressProblem ? { addressKept: address } : {}) },
      });
    }
    return { addressProblem };
  });
}

/** Says which of the customer's orders a request is about, or that it is about none in particular. */
export async function setRequestOrder(ctx: Ctx, input: { requestId: string; orderId: string | null }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const orderId = input.orderId || null;
    if (orderId && !(await tx.order.count({ where: { id: orderId } }))) throw new NotFoundError('Order not found.');
    const r = await lockRequest(tx, ctx, input.requestId, { orders: [orderId] });
    if (!r.customerId) throw new ConflictError('Say which customer this is first.');
    if (r.orderId === orderId) return;
    if (orderId && !(await tx.order.count({ where: { id: orderId, customerId: r.customerId } }))) throw new ValidationError('Choose one of this customer’s orders.', { orderId: 'Choose one of this customer’s orders.' });
    const placed = await placeRequest(tx, r, r.customerId, orderId);
    await audit(tx, ctx, { ...auditOf(placed, 'support.order', placed.order ? `is about order ${placed.order.orderNo}` : 'is about no order in particular'), before: { orderId: r.orderId }, after: { orderId } });
  });
}

/** Says which piece of equipment at the customer's a request is about, or that it is about none in particular. */
export async function setRequestDevice(ctx: Ctx, input: { requestId: string; deviceId: string | null }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const r = await lockRequest(tx, ctx, input.requestId);
    const deviceId = input.deviceId || null;
    if (r.deviceId === deviceId) return;
    const device = deviceId ? await tx.installedDevice.findFirst({ where: { id: deviceId, property: { is: { customerId: r.customerId ?? '' } } }, select: { name: true } }) : null;
    if (deviceId && !device) throw new ValidationError('Choose a piece of this customer’s equipment.', { deviceId: 'Choose a piece of this customer’s equipment.' });
    await tx.serviceRequest.update({ where: { id: r.id }, data: { deviceId } });
    await audit(tx, ctx, { ...auditOf(r, 'support.device', device ? `is about ${device.name}` : 'is about no equipment in particular'), before: { deviceId: r.deviceId }, after: { deviceId } });
  });
}

/** How many requests a customer's page takes in a day. More than that is no question any more. */
const PAGE_REQUESTS_A_DAY = 10;

/**
 * The customer asks something on their own page. Until the installation is done it goes to
 * operations, which has the order; afterwards to after-sales. The caller has made sure that the
 * page is theirs.
 */
export async function requestFromPage(ctx: Ctx, input: { orderId: string; text: string; phone?: string; deviceId?: string | null }): Promise<{ requestNo: string }> {
  const errors = new FieldErrors();
  const text = input.text.replace(/\r\n?/g, '\n').trim();
  if (!text) errors.add('text', 'Write what it is about.');
  if (text.length > MAX_TEXT) errors.add('text', 'Use at most 10,000 characters.');
  const phone = (input.phone ?? '').trim();
  if (phone && !normalizePhone(phone).valid) errors.add('phone', 'This is not a valid phone number.');
  errors.throwIfAny();
  // What it is about, in a line: the first sentence of what they wrote.
  const first = text.split('\n')[0]!.trim();
  const sentence = /^.{8,}?[.!?](?=\s|$)/.exec(first)?.[0] ?? first;
  const subject = sentence.length > 120 ? `${sentence.slice(0, 117).trimEnd()}…` : sentence;
  return inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: input.orderId }, select: { id: true, customerId: true, propertyId: true, jobDoneAt: true } });
    const since = new Date(nowOf(ctx).getTime() - 86_400_000);
    if ((await tx.serviceRequest.count({ where: { orderId: order.id, channel: 'PAGE', openedAt: { gte: since } } })) >= PAGE_REQUESTS_A_DAY) throw new ConflictError('You have written to us several times today. Please call us instead.');
    const deviceId = input.deviceId || null;
    if (deviceId && !(await tx.installedDevice.count({ where: { id: deviceId, propertyId: order.propertyId } }))) throw new ValidationError('Choose a part of your system.', { deviceId: 'Choose a part of your system.' });
    const r = await insertRequest(tx, ctx, { customerId: order.customerId, orderId: order.id, channel: 'PAGE', subject, contactName: '', contactEmail: '', contactPhone: phone, openedAt: nowOf(ctx), line: order.jobDoneAt ? 'SUPPORT' : 'OPERATIONS', deviceId });
    await noteOnRequest(tx, ctx, r, { type: 'REQUEST', summary: OPENED.PAGE(subject), body: text, payload: phone ? { phone } : undefined });
    await tellAudience(tx, ctx, r, { type: 'support.new', title: `New request ${r.requestNo} from ${requestWho(r)}`, body: subject, orderId: order.id });
    await audit(tx, ctx, { ...auditOf(r, 'support.create', `entered: ${subject}`), after: { channel: 'PAGE', subject, body: text, contactPhone: phone, orderId: order.id, deviceId } });
    return { requestNo: r.requestNo };
  });
}

/** Whether a request opened by itself, from somebody whose address is known: one that can be left out from then on. */
export const cameByMail = (r: { channel: RequestChannel; contactEmail: string }): boolean => (r.channel === 'EMAIL' || r.channel === 'WEBSITE') && !!r.contactEmail;

/**
 * Somebody who is no customer wrote to the after-sales address: the request goes, with their
 * messages and files, and what they write from now on is left out. Not for anybody on record.
 */
export async function dismissSender(ctx: Ctx, input: { requestId: string }): Promise<{ address: string }> {
  const actor = requireUser(ctx);
  if (!can(actor, 'support.work')) throw new ForbiddenError();
  const { address, files } = await inTx(ctx.db, async (tx) => {
    const r = await lockRequest(tx, ctx, input.requestId);
    if (r.customerId) throw new ConflictError('This request belongs to a customer. Close it instead.');
    if (!cameByMail(r)) throw new ConflictError('This request did not come with an e-mail address. Close it instead.');
    const which = { request: { is: { customerId: null, contactEmail: r.contactEmail } } };
    const attachments = await tx.emailAttachment.findMany({ where: { message: { is: { customerId: null, ...which } }, storageKey: { not: null } }, select: { storageKey: true } });
    await tx.emailMessage.deleteMany({ where: { customerId: null, ...which } });
    await tx.activity.deleteMany({ where: { customerId: null, ...which } });
    const gone = await tx.serviceRequest.findMany({ where: { customerId: null, contactEmail: r.contactEmail }, select: { id: true } });
    await tx.serviceRequest.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } });
    // What people were told about them goes too: it would lead nowhere, and stay in front of them as news from a customer.
    await tx.notification.deleteMany({ where: { href: { in: gone.map((g) => requestHref(g.id)) } } });
    await tx.ignoredSender.upsert({ where: { address: r.contactEmail }, create: { address: r.contactEmail, createdById: actor.id, createdAt: nowOf(ctx) }, update: {} });
    await audit(tx, ctx, { ...auditOf(r, 'support.not_customer', `not a customer: ${r.contactEmail}; the request was deleted`), before: { subject: r.subject, contactName: r.contactName, contactEmail: r.contactEmail } });
    return { address: r.contactEmail, files: attachments.map((a) => a.storageKey!) };
  });
  for (const key of files) await getStorage().remove(key).catch(() => undefined);
  return { address };
}

/** The addresses whose mail to after-sales is left out. */
export async function listIgnoredSenders(ctx: Ctx): Promise<{ address: string; createdAt: Date }[]> {
  if (!can(requireUser(ctx), 'support.work')) throw new ForbiddenError();
  return ctx.db.ignoredSender.findMany({ orderBy: { createdAt: 'desc' }, select: { address: true, createdAt: true } });
}

/** Lets an address in again. What it writes from now on opens a request like anybody else's. */
export async function allowSender(ctx: Ctx, input: { address: string }): Promise<void> {
  if (!can(requireUser(ctx), 'support.work')) throw new ForbiddenError();
  await inTx(ctx.db, async (tx) => {
    const { count } = await tx.ignoredSender.deleteMany({ where: { address: input.address } });
    if (count) await audit(tx, ctx, { action: 'support.allow_sender', entityType: 'IgnoredSender', entityId: input.address, summary: `Mail from ${input.address} to after-sales is taken in again` });
  });
}

/** Whether mail from an address is left out. Customers never are: this is only asked about people who are not on record. */
export async function isIgnoredSender(db: DbOrTx, address: string): Promise<boolean> {
  return (await db.ignoredSender.count({ where: { address } })) > 0;
}

// ---------------------------------------------------------------------------
// Who might this be?
// ---------------------------------------------------------------------------

export const SUGGESTION_REASONS = ['order', 'phone', 'email', 'address', 'name'] as const;
export type SuggestionReason = (typeof SUGGESTION_REASONS)[number];
export const SUGGESTION_REASON_LABEL: Record<SuggestionReason, string> = {
  order: 'The order number is in the message',
  phone: 'Same phone number',
  email: 'Their e-mail address is in the message',
  address: 'The street address is in the message',
  name: 'Same name',
};

export interface CustomerSuggestion {
  id: string;
  name: string;
  reasons: SuggestionReason[];
}

/**
 * Customers a request without one may be from, the surest first: by an order number, a telephone
 * number, an e-mail address or a street address in what they wrote, and by their name. Only a
 * suggestion: a person decides.
 */
export async function suggestCustomers(ctx: Ctx, requestId: string): Promise<CustomerSuggestion[]> {
  const actor = requireUser(ctx);
  if (!can(actor, 'support.work')) throw new ForbiddenError();
  const { request: r } = await requireRequest(ctx.db, ctx, requestId);
  const [messages, entries] = await Promise.all([
    ctx.db.emailMessage.findMany({ where: { requestId, direction: 'IN' }, orderBy: { sentAt: 'asc' }, take: 10, select: { subject: true, bodyText: true } }),
    ctx.db.activity.findMany({ where: { requestId, type: { in: ['NOTE', 'CALL', 'MEETING', 'MESSAGE', 'REQUEST'] } }, orderBy: { occurredAt: 'asc' }, take: 20, select: { summary: true, body: true } }),
  ]);
  const text = [r.subject, r.contactPhone, ...messages.map((m) => `${m.subject}\n${m.bodyText}`), ...entries.map((e) => `${e.summary}\n${e.body}`)].join('\n').slice(0, 100_000);

  const said = identifiersIn(text);
  const phones = said.phones.slice(0, 30);
  const emails = [...new Set([r.contactEmail, ...said.emails].filter(Boolean))].slice(0, 30);
  const orderNos = said.orderNos.slice(0, 10);
  const [first, ...rest] = r.contactName.trim().split(/\s+/);
  const last = rest.at(-1);

  const found = new Map<string, Set<SuggestionReason>>();
  const add = (reason: SuggestionReason, ids: string[]) => ids.forEach((id) => found.set(id, (found.get(id) ?? new Set()).add(reason)));
  if (orderNos.length) add('order', (await ctx.db.order.findMany({ where: withOrderNo(orderNos), select: { customerId: true } })).map((o) => o.customerId));
  if (phones.length) add('phone', (await ctx.db.customerPhone.findMany({ where: { normalized: { in: phones } }, take: 10, select: { customerId: true } })).map((p) => p.customerId));
  if (emails.length) add('email', (await ctx.db.customerEmail.findMany({ where: { email: { in: emails } }, take: 10, select: { customerId: true } })).map((e) => e.customerId));
  if (messages.length || entries.length) {
    const flat = text.toLowerCase().replace(/\s+/g, ' ');
    const rows = await ctx.db.$queryRaw<{ customerId: string }[]>(Prisma.sql`
      SELECT DISTINCT o."customerId" FROM "Order" o JOIN "Property" p ON p."id" = o."propertyId"
      WHERE p."addressLine1" ~ '[0-9]' AND length(p."addressLine1") >= 8 AND position(lower(p."addressLine1") in ${flat}) > 0
      LIMIT 10`);
    add('address', rows.map((row) => row.customerId));
  }
  if (first && last) {
    const same = (value: string) => ({ equals: value, mode: 'insensitive' as const });
    // Mail programs also write a name as "Last, First".
    add('name', (await ctx.db.customer.findMany({ where: { OR: [{ firstName: same(first), lastName: same(last) }, { firstName: same(last), lastName: same(first.replace(/,$/, '')) }] }, take: 10, select: { id: true } })).map((c) => c.id));
  }

  const ids = [...found.keys()].filter((id) => id !== r.customerId);
  const customers = new Map((await ctx.db.customer.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })).map((c) => [c.id, fullName(c)]));
  return ids
    .map((id) => ({ id, name: customers.get(id) ?? '', reasons: SUGGESTION_REASONS.filter((reason) => found.get(id)!.has(reason)) }))
    .sort((a, b) => SUGGESTION_REASONS.indexOf(a.reasons[0]!) - SUGGESTION_REASONS.indexOf(b.reasons[0]!) || b.reasons.length - a.reasons.length)
    .slice(0, 5);
}

// ---------------------------------------------------------------------------
// Mail to and from the after-sales address
// ---------------------------------------------------------------------------

export interface RequestMail {
  direction: 'IN' | 'OUT';
  /** When it was written. */
  at: Date;
  /** Null for somebody who is not on record. */
  customerId: string | null;
  /** The order its conversation is on already, for a request that is opened now. */
  orderId: string | null;
  /** The request its conversation belongs to already. */
  requestId: string | null;
  /** Who wrote it, or whom it was sent to. The address is empty only for somebody who left none on the website. */
  name: string;
  address: string;
  /** The telephone number they left on the website. */
  phone?: string;
  /** Written on the company's website, which passed it on. */
  viaWebsite?: boolean;
  subject: string;
  /** An automatic answer, such as an out-of-office notice: it is kept with its conversation and asks nothing of anybody. */
  automatic?: boolean;
}

/**
 * The open request that a message continues which belongs to no conversation we know: the
 * customer's; for somebody who is not on record the one they opened, whoever that has been matched
 * to since. Somebody who left a telephone number only is known by that.
 */
async function openRequestOf(tx: Tx, m: Pick<RequestMail, 'customerId' | 'address' | 'phone'>): Promise<string | null> {
  const open = (where: Prisma.ServiceRequestWhereInput) => tx.serviceRequest.findMany({ where: { state: { not: 'CLOSED' }, ...where }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], select: { id: true, contactPhone: true } });
  if (m.customerId) return (await open({ customerId: m.customerId }))[0]?.id ?? null;
  if (m.address) return (await open({ contactEmail: m.address }))[0]?.id ?? null;
  const phone = normalizePhone(m.phone ?? '');
  if (!phone.valid) return null;
  return (await open({ contactPhone: { not: '' } })).find((r) => normalizePhone(r.contactPhone).normalized === phone.normalized)?.id ?? null;
}

/**
 * The request a message belongs to, with its state brought up to date: the one of its
 * conversation; otherwise, for a message we received, the one the customer has open, or a new one.
 * What we wrote by ourselves is nobody's request, and neither is an automatic answer: null.
 *
 * The caller stores the message with the customer and the order of the request returned, which can
 * be others than the message alone would have led to.
 */
export async function requestForMail(tx: Tx, ctx: Ctx, m: RequestMail): Promise<{ request: RequestRow; isNew: boolean } | null> {
  const id = m.requestId ?? (m.direction === 'IN' ? await openRequestOf(tx, m) : null);
  if (id) return { request: await mailOnRequest(tx, id, m), isNew: false };
  if (m.direction === 'OUT' || m.automatic) return null;
  const orderId = m.customerId ? await pickOrder(tx, m.customerId, m.orderId) : null;
  if (orderId) await lockOrder(tx, orderId);
  const subject = baseSubject(m.subject).slice(0, MAX_SUBJECT) || '(no subject)';
  const request = await insertRequest(tx, ctx, { customerId: m.customerId, orderId, channel: m.viaWebsite ? 'WEBSITE' : 'EMAIL', subject, contactName: m.name.slice(0, 200), contactEmail: m.address, contactPhone: (m.phone ?? '').slice(0, 40), openedAt: m.at });
  return { request, isNew: true };
}

/** Brings a request up to date with one more message in it, read or written. Its order is locked first, as everywhere. */
export async function mailOnRequest(tx: Tx, requestId: string, m: Pick<RequestMail, 'direction' | 'at' | 'automatic'>): Promise<RequestRow> {
  const { orderId } = await tx.serviceRequest.findUniqueOrThrow({ where: { id: requestId }, select: { orderId: true } });
  if (orderId) await lockOrder(tx, orderId);
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "ServiceRequest" WHERE "id" = ${requestId} FOR UPDATE`);
  const r = await tx.serviceRequest.findUniqueOrThrow({ where: { id: requestId }, select: requestSelect });
  const next = m.automatic ? { state: r.state, stateAt: r.stateAt } : stateAfterMessage(r, m);
  return tx.serviceRequest.update({
    where: { id: r.id },
    data: {
      ...next,
      ...(r.state === 'CLOSED' && next.state !== 'CLOSED' ? { closedAt: null, closedById: null, resolution: '' } : {}),
      ...(m.at > r.lastAt ? { lastAt: m.at } : {}),
      ...(m.at < r.openedAt ? { openedAt: m.at } : {}),
    },
    select: requestSelect,
  });
}

/** Tells those a request is with that the customer wrote. In the CRM only: whoever reads the after-sales mailbox has the message itself. */
export async function announceRequestMail(tx: Tx, ctx: Ctx, r: RequestRow, m: { isNew: boolean; who: string; subject: string; snippet: string }): Promise<void> {
  await notifyUsers(tx, ctx, await requestAudience(tx, r), {
    type: m.isNew ? 'support.new' : 'support.message',
    title: m.isNew ? `New request ${r.requestNo} from ${m.who}` : `Request ${r.requestNo}: email from ${m.who}`,
    body: `${m.subject}\n${m.snippet}`,
    href: requestHref(r.id),
    orderId: r.orderId,
    inAppOnly: true,
  });
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/** Whether anybody has the after-sales role. While nobody does, the managers see to the requests themselves. */
const supportIsStaffed = async (db: DbOrTx): Promise<boolean> => (await db.user.count({ where: { isActive: true, roles: { has: 'SUPPORT' } } })) > 0;

/**
 * The sides of the business a request can wait for. After-sales, operations and the salesperson
 * it was passed on to each have their own; the managers have the ones nobody else can take.
 */
export const REQUEST_SIDES = ['SUPPORT', 'OPERATIONS', 'SALES', 'MANAGERS'] as const;
export type RequestSide = (typeof REQUEST_SIDES)[number];

/** Which requests are one side's to see to, as far as this person works on that side. Empty: they do not. */
async function sideRequestsWhere(db: DbOrTx, actor: UserActor, side: RequestSide): Promise<Prisma.ServiceRequestWhereInput[]> {
  switch (side) {
    case 'SUPPORT':
      return hasRole(actor, 'SUPPORT') ? [{ line: 'SUPPORT' }] : [];
    case 'OPERATIONS':
      return hasRole(actor, 'OPS') ? [{ line: 'OPERATIONS' }] : [];
    case 'SALES':
      return hasRole(actor, 'SALES') ? [{ line: 'SALES', assigneeId: actor.id }] : [];
    case 'MANAGERS': {
      if (!can(actor, 'orders.assign')) return [];
      // Passed on to sales without saying to whom, or to somebody who cannot take it any more.
      const or: Prisma.ServiceRequestWhereInput[] = [{ line: 'SALES', OR: [{ assigneeId: null }, { assignee: { is: { OR: [{ isActive: false }, { NOT: { roles: { has: 'SALES' } } }] } } }] }];
      if (!(await supportIsStaffed(db))) or.push({ line: 'SUPPORT' });
      return or;
    }
  }
}

/** A visit that needs somebody: its day is not settled, or has come. What is to be done about it is said by visitStep(). */
const toSeeTo = (today: Date): Prisma.VisitWhereInput => ({ state: 'BOOKED', OR: [{ day: null }, { day: { lte: today } }, { agreedAt: null }, { wishBy: { not: null } }, { saidDoneAt: { not: null } }] });

/** What makes a request something to do: the customer waits for a word of ours, or its visit needs somebody, whoever has the next word. */
const needsSomebody = (today: Date): Prisma.ServiceRequestWhereInput => ({ OR: [{ state: 'OPEN' }, { state: 'WAITING', visits: { some: toSeeTo(today) } }] });

/** The requests that are for this person or their team to see to now. */
async function ownRequestsWhere(db: DbOrTx, actor: UserActor, today: Date): Promise<Prisma.ServiceRequestWhereInput> {
  const or = (await Promise.all(REQUEST_SIDES.map((side) => sideRequestsWhere(db, actor, side)))).flat();
  return or.length ? { AND: [{ OR: or }, needsSomebody(today)] } : { id: '__nothing__' };
}

async function listWhere(db: DbOrTx, actor: UserActor, list: RequestList, today: Date): Promise<Prisma.ServiceRequestWhereInput> {
  switch (list) {
    case 'todo':
      return ownRequestsWhere(db, actor, today);
    case 'passed':
      return { AND: [{ state: 'OPEN' }, requestsVisibleWhere(actor), { NOT: await ownRequestsWhere(db, actor, today) }] };
    case 'waiting':
      return { AND: [{ state: 'WAITING' }, requestsVisibleWhere(actor), { NOT: await ownRequestsWhere(db, actor, today) }] };
    case 'closed':
      return { AND: [{ state: 'CLOSED' }, requestsVisibleWhere(actor)] };
  }
}

/** A search over requests: their number, what they are about, who got in touch, and everything a customer is found by. */
function requestSearchWhere(q: string): Prisma.ServiceRequestWhereInput {
  const text = q.trim();
  const contains = { contains: text, mode: 'insensitive' as const };
  return {
    OR: [{ requestNo: contains }, { subject: contains }, { contactName: contains }, { contactEmail: contains }, { contactPhone: contains }, { customer: { is: { orders: { some: searchWhere(text) } } } }],
  };
}

export interface RequestListRow {
  id: string;
  requestNo: string;
  subject: string;
  channel: RequestChannel;
  line: RequestLine;
  state: RequestState;
  /** Who got in touch. */
  who: string;
  /** False while nobody has said which customer this is. */
  known: boolean;
  orderNo: string | null;
  assignee: string | null;
  openedAt: Date;
  lastAt: Date;
  closedAt: Date | null;
  /** The next step of its visit, where somebody is to go there. */
  visit: VisitStep | null;
}

const dayOf = (ctx: Ctx): Date => todayDateOnly(nowOf(ctx), getConfig().timeZone);

const toListRow = (r: RequestRow, today: Date): RequestListRow => ({
  id: r.id,
  requestNo: r.requestNo,
  subject: r.subject,
  channel: r.channel,
  line: r.line,
  state: r.state,
  who: requestWho(r),
  known: !!r.customer,
  orderNo: r.order?.orderNo ?? null,
  assignee: r.assignee?.name ?? null,
  openedAt: r.openedAt,
  lastAt: r.lastAt,
  closedAt: r.closedAt,
  visit: pressingVisit(r.visits.map(visitFacts), today),
});

function requestReader(ctx: Ctx): UserActor {
  const actor = requireUser(ctx);
  if (!can(actor, 'customers.view')) throw new ForbiddenError();
  return actor;
}

export interface RequestFilters {
  list?: RequestList;
  /** A search goes over all lists. */
  q?: string | null;
  page?: number;
  pageSize?: number;
}

/** One list of requests. What is to be done has the customer who has waited longest on top; the others have the latest on top. */
export async function listRequests(ctx: Ctx, filters: RequestFilters): Promise<Paged<RequestListRow>> {
  const actor = requestReader(ctx);
  const list = filters.list ?? 'todo';
  const today = dayOf(ctx);
  const where = filters.q ? { AND: [requestsVisibleWhere(actor), requestSearchWhere(filters.q)] } : await listWhere(ctx.db, actor, list, today);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const total = await ctx.db.serviceRequest.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(filters.page ?? 1, 1), pageCount);
  const oldestFirst = !filters.q && list === 'todo';
  const rows = await ctx.db.serviceRequest.findMany({ where, select: requestSelect, orderBy: oldestFirst ? [{ stateAt: 'asc' }, { id: 'asc' }] : [{ lastAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize });
  return { rows: rows.map((r) => toListRow(r, today)), total, page, pageSize, pageCount };
}

export async function requestListCounts(ctx: Ctx): Promise<Record<RequestList, number>> {
  const actor = requestReader(ctx);
  const count = async (list: RequestList) => ctx.db.serviceRequest.count({ where: await listWhere(ctx.db, actor, list, dayOf(ctx)) });
  const [todo, passed, waiting, closed] = await Promise.all([count('todo'), count('passed'), count('waiting'), count('closed')]);
  return { todo, passed, waiting, closed };
}

/** As many requests as one side of a workbench lists. */
const SIDE_REQUESTS = 200;

/**
 * The requests of one side of the business, for its workbench. To do: the open ones that wait
 * for this side and the ones whose visit needs somebody, the customer who has waited longest
 * first. Waiting: the ones this side follows without having the next move. After-sales follows every request, so that is whatever is with
 * colleagues or waits for the customer to answer; operations and a salesperson follow their own
 * while the customer has the next word. Nothing for somebody who does not work on that side.
 */
export async function requestsOfSide(ctx: Ctx, side: RequestSide): Promise<{ todo: RequestListRow[]; waiting: RequestListRow[] }> {
  const actor = requireUser(ctx);
  const own = can(actor, 'customers.view') ? await sideRequestsWhere(ctx.db, actor, side) : [];
  if (own.length === 0) return { todo: [], waiting: [] };
  const today = dayOf(ctx);
  const quiet: Prisma.ServiceRequestWhereInput = { state: 'WAITING', NOT: { visits: { some: toSeeTo(today) } } };
  const followed: Prisma.ServiceRequestWhereInput | null =
    side === 'SUPPORT' ? { OR: [{ state: { in: ['OPEN', 'WAITING'] }, NOT: { OR: own } }, quiet] } : side === 'MANAGERS' ? null : { AND: [{ OR: own }, quiet] };
  const [todo, waiting] = await Promise.all([
    ctx.db.serviceRequest.findMany({ where: { AND: [{ OR: own }, needsSomebody(today)] }, select: requestSelect, orderBy: [{ stateAt: 'asc' }, { id: 'asc' }], take: SIDE_REQUESTS }),
    followed ? ctx.db.serviceRequest.findMany({ where: followed, select: requestSelect, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], take: SIDE_REQUESTS }) : [],
  ]);
  return { todo: todo.map((r) => toListRow(r, today)), waiting: waiting.map((r) => toListRow(r, today)) };
}

/** How many requests wait for this person or their team, for the menu. */
export async function requestsToDo(ctx: Ctx): Promise<number> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'customers.view')) return 0;
  return ctx.db.serviceRequest.count({ where: await ownRequestsWhere(ctx.db, ctx.actor, dayOf(ctx)) });
}

/** The requests of one customer, or about one order, that whoever is asking may see, the latest first. */
export async function requestsOf(ctx: Ctx, of: { customerId: string } | { orderId: string }): Promise<RequestListRow[]> {
  const actor = requireUser(ctx);
  if (!can(actor, 'customers.view')) return [];
  const rows = await ctx.db.serviceRequest.findMany({ where: { AND: [of, requestsVisibleWhere(actor)] }, select: requestSelect, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], take: 100 });
  return rows.map((r) => toListRow(r, dayOf(ctx)));
}

export interface RequestDetail extends RequestListRow {
  /** With how they are reached: whoever has the request may have to call them. */
  customer: { id: string; name: string; phones: string[]; emails: { email: string; unconfirmed: boolean }[] } | null;
  /** With where it is, for somebody who is sent there. */
  order: { id: string; orderNo: string; address: string } | null;
  /** The piece of equipment it is about. */
  deviceId: string | null;
  assigneeId: string | null;
  contact: { name: string; email: string; phone: string };
  resolution: string;
  createdBy: string | null;
  closedBy: string | null;
  /** Whether whoever is asking works on it, and does not only read it. */
  handles: boolean;
}

export async function getRequest(ctx: Ctx, requestId: string): Promise<RequestDetail> {
  requireUser(ctx);
  const { request: r, handles } = await requireRequest(ctx.db, ctx, requestId);
  const primaryFirst = [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }];
  const [people, place, reached] = await Promise.all([
    ctx.db.user.findMany({ where: { id: { in: [r.createdById, r.closedById].filter((id): id is string => !!id) } }, select: { id: true, name: true } }),
    r.orderId ? ctx.db.property.findFirst({ where: { orders: { some: { id: r.orderId } } }, select: { addressLine1: true, addressLine2: true, suburb: true, state: true, postcode: true } }) : null,
    r.customerId ? ctx.db.customer.findUnique({ where: { id: r.customerId }, select: { phones: { orderBy: primaryFirst, select: { raw: true } }, emails: { orderBy: primaryFirst, select: { email: true, unconfirmed: true } } } }) : null,
  ]);
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? null;
  return {
    ...toListRow(r, dayOf(ctx)),
    customer: r.customer ? { id: r.customer.id, name: fullName(r.customer), phones: reached?.phones.map((p) => p.raw) ?? [], emails: reached?.emails ?? [] } : null,
    order: r.order ? { id: r.order.id, orderNo: r.order.orderNo, address: place ? formatAddress(place) : '' } : null,
    deviceId: r.deviceId,
    assigneeId: r.assigneeId,
    contact: { name: r.contactName, email: r.contactEmail, phone: r.contactPhone },
    resolution: r.resolution,
    createdBy: nameOf(r.createdById),
    closedBy: nameOf(r.closedById),
    handles,
  };
}

/** Everything said and done about a request, newest first. Whoever sees it reads all of it. */
export async function getRequestTimeline(ctx: Ctx, requestId: string): Promise<TimelineEntry[]> {
  await requireRequest(ctx.db, ctx, requestId);
  return ctx.db.activity.findMany({ where: { requestId }, include: { actor: { select: { name: true } } }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 500 });
}
