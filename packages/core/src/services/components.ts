// The components of the designs in Pylon, as entries of the catalogue. Operations may add and
// change entries as before: one they have already is recognised and not made twice, and what they
// wrote on it stays.
import { inTx, nowOf, actorId, type Ctx } from '../context';
import { can, entryFor, lineKey, likelyWattHours, likelyWatts, type EquipmentCategory } from '../domain';
import { ForbiddenError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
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

const MAX_NAME = 120;
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** What the entry is called: with the maker, where Pylon's name leaves it out. */
function nameOf(c: PylonComponent): string {
  const name = tidy(c.name) || tidy(c.model) || c.sku;
  const brand = tidy(c.brand);
  return (brand && !lineKey(name).includes(lineKey(brand)) ? `${brand} ${name}` : name).slice(0, MAX_NAME).trim();
}

/**
 * Takes components into the catalogue. One that is there already, by its number in Pylon or as
 * an entry operations wrote by hand (see entryFor), is not added again: it learns the maker, the
 * model and the sizes nobody has entered. Returns the names of what was added and of what was
 * recognised. The lines of jobs that wait for an entry are looked at again afterwards.
 */
export async function takeInComponents(ctx: Ctx, components: readonly PylonComponent[]): Promise<{ added: string[]; recognised: string[] }> {
  if (ctx.actor.kind === 'user' && !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can change the catalogue.');
  const out = { added: [] as string[], recognised: [] as string[] };
  for (const c of components) {
    await inTx(ctx.db, async (tx) => {
      // One at a time: two reads of the same design do not add the component twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(760210)`;
      const facts = { brand: tidy(c.brand).slice(0, MAX_NAME), model: tidy(c.model).slice(0, MAX_NAME) };
      const known = await tx.equipment.findUnique({ where: { pylonSku: c.sku }, select: { id: true, brand: true, model: true } });
      if (known) {
        const next = { brand: facts.brand || known.brand, model: facts.model || known.model };
        if (next.brand !== known.brand || next.model !== known.model) await tx.equipment.update({ where: { id: known.id }, data: next });
        return;
      }
      const name = nameOf(c);
      const sizes = { watts: c.kind === 'PANEL' ? (likelyWatts(name) ?? likelyWatts(c.model)) : null, wattHours: c.kind === 'BATTERY' ? likelyWattHours(name) : null };
      const entries = await tx.equipment.findMany({ select: { id: true, name: true, model: true, category: true, isActive: true, pylonSku: true, watts: true, nominalWh: true, usableWh: true } });
      const byHand = entries.filter((e) => !e.pylonSku && (e.category === c.kind || e.category === 'OTHER' || c.kind === 'OTHER'));
      // By its name also when it is switched off: it is not to come back as a second entry.
      const entry = byHand.find((e) => lineKey(e.name) === lineKey(name) || lineKey(e.name) === lineKey(c.name)) ?? entryFor(`${name} ${c.model}`, byHand);
      if (entry) {
        const learned = { ...facts, ...(entry.category === 'PANEL' && entry.watts === null ? { watts: sizes.watts } : {}), ...(entry.category === 'BATTERY' && entry.nominalWh === null && (entry.usableWh === null || (sizes.wattHours ?? 0) >= entry.usableWh) ? { nominalWh: sizes.wattHours } : {}) };
        await tx.equipment.update({ where: { id: entry.id }, data: { pylonSku: c.sku, ...learned } });
        await audit(tx, ctx, { action: 'equipment.update', entityType: 'Equipment', entityId: entry.id, summary: `${entry.name} in the catalogue is ${name} in Pylon`, after: { pylonSku: c.sku, ...learned } });
        out.recognised.push(entry.name);
        return;
      }
      const taken = entries.some((e) => lineKey(e.name) === lineKey(name));
      const data = { category: c.kind, name: taken ? `${name.slice(0, MAX_NAME - 43)} (${(facts.model || c.sku).slice(0, 40)})` : name, pylonSku: c.sku, ...facts, watts: sizes.watts, nominalWh: sizes.wattHours };
      const id = newId('eqp');
      await tx.equipment.create({ data: { id, ...data, createdAt: nowOf(ctx), createdById: actorId(ctx) } });
      await audit(tx, ctx, { action: 'equipment.create', entityType: 'Equipment', entityId: id, summary: `Added ${data.name} to the catalogue from Pylon`, after: data });
      out.added.push(data.name);
    });
  }
  if (out.added.length + out.recognised.length > 0) await matchWaitingLines(ctx);
  return out;
}
