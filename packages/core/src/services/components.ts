// The components of the designs in Pylon, as entries of the catalogue. Operations may add and
// change entries as before: one they have already is recognised and not made twice, and what they
// wrote on it stays.
import { inTx, nowOf, actorId, type Ctx } from '../context';
import { entryFor, lineKey, likelyWattHours, likelyWatts, modelKeyOf, tidyComponentName, withoutStandard, type EquipmentCategory } from '../domain';
import { newId } from '../ids';
import { audit } from './audit';
import { catalogueFor } from './catalogue';
import { LIBRARY_LOCK, joinTheList, mayFillCatalogue, unusedModelFor } from './library';
import { matchWaitingLines } from './matching';

/** A component as Pylon has it. */
export interface PylonComponent {
  /** Its number in Pylon. */
  sku: string;
  kind: EquipmentCategory;
  name: string;
  /** Who makes it and the model number. Empty: not known. */
  brand: string;
  model: string;
}

/** One the company has given a price in Pylon. */
export interface PricedComponent extends PylonComponent {
  /** What one costs the company, without GST. Null: Pylon has no cost for it. */
  costCents: number | null;
}

const MAX_NAME = 120;
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** What the entry is called: with the maker, where Pylon's name leaves it out, and without what the entry says elsewhere. */
function nameOf(c: PylonComponent): string {
  const name = tidyComponentName(tidy(c.name) || tidy(c.model) || c.sku);
  const brand = tidy(c.brand);
  return (brand && !lineKey(name).includes(lineKey(brand)) ? `${brand} ${name}` : name).slice(0, MAX_NAME).trim();
}

const SIZES = { id: true, name: true, category: true, brand: true, model: true, watts: true, nominalWh: true, usableWh: true } as const;

/**
 * Takes components into the catalogue. One that is there already, by its number in Pylon, as an
 * entry operations wrote by hand (see entryFor), or as one of all the models there are, is not added
 * again: it learns its number in Pylon, and the maker, the model and the sizes nobody has entered.
 * Returns the names of what was added and of what was recognised. The lines of jobs that wait for
 * an entry are looked at again afterwards.
 */
export async function takeInComponents(ctx: Ctx, components: readonly PylonComponent[]): Promise<{ added: string[]; recognised: string[] }> {
  mayFillCatalogue(ctx);
  const out = { added: [] as string[], recognised: [] as string[] };
  for (const c of components) {
    await inTx(ctx.db, async (tx) => {
      // One at a time: two reads of the same design do not add the component twice.
      await tx.$executeRaw(LIBRARY_LOCK);
      const facts = { brand: tidy(c.brand).slice(0, MAX_NAME), model: withoutStandard(tidy(c.model)).slice(0, MAX_NAME) };
      const known = await tx.equipment.findUnique({ where: { pylonSku: c.sku }, select: { id: true, brand: true, model: true } });
      if (known) {
        const next = { brand: known.brand || facts.brand, model: known.model || facts.model };
        if (next.brand !== known.brand || next.model !== known.model) await tx.equipment.update({ where: { id: known.id }, data: { ...next, modelKey: modelKeyOf(next.model) } });
        return;
      }
      const name = nameOf(c);
      const sizes = { watts: c.kind === 'PANEL' ? (likelyWatts(c.name) ?? likelyWatts(c.model)) : null, wattHours: c.kind === 'BATTERY' ? likelyWattHours(c.name) : null };
      const words = `${name} ${c.model}`;
      const own = (await catalogueFor(tx, [])).filter((e) => !e.pylonSku && (e.category === c.kind || e.category === 'OTHER' || c.kind === 'OTHER'));
      // By its name also when it is switched off: it is not to come back as a second entry.
      const found = own.find((e) => [lineKey(name), lineKey(c.name)].includes(lineKey(e.name)) || (!!e.modelKey && e.modelKey === modelKeyOf(c.model))) ?? entryFor(words, own) ?? (await unusedModelFor(tx, { category: c.kind, name, ...facts }));
      if (found) {
        const entry = await tx.equipment.findUniqueOrThrow({ where: { id: found.id }, select: SIZES });
        const model = entry.model || facts.model;
        const learned = {
          brand: entry.brand || facts.brand,
          model,
          ...(entry.category === 'PANEL' && entry.watts === null ? { watts: sizes.watts } : {}),
          ...(entry.category === 'BATTERY' && entry.nominalWh === null && (entry.usableWh === null || (sizes.wattHours ?? 0) >= entry.usableWh) ? { nominalWh: sizes.wattHours } : {}),
        };
        await tx.equipment.update({ where: { id: entry.id }, data: { pylonSku: c.sku, ...learned, modelKey: modelKeyOf(model), inUse: true } });
        await joinTheList(tx, entry.id);
        await audit(tx, ctx, { action: 'equipment.update', entityType: 'Equipment', entityId: entry.id, summary: `${entry.name} in the catalogue is ${tidy(c.name) || name} in Pylon`, after: { pylonSku: c.sku, ...learned } });
        out.recognised.push(entry.name);
        return;
      }
      const taken = (await tx.equipment.count({ where: { name: { equals: name, mode: 'insensitive' } } })) > 0;
      const data = { category: c.kind, name: taken ? `${name.slice(0, MAX_NAME - 43)} (${(facts.model || c.sku).slice(0, 40)})` : name, pylonSku: c.sku, ...facts, watts: sizes.watts, nominalWh: sizes.wattHours };
      const id = newId('eqp');
      await tx.equipment.create({ data: { id, ...data, modelKey: modelKeyOf(facts.model), createdAt: nowOf(ctx), createdById: actorId(ctx) } });
      await audit(tx, ctx, { action: 'equipment.create', entityType: 'Equipment', entityId: id, summary: `Added ${data.name} to the catalogue from Pylon`, after: data });
      out.added.push(data.name);
    });
  }
  if (out.added.length + out.recognised.length > 0) await matchWaitingLines(ctx);
  return out;
}

/**
 * The components the company has given a price in Pylon are those it works with: they are taken into
 * the catalogue like those of the designs, and an entry without a purchase price gets what Pylon has
 * as its cost. A price operations entered stays. Returns also how many prices were filled in.
 */
export async function takeInPrices(ctx: Ctx, priced: readonly PricedComponent[]): Promise<{ added: string[]; recognised: string[]; prices: number }> {
  const taken = await takeInComponents(ctx, priced);
  let prices = 0;
  for (const { sku, costCents } of priced) {
    if (costCents === null || !Number.isInteger(costCents) || costCents <= 0 || costCents > 100_000_000) continue;
    const entry = await ctx.db.equipment.findFirst({ where: { pylonSku: sku, priceCents: null }, select: { id: true, name: true } });
    if (!entry || (await ctx.db.equipment.updateMany({ where: { id: entry.id, priceCents: null }, data: { priceCents: costCents } })).count === 0) continue;
    await audit(ctx.db, ctx, { action: 'equipment.update', entityType: 'Equipment', entityId: entry.id, summary: `The purchase price of ${entry.name} was taken from Pylon`, after: { priceCents: costCents } });
    prices++;
  }
  return { ...taken, prices };
}
