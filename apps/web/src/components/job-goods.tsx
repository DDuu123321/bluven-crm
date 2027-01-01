// What a job needs and where it is, drawn the one way for everybody who sees a job: operations,
// who work on it, and the managers and after-sales, who read it. Each item is one row that says
// how many the job needs and where they are now: with the customer, at a warehouse, on the way, or
// still missing. Goods at a warehouse are never said to have arrived: they are not with the customer.
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRightLeft, Check, Truck } from 'lucide-react';
import { LINE_KIND_LABEL, dateOnlyString, goodsPlace, lineKey, supplyLabel, type JobLine, type JobSupplyView } from '@bluven/core';
import { t } from '#i18n';
import { formatDateOnly, inputDate } from '@/lib/fmt';
import { Badge, cx, type Tone } from './ui';

/** Where units are, each place in the colour it has everywhere: green with the customer, violet at a warehouse, blue on the way. */
type PlaceTone = 'green' | 'violet' | 'blue' | 'amber' | 'red' | 'slate';
const DOT: Record<PlaceTone, string> = { green: 'bg-emerald-500', violet: 'bg-violet-500', blue: 'bg-blue-500', amber: 'bg-amber-500', red: 'bg-red-500', slate: 'bg-slate-400' };
const WORDS: Record<PlaceTone, string> = { green: 'text-slate-700', violet: 'text-slate-700', blue: 'text-slate-700', amber: 'font-medium text-amber-800', red: 'font-medium text-red-700', slate: 'text-slate-500' };

interface Place {
  key: string;
  tone: PlaceTone;
  words: string;
}

/** A day that was given for goods has passed. */
const isPast = (day: Date | null): boolean => !!day && dateOnlyString(day) < inputDate(new Date());

/** How a job stands for its goods, in the colour of where they are. Nothing for a job that does not follow its list. */
export function SupplyBadge({ supply }: { supply: JobSupplyView }) {
  if (!supply.state) return <span className="text-xs text-slate-400">{t('Not listed here')}</span>;
  const tone: Tone = { UNLISTED: 'slate' as const, TO_CHECK: 'amber' as const, TO_ORDER: 'amber' as const, ORDERED: 'blue' as const, ARRIVED: goodsPlace(supply.supply) === 'WAREHOUSE' ? ('violet' as const) : ('green' as const) }[supply.state];
  return <Badge tone={tone}>{t(supplyLabel(supply.supply))}</Badge>;
}

/** Where the units of a goods line are, the furthest along first, and what is missing of them last. */
function placesOf(line: JobLine, supply: JobSupplyView): Place[] {
  const places: Place[] = [];
  const add = (key: string, tone: PlaceTone, words: string) => places.push({ key, tone, words });
  const ofLine = (row: { equipmentId: string }) => row.equipmentId === line.equipmentId;
  if (line.onSite > 0) add('site', 'green', t('{n} with the customer', { n: line.onSite }));
  if (line.otherSupply > 0) add('other', 'slate', line.otherSupply === 1 ? t('{n} comes another way', { n: line.otherSupply }) : t('{n} come another way', { n: line.otherSupply }));
  if (!supply.closed) {
    for (const h of supply.held.filter(ofLine)) add(`held-${h.warehouseId}`, 'violet', t('{n} at {warehouse}, kept for this job', { n: h.quantity, warehouse: h.warehouse }));
    for (const move of supply.transfers.filter((x) => ofLine(x) && !x.arrivedOn)) {
      const words = { n: move.quantity, warehouse: move.from, date: formatDateOnly(move.expectedOn) };
      if (isPast(move.expectedOn)) add(move.id, 'red', t('{n} on the way from {warehouse}, should have come {date}', words));
      else add(move.id, 'blue', move.expectedOn ? t('{n} on the way from {warehouse}, expected {date}', words) : t('{n} on the way from {warehouse}', words));
    }
    for (const po of supply.purchaseOrders) {
      const n = po.lines.filter((x) => ofLine(x) && !x.arrivedOn).reduce((sum, x) => sum + x.quantity, 0);
      if (n === 0) continue;
      const words = { n, date: formatDateOnly(po.expectedOn) };
      if (isPast(po.expectedOn)) add(po.id, 'red', t('{n} ordered, should have come {date}', words));
      else add(po.id, 'blue', po.expectedOn ? t('{n} ordered, expected {date}', words) : t('{n} ordered, no day from the supplier yet', words));
    }
  }
  if (line.lost > 0) add('lost', 'red', t('{n} damaged or lost', { n: line.lost }));
  if (!supply.closed && line.missing > 0) add('missing', 'amber', t('{n} missing', { n: line.missing }));
  return places;
}

function Places({ places }: { places: Place[] }) {
  return (
    <ul className="space-y-1">
      {places.map((p) => (
        <li key={p.key} className={cx('flex items-baseline gap-2 text-sm', WORDS[p.tone])}>
          <span aria-hidden className={cx('size-1.5 shrink-0 -translate-y-0.5 rounded-full', DOT[p.tone])} />
          <span className="min-w-0">{p.words}</span>
        </li>
      ))}
    </ul>
  );
}

