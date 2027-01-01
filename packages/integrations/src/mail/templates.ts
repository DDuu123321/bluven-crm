// Ready-made texts for e-mails written in the CRM. The managers keep the ones everybody finds, and
// whoever writes to customers keeps their own beside them. Picking one puts it into the letter
// with the customer's name and address already in place.
import type { DbOrTx, EmailTemplate } from '@bluven/db';
import {
  ConflictError,
  FieldErrors,
  ForbiddenError,
  NotFoundError,
  TEMPLATE_FIELDS,
  ValidationError,
  actorId,
  audit,
  can,
  fillTemplate,
  formatAddress,
  fullName,
  inTx,
  newId,
  nowOf,
  requireOrderView,
  requireRequest,
  requireUser,
  toTemplateText,
  unknownTemplateFields,
  withoutOwnSignOff,
  type Ctx,
  type TemplateField,
  type UserActor,
} from '@bluven/core';
import { MAX_MESSAGE_HTML_CHARS, messageFromEditor } from './html';
import { mailRoleFor } from './messages';
import { signatureOf } from './signature';

/** Of everybody's, and of each person's own. */
const MAX_TEMPLATES = 100;

/** Whose templates: everybody's, which the managers keep, or the ones of the person asking. */
export type TemplateShelf = 'SHARED' | 'OWN';

export interface EmailTemplateInput {
  name: string;
  subject: string;
  body: string;
  isActive: boolean;
  sortOrder: number;
}

/** Whoever asks may keep the templates of this shelf. Gives the owner they are kept under. */
function shelfOwner(ctx: Ctx, shelf: TemplateShelf): string | null {
  const actor = requireUser(ctx);
  if (!can(actor, shelf === 'OWN' ? 'mail.connect' : 'config.manage')) throw new ForbiddenError();
  return shelf === 'OWN' ? actor.id : null;
}

function clean(input: EmailTemplateInput): EmailTemplateInput {
  const errors = new FieldErrors();
  const name = input.name.trim();
  const subject = input.subject.trim();
  const body = input.body.replace(/\r\n/g, '\n').trim();
  if (!name) errors.add('name', 'Give the text a name.');
  if (name.length > 80) errors.add('name', 'Use at most 80 characters.');
  if (subject.length > 300) errors.add('subject', 'Use at most 300 characters.');
  if (!body) errors.add('body', 'Write the text.');
  if (body.length > 20_000) errors.add('body', 'Use at most 20,000 characters.');
  // A misspelt field would go out to a customer as it stands.
  const unknown = unknownTemplateFields(`${subject}\n${body}`);
  if (unknown.length > 0) errors.add(unknownTemplateFields(subject).length > 0 ? 'subject' : 'body', `“{{${unknown[0]}}}” is not a field. The fields are: ${Object.keys(TEMPLATE_FIELDS).map((f) => `{{${f}}}`).join(', ')}.`);
  if (!Number.isInteger(input.sortOrder) || input.sortOrder < 0 || input.sortOrder > 9_999) errors.add('sortOrder', 'Enter a whole number between 0 and 9999.');
  errors.throwIfAny();
  return { name, subject, body, isActive: input.isActive, sortOrder: input.sortOrder };
}

