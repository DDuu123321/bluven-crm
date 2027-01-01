// Quote versions. Designs always come from Pylon, but a quote only counts as "sent" once it has
// actually gone to the customer.
import { Prisma, type Document, type Quote, type QuoteSentVia, type Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx } from '../context';
import { designPartsOf, designWork, formatCents, formatKw, formatKwh, isManager, type DesignPart } from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit, diff } from './audit';
import { attachStaged, cleanupStaged, finishImage, type StagedFile } from './documents';
import { lockOrderForWork, lockOrderForStaff, markDesignStarted, requireWorkableOrder, syncOrderStage, touchStaffActivity, type OrderState } from './orders';
import { DOC_TYPE } from './reference';

export interface QuoteFields {
  title: string;
  /** Rated DC output in watts. */
  dcWatts: number | null;
  /** Battery storage in watt-hours. */
  storageWh: number | null;
  totalCents: number | null;
  depositCents: number | null;
  notes: string;
}

function describe(q: Pick<Quote, 'version' | 'dcWatts' | 'storageWh' | 'totalCents'>): string {
  const parts = [formatKw(q.dcWatts), q.storageWh ? `${formatKwh(q.storageWh)} battery` : '', formatCents(q.totalCents)].filter(Boolean);
  return `Quote v${q.version}${parts.length ? `: ${parts.join(', ')}` : ''}`;
}

function validate(f: QuoteFields): void {
  const errors = new FieldErrors();
  if (f.title.length > 200) errors.add('title', 'Use at most 200 characters.');
  if (f.totalCents === null) errors.add('total', 'Enter the total price.');
  else if (f.totalCents <= 0) errors.add('total', 'The total price must be greater than zero.');
  if (f.depositCents !== null && f.totalCents !== null && f.depositCents > f.totalCents) {
    errors.add('deposit', 'The deposit cannot be more than the total price.');
  }
  if (f.dcWatts !== null && f.dcWatts <= 0) errors.add('systemKw', 'Enter a system size greater than zero, or leave it empty.');
  if (f.storageWh !== null && f.storageWh < 0) errors.add('batteryKwh', 'Enter zero or more.');
  if (f.dcWatts === null && f.storageWh === null) errors.add('systemKw', 'Enter the system size, the battery size, or both.');
  errors.throwIfAny();
}

async function nextVersion(tx: Tx, orderId: string): Promise<number> {
  const last = await tx.quote.findFirst({ where: { orderId }, orderBy: { version: 'desc' }, select: { version: true } });
  return (last?.version ?? 0) + 1;
}

/** Records a new quote version by hand, optionally with the file that goes to the customer. */
export async function createQuote(ctx: Ctx, input: { orderId: string; file?: StagedFile | null } & QuoteFields): Promise<{ id: string; version: number }> {
  try {
    validate(input);
    const result = await inTx(ctx.db, async (tx) => {
      const order = await lockOrderForWork(tx, ctx, input.orderId);
      const version = await nextVersion(tx, order.id);
      const quoteType = await tx.documentType.findUniqueOrThrow({ where: { key: DOC_TYPE.quote } });
      const doc = input.file ? await attachStaged(tx, ctx, order, input.file, { type: quoteType, note: `Quote v${version}` }) : null;
      const id = newId('quo');
      const quote = await tx.quote.create({
        data: {
          id,
          orderId: order.id,
          version,
          title: input.title.trim(),
          dcWatts: input.dcWatts,
          storageWh: input.storageWh,
          totalCents: input.totalCents,
          depositCents: input.depositCents,
          documentId: doc?.id ?? null,
          notes: input.notes.trim().slice(0, 2000),
          createdById: ctx.actor.kind === 'user' ? ctx.actor.id : null,
          createdAt: nowOf(ctx),
        },
      });
      await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'QUOTE', summary: `${describe(quote)} recorded`, payload: { quoteId: id } });
      await touchStaffActivity(tx, ctx, order);
      // A quote version means that the design has started, whether or not anyone said so.
      await markDesignStarted(tx, ctx, order.id);
      await syncOrderStage(tx, ctx, order.id);
      await audit(tx, ctx, {
        action: 'quote.create',
        entityType: 'Quote',
        entityId: id,
        orderId: order.id,
        customerId: order.customerId,
        summary: `${order.orderNo}: ${describe(quote)} recorded`,
        after: { version, title: quote.title, dcWatts: quote.dcWatts, storageWh: quote.storageWh, totalCents: quote.totalCents, depositCents: quote.depositCents, documentId: quote.documentId },
      });
      return { id, version, doc };
    });
    if (result.doc) await finishImage(ctx, result.doc);
    return { id: result.id, version: result.version };
  } catch (e) {
    if (input.file) await cleanupStaged(input.file);
    throw e;
  }
}

