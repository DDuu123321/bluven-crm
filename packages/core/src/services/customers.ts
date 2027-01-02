// Editing the customer and the property behind an order.
import { Prisma, type Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx } from '../context';
import { AU_STATES, PROPERTY_TYPES, addressKey, can, formatAddress, fullName, isManager, isOrderStaff, normalizeEmail, normalizePhone, orderViewFor, propertyAddress, type SiteAddress } from '../domain';
import { FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit, diff } from './audit';
import { followTheState } from './order-numbers';
import { accessFacts, loadOrderState, lockOrder, lockOrderForEdit, lockOrderForStaff, type OrderState } from './orders';

export interface UpdateCustomerInput {
  orderId: string;
  firstName: string;
  lastName: string;
  notes: string;
  /** In order of preference: the first one is the primary contact. */
  phones: string[];
  emails: string[];
}

/** More than this is a data-entry accident, or an attempt to collect other people's numbers. */
/** How many phone numbers, and how many e-mail addresses, one customer can have. */
export const MAX_CONTACT_POINTS = 6;

/**
 * Which of these addresses are the company's own people's: a CRM user's, one of a connected
 * mailbox's, or the after-sales address. By address, whose it is. Mail from them is never filed on
 * a customer.
 */
export async function staffAddresses(db: Pick<Tx, 'user' | 'emailAccount'>, addresses: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!addresses.length) return out;
  const [users, mailboxes] = await Promise.all([
    db.user.findMany({ where: { OR: addresses.map((e) => ({ email: { equals: e, mode: 'insensitive' as const } })) }, select: { email: true, name: true } }),
    db.emailAccount.findMany({ where: { OR: [{ addresses: { hasSome: addresses } }, { supportAddress: { in: addresses } }] }, select: { addresses: true, supportAddress: true, user: { select: { name: true } } } }),
  ]);
  for (const e of addresses) {
    const whose = users.find((u) => u.email.toLowerCase() === e)?.name ?? mailboxes.find((m) => m.addresses.includes(e) || m.supportAddress === e)?.user.name;
    if (whose) out.set(e, whose);
  }
  return out;
}