/** Every ready-made text of a shelf, for the page where they are kept. */
export async function listEmailTemplates(ctx: Ctx, shelf: TemplateShelf = 'SHARED'): Promise<EmailTemplate[]> {
  const ownerId = shelfOwner(ctx, shelf);
  return ctx.db.emailTemplate.findMany({ where: { ownerId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
}

/** Two of one's own under the same name could not be told apart in the list, however it is written. */
async function requireFreeName(db: DbOrTx, ownerId: string, name: string, except?: string): Promise<void> {
  const own = await db.emailTemplate.findMany({ where: { ownerId, ...(except ? { id: { not: except } } : {}) }, select: { name: true } });
  if (!own.some((t) => t.name.toLowerCase() === name.toLowerCase())) return;
  throw new ValidationError('You have a template with this name.', { name: 'You have a template with this name. Choose another name, or change that one.' });
}

export async function createEmailTemplate(ctx: Ctx, input: EmailTemplateInput, shelf: TemplateShelf = 'SHARED'): Promise<{ id: string }> {
  const ownerId = shelfOwner(ctx, shelf);
  const data = clean(input);
  return inTx(ctx.db, async (tx) => {
    if ((await tx.emailTemplate.count({ where: { ownerId } })) >= MAX_TEMPLATES) throw new ForbiddenError(`There are already ${MAX_TEMPLATES} texts. Remove one that is no longer used first.`);
    if (ownerId) await requireFreeName(tx, ownerId, data.name);
    const id = newId('etp');
    await tx.emailTemplate.create({ data: { id, ...data, ownerId, createdById: actorId(ctx), createdAt: nowOf(ctx) } });
    await audit(tx, ctx, { action: 'mail.template_create', entityType: 'EmailTemplate', entityId: id, summary: ownerId ? `Added an e-mail text of their own: “${data.name}”` : `Added the e-mail text “${data.name}”`, after: data });
    return { id };
  });
}

export async function updateEmailTemplate(ctx: Ctx, input: { id: string } & EmailTemplateInput, shelf: TemplateShelf = 'SHARED'): Promise<void> {
  const ownerId = shelfOwner(ctx, shelf);
  const data = clean(input);
  await inTx(ctx.db, async (tx) => {
    const before = await tx.emailTemplate.findFirst({ where: { id: input.id, ownerId } });
    if (!before) throw new NotFoundError('Text not found.');
    if (ownerId) await requireFreeName(tx, ownerId, data.name, before.id);
    await tx.emailTemplate.update({ where: { id: input.id }, data });
    await audit(tx, ctx, {
      action: 'mail.template_update',
      entityType: 'EmailTemplate',
      entityId: input.id,
      summary: ownerId ? `Changed an e-mail text of their own: “${data.name}”` : `Changed the e-mail text “${data.name}”`,
      before: { name: before.name, subject: before.subject, body: before.body, isActive: before.isActive, sortOrder: before.sortOrder },
      after: data,
    });
  });
}

export async function deleteEmailTemplate(ctx: Ctx, input: { id: string }, shelf: TemplateShelf = 'SHARED'): Promise<void> {
  const ownerId = shelfOwner(ctx, shelf);
  await inTx(ctx.db, async (tx) => {
    const before = await tx.emailTemplate.findFirst({ where: { id: input.id, ownerId } });
    if (!before) return;
    await tx.emailTemplate.delete({ where: { id: input.id } });
    await audit(tx, ctx, {
      action: 'mail.template_delete',
      entityType: 'EmailTemplate',
      entityId: input.id,
      summary: ownerId ? `Removed an e-mail text of their own: “${before.name}”` : `Removed the e-mail text “${before.name}”`,
      before: { name: before.name, subject: before.subject, body: before.body },
    });
  });
}

// ---------------------------------------------------------------------------
// In a letter
// ---------------------------------------------------------------------------

export interface FilledTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  /** One of the writer's own. */
  own: boolean;
}

/** What a letter is about: an order, or a request of after-sales. */
export type LetterAbout = { orderId: string } | { requestId: string };

interface LetterFacts {
  values: Partial<Record<TemplateField, string>>;
  /** The street by itself, as it is often written in a letter. */
  street: string | null;
}

const whoWrites = (actor: UserActor) => ({ my_name: actor.name, my_first_name: actor.name.split(/\s+/)[0] ?? actor.name });

/** What the fields stand for in a letter about this, or null for somebody who does not write it. */
async function factsOf(ctx: Ctx, about: LetterAbout): Promise<LetterFacts | null> {
  const actor = requireUser(ctx);
  const orderFacts = { select: { orderNo: true, customer: { select: { firstName: true, lastName: true } }, property: true } } as const;
  if ('orderId' in about) {
    const { order } = await requireOrderView(ctx.db, ctx, about.orderId);
    try {
      mailRoleFor(actor, order);
    } catch (e) {
      if (e instanceof ForbiddenError || e instanceof ConflictError) return null;
      throw e;
    }
    const facts = await ctx.db.order.findUniqueOrThrow({ where: { id: order.id }, ...orderFacts });
    return { values: { first_name: facts.customer.firstName, full_name: fullName(facts.customer), address: formatAddress(facts.property), order_no: facts.orderNo, ...whoWrites(actor) }, street: facts.property.addressLine1 };
  }
  const { request, handles } = await requireRequest(ctx.db, ctx, about.requestId);
  if (!handles) return null;
  const order = request.orderId ? await ctx.db.order.findUnique({ where: { id: request.orderId }, ...orderFacts }) : null;
  // Somebody nobody has recognised yet still has the name they gave.
  const given = request.contactName.trim();
  return {
    values: {
      first_name: request.customer?.firstName || given.split(/\s+/)[0] || '',
      full_name: request.customer ? fullName(request.customer) : given,
      address: order ? formatAddress(order.property) : '',
      order_no: order?.orderNo ?? '',
      ...whoWrites(actor),
    },
    street: order?.property.addressLine1 ?? null,
  };
}

const inUse = (db: DbOrTx, actor: UserActor): Promise<EmailTemplate[]> =>
  db.emailTemplate.findMany({ where: { isActive: true, OR: [{ ownerId: null }, { ownerId: actor.id }] }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });

/**
 * The texts somebody can start a letter from, filled in for the customer and with their own name:
 * their own first, then everybody's. For the people who can write the letter.
 */
export async function templatesFor(ctx: Ctx, about: LetterAbout): Promise<FilledTemplate[]> {
  const actor = requireUser(ctx);
  const facts = await factsOf(ctx, about);
  if (!facts) return [];
  const [templates, signature] = await Promise.all([inUse(ctx.db, actor), signatureOf(ctx.db, actor.id)]);
  // Somebody whose signature follows does not sign with their name a second time.
  const body = (text: string) => (signature ? withoutOwnSignOff(text, actor.name) : text);
  const filled = templates.map((t) => ({ id: t.id, name: t.name, subject: fillTemplate(t.subject, facts.values), body: body(fillTemplate(t.body, facts.values)), own: t.ownerId !== null }));
  return [...filled.filter((t) => t.own), ...filled.filter((t) => !t.own)];
}

/** For a letter on an order. */
export const templatesForOrder = (ctx: Ctx, orderId: string): Promise<FilledTemplate[]> => templatesFor(ctx, { orderId });

export interface TemplateDraft {
  subject: string;
  body: string;
  /** The customer's first name, where it still stands in the text. */
  left: string | null;
}

/** A letter without the signature at its end. Where the editor has put blank lines between the lines of it does not matter. */
function withoutSignature(text: string, signature: string): string {
  const lines = text.split('\n');
  let end = lines.length;
  for (const line of signature.split('\n').map((l) => l.trim()).filter(Boolean).reverse()) {
    while (end > 0 && !lines[end - 1]!.trim()) end--;
    if (end === 0 || lines[end - 1]!.trim() !== line) return text;
    end--;
  }
  return lines.slice(0, end).join('\n').trimEnd();
}

/**
 * A letter somebody has written, made into a text they can use again: what it says about this
 * customer becomes a field, and the signature, which is put under every letter, is left out.
 * Nothing is saved: whoever asked reads it first.
 */
export async function templateFromLetter(ctx: Ctx, about: LetterAbout, letter: { subject: string; bodyHtml: string }): Promise<TemplateDraft> {
  const actor = requireUser(ctx);
  const facts = await factsOf(ctx, about);
  if (!facts) throw new ForbiddenError();
  if (letter.bodyHtml.length > MAX_MESSAGE_HTML_CHARS) throw new ValidationError('The letter is too long for a template.');
  const text = withoutSignature(messageFromEditor(letter.bodyHtml).text, messageFromEditor(await signatureOf(ctx.db, actor.id)).text);
  if (!text) throw new ValidationError('Write the letter first. Then it can be kept as a template.');
  const street = facts.street && facts.street.length >= 6 && /\d/.test(facts.street) ? [facts.street] : [];
  const body = toTemplateText(text, facts.values, { address: street });
  // The subject of an answer names the conversation it was in, not what the next one is about.
  const subject = toTemplateText(letter.subject.trim().replace(/^(?:re\s*[:：]\s*)+/i, ''), facts.values, { address: street });
  return { subject: subject.text, body: body.text, left: body.left ?? subject.left };
}