/** The words a line has on the quote, or was listed with, where the catalogue calls the thing something else. */
function ownWords(l: JobLine): string {
  if (!l.equipmentId || !l.text || lineKey(l.text) === lineKey(l.name)) return '';
  return l.source === 'QUOTE' ? t('On the quote: {text}', { text: l.text }) : t('Listed as: {text}', { text: l.text });
}

/**
 * The goods of a job, one row each: what it is and how many, and where they are, with what is to
 * do about it under it. The rows share their columns, so that where the goods are is read from top
 * to bottom; the menu of a row is at its end.
 */
export function GoodsRows({
  supply,
  ownNames,
  under,
  menu,
}: {
  supply: JobSupplyView;
  /** Say what the quote calls each item: while the list is set against the quote, and not after. */
  ownNames?: boolean;
  /** For operations: under where the units are, a few words and the next step of the line. */
  under?: (line: JobLine) => ReactNode;
  /** For operations: the menu of a line. */
  menu?: (line: JobLine) => ReactNode;
}) {
  const goods = supply.lines.filter((l) => l.kind === 'GOODS');
  if (goods.length === 0) return null;
  const columns = menu ? 'grid-cols-[minmax(0,1fr)_1.75rem] md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_1.75rem]' : 'md:grid-cols-2';
  return (
    <div>
      <div aria-hidden className="hidden border-b border-slate-100 bg-slate-50/70 px-5 py-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase md:block">
        <div className={cx('grid gap-x-6', columns)}>
          <span>{t('Goods')}</span>
          <span>{t('Where they are')}</span>
        </div>
      </div>
      <ul className="divide-y divide-slate-100">
        {goods.map((l) => {
          const own = ownNames ? ownWords(l) : '';
          return (
            <li key={l.id} className={cx('grid items-start gap-x-6 gap-y-2 px-5 py-3.5', columns)}>
              <div className="min-w-0">
                <p className="text-sm font-medium break-words text-slate-900">
                  {l.quantity} × {l.name}
                </p>
                {own && <p className="mt-0.5 text-xs text-slate-500">{own}</p>}
                {!l.equipmentId && <p className="mt-0.5 text-xs text-amber-700">{t('Not matched to the catalogue yet')}</p>}
              </div>
              {/* On a phone the menu stays beside the name, and where the goods are goes under both. */}
              {menu && <div className="-my-1 justify-self-end md:order-last">{menu(l)}</div>}
              <div className={cx('min-w-0', menu && 'col-span-2 md:col-span-1')}>
                <Places places={placesOf(l, supply)} />
                {under?.(l)}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Work on site and fees: on the quote, and nothing to bring. Folded away, as nothing waits for them. */
export function WorkAndFees({ supply, open, actions }: { supply: JobSupplyView; /** Shown from the start, while the list is set against the quote. */ open?: boolean; actions?: (line: JobLine) => ReactNode }) {
  const lines = supply.lines.filter((l) => l.kind !== 'GOODS');
  if (lines.length === 0) return null;
  return (
    <details open={open} className="group border-t border-slate-100">
      <summary className="flex cursor-pointer items-center gap-2 px-5 py-2.5 text-sm text-slate-600 hover:text-slate-900">
        {lines.length === 1 ? t('Work and fees on the quote: {n} line', { n: lines.length }) : t('Work and fees on the quote: {n} lines', { n: lines.length })}
      </summary>
      <ul className="divide-y divide-slate-100 border-t border-slate-100">
        {lines.map((l) => (
          <li key={l.id} className="flex items-start justify-between gap-3 px-5 py-2.5 text-sm">
            <span className="min-w-0 break-words text-slate-800">
              {l.quantity} × {l.name}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <Badge>{t(LINE_KIND_LABEL[l.kind])}</Badge>
              {actions?.(l)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

type OrderedLine = JobSupplyView['purchaseOrders'][number]['lines'][number];

/** When and where a line of a purchase order came in. Empty while it is still to come. */
function cameIn(l: OrderedLine): string {
  if (!l.arrivedOn) return '';
  const date = formatDateOnly(l.arrivedOn);
  if (l.arrivedPlace === 'SITE') return t('came in {date} at the customer’s', { date });
  return l.warehouse ? t('came in {date} at {warehouse}', { date, warehouse: l.warehouse }) : t('came in {date}', { date });
}

/** Where a delivery of a purchase order or a transfer goes. Empty: nobody has said. */
function goesTo(site: boolean, warehouse: string | null): string {
  return site ? t('to the customer') : warehouse ? t('to {warehouse}', { warehouse }) : '';
}

/**
 * What was ordered for a job and what is brought over for it from another warehouse: what is still
 * to come first, then what has come in.
 */
export function ComingIn({
  supply,
  linked,
  orderActions,
  transferActions,
}: {
  supply: JobSupplyView;
  /** For operations, who can open a purchase order. */
  linked?: boolean;
  /** For operations: what can be done with a purchase order, such as noting its arrival. */
  orderActions?: (po: JobSupplyView['purchaseOrders'][number]) => ReactNode;
  /** For operations: what can be done with goods that are brought over. */
  transferActions?: (transfer: JobSupplyView['transfers'][number]) => ReactNode;
}) {
  const waits = (po: JobSupplyView['purchaseOrders'][number]) => po.lines.some((l) => !l.arrivedOn);
  const orders = [...supply.purchaseOrders.filter(waits), ...supply.purchaseOrders.filter((po) => !waits(po))];
  const transfers = [...supply.transfers.filter((x) => !x.arrivedOn), ...supply.transfers.filter((x) => x.arrivedOn)];
  if (orders.length === 0 && transfers.length === 0) return null;
  const row = (key: string, icon: ReactNode, here: boolean, body: ReactNode, actions: ReactNode) => (
    <li key={key} className="flex items-start gap-3 px-5 py-3 text-sm">
      <span aria-hidden className={cx('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ring-1 ring-inset', here ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' : 'bg-blue-50 text-blue-700 ring-blue-600/20')}>
        {here ? <Check className="size-3.5" strokeWidth={3} /> : icon}
      </span>
      <div className="min-w-0 flex-1">{body}</div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </li>
  );
  const coming = (expectedOn: Date | null, to: string, none: string) => (
    <p className={cx('mt-0.5 text-xs', isPast(expectedOn) ? 'font-medium text-red-700' : 'text-slate-500')}>
      {[expectedOn ? (isPast(expectedOn) ? t('Should have come {date}', { date: formatDateOnly(expectedOn) }) : t('Expected {date}', { date: formatDateOnly(expectedOn) })) : none, to].filter(Boolean).join(t(', '))}
    </p>
  );
  return (
    <ul className="divide-y divide-slate-100">
      {orders.map((po) => {
        const here = !waits(po);
        // What came in on one day at one place is said once, under the lines.
        const together = here && new Set(po.lines.map(cameIn)).size === 1 ? cameIn(po.lines[0]!) : '';
        return row(
          po.id,
          <Truck className="size-3.5" />,
          here,
          <>
            <p className="font-medium text-slate-900">
              {linked ? (
                <Link href={`/ops/purchasing/${po.id}`} className="text-brand-700 hover:underline">
                  {t('PO {poNumber}', { poNumber: po.poNumber })}
                </Link>
              ) : (
                t('PO {poNumber}', { poNumber: po.poNumber })
              )}
              <span className="font-normal text-slate-500"> · {po.supplier}</span>
            </p>
            <ul className="mt-0.5 space-y-0.5 text-slate-700">
              {po.lines.map((l) => (
                <li key={l.id}>
                  {l.quantity} × {l.equipment}
                  {!together && l.arrivedOn && <span className="block text-xs text-slate-500">{cameIn(l)}</span>}
                </li>
              ))}
            </ul>
            {together && <p className="mt-0.5 text-xs text-slate-500">{together}</p>}
            {!here && coming(po.expectedOn, po.shipTo ? goesTo(po.shipTo.site, po.shipTo.warehouse) : '', t('No day from the supplier yet'))}
          </>,
          orderActions?.(po),
        );
      })}
      {transfers.map((x) =>
        row(
          x.id,
          <ArrowRightLeft className="size-3.5" />,
          !!x.arrivedOn,
          <>
            <p className="text-slate-900">
              {x.quantity} × {x.equipment}
            </p>
            <p className="text-xs text-slate-500">{x.to ? t('Brought over from {from} to {to}', { from: x.from, to: x.to }) : t('Brought from {from} to the customer', { from: x.from })}</p>
            {x.arrivedOn ? <p className="text-xs text-slate-500">{t('Came in {date}', { date: formatDateOnly(x.arrivedOn) })}</p> : coming(x.expectedOn, '', t('On the way since {date}', { date: formatDateOnly(x.sentOn) }))}
            {x.note && <p className="text-xs text-slate-500">{x.note}</p>}
          </>,
          transferActions?.(x),
        ),
      )}
    </ul>
  );
}

/** A job's list and what is coming in for it, to read. */
export function SupplyLines({ supply, linked }: { supply: JobSupplyView; /** For operations, who can open a purchase order. */ linked?: boolean }) {
  if (supply.lines.length === 0) return <p className="px-5 py-3 text-sm text-slate-500">{supply.tracked ? t('Nothing is listed yet.') : t('This job was accepted before its goods were listed here.')}</p>;
  return (
    <>
      <GoodsRows supply={supply} />
      <WorkAndFees supply={supply} />
      {(supply.purchaseOrders.length > 0 || supply.transfers.length > 0) && (
        <div className="border-t border-slate-100">
          <ComingIn supply={supply} linked={linked} />
        </div>
      )}
    </>
  );
}
