// What a job needs from somebody outside, as one table: the approval of the connection, the
// platform for the certificates, the federal rebate and the certificate of compliance, which every
// job has and which are kept on the job itself; and whatever else a network, an authority or a
// retailer asks for, kept as rows of their own. Which of those a job gets by itself is set for
// each state; the rest is added by hand.
import type { DbOrTx, Tx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, inTx, nowOf, requireUser, type Ctx } from '../context';
import {
  FORMALITY_KIND_LABEL,
  FORMALITY_STATE_LABEL,
  can,
  formalityDueBy,
  formalityKindOf,
  formalityName,
  formalityStateOf,
  formalityStep,
  formatDateOnly,
  todayDateOnly,
  type FormalityFacts,
  type FormalityKind,
  type FormalityState,
  type FormalityStep,
} from '../domain';
import { FieldErrors, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { getOperationsSettings, type AuState, type OperationsSettings } from './notices';
import { lockForOperations } from './operations';

const WITH_OPERATIONS = ['IN_PROGRESS', 'INSTALLED', 'COMPLETED'] as const;
const requireOps = (ctx: Ctx): void => {
  if (!can(requireUser(ctx), 'ops.handoffs')) throw new ForbiddenError('Only operations can do this.');
};

const FORMALITY_SELECT = { id: true, orderId: true, kind: true, title: true, party: true, reference: true, state: true, appliedOn: true, doneOn: true, waitDays: true, note: true } as const;
type FormalityRow = { id: string; orderId: string; kind: string; title: string; party: string; reference: string; state: string; appliedOn: Date | null; doneOn: Date | null; waitDays: number | null; note: string };

/** What the rules read of a row. */
export function formalityFacts(r: Pick<FormalityRow, 'kind' | 'title' | 'state' | 'appliedOn' | 'waitDays'>, settings: Pick<OperationsSettings, 'waits'>): FormalityFacts {
  const state = formalityStateOf(r.state) ?? 'TODO';
  return { kind: formalityKindOf(r.kind) ?? 'OTHER', title: r.title, state, appliedOn: r.appliedOn, by: formalityDueBy({ state, appliedOn: r.appliedOn, waitDays: r.waitDays }, settings.waits.formality) };
}

/** The formalities of several jobs, for their lists of things to do. */
export async function formalitiesOfJobs(db: DbOrTx, orderIds: readonly string[], settings: Pick<OperationsSettings, 'waits'>): Promise<Map<string, FormalityFacts[]>> {
  const rows = orderIds.length === 0 ? [] : await db.formality.findMany({ where: { orderId: { in: [...orderIds] } }, select: FORMALITY_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const byOrder = new Map<string, FormalityFacts[]>();
  for (const r of rows) byOrder.set(r.orderId, [...(byOrder.get(r.orderId) ?? []), formalityFacts(r, settings)]);
  return byOrder;
}

export interface FormalityView {
  id: string;
  kind: FormalityKind;
  /** Its own name, or that of its kind. */
  name: string;
  title: string;
  party: string;
  reference: string;
  state: FormalityState;
  appliedOn: Date | null;
  doneOn: Date | null;
  /** Working days it may take. Null: as the settings have it. Zero: no limit. */
  waitDays: number | null;
  /** The day it should have come through by. */
  by: Date | null;
  note: string;
  step: FormalityStep | null;
}

export async function listFormalities(db: DbOrTx, orderId: string, at: { installed: boolean; today: Date; settings: Pick<OperationsSettings, 'waits'> }): Promise<FormalityView[]> {
  const rows = await db.formality.findMany({ where: { orderId }, select: FORMALITY_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  return rows.map((r) => {
    const facts = formalityFacts(r, at.settings);
    return { id: r.id, kind: facts.kind, name: formalityName(facts), title: r.title, party: r.party, reference: r.reference, state: facts.state, appliedOn: r.appliedOn, doneOn: r.doneOn, waitDays: r.waitDays, by: facts.by, note: r.note, step: formalityStep(facts, at) };
  });
}

// ---------------------------------------------------------------------------
// Keeping the rows
// ---------------------------------------------------------------------------

/**
 * Puts on a job what the settings say a job in its state needs, when operations accepts the order.
 * What the job has already is left alone, so an order that is accepted again gets nothing twice.
 */
export async function startFormalities(tx: Tx, ctx: Ctx, orderId: string): Promise<void> {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { property: { select: { state: true } }, formalities: { select: { kind: true } } } });
  const wanted = (await getOperationsSettings(tx)).formalitiesByState[order.property.state.trim().toUpperCase() as AuState] ?? [];
  const has = new Set(order.formalities.map((f) => f.kind));
  const missing = wanted.filter((kind) => !has.has(kind));
  if (missing.length > 0) await tx.formality.createMany({ data: missing.map((kind) => ({ id: newId('fml'), orderId, kind, createdAt: nowOf(ctx), createdById: actorId(ctx) })) });
}

export interface FormalityInput {
  kind: string;
  title?: string;
  party?: string;
  reference?: string;
  state?: string;
  appliedOn?: Date | null;
  doneOn?: Date | null;
  /** Null: as the settings have it. Zero: no limit. */
  waitDays?: number | null;
  note?: string;
}

/** Checks what was typed about one, and adds the days that follow from how it stands. */
function checked(ctx: Ctx, input: FormalityInput): Omit<FormalityRow, 'id' | 'orderId'> {
  const errors = new FieldErrors();
  const today = todayDateOnly(nowOf(ctx), getConfig().timeZone);
  const text = (field: 'title' | 'party' | 'reference' | 'note', most: number): string => {
    const value = (input[field] ?? '').trim();
    if (value.length > most) errors.add(field, `Use at most ${most} characters.`);
    return value;
  };
  const kind = formalityKindOf(input.kind);
  if (!kind) errors.add('kind', 'Choose what it is.');
  const title = text('title', 120);
  if (kind === 'OTHER' && !title) errors.add('title', 'Say what it is.');
  const state = formalityStateOf(input.state || 'TODO');
  if (!state) errors.add('state', 'Choose how it stands.');
  if (input.appliedOn && input.appliedOn > today) errors.add('appliedOn', 'This day is still to come.');
  if (input.doneOn && input.doneOn > today) errors.add('doneOn', 'This day is still to come.');
  if (input.appliedOn && input.doneOn && input.doneOn < input.appliedOn) errors.add('doneOn', 'It cannot be settled before it was applied for.');
  if (input.waitDays != null && (!Number.isInteger(input.waitDays) || input.waitDays < 0 || input.waitDays > 250)) errors.add('waitDays', 'Enter a whole number of working days between 0 and 250, or leave it empty.');
  const words = { title, party: text('party', 120), reference: text('reference', 100), note: text('note', 2000) };
  errors.throwIfAny();
  const applied = state === 'APPLIED' || state === 'DONE';
  return {
    kind: kind!,
    ...words,
    state: state!,
    // What is settled may never have been applied for: a day is only put in by itself where the step is that it was.
    appliedOn: applied ? (input.appliedOn ?? (state === 'APPLIED' ? today : null)) : null,
    doneOn: state === 'DONE' ? (input.doneOn ?? today) : null,
    waitDays: input.waitDays ?? null,
  };
}

/** What the timeline says about how one stands. */
function words(f: Pick<FormalityRow, 'state' | 'party' | 'reference' | 'appliedOn' | 'doneOn' | 'note'>): string {
  const stands =
    f.state === 'DONE' && f.doneOn ? `Settled on ${formatDateOnly(f.doneOn)}` : f.state === 'APPLIED' && f.appliedOn ? `Applied for on ${formatDateOnly(f.appliedOn)}` : FORMALITY_STATE_LABEL[f.state as FormalityState];
  return [stands, ...(f.party ? [`With: ${f.party}`] : []), ...(f.reference ? [`Their number: ${f.reference}`] : []), ...(f.note ? [f.note] : [])].join('\n');
}

const nameOf = (r: Pick<FormalityRow, 'kind' | 'title'>): string => formalityName({ kind: formalityKindOf(r.kind) ?? 'OTHER', title: r.title });

/** Adds something a job needs from outside. */
export async function addFormality(ctx: Ctx, input: FormalityInput & { orderId: string }): Promise<{ id: string }> {
  requireOps(ctx);
  const data = checked(ctx, input);
  return inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, [...WITH_OPERATIONS]);
    const id = newId('fml');
    await tx.formality.create({ data: { id, orderId: order.id, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
    const name = nameOf(data);
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: `Formality added: ${name}`, body: words(data), opsSide: true });
    await audit(tx, ctx, { action: 'formality.create', entityType: 'Formality', entityId: id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: formality added: ${name}`, after: data });
    return { id };
  });
}

async function lockFormality(tx: Tx, formalityId: string) {
  const before = await tx.formality.findUnique({ where: { id: formalityId }, select: { orderId: true } });
  if (!before) throw new NotFoundError('This is no longer on the list.');
  const order = await lockForOperations(tx, before.orderId, [...WITH_OPERATIONS]);
  const row = await tx.formality.findUnique({ where: { id: formalityId }, select: FORMALITY_SELECT });
  if (!row) throw new NotFoundError('This is no longer on the list.');
  return { order, row };
}

/** Changes one: how it stands, whom it is with, its number and its days. Every state can be gone back to. */
export async function updateFormality(ctx: Ctx, input: Omit<FormalityInput, 'kind'> & { formalityId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockFormality(tx, input.formalityId);
    const data = checked(ctx, { ...row, ...input, kind: row.kind });
    const same = (Object.keys(data) as (keyof typeof data)[]).every((key) => (data[key] instanceof Date || row[key] instanceof Date ? (data[key] as Date | null)?.getTime() === (row[key] as Date | null)?.getTime() : data[key] === row[key]));
    if (same) return;
    await tx.formality.update({ where: { id: row.id }, data });
    const name = nameOf(data);
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: `Formality updated: ${name}`, body: words(data), opsSide: true });
    await audit(tx, ctx, { action: 'formality.update', entityType: 'Formality', entityId: row.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: formality updated: ${name}`, before: row, after: data });
  });
}

/** Takes one off the job again that was put on it by mistake. */
export async function removeFormality(ctx: Ctx, input: { formalityId: string }): Promise<void> {
  requireOps(ctx);
  await inTx(ctx.db, async (tx) => {
    const { order, row } = await lockFormality(tx, input.formalityId);
    await tx.formality.delete({ where: { id: row.id } });
    const name = nameOf(row);
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: `Formality taken off: ${name}`, body: words(row), opsSide: true });
    await audit(tx, ctx, { action: 'formality.delete', entityType: 'Formality', entityId: row.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: formality taken off: ${name}`, before: row });
  });
}

/** What the settings can put on a job by itself, with its name. */
export const FORMALITY_CHOICES = (Object.keys(FORMALITY_KIND_LABEL) as FormalityKind[]).filter((kind) => kind !== 'OTHER').map((kind) => ({ kind, label: FORMALITY_KIND_LABEL[kind] }));
