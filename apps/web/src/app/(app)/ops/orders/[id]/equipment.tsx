import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  LINE_KINDS,
  LINE_KIND_LABEL,
  STOCK_REASON_LABEL,
  differenceWords,
  lineKey,
  supplyLabel,
  type AcceptedReading,
  type EquipmentRow,
  type JobLine,
  type JobSupplyView,
  type ListCheckReason,
  type OperationsView,
  type QuoteDifference,
  type WarehouseRow,
} from '@bluven/core';
import { retell, rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { JobLineList, JobPurchaseOrders, SupplyBadge, SupplyLines } from '@/components/operations';
import { Alert, Card, CardBody, CardHeader, Input, Label, LinkButton, Select, Textarea } from '@/components/ui';
import { fmtDate, sentences } from '@/lib/fmt';
import {
  addJobLineAction,
  applyQuoteDifferenceAction,
  changeJobLineAction,
  heldGoodsOutAction,
  markListCheckedAction,
  markListNotCheckedAction,
  removeJobLineAction,
  setJobEquipmentAction,
  takeBackGoodsOutAction,
  takeFromStockAction,
  unlinkJobLineAction,
} from '../../actions';
import { MatchLine, catalogueOptions } from '../../catalogue';

/** What is free of one item at a warehouse in use. */
export interface FreeAt {
  warehouseId: string;
  warehouse: string;
  /** The state whose jobs the warehouse serves. Empty: jobs anywhere. */
  state: string;
  free: number;
}

/** For each item: what is free of it at each warehouse in use. */
export type FreeStock = Map<string, FreeAt[]>;

/** What the assistant made of the quote, in a sentence. */
export function readingWords(reading: AcceptedReading | null): string {
  if (!reading) return t('The quote has not been read.');
  if (reading.status === 'READ') return t('The assistant read the quote {date}. It can be wrong: the quote is the record.', { date: fmtDate(reading.readAt) });
  if (reading.status === 'NO_FILE') return t('There was no quote on file to read.');
  if (reading.status === 'NOT_A_QUOTE') return t('The file on record as the quote did not look like one, so nothing was taken from it.');
  return reading.notes ? t('The quote could not be read: {reason}', { reason: retell(reading.notes) }) : t('The quote could not be read.');
}

/**
 * The assistant's notes on a quote it read, or found not to be a quote: what operations should know
 * that the list does not show, and the files it did not read. Empty when there are none.
 */
export function readingNotes(reading: AcceptedReading | null): string {
  return reading && (reading.status === 'READ' || reading.status === 'NOT_A_QUOTE') ? reading.notes.trim() : '';
}

/** The assistant's notes, as it wrote them, in the colours of what they stand in. */
export function AssistantNotes({ notes, className }: { notes: string; className?: string }) {
  if (!notes) return null;
  return (
    <div className={className}>
      <p className="text-xs font-medium opacity-75">{t('From the assistant')}</p>
      <p className="whitespace-pre-wrap">{notes}</p>
    </div>
  );
}

/**
 * Where goods come from: so many another way, and the rest from stock as far as there is any.
 * What is free in stock is kept for the job by the CRM itself, so there is nothing to fill in for
 * it. Ticking the box hands that to the person: the two fields under it then say how many come
 * from stock and where, and the CRM leaves the line alone.
 */
function SupplyFields({
  id,
  warehouses,
  free,
  line,
}: {
  id: string;
  warehouses: WarehouseRow[];
  /** What is free of the item at each warehouse. Null while the item is still to be chosen. */
  free: FreeAt[] | null;
  line: JobLine | null;
}) {
  const options = [...warehouses];
  // A warehouse that was switched off stays a choice on the line that takes from it.
  if (line?.stockWarehouseId && !options.some((w) => w.id === line.stockWarehouseId)) options.push({ id: line.stockWarehouseId, name: t('{stockWarehouse} (switched off)', { stockWarehouse: line.stockWarehouse ?? t('Warehouse') }), state: '', isActive: false });
  const freeAt = (warehouseId: string): string => {
    if (!free) return '';
    const n = free.find((f) => f.warehouseId === warehouseId)?.free ?? 0;
    const mine = line && line.stockWarehouseId === warehouseId ? line.fromStock : 0;
    return mine > 0 ? ` ${t('({n} free, besides the {mine} this job takes)', { n, mine })}` : ` ${t('({n} free)', { n })}`;
  };
  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor={`${id}-other`}>{t('Of them supplied another way')}</Label>
        <Input id={`${id}-other`} name="otherSupply" defaultValue={line?.otherSupply ?? 0} required inputMode="numeric" />
        <p className="mt-1 text-xs text-slate-500">{t('The electrician brings them, the customer has them, or they come with another item. Nothing is ordered for them.')}</p>
        <FieldError name="otherSupply" />
      </div>
      {/* The box, its label, the words and the fields are siblings: the fields show while the box is ticked. */}
      <div className="rounded-lg border border-slate-200 px-3 py-2.5">
        <p className="mb-1.5 text-xs font-medium text-slate-600">{t('From stock')}</p>
        <input type="checkbox" id={`${id}-by-hand`} name="stockByHand" defaultChecked={line?.stockByHand ?? false} className="peer mr-2 size-4 rounded border-slate-300 align-middle accent-brand-600" />
        <label htmlFor={`${id}-by-hand`} className="align-middle text-sm text-slate-700">
          {t('I decide what comes from stock')}
        </label>
        <p className="mt-1.5 text-xs text-slate-500 peer-checked:hidden">
          {line && line.fromStock > 0
            ? t('What is free in stock is kept for this job by itself. Kept now: {fromStock} at {warehouse}.', { fromStock: line.fromStock, warehouse: line.stockWarehouse ?? t('Warehouse') })
            : t('What is free in stock is kept for this job by itself, the job accepted first before the others. Only what stock does not cover is left to order.')}
        </p>
        <div className="mt-3 hidden gap-3 peer-checked:grid sm:grid-cols-[9rem_1fr]">
          <div>
            <Label htmlFor={`${id}-stock`}>{t('Of them from stock')}</Label>
            <Input id={`${id}-stock`} name="fromStock" defaultValue={line?.fromStock ?? 0} required inputMode="numeric" />
            {line && line.lost > 0 && <p className="mt-1 text-xs text-slate-500">{t('{lost} written off: that many more can come from stock, to replace them.', { lost: line.lost })}</p>}
            <FieldError name="fromStock" />
          </div>
          <div>
            <Label htmlFor={`${id}-warehouse`}>{t('Taken at')}</Label>
            {options.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">
                {rich(t('No warehouse is on the list yet. <a>Add one</a> to take goods from stock.'), {
                  a: (text) => (
                    <Link href="/ops/purchasing/stock" className="font-medium text-brand-700 hover:underline">
                      {text}
                    </Link>
                  ),
                })}
              </p>
            ) : (
              <Select id={`${id}-warehouse`} name="stockWarehouseId" defaultValue={line?.stockWarehouseId ?? ''}>
                <option value="">{t('Only when some come from stock')}</option>
                {options.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                    {freeAt(w.id)}
                  </option>
                ))}
              </Select>
            )}
            <FieldError name="stockWarehouseId" />
          </div>
          <p className="text-xs text-slate-500 sm:col-span-2">{t('The CRM leaves this line as you set it: it neither keeps more stock for it nor takes any back.')}</p>
        </div>
      </div>
    </div>
  );
}

