// The lead source that is filled in by itself. The way a customer came in often says where they
// are from: what the website sends came from the website, or from a partner who entered the
// customer there. Then nobody has to choose. A lead that was typed in, or came in a file, does
// not say it, and the salesperson chooses when the job is opened. Which way in fills in which
// lead source is for the company to decide, on the page with the lead sources.
import type { DbOrTx, LeadSourceKind, Prisma } from '@bluven/db';
import { actorId, inTx, type Ctx } from '../context';
import { can } from '../domain';
import { FieldErrors, ForbiddenError } from '../errors';
import { audit } from './audit';
import { SOURCE_KEY } from './reference';

/** How a lead from the website says that a partner has entered the customer there. */
export const PARTNER_SOURCE_DETAIL = 'website/partner';

/** What partners enter on the website: a way in of its own within the website's channel. */
const PARTNERS = `${SOURCE_KEY.bluven}/partner`;

/** The way a lead came in: its channel, and within the website's whether a partner entered it. */
const wayIn = (channel: string, detail: string): string => (channel === SOURCE_KEY.bluven && detail === PARTNER_SOURCE_DETAIL ? PARTNERS : channel);

/** Lead sources by the way in, both by their keys. Null: the salesperson chooses. */
type Rules = Record<string, string | null>;

/** The entry of the list that stands for every partner, so that it needs the name of one. */
const PARTNER = 'partner';

/** What holds until the company decides otherwise. A way in that is not named leaves it to the salesperson. */
const DEFAULT_RULES: Rules = { [SOURCE_KEY.bluven]: 'bluven_website', [PARTNERS]: PARTNER };

const KEY = 'leadOriginRules';

async function readRules(db: DbOrTx): Promise<Rules> {
  const value = (await db.setting.findUnique({ where: { key: KEY } }))?.value;
  const stored = typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.entries(value) : [];
  return { ...DEFAULT_RULES, ...Object.fromEntries(stored.filter((rule): rule is [string, string | null] => rule[1] === null || typeof rule[1] === 'string')) };
}

/** Where a customer came from, as far as it is known. */
export interface KnownOrigin {
  id: string;
  label: string;
  /** Who exactly, where that is on record. */
  note: string;
  /** It is a partner, and which one is not written down: the website does not say it. */
  asksWho: boolean;
}

/** What is read of an order to say what is known of its lead source. */
export const ORIGIN_SELECT = {
  openedAt: true,
  leadOrigin: { select: { id: true, key: true, label: true } },
  leadOriginNote: true,
  source: { select: { key: true } },
  sourceDetail: true,
} satisfies Prisma.OrderSelect;

type OriginFacts = Prisma.OrderGetPayload<{ select: typeof ORIGIN_SELECT }>;

/**
 * Tells of any number of orders where the customer came from: what is on record, and for a lead
 * that is still to be opened otherwise what the way it came in says. Null: nobody knows, and
 * whoever opens the job chooses. A lead source that is no longer in use stays on what carries it,
 * and is not filled in any more.
 */
export async function knownOrigins(db: DbOrTx): Promise<(order: OriginFacts) => KnownOrigin | null> {
  const [rules, origins] = [await readRules(db), await db.leadOrigin.findMany({ where: { isActive: true }, select: { id: true, key: true, label: true } })];
  const byKey = new Map(origins.map((o) => [o.key, o]));
  return (order) => {
    const origin = order.leadOrigin ?? (order.openedAt ? undefined : byKey.get(rules[wayIn(order.source.key, order.sourceDetail)] ?? ''));
    return origin ? { id: origin.id, label: origin.label, note: order.leadOriginNote, asksWho: origin.key === PARTNER && !order.leadOriginNote } : null;
  };
}

/** One way in, and the lead source that is filled in for it. */
export interface OriginRule {
  key: string;
  /** The intake channel. */
  channel: string;
  kind: LeadSourceKind;
  /** What partners enter on the website, apart from everything else that comes in through it. */
  partners: boolean;
  /** Null: the salesperson chooses. */
  originId: string | null;
}

/** The order the ways in are listed in: what sends leads by itself first. */
const KINDS: LeadSourceKind[] = ['BLUVEN', 'EXTERNAL', 'CSV', 'MANUAL'];

/** Every way in that is in use, with the lead source it fills in. */
export async function listOriginRules(db: DbOrTx): Promise<OriginRule[]> {
  const [rules, channels, origins] = [
    await readRules(db),
    await db.leadSource.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { key: true, name: true, kind: true } }),
    await db.leadOrigin.findMany({ where: { isActive: true }, select: { id: true, key: true } }),
  ];
  const idOf = (way: string): string | null => origins.find((o) => o.key === rules[way])?.id ?? null;
  return channels
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
    .flatMap((c) => {
      const all = { key: c.key, channel: c.name, kind: c.kind, partners: false, originId: idOf(c.key) };
      return c.key === SOURCE_KEY.bluven ? [all, { ...all, key: PARTNERS, partners: true, originId: idOf(PARTNERS) }] : [all];
    });
}

/**
 * Decides which lead source is filled in for which way in. Null leaves it to the salesperson, and
 * a way in that is not named stays as it is. It counts for the leads that come in from then on,
 * and for those without a lead source that are still to be opened.
 */
export async function setOriginRules(ctx: Ctx, next: Record<string, string | null>): Promise<void> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'config.manage')) throw new ForbiddenError();
  await inTx(ctx.db, async (tx) => {
    const ways = (await listOriginRules(tx)).filter((rule) => next[rule.key] !== undefined && (next[rule.key] || null) !== rule.originId);
    if (ways.length === 0) return;
    const origins = await tx.leadOrigin.findMany({ where: { isActive: true }, select: { id: true, key: true, label: true } });
    const errors = new FieldErrors();
    const chosen = ways.map((rule) => {
      const origin = next[rule.key] ? origins.find((o) => o.id === next[rule.key]) : null;
      if (origin === undefined) errors.add(`rule.${rule.key}`, 'Choose a lead source that is in use.');
      return { rule, origin: origin ?? null };
    });
    errors.throwIfAny();
    const said = (id: string | null): string | null => origins.find((o) => o.id === id)?.label ?? null;
    const value: Prisma.InputJsonObject = { ...(await readRules(tx)), ...Object.fromEntries(chosen.map(({ rule, origin }) => [rule.key, origin?.key ?? null])) };
    await tx.setting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedById: actorId(ctx) }, update: { value, updatedById: actorId(ctx) } });
    await audit(tx, ctx, {
      action: 'lead_origin.rules',
      entityType: 'Setting',
      entityId: KEY,
      summary: 'Updated which lead source is filled in by itself',
      before: Object.fromEntries(chosen.map(({ rule }) => [rule.key, said(rule.originId)])),
      after: Object.fromEntries(chosen.map(({ rule, origin }) => [rule.key, origin?.label ?? null])),
    });
  });
}
