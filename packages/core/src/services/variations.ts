// Changes to what was sold, after the customer has accepted the proposal and operations has the
// order. Operations writes one down; the customer agrees to it on their own page, in writing or by
// word of mouth, and from that moment the job's list and the price follow it. A step taken by
// mistake is taken back the same way: what the change did to the list and to the price is undone.
import type { DbOrTx, Prisma, Tx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, actorLabel, inTx, nowOf, requireUser, type Ctx } from '../context';
import {
  AGREED_HOW,
  AGREED_HOW_LABEL,
  LINE_KINDS,
  VARIATION_ASKERS,
  VARIATION_ASKER_LABEL,
  VARIATION_STATE_LABEL,
  addWorkingDays,
  agreedTotalCents,
  can,
  formatCents,
  linesToSee,
  todayDateOnly,
  variationLineWords,
  variationLines,
  variationPriceWords,
  variationStateOf,
  type AgreedHow,
  type LineKind,
  type VariationAsker,
  type VariationFacts,
  type VariationLine,
  type VariationState,
} from '../domain';
import { ConflictError, FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { tellInvoiceDiffers } from './invoices';
import type { OperationsSettings } from './notices';
import { managerIds, notifyRoles, notifyUsers } from './notify';
import { lockForOperations } from './operations';
import { requireOrderView, type OrderState } from './orders';
import { applyListChanges } from './purchasing';
import { AGREED_PRICE, CURRENT_DOCUMENT } from './reference';
import { keepStockForJobs } from './stockkeep';

const requireOps = (ctx: Ctx): void => {
  if (!can(requireUser(ctx), 'ops.handoffs')) throw new ForbiddenError('Only operations can do this.');
};
const orderPlace = (orderId: string): string => `/orders/${orderId}`;
const jobPlace = (orderId: string): string => `/ops/orders/${orderId}?tab=goods#variations`;

const VARIATION_SELECT = {
  id: true,
  orderId: true,
  number: true,
  quoteId: true,
  askedBy: true,
  description: true,
  lines: true,
  priceCents: true,
  state: true,
  agreedHow: true,
  agreedName: true,
  agreedNote: true,
  documentId: true,
  settledAt: true,
  settledById: true,
  createdAt: true,
  createdById: true,
} satisfies Prisma.VariationSelect;
type VariationRow = Prisma.VariationGetPayload<{ select: typeof VARIATION_SELECT }>;

// ---------------------------------------------------------------------------
// Reading them
// ---------------------------------------------------------------------------

export interface VariationView {
  id: string;
  number: number;
  askedBy: VariationAsker;
  description: string;
  lines: VariationLine[];
  priceCents: number;
  state: VariationState;
  agreedHow: AgreedHow | null;
  /** The name the customer typed on their page. */
  agreedName: string;
  agreedNote: string;
  document: { id: string; fileName: string } | null;
  settledAt: Date | null;
  settledBy: string | null;
  createdAt: Date;
  createdBy: string | null;
  /** It changed a proposal that has been replaced since: its price is part of the new one. */
  ofEarlierQuote: boolean;
  /** Lines the list could not be brought in line with, for somebody to see to. */
  toSee: VariationLine[];
}

export interface AgreedPrice {
  /** What the accepted proposal came to. Null: no proposal with a price is accepted. */
  quoteCents: number | null;
  /** What the changes agreed since add to it, or take off it. */
  changesCents: number;
  /** What the customer pays in all. */
  totalCents: number | null;
}

/** The changes of an order, newest first, for a page that has settled who reads it. */
export async function variationViews(db: DbOrTx, orderId: string): Promise<VariationView[]> {
  const rows = await db.variation.findMany({ where: { orderId }, select: { ...VARIATION_SELECT, document: { select: { id: true, fileName: true } } }, orderBy: { number: 'desc' } });
  if (rows.length === 0) return [];
  const accepted = await db.quote.findFirst({ where: { orderId, isAccepted: true }, select: { id: true } });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.createdById, r.settledById]).filter((id): id is string => !!id))] } }, select: { id: true, name: true } });
  const nameOf = (id: string | null): string | null => users.find((u) => u.id === id)?.name ?? null;
  return rows.map((r) => {
    const lines = variationLines(r.lines);
    const state = variationStateOf(r.state);
    return {
      id: r.id,
      number: r.number,
      askedBy: (VARIATION_ASKERS as readonly string[]).includes(r.askedBy) ? (r.askedBy as VariationAsker) : 'CUSTOMER',
      description: r.description,
      lines,
      priceCents: r.priceCents,
      state,
      agreedHow: (AGREED_HOW as readonly string[]).includes(r.agreedHow ?? '') ? (r.agreedHow as AgreedHow) : null,
      agreedName: r.agreedName,
      agreedNote: r.agreedNote,
      document: r.document,
      settledAt: r.settledAt,
      settledBy: nameOf(r.settledById),
      createdAt: r.createdAt,
      createdBy: nameOf(r.createdById),
      ofEarlierQuote: state === 'AGREED' && !!r.quoteId && r.quoteId !== accepted?.id,
      toSee: state === 'AGREED' ? linesToSee(lines) : [],
    };
  });
}

