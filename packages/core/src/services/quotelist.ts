// The quote the customer accepted, as the job's list sees it. When operations accept an order,
// and whenever the quote is read for an order they have accepted, its reading is set against the
// job's list: an empty list is written from it, a list that reads differently, or leaves a line in
// doubt, is marked to be checked. Reading the quote itself is in the integrations package.
import { Prisma, type DbOrTx, type Tx } from '@bluven/db';
import { nowOf, actorId, type Ctx } from '../context';
import {
  compareWithList,
  designPartsOf,
  differenceWords,
  isOfDesign,
  matchQuoteItems,
  partsWords,
  quoteItemsOf,
  sameReadings,
  supplyDetail,
  withDesign,
  type DesignPart,
  type MatchedItem,
  type QuoteCompareOptions,
  type QuoteDifference,
  type QuoteItem,
} from '../domain';
import { newId } from '../ids';
import { audit } from './audit';
import { catalogueFor, type ComparedEntry } from './catalogue';
import { noteOnJobs, times } from './joblist';
import { jobLines, jobSupplies, supplyStates } from './supply';

/** The entries that what a quote lists, and its design, can be. */
function entriesFor(db: DbOrTx, items: readonly QuoteItem[], design: readonly DesignPart[]): Promise<ComparedEntry[]> {
  return catalogueFor(db, [...items.map((i) => i.text), ...design.map((p) => p.description)], items.map((i) => i.catalogueId));
}

export interface AcceptedReading {
  packageId: string;
  /** READ as well where the quote was not read, or could not be, and its design says what it lists. */
  status: string;
  notes: string;
  /** Null: nobody has read the quote, and all of this is from its design. */
  readAt: Date | null;
  /** The equipment its design in Pylon lists, which the items go by. Empty: made elsewhere, or not known. */
  design: DesignPart[];
  /** The files that were read: the quote the customer accepted. */
  documentIds: string[];
  /** What it lists, matched to the catalogue as it stands: nothing unless it is READ. */
  items: MatchedItem[];
  /** What it lists before any matching: as the reader stored it, with what the design says of the equipment. */
  stored: unknown;
}

/**
 * The reading of the order's latest submission, matched to the catalogue as it stands, with the
 * equipment as the design of the accepted version has it (see withDesign). Null when it has not
 * been read and no design says anything. Before operations accept the order, they look at it to
 * see what they take on.
 */
export async function latestQuoteReading(db: DbOrTx, orderId: string): Promise<(AcceptedReading & { decision: string }) | null> {
  const latest = await db.handoffPackage.findFirst({ where: { orderId }, orderBy: { version: 'desc' }, select: { id: true, decision: true } });
  if (!latest) return null;
  const reading = await db.quoteReading.findUnique({ where: { packageId: latest.id } });
  const accepted = await db.quote.findFirst({ where: { orderId, isAccepted: true }, select: { equipment: true } });
  const design = designPartsOf(accepted?.equipment) ?? [];
  if (!reading && design.length === 0) return null;
  const read = reading?.status === 'READ' ? reading : null;
  const catalogue = await entriesFor(db, quoteItemsOf(read?.items), design);
  const stored = design.length > 0 ? withDesign(quoteItemsOf(read?.items), design, catalogue) : reading!.items;
  return {
    packageId: latest.id,
    decision: latest.decision,
    status: design.length > 0 ? 'READ' : reading!.status,
    notes: reading && (read || design.length === 0) ? reading.notes : '',
    readAt: read || design.length === 0 ? reading!.createdAt : null,
    design,
    documentIds: reading?.documentIds ?? [],
    items: read || design.length > 0 ? matchQuoteItems(quoteItemsOf(stored), catalogue) : [],
    stored,
  };
}

/**
 * The reading of the submission operations accepted last, matched to the catalogue as it stands.
 * Null when the order's latest submission is not an accepted one, or has not been read.
 */
export async function acceptedQuoteReading(db: DbOrTx, orderId: string): Promise<AcceptedReading | null> {
  const reading = await latestQuoteReading(db, orderId);
  if (!reading) return null;
  const { decision, ...accepted } = reading;
  return decision === 'ACCEPTED' ? accepted : null;
}

/**
 * Where the accepted quote and the job's list part. None for a quote that was not read, or was read
 * and found nothing that could be listed: such a reading says nothing about the list.
 */