async function loadQuote(ctx: Ctx, quoteId: string): Promise<Quote> {
  const quote = await ctx.db.quote.findUnique({ where: { id: quoteId } });
  if (!quote) throw new NotFoundError('Quote not found.');
  return quote;
}

/** Gate for the "mark as sent" endpoint, which may carry a file: see requireWorkableOrder. */
export async function requireEditableQuote(ctx: Ctx, quoteId: string): Promise<void> {
  const quote = await loadQuote(ctx, quoteId);
  await requireWorkableOrder(ctx, quote.orderId, 'Quote');
}

/** Edits a version that has not gone to the customer yet. Sent versions are history: add a new one. */
export async function updateQuote(ctx: Ctx, input: { quoteId: string } & QuoteFields): Promise<void> {
  validate(input);
  const found = await loadQuote(ctx, input.quoteId);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, found.orderId, 'Quote');
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: found.id } });
    if (quote.sentAt || quote.isAccepted) throw new ConflictError('This version has already gone to the customer. Add a new version instead.');
    const next = {
      title: input.title.trim(),
      dcWatts: input.dcWatts,
      storageWh: input.storageWh,
      totalCents: input.totalCents,
      depositCents: input.depositCents,
      notes: input.notes.trim().slice(0, 2000),
    };
    const change = diff(quote as unknown as Record<string, unknown>, next);
    if (!change) return;
    await tx.quote.update({ where: { id: quote.id }, data: next });
    await touchStaffActivity(tx, ctx, order);
    await audit(tx, ctx, {
      action: 'quote.update',
      entityType: 'Quote',
      entityId: quote.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: updated quote v${quote.version}`,
      ...change,
    });
  });
}

/**
 * Puts the file that goes to the customer on a version, without saying that it was sent. A
 * version that came from Pylon has figures but no file; once it has one, the salesperson can
 * attach it to an e-mail written from the order, and sending that e-mail is what records the
 * version as sent.
 *
 * Until a version has gone to the customer its file can be replaced. Afterwards the file is the
 * record of what the customer saw: one that is missing can still be added (operations need it
 * with the order), one that is there stays.
 */
export async function attachQuoteFile(ctx: Ctx, input: { quoteId: string; file: StagedFile }): Promise<void> {
  try {
    const found = await loadQuote(ctx, input.quoteId);
    const doc = await inTx(ctx.db, async (tx) => {
      const order = await lockOrderForWork(tx, ctx, found.orderId, 'Quote');
      const quote = await tx.quote.findUniqueOrThrow({ where: { id: found.id } });
      const gone = !!quote.sentAt || quote.isAccepted;
      if (gone && quote.documentId) throw new ConflictError('This version has already gone to the customer with its file. Add a new version instead.');
      const quoteType = await tx.documentType.findUniqueOrThrow({ where: { key: DOC_TYPE.quote } });
      const current = quote.documentId ? await tx.document.findUnique({ where: { id: quote.documentId } }) : null;
      const attached = await attachStaged(tx, ctx, order, input.file, { type: quoteType, note: `Quote v${quote.version}${gone ? ' as sent' : ''}`, replaces: current });
      await tx.quote.update({ where: { id: quote.id }, data: { documentId: attached.id } });
      await touchStaffActivity(tx, ctx, order);
      await audit(tx, ctx, {
        action: 'quote.update',
        entityType: 'Quote',
        entityId: quote.id,
        orderId: order.id,
        customerId: order.customerId,
        summary: `${order.orderNo}: ${current ? 'replaced' : 'attached'} the file of quote v${quote.version}`,
        before: { documentId: quote.documentId },
        after: { documentId: attached.id },
      });
      return attached;
    });
    await finishImage(ctx, doc);
  } catch (e) {
    await cleanupStaged(input.file);
    throw e;
  }
}

export interface MarkSentOptions {
  sentAt?: Date | null;
  /** Null: nobody recorded the sending. It follows from the customer having accepted this version, and is taken back with that. */
  via: QuoteSentVia | null;
  /** The file that actually went to the customer, typically the quote pages cut from the Pylon proposal. */
  file?: StagedFile | null;
  /** Set when nobody recorded the sending and it is inferred from the customer having signed this version. */
  inferredFromContract?: boolean;
}

/**
 * Records that a version went to the customer, inside the caller's transaction (order lock held).
 * This is what moves an order to "Proposal sent". Returns the attached document, if a file was given.
 */
export async function markQuoteSentInTx(tx: Tx, ctx: Ctx, order: OrderState, quoteId: string, opts: MarkSentOptions): Promise<Document | null> {
  const quote = await tx.quote.findFirst({ where: { id: quoteId, orderId: order.id } });
  if (!quote) throw new NotFoundError('Quote not found.');
  const now = nowOf(ctx);
  const sentAt = opts.sentAt && opts.sentAt <= now ? opts.sentAt : now;
  if (quote.sentAt) {
    // Until now only the acceptance said that it went out. From here on that is on record, with the way it went.
    if (!quote.sentVia && opts.via) await tx.quote.update({ where: { id: quote.id }, data: { sentVia: opts.via, ...(sentAt < quote.sentAt ? { sentAt } : {}) } });
    return null;
  }

  let doc: Document | null = null;
  if (opts.file) {
    const quoteType = await tx.documentType.findUniqueOrThrow({ where: { key: DOC_TYPE.quote } });
    const current = quote.documentId ? await tx.document.findUnique({ where: { id: quote.documentId } }) : null;
    doc = await attachStaged(tx, ctx, order, opts.file, { type: quoteType, note: `Quote v${quote.version} as sent`, replaces: current });
  }
  await tx.quote.update({ where: { id: quote.id }, data: { sentAt, sentVia: opts.via, ...(doc ? { documentId: doc.id } : {}) } });
  if (!order.quotedAt || sentAt < order.quotedAt) await tx.order.update({ where: { id: order.id }, data: { quotedAt: sentAt } });
  // Where it follows from the acceptance, the line that says so is enough.
  if (opts.via) {
    await addActivity(tx, ctx, {
      customerId: order.customerId,
      orderId: order.id,
      type: 'QUOTE',
      summary: opts.inferredFromContract
        ? `${describe(quote)} recorded as sent: the customer signed this version`
        : `${describe(quote)} sent to the customer${opts.via === 'PYLON' ? ' as a Pylon web proposal' : ''}`,
      occurredAt: sentAt,
      payload: { quoteId: quote.id },
    });
  }
  await touchStaffActivity(tx, ctx, order);
  await syncOrderStage(tx, ctx, order.id);
  await audit(tx, ctx, {
    action: 'quote.sent',
    entityType: 'Quote',
    entityId: quote.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: quote v${quote.version} marked as sent`,
    after: { sentAt, sentVia: opts.via, documentId: doc?.id },
  });
  return doc;
}