/** What the customer pays for an order: the proposal, the changes, and both together. */
export async function agreedPrice(db: DbOrTx, orderId: string): Promise<AgreedPrice> {
  const quote = await db.quote.findFirst({ where: { orderId, isAccepted: true }, select: AGREED_PRICE });
  const totalCents = agreedTotalCents(quote);
  return { quoteCents: quote?.totalCents ?? null, changesCents: totalCents === null ? 0 : totalCents - quote!.totalCents!, totalCents };
}

/** The changes of an order with what they make of its price, for everybody who may open it. */
export async function listVariations(ctx: Ctx, orderId: string): Promise<{ changes: VariationView[]; price: AgreedPrice }> {
  await requireOrderView(ctx.db, ctx, orderId);
  return { changes: await variationViews(ctx.db, orderId), price: await agreedPrice(ctx.db, orderId) };
}

/** What the lists of things to do have to know of the changes of several jobs. */
export async function variationsOfJobs(db: DbOrTx, orderIds: readonly string[], settings: Pick<OperationsSettings, 'waits'>): Promise<Map<string, VariationFacts[]>> {
  const rows = orderIds.length === 0 ? [] : await db.variation.findMany({ where: { orderId: { in: [...orderIds] }, state: { in: ['OPEN', 'AGREED'] } }, select: { orderId: true, number: true, state: true, lines: true, createdAt: true }, orderBy: { number: 'asc' } });
  const byOrder = new Map<string, VariationFacts[]>();
  for (const r of rows) {
    const since = todayDateOnly(r.createdAt, getConfig().timeZone);
    const state = variationStateOf(r.state);
    byOrder.set(r.orderId, [...(byOrder.get(r.orderId) ?? []), { number: r.number, state, wait: state === 'OPEN' ? { since, by: addWorkingDays(since, settings.waits.dateAnswer) } : null, toSee: state === 'AGREED' ? linesToSee(variationLines(r.lines)).length : 0 }]);
  }
  return byOrder;
}

// ---------------------------------------------------------------------------
// Writing one down
// ---------------------------------------------------------------------------

export interface VariationInput {
  askedBy: string;
  /** What changes and why, in words the customer reads. */
  description: string;
  /** How many there are to be of a line of the job's list, or of something new. Lines left out stay as they are. */
  lines: { lineId?: string; equipmentId?: string; kind?: string; text?: string; quantity: number | null }[];
  /** By how much the price changes, with GST. Below zero: it gets less. */
  priceCents: number | null;
}

/** How the customer agreed, as operations notes it. */
export interface AgreedInput {
  how: string;
  note?: string;
  documentId?: string | null;
}

const MOST_CENTS = 100_000_000;