export async function quoteDifferences(db: DbOrTx, orderId: string, options: QuoteCompareOptions = {}): Promise<{ reading: AcceptedReading | null; differences: QuoteDifference[] }> {
  const reading = await acceptedQuoteReading(db, orderId);
  if (!reading || reading.status !== 'READ' || reading.items.length === 0) return { reading, differences: [] };
  const lines = (await jobLines(db, [orderId])).get(orderId) ?? [];
  return { reading, differences: compareWithList(reading.items, lines, options) };
}

/** What is known of the reading being set against the list, besides the reading itself. */
export interface QuoteReadingChange {
  /** Operations have just accepted the order again, with the submission of this number. */
  acceptedAgain?: number;
  /** The reading of the same submission that this one replaces. Null or left out: it had not been read before. */
  before?: { status: string; items: unknown } | null;
}

/** The assistant's notes on a reading, for the timeline: what it says operations should know, and the files it did not read. */
const notesWords = (reading: AcceptedReading | null): string => {
  const notes = reading && (reading.status === 'READ' || reading.status === 'NOT_A_QUOTE') ? reading.notes.trim() : '';
  return notes ? `From the assistant: ${notes}` : '';
};

/**
 * Whether items as the reader stored them list what `reading` lists. Both as the reader stored them,
 * compared by sameReadings: matched to the catalogue as it stands, after an item the reader gave no
 * entry has taken the entry the two readings together gave the items of its kind and words, where
 * that is one entry. So an entry added, renamed or switched off since does not make the two differ
 * while the reader gives those items one entry across both readings, or none. Where it gives them
 * two, in one reading or across the two, nothing is lent, so two different entries are not made the
 * same. What is stored is not changed.
 */
async function listsTheSame(tx: Tx, stored: unknown, reading: AcceptedReading): Promise<boolean> {
  const [before, now] = [quoteItemsOf(stored), quoteItemsOf(reading.stored)];
  return sameReadings(before, now, await entriesFor(tx, [...before, ...now], []));
}

/**
 * Sets the reading of the accepted quote against the job's list. The caller holds the order's
 * lock. Only for a job that is being arranged and follows its list. An empty list is written from
 * the quote; a list that reads differently from it, or has the number taken for a thing whose lines
 * may all be separate (UNSURE), is marked to be checked, unless the reading lists what the one
 * operations last checked the list against listed, or what the reading it replaces listed, as
 * sameReadings compares two readings (an item the reader gave no entry takes the entry the two
 * together gave the items of its kind and words, where that is one entry; then both are matched to
 * the catalogue as it stands): operations has been through that already. When operations
 * accept the order again, the job first forgets the reading its list was last checked against,
 * whatever the list holds: that was the quote of an earlier submission. A list that was there then
 * is marked to be checked whatever the new submission's quote says, read or not. The job keeps
 * which of these it was, so that the page can say what to look for. Either way, nothing on it is
 * ordered and nobody is booked until operations has been through it. What of it is free in stock is
 * kept for the job at once: the caller sees to that once this is written (keepStockForJobs).
 */