export async function markQuoteSent(ctx: Ctx, input: { quoteId: string; sentAt?: Date | null; file?: StagedFile | null }): Promise<void> {
  try {
    const found = await loadQuote(ctx, input.quoteId);
    const doc = await inTx(ctx.db, async (tx) => {
      const order = await lockOrderForWork(tx, ctx, found.orderId, 'Quote');
      // Said out loud rather than ignored: a file sent along would otherwise vanish without a word.
      const current = await tx.quote.findUniqueOrThrow({ where: { id: found.id }, select: { sentAt: true } });
      if (current.sentAt) throw new ConflictError('This version is already marked as sent.');
      return markQuoteSentInTx(tx, ctx, order, found.id, { sentAt: input.sentAt, via: 'MANUAL', file: input.file });
    });
    if (doc) await finishImage(ctx, doc);
  } catch (e) {
    if (input.file) await cleanupStaged(input.file);
    throw e;
  }
}

/**
 * The customer wanted changes, and what they were sent afterwards has the same size and price as
 * before: panels somewhere else on the roof, another inverter. Nothing tells the CRM of a version
 * then, neither Pylon nor a figure anybody types. This puts the next version on record with the
 * figures of the last one, as sent now. Taken back like any version that was marked as sent.
 */
export async function recordChangedProposalSent(ctx: Ctx, input: { orderId: string }): Promise<{ id: string; version: number }> {
  return inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, input.orderId);
    const versions = await tx.quote.findMany({ where: { orderId: order.id }, orderBy: { version: 'asc' } });
    const work = designWork(versions);
    if (order.stage !== 'DESIGN' || !work.again) throw new ConflictError('The order has moved on since this page was opened. Reload the page.');
    if (work.onRecord) throw new ConflictError(`Version ${work.version} is on record and has not gone to the customer yet. Mark that one as sent.`);
    const last = versions.at(-1)!;
    const id = newId('quo');
    const quote = await tx.quote.create({
      data: {
        id,
        orderId: order.id,
        version: work.version,
        title: last.title,
        pylonDesignId: last.pylonDesignId,
        dcWatts: last.dcWatts,
        storageWh: last.storageWh,
        totalCents: last.totalCents,
        depositCents: last.depositCents,
        currency: last.currency,
        webProposalUrl: last.webProposalUrl,
        createdById: ctx.actor.kind === 'user' ? ctx.actor.id : null,
        createdAt: nowOf(ctx),
      },
    });
    await audit(tx, ctx, {
      action: 'quote.create',
      entityType: 'Quote',
      entityId: id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: quote v${quote.version} recorded with the figures of v${last.version}`,
      after: { version: quote.version, dcWatts: quote.dcWatts, storageWh: quote.storageWh, totalCents: quote.totalCents, depositCents: quote.depositCents },
    });
    await markQuoteSentInTx(tx, ctx, order, id, { via: 'MANUAL' });
    return { id, version: quote.version };
  });
}

/**
 * A version was marked as sent by mistake: it has not gone to the customer. Only where a person
 * marked it: one that went out in an e-mail from the CRM, or that Pylon reports as sent or
 * signed, did go, and that cannot be taken back. Not while the customer's acceptance or a signed
 * copy stands on it. The order is "Proposal sent" only while another version is out; the file
 * that was attached with the mark stays the version's file, and can be replaced again.
 */
export async function markQuoteNotSent(ctx: Ctx, input: { quoteId: string }): Promise<void> {
  const found = await loadQuote(ctx, input.quoteId);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, found.orderId, 'Quote');
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: found.id }, include: { contracts: { where: { voidedAt: null }, select: { id: true } } } });
    if (!quote.sentAt) throw new ConflictError('This version is not marked as sent.');
    if (quote.sentVia === 'EMAIL') throw new ConflictError('This version went to the customer in an e-mail from the CRM. That cannot be taken back.');
    if (quote.sentVia === 'PYLON') throw new ConflictError('Pylon reports this proposal as sent to the customer. That is not taken back here.');
    if (quote.contracts.length > 0) throw new ConflictError('The signed copy on record is of this version. Remove the signed copy first.');
    if (quote.isAccepted) throw new ConflictError('This version is marked as the one the customer accepted. Take that back first.');
    await tx.quote.update({ where: { id: quote.id }, data: { sentAt: null, sentVia: null, changesWantedAt: null } });
    const quotedAt = await countFirstSent(tx, order.id);
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'QUOTE', summary: `${describe(quote)} marked as not sent after all`, payload: { quoteId: quote.id } });
    await touchStaffActivity(tx, ctx, order);
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'quote.unsent',
      entityType: 'Quote',
      entityId: quote.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: quote v${quote.version} marked as not sent after all`,
      before: { sentAt: quote.sentAt, sentVia: quote.sentVia },
      after: { sentAt: null, quotedAt },
    });
  });
}

