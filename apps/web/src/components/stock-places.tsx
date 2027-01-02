// Where units of an item are, said the one way on every page of operations: on the shelf of a
// warehouse, or on their way with a purchase order or from another warehouse of ours.
import { dateOnlyString, type SourceKind } from '@bluven/core';
import { t } from '#i18n';
import { formatDayMonth, inputDate } from '@/lib/fmt';

/** A day that was given for goods has passed. */
export const isPast = (day: Date | null): boolean => !!day && dateOnlyString(day) < inputDate(new Date());

/** A place units are at, or what they are on their way with. */
export interface UnitsPlace {
  kind: SourceKind;
  /** The warehouse they are at, or on their way to. */
  warehouse: string | null;
  /** For goods on their way: the day they are expected. */
  expectedOn: Date | null;
  /** The purchase order they are on. Null: they are on a shelf, or come from a warehouse of ours. */
  order: { poNumber: string } | null;
  /** The warehouse of ours they come from. */
  from: string | null;
}

/** How many units are where: "8 on the way, PO 0012, expected 8 Jan". */
export function unitsWords(n: number, p: UnitsPlace): string {
  if (p.kind === 'SHELF') return t('{n} on the shelf at {warehouse}', { n, warehouse: p.warehouse ?? t('Warehouse') });
  const date = p.expectedOn ? formatDayMonth(p.expectedOn) : '';
  if (p.order) {
    const words = { n, poNumber: p.order.poNumber, date };
    if (!date) return t('{n} on the way, PO {poNumber}, no day from the supplier yet', words);
    return isPast(p.expectedOn) ? t('{n} on the way, PO {poNumber}, should have come {date}', words) : t('{n} on the way, PO {poNumber}, expected {date}', words);
  }
  const words = { n, warehouse: p.from ?? t('Warehouse'), date };
  if (!date) return t('{n} on the way from {warehouse}', words);
  return isPast(p.expectedOn) ? t('{n} on the way from {warehouse}, should have come {date}', words) : t('{n} on the way from {warehouse}, expected {date}', words);
}

/** The place by itself, to choose it from a list. */
export function placeWords(p: UnitsPlace): string {
  const warehouse = p.warehouse ?? t('Warehouse');
  if (p.kind === 'SHELF') return t('On the shelf at {warehouse}', { warehouse });
  const date = p.expectedOn ? formatDayMonth(p.expectedOn) : '';
  if (p.order) {
    const words = { poNumber: p.order.poNumber, warehouse, date };
    return date ? t('On the way to {warehouse}, PO {poNumber}, expected {date}', words) : t('On the way to {warehouse}, PO {poNumber}, no day from the supplier yet', words);
  }
  const words = { from: p.from ?? t('Warehouse'), warehouse, date };
  return date ? t('On the way from {from} to {warehouse}, expected {date}', words) : t('On the way from {from} to {warehouse}', words);
}