export async function applyQuoteReading(tx: Tx, ctx: Ctx, orderId: string, change: QuoteReadingChange = {}): Promise<void> {
  // Accepted again: the list was last checked against an earlier submission's quote, so the job
  // forgets that reading before anything else, whatever the list holds.
  if (change.acceptedAgain) await tx.opsJob.update({ where: { orderId }, data: { listCheckedItems: Prisma.DbNull } });
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, orderNo: true, customerId: true, stage: true, sideState: true, opsJob: { select: { supplyTracked: true, listCheckDue: true, listCheckReason: true, listCheckedItems: true } } } });
  if (!order?.opsJob?.supplyTracked || order.stage !== 'IN_PROGRESS' || order.sideState !== 'NONE') return;
  const { reading, differences } = await quoteDifferences(tx, orderId, { unsure: true });
  // What the quote lists, as read. Nothing for a reading that found nothing, or none yet.
  const items = reading?.status === 'READ' ? reading.items : [];
  const read = items.length > 0;
  const lines = (await jobLines(tx, [orderId])).get(orderId) ?? [];
  const before = await supplyStates(tx, [orderId]);
  const notes = notesWords(reading);
  const now = nowOf(ctx);
  const write = (added: readonly MatchedItem[]) =>
    tx.jobEquipment.createMany({
      data: added.map((item, i) => ({
        id: newId('jeq'),
        orderId,
        kind: item.kind,
        equipmentId: item.equipmentId,
        text: item.text,
        source: 'QUOTE',
        quantity: item.quantity,
        // One after the other, in the quote's order.
        createdAt: new Date(now.getTime() + i),
        updatedById: actorId(ctx),
      })),
    });
  const inWords = (added: readonly MatchedItem[]) => added.map((i) => [times(i.quantity, i.name), partsWords(i)].filter(Boolean).join('. '));
  if (lines.length === 0) {
    if (!read) return;
    await write(items);
    await tx.opsJob.update({ where: { orderId }, data: { listCheckDue: true, listCheckReason: 'WRITTEN' } });
    const supply = (await jobSupplies(tx, [orderId])).get(orderId)!.supply;
    const listed = inWords(items);
    await noteOnJobs(tx, ctx, [{ orderId, summary: 'The list was written from the quote', body: [...listed, `Check it against the quote before ordering. Goods: ${supplyDetail(supply)}`, notes].filter(Boolean).join('\n') }], before);
    await audit(tx, ctx, { action: 'ops.list_from_quote', entityType: 'OpsJob', entityId: orderId, orderId, customerId: order.customerId, summary: `${order.orderNo}: the list was written from the quote`, after: { items } });
    return;
  }
  // The quote had not been read when the list was written, so all it has is from the design: what
  // the quote lists besides, such as work and fees, goes on it now. A component that is not on the
  // list any more was taken off by a person, and stays off.
  if (change.before === null && reading && reading.design.length > 0 && order.opsJob.listCheckDue && order.opsJob.listCheckReason === 'WRITTEN') {
    const catalogue = await entriesFor(tx, [], reading.design);
    const added = differences.flatMap((d) => (d.type === 'ADD' && !isOfDesign(d.item, reading.design, catalogue) ? [d.item] : []));
    if (added.length === 0) return;
    await write(added);
    await noteOnJobs(tx, ctx, [{ orderId, summary: 'The rest of the quote was put on the list', body: [...inWords(added), notes].filter(Boolean).join('\n') }], before);
    await audit(tx, ctx, { action: 'ops.list_from_quote', entityType: 'OpsJob', entityId: orderId, orderId, customerId: order.customerId, summary: `${order.orderNo}: the rest of the quote was put on the list`, after: { items: added } });
    return;
  }
  // Lines in doubt are said with the differences. A reading that found nothing has none.
  const said = differences.map(differenceWords);
  if (change.acceptedAgain) {
    await tx.opsJob.update({ where: { orderId }, data: { listCheckDue: true, listCheckReason: 'ACCEPTED_AGAIN' } });
    const body = [`Accepted again with submission ${change.acceptedAgain}. Check the list against that submission’s quote before ordering.`, ...said, notes];
    await noteOnJobs(tx, ctx, [{ orderId, summary: 'Accepted again: the list is to be checked', body: body.filter(Boolean).join('\n') }], before);
    await audit(tx, ctx, { action: 'ops.list_recheck', entityType: 'OpsJob', entityId: orderId, orderId, customerId: order.customerId, summary: `${order.orderNo}: accepted again with submission ${change.acceptedAgain}, the list is to be checked`, after: { version: change.acceptedAgain, differences: said } });
    return;
  }
  if (!reading || !read || differences.length === 0 || order.opsJob.listCheckDue) return;
  const checkedWith = order.opsJob.listCheckedItems;
  if (checkedWith !== null && (await listsTheSame(tx, checkedWith, reading))) return;
  if (change.before?.status === 'READ' && (await listsTheSame(tx, change.before.items, reading))) return;
  await tx.opsJob.update({ where: { orderId }, data: { listCheckDue: true, listCheckReason: 'DIFFERS' } });
  await noteOnJobs(tx, ctx, [{ orderId, summary: 'The quote reads differently from the list', body: [...said, 'Go through the list before ordering.', notes].filter(Boolean).join('\n') }], before);
  await audit(tx, ctx, { action: 'ops.list_differs', entityType: 'OpsJob', entityId: orderId, orderId, customerId: order.customerId, summary: `${order.orderNo}: the quote reads differently from the list`, after: { differences: said } });
}