/** An order was quoted when the first of its versions went out. After one of them turned out not to have gone, that is the first of the others, or never. */
async function countFirstSent(tx: Tx, orderId: string): Promise<Date | null> {
  const first = await tx.quote.findFirst({ where: { orderId, sentAt: { not: null } }, orderBy: { sentAt: 'asc' }, select: { sentAt: true } });
  const quotedAt = first?.sentAt ?? null;
  await tx.order.update({ where: { id: orderId }, data: { quotedAt } });
  return quotedAt;
}

/**
 * The version marked as accepted is not that any more; `except` names one that stays what it is.
 * Where only the acceptance said that the version had gone to the customer, it is a draft again.
 */
export async function clearAcceptedInTx(tx: Tx, orderId: string, except?: string): Promise<void> {
  const accepted = { orderId, isAccepted: true, ...(except ? { id: { not: except } } : {}) };
  const drafts = await tx.quote.updateMany({ where: { ...accepted, sentAt: { not: null }, sentVia: null }, data: { isAccepted: false, acceptedAt: null, sentAt: null } });
  await tx.quote.updateMany({ where: accepted, data: { isAccepted: false, acceptedAt: null } });
  if (drafts.count > 0) await countFirstSent(tx, orderId);
}

/**
 * Says which version the customer went ahead with. It is the one operations works from. The
 * deposit form asks for it; this is for correcting the choice afterwards.
 */
