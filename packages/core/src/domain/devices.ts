// What stands at a customer's address: the inverters and the batteries one by one, the panels as one
// lot, each with its serial numbers, the day it went in and how long it is under warranty. What is
// written down here is what is asked when somebody rings up years later, and what a recall is
// answered from. Pure functions, safe for browser code.
import type { EquipmentCategory } from './purchasing';

export const DEVICE_STATES = ['IN_USE', 'REPLACED', 'REMOVED'] as const;
export type DeviceState = (typeof DEVICE_STATES)[number];
export const DEVICE_STATE_LABEL: Record<DeviceState, string> = {
  IN_USE: 'In use',
  REPLACED: 'Replaced',
  REMOVED: 'Taken out',
};
export const deviceStateOf = (value: string | null | undefined): DeviceState => ((DEVICE_STATES as readonly string[]).includes(value ?? '') ? (value as DeviceState) : 'IN_USE');

/** What an entry of the catalogue has on file for the customer and for after-sales. */
export const EQUIPMENT_FILE_KINDS = ['MANUAL', 'WARRANTY', 'DATASHEET', 'DISPOSAL'] as const;
export type EquipmentFileKind = (typeof EQUIPMENT_FILE_KINDS)[number];
export const EQUIPMENT_FILE_LABEL: Record<EquipmentFileKind, string> = {
  MANUAL: 'Operating instructions',
  WARRANTY: 'Warranty conditions',
  DATASHEET: 'Data sheet',
  DISPOSAL: 'Disposal and expected life',
};
/** The papers of one entry in the order of their kinds: how it is used first, what becomes of it in the end last. */
export const papersInOrder = <F extends { kind: EquipmentFileKind }>(files: readonly F[]): F[] => [...files].sort((a, b) => EQUIPMENT_FILE_KINDS.indexOf(a.kind) - EQUIPMENT_FILE_KINDS.indexOf(b.kind));
/** What somebody needs who puts it in, or looks for a fault. */
export const PAPERS_ON_SITE: readonly EquipmentFileKind[] = ['MANUAL', 'DATASHEET'];
export const equipmentFileKindOf = (value: string | null | undefined): EquipmentFileKind | null => ((EQUIPMENT_FILE_KINDS as readonly string[]).includes(value ?? '') ? (value as EquipmentFileKind) : null);

const MAX_SERIALS = 200;
const MAX_SERIAL = 64;

/**
 * The serial numbers in what was pasted: one on a line, or set apart by commas, semicolons or tabs,
 * as the platforms for the certificates and a spreadsheet give them. Each once, in their order. A
 * heading such as "Serial number" is left out.
 */
export function serialsFrom(text: string): { serials: string[]; problem: string | null } {
  const found = text
    .split(/[\r\n,;\t]+/)
    .map((s) => s.trim().replace(/^"|"$/g, '').trim())
    .filter((s) => s && !/^serial( |-)?(no\.?|numbers?)?s?:?$/i.test(s));
  const serials = [...new Map(found.map((s) => [s.toUpperCase(), s])).values()];
  if (serials.length > MAX_SERIALS) return { serials: [], problem: `Enter at most ${MAX_SERIALS} serial numbers.` };
  const odd = serials.find((s) => s.length > MAX_SERIAL);
  return odd ? { serials: [], problem: `“${odd.slice(0, 40)}…” is too long for a serial number. Put each on a line of its own.` } : { serials, problem: null };
}

/** A goods line of a job, as far as the register reads it. */
export interface InstalledLine {
  equipmentId: string | null;
  name: string;
  category: EquipmentCategory | null;
  quantity: number;
}

/** What is written down for a job that is done: each inverter and each battery by itself, the panels of a kind as one lot. What is neither, such as rails and cables, is left out. */
export function devicesToKeep(lines: readonly InstalledLine[]): { equipmentId: string; name: string; category: EquipmentCategory; quantity: number }[] {
  return lines.flatMap((l) => {
    if (!l.equipmentId || l.quantity < 1) return [];
    const device = { equipmentId: l.equipmentId, name: l.name };
    if (l.category === 'PANEL') return [{ ...device, category: l.category, quantity: l.quantity }];
    if (l.category === 'INVERTER' || l.category === 'BATTERY') return Array.from({ length: Math.min(l.quantity, 50) }, () => ({ ...device, category: l.category!, quantity: 1 }));
    return [];
  });
}

/** A warranty that runs until a day, that day included. */
export interface Warranty {
  years: number;
  until: Date;
  inside: boolean;
}

/** So many years after a day. From 29 February it ends on 28 February of a year that has no 29th. */
export function yearsAfter(from: Date, years: number): Date {
  const end = new Date(Date.UTC(from.getUTCFullYear() + years, from.getUTCMonth(), from.getUTCDate()));
  return end.getUTCMonth() === from.getUTCMonth() ? end : new Date(Date.UTC(from.getUTCFullYear() + years, from.getUTCMonth() + 1, 0));
}

const warranty = (from: Date, years: number | null, today: Date): Warranty | null => {
  if (!years || years < 1) return null;
  const until = yearsAfter(from, years);
  return { years, until, inside: today <= until };
};

/** The warranties of a piece of equipment: the maker's on the product, the maker's on what it yields, and the company's on its own work. Null: not known. */
export interface Warranties {
  product: Warranty | null;
  output: Warranty | null;
  work: Warranty | null;
}

export function warrantiesOf(d: { warrantyFrom: Date; workFrom: Date; productYears: number | null; outputYears: number | null }, workmanshipYears: number, today: Date): Warranties {
  return { product: warranty(d.warrantyFrom, d.productYears, today), output: warranty(d.warrantyFrom, d.outputYears, today), work: warranty(d.workFrom, workmanshipYears, today) };
}