export async function updateCustomer(ctx: Ctx, input: UpdateCustomerInput): Promise<void> {
  const errors = new FieldErrors();
  const firstName = input.firstName.trim();
  if (!firstName) errors.add('firstName', 'Enter the first name.');
  if (firstName.length > 100) errors.add('firstName', 'Use at most 100 characters.');
  const lastName = input.lastName.trim().slice(0, 100);

  const phones: { raw: string; normalized: string }[] = [];
  for (const [i, value] of input.phones.map((p) => p.trim()).filter(Boolean).entries()) {
    const n = normalizePhone(value);
    if (!n.valid) errors.add(`phones.${i}`, `“${value}” is not a valid phone number.`);
    else if (!phones.some((p) => p.normalized === n.normalized)) phones.push({ raw: value, normalized: n.normalized });
  }
  if (phones.length > MAX_CONTACT_POINTS) errors.add(`phones.${MAX_CONTACT_POINTS}`, `A customer can have at most ${MAX_CONTACT_POINTS} phone numbers.`);

  const emails: string[] = [];
  for (const [i, value] of input.emails.map((e) => e.trim()).filter(Boolean).entries()) {
    const n = normalizeEmail(value);
    if (!n) errors.add(`emails.${i}`, `“${value}” is not a valid email address.`);
    else if (!emails.includes(n)) emails.push(n);
  }
  if (emails.length > MAX_CONTACT_POINTS) errors.add(`emails.${MAX_CONTACT_POINTS}`, `A customer can have at most ${MAX_CONTACT_POINTS} email addresses.`);
  errors.throwIfAny();

  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForEdit(tx, ctx, input.orderId);
    const customer = await tx.customer.findUniqueOrThrow({
      where: { id: order.customerId },
      include: { phones: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }, emails: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } },
    });

    // An enquiry from the website's chat can come with an e-mail address alone, and the salesperson
    // still has to be able to correct the name. A number we have is not given up, though.
    if (phones.length === 0 && (customer.phones.length > 0 || emails.length === 0)) {
      errors.add('phones.0', customer.phones.length > 0 ? 'At least one phone number is needed.' : 'Enter a phone number or an e-mail address.');
      errors.throwIfAny();
    }

    // Mail from the company's own people is never filed on a customer: it would put colleagues'
    // correspondence on the record. An address of a CRM user or of a connected mailbox on a customer
    // would therefore look like a customer address whose mail never arrives. It is refused here,
    // where it can be explained, instead of being ignored later.
    const known = new Set(customer.emails.map((e) => e.email));
    const fresh = emails.map((e, i) => ({ e, i })).filter(({ e }) => !known.has(e));
    if (fresh.length) {
      const whose = await staffAddresses(tx, fresh.map(({ e }) => e));
      const staff = new FieldErrors();
      for (const { e, i } of fresh) {
        const who = whose.get(e);
        if (who) staff.add(`emails.${i}`, `This is ${who}’s address in the CRM. Mail from a colleague is never filed on a customer, so the customer’s mail would not arrive here. Enter an address of the customer’s own.`);
      }
      staff.throwIfAny();
    }

    // Enquiries are matched to customers by phone and email. A salesperson therefore cannot put
    // a number or address on their customer that is already on file for someone else: it would
    // be a way to draw that person's future enquiries to themselves. A manager, who sees both
    // customers, can decide that two records really share a contact.
    if (ctx.actor.kind === 'user' && !isManager(ctx.actor)) {
      const taken = new FieldErrors();
      const had = { phones: new Set(customer.phones.map((p) => p.normalized)), emails: new Set(customer.emails.map((e) => e.email)) };
      for (const [i, p] of phones.entries()) {
        if (had.phones.has(p.normalized)) continue;
        if (await tx.customerPhone.findFirst({ where: { normalized: p.normalized, customerId: { not: customer.id } }, select: { id: true } })) {
          taken.add(`phones.${i}`, 'This number is already on file for another customer. Ask a manager to add it if it really is shared.');
        }
      }
      for (const [i, e] of emails.entries()) {
        if (had.emails.has(e)) continue;
        if (await tx.customerEmail.findFirst({ where: { email: e, customerId: { not: customer.id } }, select: { id: true } })) {
          taken.add(`emails.${i}`, 'This address is already on file for another customer. Ask a manager to add it if it really is shared.');
        }
      }
      taken.throwIfAny();
    }
    const before = { firstName: customer.firstName, lastName: customer.lastName, notes: customer.notes, phones: customer.phones.map((p) => p.raw), emails: customer.emails.map((e) => e.email) };
    const after = { firstName, lastName, notes: input.notes.trim().slice(0, 5000), phones: phones.map((p) => p.raw), emails };
    const change = diff(before, after);
    if (!change) return;

    await tx.customer.update({ where: { id: customer.id }, data: { firstName, lastName, notes: after.notes } });
    await syncPhones(tx, customer.id, phones);
    await syncEmails(tx, customer.id, emails);
    await audit(tx, ctx, {
      action: 'customer.update',
      entityType: 'Customer',
      entityId: customer.id,
      orderId: order.id,
      customerId: customer.id,
      summary: `${order.orderNo}: updated customer details`,
      ...change,
    });
  });
}

/**
 * Puts a telephone number or an e-mail address on a customer's record for somebody who deals with
 * the customer without editing the order: after-sales, long after the sale. The rules are those of
 * updateCustomer. Returns what stands in the way, by field; that part is left out.
 */