export async function acceptQuote(ctx: Ctx, input: { quoteId: string }): Promise<void> {
  const found = await loadQuote(ctx, input.quoteId);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, found.orderId, 'Quote');
    await acceptQuoteInTx(tx, ctx, order, found.id);
    await syncOrderStage(tx, ctx, order.id);
  });
}

/**
 * Marks one version as the accepted one, inside the caller's transaction (order lock held). What
 * the customer accepts they no longer want changed, and they have it: where nobody recorded that
 * it was sent, it counts as sent from here on. The caller brings the stage up to date.
 */
export async function acceptQuoteInTx(tx: Tx, ctx: Ctx, order: OrderState, quoteId: string): Promise<void> {
  const quote = await tx.quote.findFirst({ where: { id: quoteId, orderId: order.id } });
  if (!quote) throw new NotFoundError('Quote not found.');
  if (quote.isAccepted) return;
  const previous = await tx.quote.findFirst({ where: { orderId: order.id, isAccepted: true }, select: { id: true, version: true } });
  await clearAcceptedInTx(tx, order.id);
  if (!quote.sentAt) await markQuoteSentInTx(tx, ctx, order, quote.id, { via: null });
  await tx.quote.update({ where: { id: quote.id }, data: { isAccepted: true, acceptedAt: nowOf(ctx), changesWantedAt: null } });
  await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'QUOTE', summary: `${describe(quote)} marked as the version the customer accepted`, payload: { quoteId: quote.id } });
  await audit(tx, ctx, {
    action: 'quote.accept',
    entityType: 'Quote',
    entityId: quote.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: quote v${quote.version} marked as accepted`,
    before: { acceptedVersion: previous?.version ?? null },
    after: { acceptedVersion: quote.version },
  });
}

/**
 * The customer has not accepted this version after all, and none is the accepted one. Where they
 * accepted another, that one is marked instead. Not while a signed copy or a deposit on record
 * says which version they went ahead with.
 */
export async function markQuoteNotAccepted(ctx: Ctx, input: { quoteId: string }): Promise<void> {
  const found = await loadQuote(ctx, input.quoteId);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, found.orderId, 'Quote');
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: found.id }, include: { contracts: { where: { voidedAt: null }, select: { id: true } } } });
    if (!quote.isAccepted) throw new ConflictError('This version is not marked as the one the customer accepted.');
    if (quote.contracts.length > 0) throw new ConflictError('The signed copy on record is of this version. Remove the signed copy first.');
    if (order.deposit !== 'NONE') throw new ConflictError('A deposit is on record for the version the customer accepted. Withdraw the deposit first, or mark the version they did accept.');
    await clearAcceptedInTx(tx, order.id);
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'QUOTE', summary: `${describe(quote)} marked as not accepted after all`, payload: { quoteId: quote.id } });
    await touchStaffActivity(tx, ctx, order);
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'quote.unaccept',
      entityType: 'Quote',
      entityId: quote.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: quote v${quote.version} marked as not accepted after all`,
      before: { acceptedVersion: quote.version },
      after: { acceptedVersion: null },
    });
  });
}