/**
 * Why the list is to be checked, and what to look for: the alert opens with it. `below`: what the
 * page shows under the alert, differences from the quote, lines in doubt, or both. The words point
 * to them, and name differences only where there are some.
 */
function checkWords(reason: ListCheckReason | null, fromQuote: boolean, below: { differences: boolean; doubts: boolean }): string {
  const any = below.differences || below.doubts;
  const points = any ? t('Go through the points below.') : '';
  if (reason === 'WRITTEN') return sentences(t('It was taken from the quote the customer accepted. Make sure every item is right, matched to the catalogue where it is goods, and says where it comes from.'), points);
  if (reason === 'DIFFERS') {
    return sentences(t('The quote reads differently from this list.'), below.differences ? t('Go through the differences below.') : below.doubts ? t('Go through the points below.') : t('Make sure it says what the quote says.'));
  }
  if (reason === 'ACCEPTED_AGAIN') return sentences(t('The order was accepted again with a later submission, and this list was made for an earlier one. Make sure it says what the new submission’s quote says.'), below.differences ? t('The differences are below.') : points);
  // A list marked before the reason was kept.
  if (fromQuote) return sentences(t('It was taken from the quote the customer accepted, or the quote reads differently from it. Make sure every item is right, matched to the catalogue where it is goods, and says where it comes from.'), points);
  return any ? t('The quote reads differently from this list. Go through the differences below.') : t('Make sure it says what the quote the customer accepted says.');
}