export async function addContactPoints(tx: Tx, ctx: Ctx, input: { customerId: string; phone?: string; email?: string }): Promise<{ phone?: string; email?: string }> {
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Customer" WHERE "id" = ${input.customerId} FOR UPDATE`);
  const customer = await tx.customer.findUnique({ where: { id: input.customerId }, include: { phones: true, emails: true } });
  if (!customer) throw new NotFoundError('Customer not found.');
  const alone = ctx.actor.kind === 'user' && !isManager(ctx.actor);
  const problems: { phone?: string; email?: string } = {};
  const added: string[] = [];

  const rawPhone = (input.phone ?? '').trim();
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (phone && !phone.valid) problems.phone = `“${rawPhone}” is not a valid phone number.`;
  else if (phone && !customer.phones.some((p) => p.normalized === phone.normalized)) {
    if (customer.phones.length >= MAX_CONTACT_POINTS) problems.phone = `A customer can have at most ${MAX_CONTACT_POINTS} phone numbers.`;
    else if (alone && (await tx.customerPhone.count({ where: { normalized: phone.normalized } }))) problems.phone = 'This number is already on file for another customer. Ask a manager to add it if it really is shared.';
    else {
      await tx.customerPhone.create({ data: { id: newId('cph'), customerId: customer.id, raw: rawPhone, normalized: phone.normalized, isPrimary: customer.phones.length === 0, createdAt: nowOf(ctx) } });
      added.push(rawPhone);
    }
  }

  const rawEmail = (input.email ?? '').trim();
  const email = rawEmail ? normalizeEmail(rawEmail) : null;
  const onRecord = customer.emails.find((e) => e.email === email);
  if (rawEmail && !email) problems.email = `“${rawEmail}” is not a valid email address.`;
  else if (onRecord?.unconfirmed) {
    // It came with an enquiry from the website. Now somebody who speaks to the customer says it is theirs.
    await tx.customerEmail.update({ where: { id: onRecord.id }, data: { unconfirmed: false } });
    added.push(onRecord.email);
  } else if (email && !onRecord) {
    const whose = (await staffAddresses(tx, [email])).get(email);
    if (whose) problems.email = `This is ${whose}’s address in the CRM. Mail from a colleague is never filed on a customer, so the customer’s mail would not arrive here. Enter an address of the customer’s own.`;
    else if (customer.emails.length >= MAX_CONTACT_POINTS) problems.email = `A customer can have at most ${MAX_CONTACT_POINTS} email addresses.`;
    else if (alone && (await tx.customerEmail.count({ where: { email } }))) problems.email = 'This address is already on file for another customer. Ask a manager to add it if it really is shared.';
    else {
      await tx.customerEmail.create({ data: { id: newId('cem'), customerId: customer.id, email, isPrimary: customer.emails.length === 0, createdAt: nowOf(ctx) } });
      added.push(email);
    }
  }
  if (added.length === 0) return problems;
  if (email && !problems.email) await tx.emailMessage.updateMany({ where: { customerId: customer.id, unknownSender: email }, data: { unknownSender: null } });
  await audit(tx, ctx, {
    action: 'customer.update',
    entityType: 'Customer',
    entityId: customer.id,
    customerId: customer.id,
    summary: `Added to ${fullName(customer)}’s contact details: ${added.join(', ')}`,
    before: { phones: customer.phones.map((p) => p.raw), emails: customer.emails.map((e) => e.email) },
    after: { added },
  });
  return problems;
}

/** The same from the customer's page. */
export async function addCustomerContact(ctx: Ctx, input: { customerId: string; phone?: string; email?: string }): Promise<void> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'support.work')) throw new ForbiddenError();
  if (!input.phone?.trim() && !input.email?.trim()) throw new ValidationError('Enter a phone number or an e-mail address.', { phone: 'Enter a phone number or an e-mail address.' });
  await inTx(ctx.db, async (tx) => {
    const problems = await addContactPoints(tx, ctx, input);
    if (Object.keys(problems).length) throw new ValidationError('Please correct the highlighted fields.', problems as Record<string, string>);
  });
}

