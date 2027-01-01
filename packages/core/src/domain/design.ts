// The equipment a design in Pylon lists, and how it meets what was read from the quote made with
// it: the design knows each component and its number exactly, the quote has the rest. Pure
// functions, safe for browser code.
import { storableText } from './format';
import { EQUIPMENT_CATEGORIES, likelyCategory, lineKey, type EquipmentCategory } from './purchasing';
import { entryFor, matchQuoteItems, type CatalogueEntry, type MatchedItem, type QuoteItem } from './quotelist';

/** One component of a design. */
export interface DesignPart {
  /** Its number in Pylon. */
  sku: string;
  kind: EquipmentCategory;
  /** What Pylon calls it in the design. */
  description: string;
  quantity: number;
}

const MAX_QUANTITY = 9999;

/** Reads the parts of a design, as they are stored or as they come in: each component once, with all of it. Null: nothing was said about equipment. */
export function designPartsOf(value: unknown): DesignPart[] | null {
  if (!Array.isArray(value)) return null;
  const parts = new Map<string, DesignPart>();
  for (const v of value) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const sku = typeof o.sku === 'string' ? storableText(o.sku.trim(), 120) : '';
    const quantity = typeof o.quantity === 'number' && Number.isFinite(o.quantity) ? Math.round(o.quantity) : 0;
    if (!sku || quantity < 1) continue;
    const before = parts.get(sku);
    if (before) before.quantity = Math.min(MAX_QUANTITY, before.quantity + quantity);
    else {
      const description = typeof o.description === 'string' ? storableText(o.description.replace(/\s+/g, ' ').trim(), 200).trim() : '';
      parts.set(sku, { sku, kind: (EQUIPMENT_CATEGORIES as readonly string[]).includes(o.kind as string) ? (o.kind as EquipmentCategory) : 'OTHER', description: description || sku, quantity: Math.min(MAX_QUANTITY, quantity) });
    }
  }
  return [...parts.values()].sort((a, b) => EQUIPMENT_CATEGORIES.indexOf(a.kind) - EQUIPMENT_CATEGORIES.indexOf(b.kind));
}

/** An entry of the catalogue as a design's component is looked for: by its number in Pylon first. */
export interface DesignEntry extends CatalogueEntry {
  category: string;
  pylonSku: string | null;
}

/**
 * What was read from the quote, with what its design says of the equipment. A component the quote
 * lists too is that one line, in the quote's words and with the design's number. So are the one
 * component and the one item of the same kind that are left over, one on each side: the same
 * thing in other words. A component the quote does not list is added. What the design does not
 * know, such as work and fees, stays as it was read. Without anything read, the design's
 * components are the list.
 */
export function withDesign(items: readonly QuoteItem[], design: readonly DesignPart[], catalogue: readonly DesignEntry[]): QuoteItem[] {
  if (design.length === 0) return [...items];
  const active = catalogue.filter((c) => c.isActive);
  const byId = new Map(active.map((c) => [c.id, c]));
  const bySku = new Map(active.filter((c) => c.pylonSku).map((c) => [c.pylonSku!, c]));
  const things = matchQuoteItems(items, active).map((item) => ({ item, kind: item.kind === 'GOODS' ? ((item.equipmentId && byId.get(item.equipmentId)?.category) || likelyCategory(item.text)) : null, as: null as QuoteItem | null }));
  type Thing = (typeof things)[number];
  const parts = design.map((part) => ({ part, entry: bySku.get(part.sku) ?? entryFor(part.description, active) }));
  const take = (thing: Thing, { part, entry }: (typeof parts)[number]) => {
    // An entry the quote's own words name is kept: where the catalogue has the thing twice, it is the one operations uses.
    const named = thing.item.equipmentId && entryFor(thing.item.text, active)?.id === thing.item.equipmentId;
    thing.as = { text: thing.item.text, quantity: part.quantity, kind: 'GOODS', catalogueId: named ? thing.item.equipmentId : (entry?.id ?? thing.item.equipmentId) };
  };
  const left = parts.filter((p) => {
    const thing = things.find((t) => t.kind && !t.as && (p.entry ? t.item.equipmentId === p.entry.id : !t.item.equipmentId && lineKey(t.item.text) === lineKey(p.part.description)));
    if (thing) take(thing, p);
    return !thing;
  });
  const added = left.filter((p) => {
    const alike = things.filter((t) => !t.as && t.kind === p.part.kind);
    if (p.part.kind === 'OTHER' || alike.length !== 1 || left.filter((l) => l.part.kind === p.part.kind).length !== 1) return true;
    take(alike[0]!, p);
    return false;
  });
  return [
    ...things.flatMap(({ item, as }): QuoteItem[] => (as ? [as] : (item.parts ?? [item]).map((line) => ({ text: line.text, quantity: line.quantity, kind: item.kind, catalogueId: item.equipmentId })))),
    ...added.map(({ part, entry }): QuoteItem => ({ text: entry?.name ?? part.description, quantity: part.quantity, kind: 'GOODS', catalogueId: entry?.id ?? null })),
  ];
}

/** Whether a thing of the quote is one of the design's components. */
export function isOfDesign(item: MatchedItem, design: readonly DesignPart[], catalogue: readonly DesignEntry[]): boolean {
  return matchQuoteItems(withDesign([], design, catalogue), catalogue).some((d) => (d.equipmentId ? d.equipmentId === item.equipmentId : !item.equipmentId && lineKey(d.text) === lineKey(item.text)));
}