/**
 * What Not this entry does to a line that something was ordered or taken from stock for. Nothing to
 * ask about for any other, nor for one of which some arrived on site or left a warehouse for the
 * job: that line stays its entry, and the click is told why.
 */
function notThisEntryWords(l: JobLine, supply: JobSupplyView): string | undefined {
  if (l.ordered === 0 && l.fromStock === 0) return undefined;
  const onSite = supply.purchaseOrders.some((po) => po.lines.some((pl) => pl.equipmentId === l.equipmentId && pl.arrivedPlace === 'SITE'));
  const goneOut = supply.goneOut.some((g) => g.equipmentId === l.equipmentId);
  if (onSite || goneOut) return undefined;
  return sentences(
    t('Not {name} after all?', { name: l.name }),
    l.ordered > 0 ? t('What was ordered for this job as {name} stays on its purchase order and comes in for stock.', { name: l.name }) : '',
    l.fromStock > 0 ? t('What it took from stock is free again.') : '',
    l.source === 'QUOTE' ? t('The line stays with the quote’s words, to be matched again.') : t('The line stays on the list, to be matched again.'),
  );
}

/**
 * A matched line's own words, beside the entry's name: the quote's, for a line written from it, or
 * the words it was listed as, for one operations put on. Empty where they are the entry's name.
 */
function ownWords(l: JobLine): string {
  if (!l.text || lineKey(l.text) === lineKey(l.name)) return '';
  return l.source === 'QUOTE' ? t(', from “{text}” on the quote', { text: l.text }) : t(', listed as “{text}”', { text: l.text });
}

function FormButtons({ label, pending }: { label: string; pending?: string }) {
  return (
    <>
      <FormMessage />
      <div className="flex justify-end gap-2">
        <CancelButton />
        <SubmitButton pendingLabel={pending}>{label}</SubmitButton>
      </div>
    </>
  );
}

/**
 * What the customer bought: everything on the quote they accepted, goods, work on site and fees.
 * Operations keeps the list while the job is being arranged: the goods are ordered, taken from
 * stock or come another way, and the electrician and the date wait until they are all here.
 * Afterwards it is there to read.
 */