/**
 * Someone working on the order says that an address which came with an enquiry really is the
 * customer's. From then on mail from it is shown without a warning and can be written to. That
 * is the salesperson or a manager, and operations once the order has been pushed to them: the
 * e-mails that go to the customer by themselves need a confirmed address too.
 */
export async function confirmCustomerEmail(ctx: Ctx, input: { orderId: string; emailId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await loadOrderState(tx, input.orderId);
    if (!order) throw new NotFoundError('Order not found.');
    if (ctx.actor.kind === 'user') {
      const view = orderViewFor(ctx.actor, accessFacts(order));
      if (!view) throw new NotFoundError('Order not found.');
      if (!isOrderStaff(ctx.actor, order) && view !== 'OPS') throw new ForbiddenError('Only the people working on this order can do this.');
    }
    const row = await tx.customerEmail.findFirst({ where: { id: input.emailId, customerId: order.customerId } });
    if (!row) throw new NotFoundError('Address not found.');
    if (!row.unconfirmed) return;
    await tx.customerEmail.update({ where: { id: row.id }, data: { unconfirmed: false } });
    await audit(tx, ctx, {
      action: 'customer.update',
      entityType: 'Customer',
      entityId: order.customerId,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: confirmed that ${row.email} is the customer’s address`,
      before: { email: row.email, unconfirmed: true },
      after: { email: row.email, unconfirmed: false },
    });
  });
}

async function syncPhones(tx: Tx, customerId: string, phones: { raw: string; normalized: string }[]): Promise<void> {
  const existing = await tx.customerPhone.findMany({ where: { customerId } });
  const keep = new Set(phones.map((p) => p.normalized));
  await tx.customerPhone.deleteMany({ where: { customerId, normalized: { notIn: [...keep] } } });
  for (const [i, p] of phones.entries()) {
    const row = existing.find((e) => e.normalized === p.normalized);
    if (row) await tx.customerPhone.update({ where: { id: row.id }, data: { raw: p.raw, isPrimary: i === 0 } });
    else await tx.customerPhone.create({ data: { id: newId('cph'), customerId, raw: p.raw, normalized: p.normalized, isPrimary: i === 0 } });
  }
}

async function syncEmails(tx: Tx, customerId: string, emails: string[]): Promise<void> {
  const existing = await tx.customerEmail.findMany({ where: { customerId } });
  await tx.customerEmail.deleteMany({ where: { customerId, email: { notIn: emails } } });
  for (const [i, email] of emails.entries()) {
    const row = existing.find((e) => e.email === email);
    if (row) await tx.customerEmail.update({ where: { id: row.id }, data: { isPrimary: i === 0 } });
    else await tx.customerEmail.create({ data: { id: newId('cem'), customerId, email, isPrimary: i === 0 } });
  }
}

export interface PropertyFields {
  addressLine1: string;
  addressLine2: string;
  suburb: string;
  state: string;
  postcode: string;
  propertyType: string;
  nmi: string;
  retailer: string;
  phase: string;
  roofType: string;
  storeys: string;
  notes: string;
}

export const PHASES = ['Single phase', 'Two phase', 'Three phase'] as const;

function cleanProperty(input: PropertyFields, errors: FieldErrors): PropertyFields {
  const f: PropertyFields = {
    addressLine1: input.addressLine1.trim().slice(0, 200),
    addressLine2: input.addressLine2.trim().slice(0, 200),
    suburb: input.suburb.trim().slice(0, 100),
    state: input.state.trim().toUpperCase(),
    postcode: input.postcode.trim(),
    propertyType: input.propertyType.trim(),
    nmi: input.nmi.replace(/\s+/g, '').toUpperCase().slice(0, 20),
    retailer: input.retailer.trim().slice(0, 100),
    phase: input.phase.trim(),
    roofType: input.roofType.trim().slice(0, 100),
    storeys: input.storeys.trim().slice(0, 50),
    notes: input.notes.trim().slice(0, 5000),
  };
  if (f.state && !(AU_STATES as readonly string[]).includes(f.state)) errors.add('state', 'Choose a state.');
  if (f.postcode && !/^\d{4}$/.test(f.postcode)) errors.add('postcode', 'Enter a 4-digit postcode.');
  if (f.propertyType && !(PROPERTY_TYPES as readonly string[]).includes(f.propertyType)) errors.add('propertyType', 'Choose a property type.');
  if (f.phase && !(PHASES as readonly string[]).includes(f.phase)) errors.add('phase', 'Choose the supply phase.');
  if (f.nmi && !/^[A-Z0-9]{10,11}$/.test(f.nmi)) errors.add('nmi', 'An NMI has 10 or 11 letters and digits.');
  return f;
}

/**
 * Row-locks a property for the rest of the transaction. One property is shared by every order
 * at its address, so the lock on one of those orders does not keep two writers apart.
 */
async function lockProperty(tx: Tx, propertyId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Property" WHERE "id" = ${propertyId} FOR UPDATE`);
}

export const PROPERTY_FIELD_NAMES = ['addressLine1', 'addressLine2', 'suburb', 'state', 'postcode', 'propertyType', 'nmi', 'retailer', 'phase', 'roofType', 'storeys', 'notes'] as const satisfies readonly (keyof PropertyFields)[];

/**
 * Edits the property the order is for. The property is shared by every order at that address.
 *
 * `original` is what the form showed when the page was rendered. A field the person left as it
 * was is not written: something else may have filled it in meanwhile (the meter number and the
 * retailer from a bill, a value taken over from the summary, a colleague on another order of the
 * same address), and saving a different field must not put the old value back. Without
 * `original` every field counts as meant.
 */
export async function updateProperty(ctx: Ctx, input: { orderId: string; original?: Partial<PropertyFields> } & PropertyFields): Promise<void> {
  const errors = new FieldErrors();
  const f = cleanProperty(input, errors);
  errors.throwIfAny();
  // The same cleaning on both sides, so that a field is "unchanged" exactly when the form came back as it went out.
  const shown = input.original ? cleanProperty({ ...input, ...input.original }, new FieldErrors()) : null;
  const leftAlone = (field: keyof PropertyFields): boolean => !!shown && input.original![field] !== undefined && shown[field] === f[field];
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForEdit(tx, ctx, input.orderId);
    await lockProperty(tx, order.propertyId);
    const property = await tx.property.findUniqueOrThrow({ where: { id: order.propertyId } });
    const next = Object.fromEntries(PROPERTY_FIELD_NAMES.map((field) => [field, leftAlone(field) ? property[field] : f[field]])) as unknown as PropertyFields;
    const change = diff(property as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
    if (!change) return;
    // A value somebody has now typed is theirs: it no longer counts as read from a bill.
    const sources = readFieldSources(property.fieldSources);
    for (const field of Object.keys(change.after)) delete sources[field];
    await tx.property.update({
      where: { id: property.id },
      // Only the columns that change are written.
      data: { ...(change.after as Partial<PropertyFields>), addressKey: addressKey({ line1: next.addressLine1, suburb: next.suburb, postcode: next.postcode }), fieldSources: sources as unknown as Prisma.InputJsonValue },
    });
    await audit(tx, ctx, {
      action: 'property.update',
      entityType: 'Property',
      entityId: property.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: updated property details`,
      ...change,
    });
    await followTheState(tx, ctx, property.id);
  });
}

// ---------------------------------------------------------------------------
// Values nobody typed: read from a bill, or taken over from a suggestion
// ---------------------------------------------------------------------------

/** Property fields that can be filled from what the assistant read. */
export const SOURCED_PROPERTY_FIELDS = ['nmi', 'retailer', 'phase', 'propertyType', 'roofType', 'storeys'] as const;
export type SourcedPropertyField = (typeof SOURCED_PROPERTY_FIELDS)[number];

export interface PropertyFieldSource {
  /** "bill": read from an electricity bill. "pylon": as the design in Pylon has it. "summary": suggested from the correspondence and accepted by a person. */
  source: 'bill' | 'pylon' | 'summary';
  documentId?: string;
  at: string;
}

/** The recorded origin of each property value that was not typed by hand. */
export function readFieldSources(value: unknown): Record<string, PropertyFieldSource> {
  const out: Record<string, PropertyFieldSource> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [field, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if ((r.source === 'bill' || r.source === 'pylon' || r.source === 'summary') && typeof r.at === 'string') {
      out[field] = { source: r.source, at: r.at, ...(typeof r.documentId === 'string' ? { documentId: r.documentId } : {}) };
    }
  }
  return out;
}

/** The value as the property stores it, or null when it is not acceptable for that field. */
export function cleanSourcedValue(field: SourcedPropertyField, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  switch (field) {
    case 'nmi': {
      const nmi = value.replace(/[\s-]+/g, '').toUpperCase();
      return /^[A-Z0-9]{10,11}$/.test(nmi) ? nmi : null;
    }
    case 'phase':
      return (PHASES as readonly string[]).find((p) => p.toLowerCase() === value.toLowerCase()) ?? null;
    case 'propertyType':
      return (PROPERTY_TYPES as readonly string[]).find((p) => p.toLowerCase() === value.toLowerCase()) ?? null;
    case 'retailer':
    case 'roofType':
      return value.slice(0, 100);
    case 'storeys':
      return value.slice(0, 50);
  }
}

const SOURCE_PHRASE: Record<PropertyFieldSource['source'], string> = {
  bill: 'filled in from the electricity bill',
  pylon: 'filled in from Pylon',
  summary: 'taken over from the assistant’s suggestion',
};

/**
 * Writes values nobody typed into the property and records where each came from. With
 * `onlyEmpty`, a field that already holds something is left alone. Runs inside a transaction
 * that holds the order lock; the caller decides whether the order may be changed at all.
 * Returns the fields that changed.
 */
export async function setSourcedPropertyFields(
  tx: Tx,
  ctx: Ctx,
  order: Pick<OrderState, 'id' | 'orderNo' | 'customerId' | 'propertyId'>,
  values: Partial<Record<SourcedPropertyField, string>>,
  origin: { source: PropertyFieldSource['source']; documentId?: string },
  opts: { onlyEmpty: boolean },
): Promise<SourcedPropertyField[]> {
  await lockProperty(tx, order.propertyId);
  const property = await tx.property.findUniqueOrThrow({ where: { id: order.propertyId } });
  const sources = readFieldSources(property.fieldSources);
  const data: Partial<Record<SourcedPropertyField, string>> = {};
  for (const field of SOURCED_PROPERTY_FIELDS) {
    const raw = values[field];
    if (raw === undefined) continue;
    const value = cleanSourcedValue(field, raw);
    if (value === null || value === property[field]) continue;
    if (opts.onlyEmpty && property[field]) continue;
    data[field] = value;
    sources[field] = { source: origin.source, at: nowOf(ctx).toISOString(), ...(origin.documentId ? { documentId: origin.documentId } : {}) };
  }
  const fields = Object.keys(data) as SourcedPropertyField[];
  if (fields.length === 0) return [];
  await tx.property.update({ where: { id: property.id }, data: { ...data, fieldSources: sources as unknown as Prisma.InputJsonValue } });
  await audit(tx, ctx, {
    action: 'property.update',
    entityType: 'Property',
    entityId: property.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: property details ${SOURCE_PHRASE[origin.source]} (${fields.join(', ')})`,
    before: Object.fromEntries(fields.map((f) => [f, property[f]])),
    after: data,
    meta: { source: origin.source === 'pylon' ? 'pylon' : 'assistant', via: origin.source, documentId: origin.documentId ?? null },
  });
  return fields;
}

/**
 * Writes an address that was read somewhere, and that a person has looked at and confirmed, on
 * the property. It is theirs from then on, as if they had typed it. Runs inside a transaction
 * that holds the order lock; the caller decides whether the order may be changed.
 */
export async function setConfirmedAddress(tx: Tx, ctx: Ctx, order: Pick<OrderState, 'id' | 'orderNo' | 'customerId' | 'propertyId'>, address: SiteAddress, from: readonly ('pylon' | 'bill')[]): Promise<void> {
  await lockProperty(tx, order.propertyId);
  const property = await tx.property.findUniqueOrThrow({ where: { id: order.propertyId } });
  const change = diff(property as unknown as Record<string, unknown>, propertyAddress(address));
  if (!change) return;
  await tx.property.update({ where: { id: property.id }, data: { ...(change.after as Partial<PropertyFields>), addressKey: addressKey({ line1: address.line1, suburb: address.suburb, postcode: address.postcode }) } });
  const where = from.map((s) => (s === 'pylon' ? 'Pylon' : 'the electricity bill')).join(' and ');
  await audit(tx, ctx, {
    action: 'property.update',
    entityType: 'Property',
    entityId: property.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: address confirmed as it is in ${where}`,
    ...change,
    meta: { source: from.join('+') },
  });
  await followTheState(tx, ctx, property.id);
}

/**
 * Points the order at a different, newly entered property of the same customer. For the case
 * where an enquiry was attached to the customer's existing address but is really for another one.
 */
export async function moveOrderToNewProperty(ctx: Ctx, input: { orderId: string } & Pick<PropertyFields, 'addressLine1' | 'addressLine2' | 'suburb' | 'state' | 'postcode' | 'propertyType'>): Promise<void> {
  const errors = new FieldErrors();
  const f = cleanProperty({ ...input, nmi: '', retailer: '', phase: '', roofType: '', storeys: '', notes: '' }, errors);
  if (!f.addressLine1) errors.add('addressLine1', 'Enter the street address.');
  errors.throwIfAny();
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForEdit(tx, ctx, input.orderId);
    const old = await tx.property.findUniqueOrThrow({ where: { id: order.propertyId } });
    const propertyId = newId('prp');
    await tx.property.create({
      data: {
        id: propertyId,
        customerId: order.customerId,
        addressLine1: f.addressLine1,
        addressLine2: f.addressLine2,
        suburb: f.suburb,
        state: f.state,
        postcode: f.postcode,
        propertyType: f.propertyType,
        addressKey: addressKey({ line1: f.addressLine1, suburb: f.suburb, postcode: f.postcode }),
        createdAt: nowOf(ctx),
      },
    });
    await tx.order.update({ where: { id: order.id }, data: { propertyId } });
    // Site photos uploaded under this order show the address this order is really for, so they
    // move with it. Photos taken over from an earlier order show the old address: they are set
    // aside instead, or the checklist would count pictures of the wrong house.
    const now = nowOf(ctx);
    const reused = await tx.document.updateMany({
      where: { orderId: order.id, propertyId: old.id, deletedAt: null, copiedFromId: { not: null } },
      data: { deletedAt: now, deletedById: ctx.actor.kind === 'user' ? ctx.actor.id : null },
    });
    await tx.document.updateMany({ where: { orderId: order.id, propertyId: old.id, copiedFromId: null }, data: { propertyId } });
    const summary = `Order moved to a different property: ${formatAddress(f)}`;
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'SYSTEM',
      summary,
      body: reused.count > 0 ? `${reused.count} site photo${reused.count === 1 ? '' : 's'} reused from an earlier order at the old address ${reused.count === 1 ? 'was' : 'were'} removed from this order.` : '',
      payload: { from: old.id, to: propertyId, reusedPhotosRemoved: reused.count },
    });
    await audit(tx, ctx, {
      action: 'order.move_property',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`,
      before: { propertyId: old.id, address: formatAddress(old) },
      after: { propertyId, address: formatAddress(f) },
    });
    await followTheState(tx, ctx, propertyId);
  });
}