/** Removes a version that never went to the customer. */
export async function deleteQuote(ctx: Ctx, input: { quoteId: string }): Promise<void> {
  const found = await loadQuote(ctx, input.quoteId);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, found.orderId, 'Quote');
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: found.id }, include: { contracts: { select: { id: true } } } });
    if (quote.sentAt || quote.isAccepted || quote.contracts.length > 0) {
      throw new ConflictError('This version has gone to the customer or is referenced by a contract, so it is kept as history.');
    }
    await tx.quote.delete({ where: { id: quote.id } });
    if (quote.documentId) {
      await tx.document.update({ where: { id: quote.documentId }, data: { deletedAt: nowOf(ctx), deletedById: ctx.actor.kind === 'user' ? ctx.actor.id : null } });
    }
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'QUOTE', summary: `Quote v${quote.version} deleted` });
    await touchStaffActivity(tx, ctx, order);
    // A newer version that had not gone out was what the order was at the design for.
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'quote.delete',
      entityType: 'Quote',
      entityId: quote.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: deleted quote v${quote.version}`,
      before: { version: quote.version, title: quote.title, dcWatts: quote.dcWatts, storageWh: quote.storageWh, totalCents: quote.totalCents, depositCents: quote.depositCents },
    });
  });
}

// ---------------------------------------------------------------------------
// Pylon
// ---------------------------------------------------------------------------

/**
 * Cuts the tie between an order and its Pylon project. For a manager, when the project was
 * replaced in Pylon on purpose: the next event of the new project (same order number as its
 * reference) links it. Until then a second project claiming the order number is kept out.
 */
export async function unlinkPylonProject(ctx: Ctx, input: { orderId: string }): Promise<void> {
  if (ctx.actor.kind !== 'user' || !isManager(ctx.actor)) throw new ForbiddenError('Only a manager can unlink an order from its Pylon project.');
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { pylonProjectId: true } });
    if (!current.pylonProjectId) return;
    await tx.order.update({ where: { id: order.id }, data: { pylonProjectId: null, pylonProjectUrl: null, siteAddress: Prisma.DbNull } });
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'SYSTEM', summary: 'Unlinked from its project in Pylon', payload: { pylonProjectId: current.pylonProjectId } });
    await audit(tx, ctx, {
      action: 'order.pylon_unlink',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: unlinked from Pylon project ${current.pylonProjectId}`,
      before: { pylonProjectId: current.pylonProjectId },
      after: { pylonProjectId: null },
    });
  });
}

export interface PylonQuoteData {
  pylonDesignId: string;
  title: string;
  dcWatts: number | null;
  storageWh: number | null;
  totalCents: number | null;
  depositCents: number | null;
  currency: string;
  webProposalUrl: string | null;
  /** The equipment the design lists. Null or left out: Pylon did not say. */
  equipment?: DesignPart[] | null;
}

const figuresOf = (data: PylonQuoteData) => ({ dcWatts: data.dcWatts, storageWh: data.storageWh, totalCents: data.totalCents, depositCents: data.depositCents });
/** For a write: the equipment, or nothing where Pylon did not say. */
const equipmentOf = (data: PylonQuoteData) => (data.equipment ? { equipment: data.equipment as unknown as Prisma.InputJsonArray } : {});

/**
 * Keeps the equipment a design lists with the version made from it, for an order whose quotes are
 * not to be touched any more, or whose version the customer has accepted: only where nothing is
 * kept yet, and only while the design still has the figures of that version, as it may have been
 * changed since. Returns whether it was written. Must run inside a transaction holding the order lock.
 */
export async function keepDesignEquipment(tx: Tx, orderId: string, data: PylonQuoteData): Promise<boolean> {
  if (!data.equipment) return false;
  const { count } = await tx.quote.updateMany({ where: { orderId, pylonDesignId: data.pylonDesignId, equipment: { equals: Prisma.DbNull }, ...figuresOf(data) }, data: equipmentOf(data) });
  return count > 0;
}

/**
 * Records what a Pylon design currently says. A version the customer has not seen is updated in
 * place; once a version has been sent, changed figures become a new version so the sent one is
 * preserved. The first version tells that the design has started, and a new one after the
 * customer was sent the last that it is being worked on again. A caller that records the version
 * as sent in the next step says `sentNext`, and the stage is left to that step. Must run inside
 * a transaction holding the order lock.
 */