export function JobListCard({
  orderId,
  view,
  canChange,
  catalogue,
  warehouses,
  freeStock,
  jobState,
  quote,
  reader,
  legacyStock,
}: {
  orderId: string;
  view: OperationsView;
  canChange: boolean;
  /** The catalogue entries in use. */
  catalogue: EquipmentRow[];
  /** The warehouses in use. */
  warehouses: WarehouseRow[];
  freeStock: FreeStock;
  /** The state the job's address is in. Empty when the address does not say. */
  jobState: string;
  /** The reading of the quote operations accepted, and where it and the list differ: lines in doubt as well, while the list is to be checked. */
  quote: { reading: AcceptedReading | null; differences: QuoteDifference[] };
  /** The button that has the quote read, where the assistant reads quotes. */
  reader?: ReactNode;
  /** What was noted about stock on a job from before its goods were listed here. */
  legacyStock: string;
}) {
  const { supply } = view;
  const listed = new Set(supply.lines.flatMap((l) => (l.equipmentId ? [l.equipmentId] : [])));
  const toAdd = catalogue.filter((e) => !listed.has(e.id));
  const missing = supply.lines.some((l) => l.missing > 0);
  const fromQuote = supply.lines.some((l) => l.source === 'QUOTE');
  // Where the quote and the list differ, and apart from them, lines in doubt: the page asks for
  // those only while the list is to be checked.
  const differences = quote.differences.flatMap((d) => (d.type === 'UNSURE' ? [] : [d]));
  const unsure = quote.differences.flatMap((d) => (d.type === 'UNSURE' ? [d] : []));
  const notes = readingNotes(quote.reading);
  const checking = canChange && supply.checkDue;
  const freeWords = (equipmentId: string): string => {
    const at = (freeStock.get(equipmentId) ?? []).filter((f) => f.free > 0);
    return at.length === 0 ? '' : ` ${t('(free: {places})', { places: at.map((f) => t('{free} at {warehouse}', { free: f.free, warehouse: f.warehouse })).join(t(', ')) })}`;
  };

  /** A warehouse by name, saying which state's jobs it serves where that is not this job's. */
  const place = (f: FreeAt): string => (f.state && f.state !== jobState ? t('{warehouse} (serves {state})', { warehouse: f.warehouse, state: f.state }) : f.warehouse);

  /**
   * Under a line of goods: that a person decides what it takes from stock, where one does, and,
   * while the line still wants units, what is free of it on the shelves. What is free is kept
   * for the job by the CRM itself once the list is checked, so the buttons are for what it
   * leaves to a person: a warehouse that serves another state, a second warehouse, a line set
   * by hand. Saying that nothing is free is as much use as a button: it is why the line has to
   * be ordered.
   */
  const stockOf = (l: JobLine): ReactNode => {
    if (l.kind !== 'GOODS' || !l.equipmentId) return null;
    const byHand = l.stockByHand ? <p className="mt-1 text-xs text-slate-500">{t('Set by hand: the CRM keeps no stock for this line by itself.')}</p> : null;
    if (l.missing <= 0) return byHand;
    if (warehouses.length === 0) {
      return (
        <p className="mt-1 text-xs text-slate-500">
          {rich(t('No warehouse is on the list yet. <a>Add one</a> to take goods from stock.'), {
            a: (text) => (
              <Link href="/ops/purchasing/stock" className="font-medium text-brand-700 hover:underline">
                {text}
              </Link>
            ),
          })}
        </p>
      );
    }
    const free = (freeStock.get(l.equipmentId) ?? []).filter((f) => f.free > 0);
    if (free.length === 0) {
      return (
        <>
          {byHand}
          <p className="mt-1 text-xs text-slate-500">
            {t('None free in stock.')}{' '}
            <Link href="/ops/purchasing/stock" className="font-medium text-brand-700 hover:underline">
              {t('See the stock')}
            </Link>
          </p>
        </>
      );
    }
    const freeWordsOf = t('Free in stock: {places}', { places: free.map((f) => t('{free} at {warehouse}', { free: f.free, warehouse: place(f) })).join(t(', ')) });
    // While the list is to be checked nothing is kept yet: checking it is the step that keeps what is free, at a
    // warehouse that serves this job.
    if (supply.checkDue && !l.stockByHand) {
      return (
        <p className="mt-1 text-xs font-medium text-emerald-700">
          {freeWordsOf}
          {free.some((f) => !f.state || f.state === jobState) && <span className="font-normal text-slate-500"> {t('Kept for this job once the list is checked.')}</span>}
        </p>
      );
    }
    // A line takes from one warehouse: once it does, more comes from the same one.
    const open = l.fromStock > 0 && l.stockWarehouseId ? free.filter((f) => f.warehouseId === l.stockWarehouseId) : free;
    return (
      <>
        {byHand}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-xs font-medium text-emerald-700">{freeWordsOf}</span>
          {open.map((f) => {
            const n = Math.min(l.missing, f.free);
            return (
              <ActionButton key={f.warehouseId} action={takeFromStockAction.bind(null, orderId, l.id, f.warehouseId, String(n))} size="sm">
                {t('Take {n} from {warehouse}', { n, warehouse: f.warehouse })}
              </ActionButton>
            );
          })}
          {open.length === 0 && <span className="text-xs text-slate-500">{t('This line takes from {warehouse}. Use Change to take from another warehouse.', { warehouse: l.stockWarehouse ?? t('Warehouse') })}</span>}
        </div>
      </>
    );
  };

  const lineActions = (l: JobLine) => (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <Modal trigger={t('Change')} title={l.name} size="sm" variant="link">
        {/* Keyed by what the line is: once it has changed, by this form or by itself, the window starts from the new numbers. */}
        <ActionForm key={[l.kind, l.text, l.quantity, l.fromStock, l.stockWarehouseId, l.otherSupply, l.stockByHand].join('|')} action={changeJobLineAction.bind(null, orderId, l.id)} keepValues className="space-y-4">
          {!l.equipmentId && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <div>
                <Label htmlFor={`line-kind-${l.id}`}>{t('What it is')}</Label>
                <Select id={`line-kind-${l.id}`} name="kind" defaultValue={l.kind}>
                  {LINE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(LINE_KIND_LABEL[k])}
                    </option>
                  ))}
                </Select>
                <FieldError name="kind" />
              </div>
              {l.source === 'QUOTE' ? (
                // The quote's words pair the line with the quote, so they stay as they are.
                <div>
                  <p className="mb-1 text-xs font-medium text-slate-600">{t('Description')}</p>
                  <p className="break-words text-sm text-slate-900">{l.text}</p>
                  <p className="mt-1 text-xs text-slate-500">{t('A line from the quote keeps the quote’s words.')}</p>
                </div>
              ) : (
                <div>
                  <Label htmlFor={`line-text-${l.id}`}>{t('Description')}</Label>
                  <Input id={`line-text-${l.id}`} name="text" defaultValue={l.text} required />
                  <FieldError name="text" />
                </div>
              )}
            </div>
          )}
          <div>
            <Label htmlFor={`line-quantity-${l.id}`}>{t('How many')}</Label>
            <Input id={`line-quantity-${l.id}`} name="quantity" defaultValue={l.quantity} required inputMode="numeric" />
            <FieldError name="quantity" />
          </div>
          {l.kind === 'GOODS' &&
            (l.equipmentId ? (
              <SupplyFields id={`line-${l.id}`} warehouses={warehouses} free={freeStock.get(l.equipmentId) ?? []} line={l} />
            ) : (
              <div>
                <Label htmlFor={`line-other-${l.id}`}>{t('Of them supplied another way')}</Label>
                <Input id={`line-other-${l.id}`} name="otherSupply" defaultValue={l.otherSupply} required inputMode="numeric" />
                <p className="mt-1 text-xs text-slate-500">{t('To order it or take it from stock, match it to the catalogue first.')}</p>
                <FieldError name="otherSupply" />
              </div>
            ))}
          <FormButtons label={t('Save')} />
          {l.equipmentId && (
            <div className="flex flex-wrap items-center gap-x-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <span>
                {t('Matched to {name} in the catalogue{value}.', { name: l.name, value: ownWords(l) })}
              </span>
              <ActionButton action={unlinkJobLineAction.bind(null, orderId, l.id)} variant="link" size="sm" confirm={notThisEntryWords(l, supply)}>
                {t('Not this entry')}
              </ActionButton>
            </div>
          )}
        </ActionForm>
      </Modal>
      {l.kind === 'GOODS' && !l.equipmentId && <MatchLine orderId={orderId} lineId={l.id} text={l.text} entries={toAdd} more={freeWords} />}
      <ActionButton
        action={removeJobLineAction.bind(null, orderId, l.id)}
        variant="link-danger"
        size="sm"
        confirm={l.ordered > 0 ? t('Take {name} off this job’s list? What was ordered for this job stays on its purchase order and comes in for stock.', { name: l.name }) : t('Take {name} off this job’s list?', { name: l.name })}
      >
        {t('Remove')}
      </ActionButton>
    </span>
  );

  return (
    <Card id="equipment">
      <CardHeader
        title={t('What the customer bought')}
        description={
          canChange
            ? t('Everything on the quote the customer accepted: goods, work on site and fees. What is free in stock is kept for the job by itself; the rest is ordered, or comes another way. The electrician and the installation date are booked once all the goods are here.')
            : t('Everything on the quote the customer accepted, and how the goods came.')
        }
        actions={supply.tracked && !supply.closed ? <SupplyBadge state={supply.state} label={supplyLabel(supply.supply)} /> : undefined}
      />
      {!supply.tracked && (
        <CardBody className="text-sm text-slate-600">
          {rich(t('This job was accepted before its goods were listed here. Its stock was noted as: <b>{legacyStock}</b>.', { legacyStock }), { b: (text) => <span className="font-medium text-slate-900">{text}</span> })}{' '}
          {canChange && t('List what it needs to follow its orders and arrivals here; from then on its electrician and date wait for the goods like any other job.')}
        </CardBody>
      )}

      {checking && (
        <div className="border-b border-slate-100 px-5 py-3">
          <Alert tone="violet" title={t('Check this list against the quote')}>
            <p>
              {sentences(checkWords(supply.checkReason, fromQuote, { differences: differences.length > 0, doubts: unsure.length > 0 }), t('Nothing is ordered or kept from stock for this job, and nobody is booked, until it is checked.'))}
            </p>
            <AssistantNotes notes={notes} className="mt-2" />
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <ActionButton action={markListCheckedAction.bind(null, orderId)} variant="primary" size="sm">
                {t('Mark the list as checked')}
              </ActionButton>
              {(quote.reading?.documentIds ?? []).map((documentId, i) => (
                <a key={documentId} href={`/api/documents/${documentId}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
                  {i > 0 ? t('Open the quote ({n})', { n: i + 1 }) : t('Open the quote')}
                </a>
              ))}
            </div>
          </Alert>
        </div>
      )}

      {canChange && differences.length > 0 && (
        <div className="border-b border-slate-100 px-5 py-3">
          <p className="text-sm font-medium text-slate-900">{t('Where the quote and the list differ')}</p>
          <ul className="mt-2 space-y-2">
            {differences.map((d) => (
              <li key={d.key} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
                <span className="min-w-0">{differenceWords(d)}</span>
                <ActionButton action={applyQuoteDifferenceAction.bind(null, orderId, d.key)} size="sm" confirm={d.type === 'TAKE_OFF' ? t('Take {name} off this job’s list?', { name: d.name }) : undefined}>
                  {d.type === 'ADD' ? t('Add to the list') : d.type === 'SET' ? t('Set to {to}', { to: d.to }) : t('Take off')}
                </ActionButton>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">{t('Leave a difference as it is where the list is right, for example goods the electrician brings. Marking the list as checked settles it.')}</p>
        </div>
      )}

      {canChange && unsure.length > 0 && (
        <div className="border-b border-slate-100 px-5 py-3">
          <p className="text-sm font-medium text-slate-900">{t('Where the quote is not clear')}</p>
          <ul className="mt-2 space-y-2">
            {unsure.map((d) => (
              <li key={d.key} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
                <span className="min-w-0">{differenceWords(d)}</span>
                <ActionButton action={applyQuoteDifferenceAction.bind(null, orderId, d.key)} size="sm">
                  {t('Set to {to}', { to: d.to })}
                </ActionButton>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">{t('Leave it as it is where one line covers the others. Marking the list as checked settles it.')}</p>
        </div>
      )}

      {!canChange ? (
        supply.tracked && <SupplyLines supply={supply} linked />
      ) : (
        <>
          {supply.lines.length > 0 && <JobLineList lines={supply.lines} actions={lineActions} below={stockOf} />}
          <CardBody className="space-y-3">
            {supply.tracked && supply.lines.length === 0 && (
              <p className="text-sm text-slate-600">{t('Nothing is listed yet. Put everything on the quote here: the goods, work such as a backup circuit, and fees such as freight.')}</p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {catalogue.length === 0 ? (
                <p className="text-sm text-slate-600">
                  {rich(t('The catalogue is empty. <a>Add what you order first</a>.'), {
              a: (text) => (
                <Link href="/ops/purchasing/equipment" className="font-medium text-brand-700 hover:underline">
                  {text}
                </Link>
              ),
            })}
                </p>
              ) : (
                toAdd.length > 0 && (
                  <Modal trigger={t('Add goods')} title={t('Add goods from the catalogue')} variant={supply.lines.length === 0 ? 'primary' : 'secondary'}>
                    <ActionForm action={setJobEquipmentAction.bind(null, orderId)} className="space-y-4">
                      <div>
                        <Label htmlFor="line-equipment">{t('Goods')}</Label>
                        <Select id="line-equipment" name="equipmentId" defaultValue="" required>
                          <option value="">{t('Choose from the catalogue')}</option>
                          {catalogueOptions(toAdd, freeWords)}
                        </Select>
                        <FieldError name="equipmentId" />
                      </div>
                      <div>
                        <Label htmlFor="line-quantity">{t('How many')}</Label>
                        <Input id="line-quantity" name="quantity" required inputMode="numeric" />
                        <FieldError name="quantity" />
                      </div>
                      <SupplyFields id="line-new" warehouses={warehouses} free={null} line={null} />
                      <FormButtons label={t('Add to this job')} pending={t('Adding…')} />
                    </ActionForm>
                  </Modal>
                )
              )}
              <Modal trigger={t('Add work, a fee or other goods')} title={t('Add to this job’s list')} description={t('For what is on the quote and is not in the catalogue: work on site, a fee, or goods to be matched to the catalogue later.')}>
                <ActionForm action={addJobLineAction.bind(null, orderId)} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                    <div>
                      <Label htmlFor="line-kind">{t('What it is')}</Label>
                      <Select id="line-kind" name="kind" defaultValue="WORK">
                        <option value="WORK">{t(LINE_KIND_LABEL.WORK)}</option>
                        <option value="FEE">{t(LINE_KIND_LABEL.FEE)}</option>
                        <option value="GOODS">{t('Goods not in the catalogue')}</option>
                      </Select>
                      <FieldError name="kind" />
                    </div>
                    <div>
                      <Label htmlFor="line-text">{t('Description')}</Label>
                      <Input id="line-text" name="text" required placeholder={t('As on the quote, for example: Backup circuit')} />
                      <FieldError name="text" />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="line-count">{t('How many')}</Label>
                    <Input id="line-count" name="quantity" defaultValue={1} required inputMode="numeric" />
                    <FieldError name="quantity" />
                  </div>
                  <FormButtons label={t('Add to this job')} pending={t('Adding…')} />
                </ActionForm>
              </Modal>
              {missing && !supply.checkDue && (
                <LinkButton href={`/ops/purchasing/new?order=${orderId}`} variant="primary" size="sm">
                  {t('Enter a purchase order for this job')}
                </LinkButton>
              )}
              <Link href="/ops/purchasing" className="text-sm font-medium text-brand-700 hover:underline">
                {t('Purchasing')}
              </Link>
            </div>
            <JobPurchaseOrders purchaseOrders={supply.purchaseOrders} linked className="border-t border-slate-100 pt-3" />
          </CardBody>
        </>
      )}

      {supply.held.length > 0 && (
        <CardBody className="space-y-2 border-t border-slate-100">
          <p className="text-sm font-medium text-slate-900">{t('Held for this job at a warehouse')}</p>
          <ul className="space-y-1.5">
            {supply.held.map((h) => (
              <li key={`${h.equipmentId}|${h.warehouseId}`} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
                <span className="min-w-0">
                  {t('{quantity} × {equipment} at {warehouse}', { quantity: h.quantity, equipment: h.equipment, warehouse: h.warehouse })}
                </span>
                {canChange && (
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <Modal trigger={t('Sent to the site')} title={t('{equipment} sent to the site', { equipment: h.equipment })} size="sm" variant="link" description={t('From {warehouse}: delivered, or picked up by the electrician.', { warehouse: h.warehouse })}>
                      <ActionForm action={heldGoodsOutAction.bind(null, orderId)} className="space-y-4">
                        <input type="hidden" name="equipmentId" value={h.equipmentId} />
                        <input type="hidden" name="warehouseId" value={h.warehouseId} />
                        <input type="hidden" name="reason" value="SENT" />
                        <div>
                          <Label htmlFor={`sent-${h.equipmentId}-${h.warehouseId}`}>{t('How many')}</Label>
                          <Input id={`sent-${h.equipmentId}-${h.warehouseId}`} name="quantity" defaultValue={h.quantity} required inputMode="numeric" />
                          <FieldError name="quantity" />
                        </div>
                        <div>
                          <Label htmlFor={`sent-note-${h.equipmentId}-${h.warehouseId}`} optional>
                            {t('Note')}
                          </Label>
                          <Input id={`sent-note-${h.equipmentId}-${h.warehouseId}`} name="note" placeholder={t('For example: went with the delivery on Tuesday')} />
                          <FieldError name="note" />
                        </div>
                        <FormButtons label={t('Sent to the site')} />
                      </ActionForm>
                    </Modal>
                    <Modal
                      trigger={t('Damaged or lost')}
                      title={t('{equipment} damaged or lost', { equipment: h.equipment })}
                      size="sm"
                      variant="link-danger"
                      description={t('They come off the shelf at {warehouse}, and the job needs that many again: they are to be ordered or taken from stock once more.', { warehouse: h.warehouse })}
                    >
                      <ActionForm action={heldGoodsOutAction.bind(null, orderId)} className="space-y-4">
                        <input type="hidden" name="equipmentId" value={h.equipmentId} />
                        <input type="hidden" name="warehouseId" value={h.warehouseId} />
                        <input type="hidden" name="reason" value="LOST" />
                        <div>
                          <Label htmlFor={`lost-${h.equipmentId}-${h.warehouseId}`}>{t('How many')}</Label>
                          <Input id={`lost-${h.equipmentId}-${h.warehouseId}`} name="quantity" defaultValue={1} required inputMode="numeric" />
                          <FieldError name="quantity" />
                        </div>
                        <div>
                          <Label htmlFor={`lost-note-${h.equipmentId}-${h.warehouseId}`}>{t('What happened?')}</Label>
                          <Textarea id={`lost-note-${h.equipmentId}-${h.warehouseId}`} name="note" rows={2} required />
                          <FieldError name="note" />
                        </div>
                        <FormButtons label={t('Write them off')} />
                      </ActionForm>
                    </Modal>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {canChange && <p className="text-xs text-slate-500">{t('When the job is marked done, what it still holds counts as used, up to what it needs; anything beyond that goes back to free stock.')}</p>}
        </CardBody>
      )}

      {supply.goneOut.length > 0 && (
        <CardBody className="space-y-1 border-t border-slate-100 text-sm text-slate-600">
          <p className="font-medium text-slate-900">{t('Gone out of the warehouses')}</p>
          <ul className="space-y-1">
            {supply.goneOut.map((g) => {
              const lost = g.reason === 'LOST';
              const words = { quantity: g.quantity, equipment: g.equipment, warehouse: g.warehouse };
              return (
                <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="min-w-0">
                    {g.note
                      ? t('{date}: {quantity} × {equipment} from {warehouse}, {label}. {note}', { date: fmtDate(g.at), ...words, label: retell(STOCK_REASON_LABEL[g.reason].toLowerCase()), note: retell(g.note) })
                      : t('{date}: {quantity} × {equipment} from {warehouse}, {label}', { date: fmtDate(g.at), ...words, label: retell(STOCK_REASON_LABEL[g.reason].toLowerCase()) })}
                  </span>
                  {/* What a job used when it was marked done goes back with "done", not entry by entry. */}
                  {canChange && (lost || g.reason === 'SENT') && (
                    <ActionButton
                      action={takeBackGoodsOutAction.bind(null, orderId, g.id)}
                      variant="link"
                      size="sm"
                      saysOnPage
                      confirm={
                        lost
                          ? t('Take this back? The {quantity} × {equipment} are on the shelf at {warehouse} again, held for this job, and the job no longer needs that many again.', words)
                          : t('Take this back? The {quantity} × {equipment} are on the shelf at {warehouse} again, held for this job.', words)
                      }
                    >
                      {lost ? t('Not lost after all') : t('Not sent to the site after all')}
                    </ActionButton>
                  )}
                </li>
              );
            })}
          </ul>
        </CardBody>
      )}

      {supply.tracked && (canChange || quote.reading) && (
        <CardBody className="space-y-2 border-t border-slate-100">
          {!supply.checkDue && supply.checked && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>{supply.checked.by ? t('List checked against the quote on {date} by {name}.', { date: fmtDate(supply.checked.at), name: supply.checked.by }) : t('List checked against the quote on {date}.', { date: fmtDate(supply.checked.at) })}</span>
              {canChange && (
                <ActionButton
                  action={markListNotCheckedAction.bind(null, orderId)}
                  variant="link"
                  size="sm"
                  saysOnPage
                  confirm={t('Mark the list as not checked after all? Nothing more is ordered or kept from stock for this job, and nobody is booked, until it is checked. What was ordered, kept or booked since stays.')}
                >
                  {t('Not checked after all')}
                </ActionButton>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500">
            <span>{readingWords(quote.reading)}</span>
            {canChange && reader}
          </div>
          {/* While the list is being checked, the notes are in the alert above. */}
          {!checking && <AssistantNotes notes={notes} className="text-sm text-slate-700" />}
        </CardBody>
      )}
    </Card>
  );
}
