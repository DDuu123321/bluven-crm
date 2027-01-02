// The pricing calculator: the company's standard figures, and the calculation kept for an order.
// For managers and finance only: it shows what we buy for, what sales earn and what is left of a
// job. Nothing of it goes on the order's timeline, which sales and operations read. The audit log
// has every change.
import type { DbOrTx, Prisma } from '@bluven/db';
import { actorId, inTx, nowOf, type Ctx, type UserActor } from '../context';
import { getConfig } from '../config';
import {
  agreedTotalCents,
  PRICED_CATEGORIES,
  PRICING_PROBLEM_LABEL,
  STANDARD_NUMBERS,
  batteryPriceInDoubt,
  dateOnlyString,
  equipmentOf,
  formatDollars,
  fullName,
  localDateString,
  priceJob,
  pricingInputsFrom,
  pricingLimit,
  pricingStandardFrom,
  rebateApplies,
  recordedCosts,
  seesPricing,
  startPricing,
  withEquipment,
  withRecordedCosts,
  type EquipmentChoice,
  type LeadDetails,
  type OrderStage,
  type PricedCategory,
  type PricedEquipment,
  type PricedOrder,
  type PricingInputs,
  type PricingOutcome,
  type PricingStandard,
  type RebateBasis,
  type RecordedCosts,
  type SideState,
} from '../domain';
import { FieldErrors, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { audit } from './audit';
import { loadJobCost } from './costs';
import { listEquipment, type EquipmentRow } from './purchasing';
import { searchWhere, visibleOrdersWhere, type Paged } from './queries';
import { latestQuoteReading } from './quotelist';
import { AGREED_PRICE } from './reference';

function requirePricing(ctx: Ctx): UserActor {
  if (ctx.actor.kind !== 'user' || !seesPricing(ctx.actor)) throw new ForbiddenError();
  return ctx.actor;
}

// ---------------------------------------------------------------------------
// The standard figures
// ---------------------------------------------------------------------------

const KEY = 'pricing';

async function loadStandard(db: DbOrTx): Promise<PricingStandard> {
  return pricingStandardFrom((await db.setting.findUnique({ where: { key: KEY } }))?.value);
}

export async function getPricingStandard(ctx: Ctx): Promise<PricingStandard> {
  requirePricing(ctx);
  return loadStandard(ctx.db);
}

/** Changes the standard figures. A calculation that was saved for an order keeps the figures it was saved with. */
export async function updatePricingStandard(ctx: Ctx, next: PricingStandard): Promise<PricingStandard> {
  requirePricing(ctx);
  const errors = new FieldErrors();
  for (const key of STANDARD_NUMBERS) {
    const [value, most] = [next[key], pricingLimit(key)];
    if (value !== null && !(value >= 0 && value <= most)) errors.add(key, `Enter a figure from 0 to ${most.toLocaleString('en-AU')}.`);
  }
  errors.throwIfAny();
  return inTx(ctx.db, async (tx) => {
    const before = await loadStandard(tx);
    const saved = pricingStandardFrom(next);
    const value = saved as unknown as Prisma.InputJsonValue;
    await tx.setting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedById: actorId(ctx) }, update: { value, updatedById: actorId(ctx) } });
    await audit(tx, ctx, { action: 'pricing.standard', entityType: 'Setting', entityId: KEY, summary: 'Updated the standard figures for pricing', before, after: saved });
    return saved;
  });
}

// ---------------------------------------------------------------------------
// The equipment a calculation is filled in from
// ---------------------------------------------------------------------------

/** The panels, batteries and inverters of the catalogue, those that are switched off too. */
async function loadCatalogue(db: DbOrTx): Promise<EquipmentRow[]> {
  const wanted: readonly string[] = PRICED_CATEGORIES;
  return (await listEquipment(db, { all: true })).filter((e) => wanted.includes(e.category));
}