export async function upsertPylonQuote(
  tx: Tx,
  ctx: Ctx,
  order: OrderState,
  data: PylonQuoteData,
  { file, sentNext }: { file?: StagedFile | null; sentNext?: boolean } = {},
): Promise<{ quoteId: string; outcome: 'created' | 'updated' | 'new_version' | 'unchanged'; documentId: string | null }> {
  const existing = await tx.quote.findFirst({ where: { orderId: order.id, pylonDesignId: data.pylonDesignId }, orderBy: { version: 'desc' } });
  const figures = figuresOf(data);
  const figuresChanged = existing ? diff(existing as unknown as Record<string, unknown>, figures) !== null : true;
  const quoteType = await tx.documentType.findUniqueOrThrow({ where: { key: DOC_TYPE.quote } });

  if (existing && (existing.sentAt || existing.isAccepted) && !figuresChanged) {
    if (existing.webProposalUrl !== data.webProposalUrl) await tx.quote.update({ where: { id: existing.id }, data: { webProposalUrl: data.webProposalUrl } });
    // What the customer accepted stays as it was; what they only have in front of them shows the design as it is.
    if (existing.isAccepted) await keepDesignEquipment(tx, order.id, data);
    else if (data.equipment && JSON.stringify(designPartsOf(existing.equipment)) !== JSON.stringify(data.equipment)) await tx.quote.update({ where: { id: existing.id }, data: equipmentOf(data) });
    return { quoteId: existing.id, outcome: 'unchanged', documentId: existing.documentId };
  }

  if (existing && !existing.sentAt && !existing.isAccepted) {
    let documentId = existing.documentId;
    if (file) {
      const current = existing.documentId ? await tx.document.findUnique({ where: { id: existing.documentId } }) : null;
      if (!current || current.sha256 !== file.sha256) {
        const doc = await attachStaged(tx, ctx, order, file, { type: quoteType, source: 'PYLON', note: `Quote v${existing.version} (Pylon)`, replaces: current });
        documentId = doc.id;
      }
    }
    await tx.quote.update({
      where: { id: existing.id },
      data: { ...figures, title: data.title, currency: data.currency, webProposalUrl: data.webProposalUrl, documentId, ...equipmentOf(data) },
    });
    if (figuresChanged) {
      await audit(tx, ctx, {
        action: 'quote.update',
        entityType: 'Quote',
        entityId: existing.id,
        orderId: order.id,
        customerId: order.customerId,
        summary: `${order.orderNo}: quote v${existing.version} updated from Pylon`,
        ...(diff(existing as unknown as Record<string, unknown>, figures) ?? {}),
      });
    }
    return { quoteId: existing.id, outcome: figuresChanged ? 'updated' : 'unchanged', documentId };
  }

  const version = await nextVersion(tx, order.id);
  const doc = file ? await attachStaged(tx, ctx, order, file, { type: quoteType, source: 'PYLON', note: `Quote v${version} (Pylon)` }) : null;
  const id = newId('quo');
  const quote = await tx.quote.create({
    data: {
      id,
      orderId: order.id,
      version,
      title: data.title,
      pylonDesignId: data.pylonDesignId,
      ...figures,
      currency: data.currency,
      webProposalUrl: data.webProposalUrl,
      documentId: doc?.id ?? null,
      ...equipmentOf(data),
      createdAt: nowOf(ctx),
    },
  });
  await addActivity(tx, ctx, {
    customerId: order.customerId,
    orderId: order.id,
    type: 'QUOTE',
    summary: `${describe(quote)} received from Pylon`,
    payload: { quoteId: id, pylonDesignId: data.pylonDesignId },
  });
  await audit(tx, ctx, {
    action: 'quote.create',
    entityType: 'Quote',
    entityId: id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: ${describe(quote)} received from Pylon`,
    after: { version, pylonDesignId: data.pylonDesignId, ...figures },
  });
  await markDesignStarted(tx, ctx, order.id);
  if (!sentNext) await syncOrderStage(tx, ctx, order.id);
  return { quoteId: id, outcome: existing ? 'new_version' : 'created', documentId: doc?.id ?? null };
}