/** Checks what was typed and works out which lines of the list change, and from what. */
async function checked(tx: Tx, order: OrderState, input: VariationInput): Promise<{ askedBy: VariationAsker; description: string; lines: VariationLine[]; priceCents: number }> {
  const errors = new FieldErrors();
  const askedBy = (VARIATION_ASKERS as readonly string[]).includes(input.askedBy) ? (input.askedBy as VariationAsker) : null;
  if (!askedBy) errors.add('askedBy', 'Say who wanted the change.');
  const description = input.description.replace(/\r\n?/g, '\n').trim();
  if (!description) errors.add('description', 'Say what changes, in words the customer will read.');
  else if (description.length > 2000) errors.add('description', 'Use at most 2,000 characters.');
  const priceCents = input.priceCents;
  if (priceCents === null || !Number.isInteger(priceCents) || Math.abs(priceCents) > MOST_CENTS) errors.add('price', 'Enter the difference in price, with GST. Enter 0 if the price stays the same.');
  else {
    const { totalCents } = await agreedPrice(tx, order.id);
    if (totalCents !== null && totalCents + priceCents < 0) errors.add('price', `The customer pays ${formatCents(totalCents)} now, so it cannot get less by more than that.`);
  }
  const list = await tx.jobEquipment.findMany({ where: { orderId: order.id }, select: { id: true, equipmentId: true, kind: true, text: true, quantity: true, equipment: { select: { name: true } } } });
  const lines: VariationLine[] = [];
  const whole = (n: number | null, least: number): n is number => n !== null && Number.isInteger(n) && n >= least && n <= 9999;
  let added = -1;
  for (const l of input.lines) {
    if (l.lineId) {
      const on = list.find((x) => x.id === l.lineId);
      if (!on) errors.add('lines', 'The list has changed since this window was opened. Close it and open it again.');
      else if (!whole(l.quantity, 0)) errors.add(`line-${l.lineId}`, 'Enter how many there are to be, as a whole number. Enter 0 to take it off.');
      else if (l.quantity !== on.quantity) lines.push({ lineId: on.id, equipmentId: on.equipmentId, kind: on.kind as LineKind, name: on.equipment?.name ?? on.text, from: on.quantity, to: l.quantity });
      continue;
    }
    // The rows for something new are counted as they stand in the form, the empty ones too.
    const i = (added += 1);
    const text = (l.text ?? '').trim().replace(/\s+/g, ' ');
    if (!l.equipmentId && !text) continue;
    if (!whole(l.quantity, 1)) {
      errors.add(`added-${i}`, 'Enter how many, as a whole number from 1.');
      continue;
    }
    if (l.equipmentId) {
      const entry = await tx.equipment.findUnique({ where: { id: l.equipmentId }, select: { id: true, name: true, isActive: true } });
      if (!entry?.isActive) errors.add(`added-${i}`, 'Choose the equipment from the catalogue.');
      else if (list.some((x) => x.equipmentId === entry.id)) errors.add(`added-${i}`, `${entry.name} is on the list already. Change the number of that line instead.`);
      else if (lines.some((x) => x.equipmentId === entry.id)) errors.add(`added-${i}`, `${entry.name} is added twice.`);
      else lines.push({ lineId: null, equipmentId: entry.id, kind: 'GOODS', name: entry.name, from: 0, to: l.quantity });
    } else if (text.length > 200) errors.add(`added-${i}`, 'Use at most 200 characters.');
    else lines.push({ lineId: null, equipmentId: null, kind: (LINE_KINDS as readonly string[]).includes(l.kind ?? '') ? (l.kind as LineKind) : 'WORK', name: text, from: 0, to: l.quantity });
  }
  // What was put in is in: after the installation a change is about the price.
  if (order.stage !== 'IN_PROGRESS' && lines.length > 0) errors.add('lines', 'The installation is done, so the list stays as it is. Only the price can still change.');
  errors.throwIfAny();
  return { askedBy: askedBy!, description, lines, priceCents: priceCents! };
}

/** What a change is about, as the timeline and the letters to colleagues have it. */
const wordsOf = (v: { description: string; lines: readonly VariationLine[]; priceCents: number }): string => [v.description, ...v.lines.map(variationLineWords), variationPriceWords(v.priceCents)].join('\n');

const acceptedQuoteId = async (tx: Tx, orderId: string): Promise<string | null> => (await tx.quote.findFirst({ where: { orderId, isAccepted: true }, select: { id: true } }))?.id ?? null;
const asJson = (lines: readonly VariationLine[]): Prisma.InputJsonValue => JSON.parse(JSON.stringify(lines)) as Prisma.InputJsonValue;