/** As much of an entry as a calculation goes by, which is what the page is given. */
const pricedOf = ({ id, category, name, priceCents, watts, usableWh, nominalWh }: EquipmentRow): PricedEquipment => ({ id, category, name, priceCents, watts, usableWh, nominalWh });

/** The models a calculation can choose from: the panels, batteries and inverters that can be chosen today. */
export async function listPricedEquipment(ctx: Ctx): Promise<PricedEquipment[]> {
  requirePricing(ctx);
  return (await loadCatalogue(ctx.db)).filter((e) => e.isActive).map(pricedOf);
}

export interface KnownEquipment {
  /** One model of each kind, with how many the job has. */
  choice: EquipmentChoice;
  /** Where it is from: the job's list, or while there is none, the quote the customer accepted as it was read. Null: nothing is known. */
  from: 'LIST' | 'QUOTE' | null;
  /** The kinds of which the job has several models. The choice has the one there is the most of, and none of the others. */
  several: PricedCategory[];
}

/**
 * What an order is known to have: the goods on its list that are in the catalogue. Before operations
 * have accepted it there is no list; then it is what the reading of its latest submission's quote
 * matched to the catalogue.
 */
async function knownEquipment(db: DbOrTx, orderId: string, catalogue: readonly PricedEquipment[]): Promise<KnownEquipment> {
  const lines = await db.jobEquipment.findMany({ where: { orderId }, select: { kind: true, equipmentId: true, quantity: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const things: { kind: string; equipmentId: string | null; quantity: number }[] = lines.length > 0 ? lines : ((await latestQuoteReading(db, orderId))?.items ?? []);
  const { choice, several } = equipmentOf(
    things.flatMap((thing) => (thing.kind === 'GOODS' && thing.equipmentId ? [{ id: thing.equipmentId, count: thing.quantity }] : [])),
    catalogue,
  );
  const found = PRICED_CATEGORIES.some((category) => choice[category]);
  return { choice, from: !found ? null : lines.length > 0 ? 'LIST' : 'QUOTE', several };
}

// ---------------------------------------------------------------------------
// The calculation of an order
// ---------------------------------------------------------------------------

const PRICED = {
  id: true,
  orderNo: true,
  stage: true,
  sideState: true,
  leadDetails: true,
  hasRebate: true,
  jobDoneAt: true,
  customer: { select: { firstName: true, lastName: true } },
  property: { select: { postcode: true } },
  opsJob: { select: { installDate: true, commissionedOn: true, rebateAmountCents: true } },
  // The accepted proposal, otherwise the latest one.
  quotes: { orderBy: [{ isAccepted: 'desc' }, { version: 'desc' }], take: 1, select: { version: true, isAccepted: true, acceptedAt: true, dcWatts: true, storageWh: true, ...AGREED_PRICE } },
  pricing: { select: { inputs: true, savedAt: true, savedBy: { select: { name: true } } } },
} satisfies Prisma.OrderSelect;
type Priced = Prisma.OrderGetPayload<{ select: typeof PRICED }>;

/** What the order says about the job: the proposal, or before there is one with a size, what the customer asked for. */
function factsOf(o: Priced): PricedOrder {
  const quote = o.quotes[0];
  const lead = (o.leadDetails ?? {}) as LeadDetails;
  const quoted = !!(quote?.dcWatts || quote?.storageWh);
  const asked = lead.components ?? [];
  return {
    pvWatts: quoted ? quote!.dcWatts : lead.systemKw ? Math.round(lead.systemKw * 1000) : null,
    batteryKwh: quoted ? (quote!.storageWh ? quote!.storageWh / 1000 : null) : (lead.batteryKwh ?? null),
    batteryOnly: asked.includes('Battery') && !asked.includes('Solar'),
    totalPrice: agreedTotalCents(quote) ? agreedTotalCents(quote)! / 100 : null,
    postcode: o.property.postcode,
    rebate: rebateApplies(o.hasRebate),
  };
}

/** The day the job was switched on, or is to be installed, as far as it is known. Null: no date yet. */
const installedOn = (o: Priced): string | null => {
  const day = o.opsJob?.commissionedOn ?? o.opsJob?.installDate;
  return day ? dateOnlyString(day) : o.jobDoneAt ? localDateString(o.jobDoneAt, getConfig().timeZone) : null;
};

const begin = (o: Priced, standard: PricingStandard, now: Date): PricingInputs => startPricing(standard, installedOn(o) ?? localDateString(now, getConfig().timeZone), factsOf(o));

/**
 * What the rebate in the price of each order was worked out from: the calculation that was saved for
 * it, or without one, the standard figures with the size of the proposal, as they were on the day the
 * customer accepted it. An order with neither is left out: nothing is known of its price.
 */
export async function rebateBasisOf(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, RebateBasis>> {
  const out = new Map<string, RebateBasis>();
  if (orderIds.length === 0) return out;
  const orders = await db.order.findMany({ where: { id: { in: [...orderIds] } }, select: PRICED });
  const standard = await loadStandard(db);
  for (const o of orders) {
    if (!rebateApplies(o.hasRebate)) continue;
    const accepted = o.quotes[0]?.isAccepted ? o.quotes[0].acceptedAt : null;
    if (o.pricing) out.set(o.id, pricingInputsFrom(o.pricing.inputs));
    else if (accepted) out.set(o.id, startPricing(standard, localDateString(accepted, getConfig().timeZone), factsOf(o)));
  }
  return out;
}

export interface OrderPricingView {
  /** The figures that were saved for the order, otherwise the same as `fresh`. */
  inputs: PricingInputs;
  /**
   * Begun anew: the standard figures, with the size, the price, the zone and the day of the order;
   * then what the catalogue says of the equipment the job is known to have; then the costs on record.
   */
  fresh: PricingInputs;
  /** `by` is empty when the CRM does not know who it was. */
  saved: { at: Date; by: string } | null;
  standard: PricingStandard;
  /** The proposal that size and price come from. */
  quote: { version: number; accepted: boolean } | null;
  facts: PricedOrder;
  /** `YYYY-MM-DD`. Null: no date yet, so today counts. */
  installedOn: string | null;
  /** What operations noted for the rebate. */
  notedRebateCents: number | null;
  /** What the job costs as far as that is on record. Null before operations has accepted it. */
  recorded: RecordedCosts | null;
  /** The equipment the job is known to have, which a calculation begun anew is filled in from. */
  equipment: KnownEquipment;
  /** The models to choose from, and those the calculation has although they are switched off. */
  catalogue: PricedEquipment[];
}

export async function getOrderPricing(ctx: Ctx, orderId: string): Promise<OrderPricingView> {
  const actor = requirePricing(ctx);
  const order = await ctx.db.order.findFirst({ where: { AND: [{ id: orderId }, visibleOrdersWhere(actor)] }, select: PRICED });
  if (!order) throw new NotFoundError('Order not found.');
  const [standard, cost, catalogue] = await Promise.all([loadStandard(ctx.db), loadJobCost(ctx.db, orderId), loadCatalogue(ctx.db)]);
  const equipment = await knownEquipment(ctx.db, orderId, catalogue);
  const recorded = cost && recordedCosts(cost);
  // Each of the three overrules the one before it: the standard figures, the catalogue, the costs on record.
  const listed = withEquipment(begin(order, standard, nowOf(ctx)), equipment.choice, catalogue).inputs;
  const fresh = recorded ? withRecordedCosts(listed, recorded).inputs : listed;
  const inputs = order.pricing ? pricingInputsFrom(order.pricing.inputs) : fresh;
  const chosen = new Set(PRICED_CATEGORIES.flatMap((category) => [inputs.equipment[category]?.id, fresh.equipment[category]?.id]));
  const quote = order.quotes[0];
  return {
    inputs,
    fresh,
    saved: order.pricing && { at: order.pricing.savedAt, by: order.pricing.savedBy?.name ?? '' },
    standard,
    quote: quote ? { version: quote.version, accepted: quote.isAccepted } : null,
    facts: factsOf(order),
    installedOn: installedOn(order),
    notedRebateCents: order.opsJob?.rebateAmountCents ?? null,
    recorded,
    equipment,
    catalogue: catalogue.filter((e) => e.isActive || chosen.has(e.id)).map(pricedOf),
  };
}

/** Keeps a calculation for an order, with every figure it was made from. Only one that can be worked out. */
export async function saveOrderPricing(ctx: Ctx, orderId: string, figures: unknown): Promise<void> {
  const actor = requirePricing(ctx);
  const inputs = pricingInputsFrom(figures);
  const outcome = priceJob(inputs);
  if (!outcome.ok) throw new ValidationError(PRICING_PROBLEM_LABEL[outcome.why]);
  await inTx(ctx.db, async (tx) => {
    const order = await tx.order.findFirst({ where: { AND: [{ id: orderId }, visibleOrdersWhere(actor)] }, select: { orderNo: true, pricing: { select: { inputs: true } } } });
    if (!order) throw new NotFoundError('Order not found.');
    const saved = { inputs: inputs as unknown as Prisma.InputJsonValue, savedAt: nowOf(ctx), savedById: actor.id };
    await tx.orderPricing.upsert({ where: { orderId }, create: { orderId, ...saved }, update: saved });
    await audit(tx, ctx, { action: 'pricing.save', entityType: 'Order', entityId: orderId, orderId, summary: `${order.orderNo}: saved the pricing, the customer pays ${formatDollars(outcome.result.price)}`, before: order.pricing?.inputs, after: inputs });
  });
}

export interface OrderPricingRow {
  orderId: string;
  orderNo: string;
  customerName: string;
  stage: OrderStage;
  sideState: SideState;
  inputs: PricingInputs;
  outcome: PricingOutcome;
  /** When it was saved for the order. Null: worked out with the standard figures. */
  savedAt: Date | null;
  /** The battery is of another size than the one its price is for. */
  batteryPriceInDoubt: boolean;
}

/**
 * The orders with a price or a saved calculation, and what each leaves, the newest enquiry first.
 * Lost and cancelled ones only turn up in a search.
 */
export async function listOrderPricing(ctx: Ctx, filter: { q?: string | null; page?: number } = {}): Promise<Paged<OrderPricingRow>> {
  const actor = requirePricing(ctx);
  const q = filter.q?.trim();
  const where: Prisma.OrderWhereInput = {
    AND: [visibleOrdersWhere(actor), { OR: [{ pricing: { isNot: null } }, { quotes: { some: { totalCents: { gt: 0 } } } }] }, q ? searchWhere(q) : { sideState: { notIn: ['LOST', 'CANCELLED'] } }],
  };
  const pageSize = 50;
  const total = await ctx.db.order.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(filter.page ?? 1, 1), pageCount);
  const orders = await ctx.db.order.findMany({ where, select: PRICED, orderBy: [{ leadCreatedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize });
  const standard = await loadStandard(ctx.db);
  const now = nowOf(ctx);
  const rows = orders.map((o): OrderPricingRow => {
    const inputs = o.pricing ? pricingInputsFrom(o.pricing.inputs) : begin(o, standard, now);
    return { orderId: o.id, orderNo: o.orderNo, customerName: fullName(o.customer), stage: o.stage, sideState: o.sideState, inputs, outcome: priceJob(inputs), savedAt: o.pricing?.savedAt ?? null, batteryPriceInDoubt: batteryPriceInDoubt(inputs, standard) };
  });
  return { rows, total, page, pageSize, pageCount };
}