async function log(tx: Tx, ctx: Ctx, order: OrderState, v: { id: string; number: number }, action: string, summary: string, body: string, change: { before?: unknown; after?: unknown }): Promise<void> {
  await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'QUOTE', summary, body, payload: { variationId: v.id } });
  await audit(tx, ctx, { action: `variation.${action}`, entityType: 'Variation', entityId: v.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`, ...change });
}

/**
 * Writes a change down. It waits for the customer, who answers it on their page; where they have
 * agreed already, operations says how, and it counts at once.
 */
export async function createVariation(ctx: Ctx, input: VariationInput & { orderId: string; agreed?: AgreedInput | null }): Promise<{ id: string; number: number; toSee: number }> {
  requireOps(ctx);
  const { items, ...made } = await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS', 'INSTALLED']);
    const data = await checked(tx, order, input);
    const last = await tx.variation.findFirst({ where: { orderId: order.id }, orderBy: { number: 'desc' }, select: { number: true } });
    const row = await tx.variation.create({
      data: { id: newId('var'), orderId: order.id, number: (last?.number ?? 0) + 1, quoteId: await acceptedQuoteId(tx, order.id), ...data, lines: asJson(data.lines), createdAt: nowOf(ctx), createdById: actorId(ctx) },
      select: VARIATION_SELECT,
    });
    await log(tx, ctx, order, row, 'create', `Change ${row.number} to what was sold`, [VARIATION_ASKER_LABEL[data.askedBy], wordsOf(data)].join('\n'), { after: data });
    const settled = input.agreed ? await agree(tx, ctx, order, row, await checkedAgreement(tx, order, input.agreed)) : null;
    return { id: row.id, number: row.number, toSee: settled?.toSee ?? 0, items: settled?.items ?? [] };
  });
  await keepStockForJobs(ctx, items);
  return made;
}

async function lockVariation(tx: Tx, variationId: string): Promise<{ order: OrderState; row: VariationRow }> {
  const found = await tx.variation.findUnique({ where: { id: variationId }, select: { orderId: true } });
  if (!found) throw new NotFoundError('This change is no longer on the order.');
  const order = await lockForOperations(tx, found.orderId, ['IN_PROGRESS', 'INSTALLED']);
  const row = await tx.variation.findUnique({ where: { id: variationId }, select: VARIATION_SELECT });
  if (!row) throw new NotFoundError('This change is no longer on the order.');
  return { order, row };
}

const mustBeOpen = (row: VariationRow): void => {
  const state = variationStateOf(row.state);
  if (state !== 'OPEN') throw new ConflictError(`This change is ${VARIATION_STATE_LABEL[state].toLowerCase()} already.`);
};

/** Corrects a change that still waits for the customer. */
export async function changeVariation(ctx: Ctx, input: VariationInput & { variationId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockVariation(tx, input.variationId);
    mustBeOpen(row);
    const data = await checked(tx, order, input);
    await tx.variation.update({ where: { id: row.id }, data: { ...data, lines: asJson(data.lines) } });
    await log(tx, ctx, order, row, 'update', `Change ${row.number} to what was sold was corrected`, wordsOf(data), { before: { description: row.description, lines: row.lines, priceCents: row.priceCents }, after: data });
  });
}

// ---------------------------------------------------------------------------
// The customer's answer, and taking a step back
// ---------------------------------------------------------------------------

interface Agreement {
  how: AgreedHow;
  name: string;
  note: string;
  documentId: string | null;
}

async function checkedAgreement(tx: Tx, order: OrderState, input: AgreedInput): Promise<Agreement> {
  const errors = new FieldErrors();
  const how = input.how === 'WRITING' || input.how === 'SPOKEN' ? input.how : null;
  if (!how) errors.add('how', 'Say how the customer agreed.');
  const note = (input.note ?? '').trim();
  if (note.length > 1000) errors.add('note', 'Use at most 1,000 characters.');
  // Word of mouth leaves nothing behind but what is noted of it.
  else if (how === 'SPOKEN' && !note) errors.add('note', 'Say who agreed, when, and to whom.');
  const documentId = input.documentId || null;
  if (documentId && !(await tx.document.count({ where: { id: documentId, orderId: order.id, ...CURRENT_DOCUMENT } }))) errors.add('documentId', 'Choose one of the order’s files.');
  errors.throwIfAny();
  return { how: how!, name: '', note, documentId };
}

/** What an agreed change does, inside its step: the list, the price, and everybody who has to know. */
async function agree(tx: Tx, ctx: Ctx, order: OrderState, row: VariationRow, a: Agreement): Promise<{ toSee: number; items: (string | null)[] }> {
  const before = variationLines(row.lines);
  const results = order.stage === 'IN_PROGRESS' ? await applyListChanges(tx, ctx, order, before) : before.map((l) => ({ lineId: l.lineId, applied: false, why: 'The installation was done when the customer agreed.' }));
  const lines = before.map((l, i): VariationLine => ({ ...l, lineId: results[i]!.lineId, applied: results[i]!.applied, ...(results[i]!.why ? { why: results[i]!.why } : { why: undefined }), seen: undefined }));
  const now = nowOf(ctx);
  await tx.variation.update({
    where: { id: row.id },
    // It changes the proposal that is accepted now: one accepted since it was written down does not have it yet.
    data: { state: 'AGREED', quoteId: await acceptedQuoteId(tx, order.id), agreedHow: a.how, agreedName: a.name, agreedNote: a.note, documentId: a.documentId, lines: asJson(lines), settledAt: now, settledById: actorId(ctx) },
  });
  await moveAskedBalance(tx, order, row.priceCents);
  const open = linesToSee(lines);
  const said = [
    `${AGREED_HOW_LABEL[a.how]}${a.name ? `: ${a.name}` : ''}`,
    ...(a.note ? [a.note] : []),
    wordsOf({ description: row.description, lines, priceCents: row.priceCents }),
    ...open.flatMap((l) => [`Still to be seen to on the list: ${variationLineWords(l)}`, ...(l.why ? [l.why] : [])]),
  ].join('\n');
  await log(tx, ctx, order, row, 'agree', `The customer agreed to change ${row.number}`, said, { before: { state: row.state }, after: { state: 'AGREED', how: a.how, name: a.name, note: a.note, lines } });
  await tellOthers(tx, ctx, order, 'variation.agreed', `${order.orderNo}: the customer agreed to change ${row.number}`, `${row.description}\n${variationPriceWords(row.priceCents)}`);
  await tellInvoiceDiffers(tx, ctx, order);
  return { toSee: open.length, items: lines.map((l) => l.equipmentId) };
}

/** What the customer was asked to pay when the job was done changes with the price, as long as they have not paid. */
async function moveAskedBalance(tx: Tx, order: OrderState, byCents: number): Promise<void> {
  if (order.stage !== 'INSTALLED' || byCents === 0) return;
  const { balanceAskedCents } = await tx.opsJob.findUniqueOrThrow({ where: { orderId: order.id }, select: { balanceAskedCents: true } });
  if (balanceAskedCents !== null) await tx.opsJob.update({ where: { orderId: order.id }, data: { balanceAskedCents: Math.max(0, balanceAskedCents + byCents) } });
}

/** The salesperson and the managers hear of it from operations; operations hears of it when the customer did it themselves. */
async function tellOthers(tx: Tx, ctx: Ctx, order: OrderState, type: string, title: string, body: string): Promise<void> {
  await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], { type, title, body, href: orderPlace(order.id), orderId: order.id });
  if (ctx.actor.kind !== 'user') await notifyRoles(tx, ctx, ['OPS'], { type, title, body, href: jobPlace(order.id), orderId: order.id });
}

/** Operations notes that the customer has agreed, and how. From now on the change counts. */
export async function agreeVariation(ctx: Ctx, input: AgreedInput & { variationId: string }): Promise<{ toSee: number }> {
  requireOps(ctx);
  const { items, toSee } = await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockVariation(tx, input.variationId);
    mustBeOpen(row);
    return agree(tx, ctx, order, row, await checkedAgreement(tx, order, input));
  });
  await keepStockForJobs(ctx, items);
  return { toSee };
}

/** The customer answers on their own page. The caller has made sure that the page is theirs. */
export async function answerVariation(ctx: Ctx, input: { orderId: string; variationId: string; agreed: boolean; name: string; note?: string }): Promise<void> {
  const errors = new FieldErrors();
  const name = input.name.trim().replace(/\s+/g, ' ');
  const note = (input.note ?? '').trim().slice(0, 1000);
  if (input.agreed && name.length < 2) errors.add('name', 'Type your name to agree.');
  else if (name.length > 120) errors.add('name', 'Use at most 120 characters.');
  errors.throwIfAny();
  const items = await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockVariation(tx, input.variationId);
    if (order.id !== input.orderId) throw new NotFoundError('This change is no longer on the order.');
    mustBeOpen(row);
    if (input.agreed) return (await agree(tx, ctx, order, row, { how: 'PAGE', name, note, documentId: null })).items;
    await decline(tx, ctx, order, row, name, note);
    return [];
  });
  await keepStockForJobs(ctx, items);
}

async function decline(tx: Tx, ctx: Ctx, order: OrderState, row: VariationRow, name: string, note: string): Promise<void> {
  await tx.variation.update({ where: { id: row.id }, data: { state: 'DECLINED', agreedName: name, agreedNote: note, settledAt: nowOf(ctx), settledById: actorId(ctx) } });
  await log(tx, ctx, order, row, 'decline', `The customer declined change ${row.number}`, [...(note ? [note] : []), row.description].join('\n'), { before: { state: row.state }, after: { state: 'DECLINED', name, note } });
  await tellOthers(tx, ctx, order, 'variation.declined', `${order.orderNo}: the customer declined change ${row.number}`, [...(note ? [note] : []), row.description].join('\n'));
}

/** Operations notes that the customer does not want it. */
export async function declineVariation(ctx: Ctx, input: { variationId: string; note?: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockVariation(tx, input.variationId);
    mustBeOpen(row);
    await decline(tx, ctx, order, row, '', (input.note ?? '').trim().slice(0, 1000));
  });
}

/** Operations takes a change back that the customer has not answered. */
export async function withdrawVariation(ctx: Ctx, input: { variationId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockVariation(tx, input.variationId);
    mustBeOpen(row);
    await tx.variation.update({ where: { id: row.id }, data: { state: 'WITHDRAWN', settledAt: nowOf(ctx), settledById: actorId(ctx) } });
    await log(tx, ctx, order, row, 'withdraw', `Change ${row.number} withdrawn`, row.description, { before: { state: row.state }, after: { state: 'WITHDRAWN' } });
  });
}

/**
 * Takes the answer back: the change waits for the customer again. What an agreed one did to the
 * price is undone, and to the list wherever the list still reads as the change made it; the rest is
 * named. Returns how many lines stay as they are.
 */
export async function reopenVariation(ctx: Ctx, input: { variationId: string }): Promise<{ kept: number }> {
  requireOps(ctx);
  const { items, kept } = await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockVariation(tx, input.variationId);
    const state = variationStateOf(row.state);
    if (state === 'OPEN') throw new ConflictError('This change waits for the customer already.');
    const before = variationLines(row.lines);
    const mine = before.filter((l) => state === 'AGREED' && l.applied);
    const undone = mine.length > 0 && order.stage === 'IN_PROGRESS' ? await applyListChanges(tx, ctx, order, mine.map((l) => ({ ...l, from: l.to, to: l.from }))) : mine.map((l) => ({ lineId: l.lineId, applied: false, why: '' }));
    const keeps = mine.filter((_, i) => !undone[i]!.applied);
    const lines = before.map((l): VariationLine => {
      const i = mine.indexOf(l);
      return { lineId: i >= 0 ? undone[i]!.lineId : l.lineId, equipmentId: l.equipmentId, kind: l.kind, name: l.name, from: l.from, to: l.to };
    });
    await tx.variation.update({ where: { id: row.id }, data: { state: 'OPEN', agreedHow: null, agreedName: '', agreedNote: '', documentId: null, lines: asJson(lines), settledAt: null, settledById: null } });
    if (state === 'AGREED') await moveAskedBalance(tx, order, -row.priceCents);
    const said = [`Before: ${VARIATION_STATE_LABEL[state]}`, row.description, ...keeps.map((l) => `Stays on the list: ${variationLineWords(l)}`)].join('\n');
    await log(tx, ctx, order, row, 'reopen', `Change ${row.number} waits for the customer again`, said, { before: { state: row.state, lines: before }, after: { state: 'OPEN', lines } });
    if (state === 'AGREED') {
      await tellOthers(tx, ctx, order, 'variation.reopened', `${order.orderNo}: change ${row.number} is not agreed after all`, `${row.description}\nIts price does not count any more.`);
      await tellInvoiceDiffers(tx, ctx, order);
    }
    return { items: mine.map((l) => l.equipmentId), kept: keeps.length };
  });
  await keepStockForJobs(ctx, items);
  return { kept };
}

/** Somebody has brought the list in line by hand, or decided that it stays: the change no longer asks for it. */
export async function markVariationSeen(ctx: Ctx, input: { variationId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockVariation(tx, input.variationId);
    const lines = variationLines(row.lines);
    const open = linesToSee(lines);
    if (variationStateOf(row.state) !== 'AGREED' || open.length === 0) return;
    await tx.variation.update({ where: { id: row.id }, data: { lines: asJson(lines.map((l) => (open.includes(l) ? { ...l, seen: true } : l))) } });
    await log(tx, ctx, order, row, 'seen', `The list is in line with change ${row.number}`, `Said by ${actorLabel(ctx)}\n${open.map(variationLineWords).join('\n')}`, { after: { seen: open.map((l) => l.name) } });
  });
}
