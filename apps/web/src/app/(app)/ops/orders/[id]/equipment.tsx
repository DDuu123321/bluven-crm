import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_LABEL,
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
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { JobLineList, JobPurchaseOrders, SupplyBadge, SupplyLines } from '@/components/operations';
import { Alert, Card, CardBody, CardHeader, Input, Label, LinkButton, Select, Textarea } from '@/components/ui';
import { fmtDate } from '@/lib/fmt';
import {
  addJobLineAction,
  applyQuoteDifferenceAction,
  changeJobLineAction,
  heldGoodsOutAction,
  linkJobLineAction,
  markListCheckedAction,
  removeJobLineAction,
  setJobEquipmentAction,
  unlinkJobLineAction,
} from '../../actions';

/** What is free of one item at a warehouse in use. */
export interface FreeAt {
  warehouseId: string;
  warehouse: string;
  free: number;
}

/** For each item: what is free of it at each warehouse in use. */
export type FreeStock = Map<string, FreeAt[]>;

/** What the assistant made of the quote, in a sentence. */
export function readingWords(reading: AcceptedReading | null): string {
  if (!reading) return 'The quote has not been read.';
  if (reading.status === 'READ') return `The assistant read the quote ${fmtDate(reading.readAt)}. It can be wrong: the quote is the record.`;
  if (reading.status === 'NO_FILE') return 'There was no quote on file to read.';
  if (reading.status === 'NOT_A_QUOTE') return 'The file on record as the quote did not look like one, so nothing was taken from it.';
  return `The quote could not be read${reading.notes ? `: ${reading.notes}` : '.'}`;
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
      <p className="text-xs font-medium opacity-75">From the assistant</p>
      <p className="whitespace-pre-wrap">{notes}</p>
    </div>
  );
}

/** Where goods come from: so many from stock at a warehouse, so many another way. */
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
  if (line?.stockWarehouseId && !options.some((w) => w.id === line.stockWarehouseId)) options.push({ id: line.stockWarehouseId, name: `${line.stockWarehouse ?? 'Warehouse'} (switched off)`, isActive: false });
  const freeAt = (warehouseId: string): string => {
    if (!free) return '';
    const n = free.find((f) => f.warehouseId === warehouseId)?.free ?? 0;
    const mine = line && line.stockWarehouseId === warehouseId ? line.fromStock : 0;
    return mine > 0 ? ` (${n} free, besides the ${mine} this job takes)` : ` (${n} free)`;
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor={`${id}-stock`}>Of them from stock</Label>
        <Input id={`${id}-stock`} name="fromStock" defaultValue={line?.fromStock ?? 0} required inputMode="numeric" />
        {line && line.lost > 0 && <p className="mt-1 text-xs text-slate-500">{line.lost} written off: that many more can come from stock, to replace them.</p>}
        <FieldError name="fromStock" />
      </div>
      <div>
        <Label htmlFor={`${id}-warehouse`}>Taken at</Label>
        {options.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            No warehouse is on the list yet.{' '}
            <Link href="/ops/purchasing/stock" className="font-medium text-brand-700 hover:underline">
              Add one
            </Link>{' '}
            to take goods from stock.
          </p>
        ) : (
          <Select id={`${id}-warehouse`} name="stockWarehouseId" defaultValue={line?.stockWarehouseId ?? ''}>
            <option value="">Only when some come from stock</option>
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
      <div className="sm:col-span-2">
        <Label htmlFor={`${id}-other`}>Of them supplied another way</Label>
        <Input id={`${id}-other`} name="otherSupply" defaultValue={line?.otherSupply ?? 0} required inputMode="numeric" />
        <p className="mt-1 text-xs text-slate-500">The electrician brings them, the customer has them, or they come with another item. Nothing is ordered for them.</p>
        <FieldError name="otherSupply" />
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
  const points = any ? ' Go through the points below.' : '';
  if (reason === 'WRITTEN') return `It was taken from the quote the customer accepted. Make sure every item is right, matched to the catalogue where it is goods, and says where it comes from.${points}`;
  if (reason === 'DIFFERS') {
    return `The quote reads differently from this list. ${below.differences ? 'Go through the differences below.' : below.doubts ? 'Go through the points below.' : 'Make sure it says what the quote says.'}`;
  }
  if (reason === 'ACCEPTED_AGAIN') return `The order was accepted again with a later submission, and this list was made for an earlier one. Make sure it says what the new submission’s quote says.${below.differences ? ' The differences are below.' : points}`;
  // A list marked before the reason was kept.
  if (fromQuote) return `It was taken from the quote the customer accepted, or the quote reads differently from it. Make sure every item is right, matched to the catalogue where it is goods, and says where it comes from.${points}`;
  return any ? 'The quote reads differently from this list. Go through the differences below.' : 'Make sure it says what the quote the customer accepted says.';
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
  return [
    `Not ${l.name} after all?`,
    l.ordered > 0 ? `What was ordered for this job as ${l.name} stays on its purchase order and comes in for stock.` : '',
    l.fromStock > 0 ? 'What it took from stock is free again.' : '',
    l.source === 'QUOTE' ? 'The line stays with the quote’s words, to be matched again.' : 'The line stays on the list, to be matched again.',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * A matched line's own words, beside the entry's name: the quote's, for a line written from it, or
 * the words it was listed as, for one operations put on. Empty where they are the entry's name.
 */
function ownWords(l: JobLine): string {
  if (!l.text || lineKey(l.text) === lineKey(l.name)) return '';
  return l.source === 'QUOTE' ? `, from “${l.text}” on the quote` : `, listed as “${l.text}”`;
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
    return at.length === 0 ? '' : ` (free: ${at.map((f) => `${f.free} at ${f.warehouse}`).join(', ')})`;
  };
  const catalogueOptions = (entries: EquipmentRow[]) =>
    EQUIPMENT_CATEGORIES.filter((c) => entries.some((e) => e.category === c)).map((c) => (
      <optgroup key={c} label={EQUIPMENT_CATEGORY_LABEL[c]}>
        {entries
          .filter((e) => e.category === c)
          .map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
              {freeWords(e.id)}
            </option>
          ))}
      </optgroup>
    ));

  const lineActions = (l: JobLine) => (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <Modal trigger="Change" title={l.name} size="sm" variant="link">
        <ActionForm action={changeJobLineAction.bind(null, orderId, l.id)} keepValues className="space-y-4">
          {!l.equipmentId && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <div>
                <Label htmlFor={`line-kind-${l.id}`}>What it is</Label>
                <Select id={`line-kind-${l.id}`} name="kind" defaultValue={l.kind}>
                  {LINE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {LINE_KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
                <FieldError name="kind" />
              </div>
              {l.source === 'QUOTE' ? (
                // The quote's words pair the line with the quote, so they stay as they are.
                <div>
                  <p className="mb-1 text-xs font-medium text-slate-600">Description</p>
                  <p className="break-words text-sm text-slate-900">{l.text}</p>
                  <p className="mt-1 text-xs text-slate-500">A line from the quote keeps the quote’s words.</p>
                </div>
              ) : (
                <div>
                  <Label htmlFor={`line-text-${l.id}`}>Description</Label>
                  <Input id={`line-text-${l.id}`} name="text" defaultValue={l.text} required />
                  <FieldError name="text" />
                </div>
              )}
            </div>
          )}
          <div>
            <Label htmlFor={`line-quantity-${l.id}`}>How many</Label>
            <Input id={`line-quantity-${l.id}`} name="quantity" defaultValue={l.quantity} required inputMode="numeric" />
            <FieldError name="quantity" />
          </div>
          {l.kind === 'GOODS' &&
            (l.equipmentId ? (
              <SupplyFields id={`line-${l.id}`} warehouses={warehouses} free={freeStock.get(l.equipmentId) ?? []} line={l} />
            ) : (
              <div>
                <Label htmlFor={`line-other-${l.id}`}>Of them supplied another way</Label>
                <Input id={`line-other-${l.id}`} name="otherSupply" defaultValue={l.otherSupply} required inputMode="numeric" />
                <p className="mt-1 text-xs text-slate-500">To order it or take it from stock, match it to the catalogue first.</p>
                <FieldError name="otherSupply" />
              </div>
            ))}
          <FormButtons label="Save" />
          {l.equipmentId && (
            <div className="flex flex-wrap items-center gap-x-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <span>
                Matched to {l.name} in the catalogue{ownWords(l)}.
              </span>
              <ActionButton action={unlinkJobLineAction.bind(null, orderId, l.id)} variant="link" size="sm" confirm={notThisEntryWords(l, supply)}>
                Not this entry
              </ActionButton>
            </div>
          )}
        </ActionForm>
      </Modal>
      {l.kind === 'GOODS' && !l.equipmentId && (
        <Modal trigger="Match" title={`Match “${l.text}” to the catalogue`} size="sm" variant="link" description="Goods in the catalogue can be ordered and taken from stock, and have a price and a weight.">
          <ActionForm action={linkJobLineAction.bind(null, orderId, l.id)} className="space-y-4">
            {toAdd.length === 0 ? (
              <p className="text-sm text-slate-600">
                Nothing in the catalogue is left to match it to.{' '}
                <Link href="/ops/purchasing/equipment" className="font-medium text-brand-700 hover:underline">
                  Add it to the catalogue
                </Link>{' '}
                first.
              </p>
            ) : (
              <div>
                <Label htmlFor={`line-link-${l.id}`}>Catalogue entry</Label>
                <Select id={`line-link-${l.id}`} name="equipmentId" defaultValue="" required>
                  <option value="">Choose from the catalogue</option>
                  {catalogueOptions(toAdd)}
                </Select>
                <FieldError name="equipmentId" />
                <p className="mt-1 text-xs text-slate-500">
                  Not in the catalogue yet?{' '}
                  <Link href="/ops/purchasing/equipment" className="font-medium text-brand-700 hover:underline">
                    Add it there
                  </Link>
                  , then come back.
                </p>
              </div>
            )}
            <FormButtons label="Match" />
          </ActionForm>
        </Modal>
      )}
      <ActionButton
        action={removeJobLineAction.bind(null, orderId, l.id)}
        variant="link-danger"
        size="sm"
        confirm={`Take ${l.name} off this job’s list?${l.ordered > 0 ? ' What was ordered for this job stays on its purchase order and comes in for stock.' : ''}`}
      >
        Remove
      </ActionButton>
    </span>
  );

  return (
    <Card id="equipment">
      <CardHeader
        title="What the customer bought"
        description={
          canChange
            ? 'Everything on the quote the customer accepted: goods, work on site and fees. Goods are ordered, taken from stock or come another way. The electrician and the installation date are booked once all of them are here.'
            : 'Everything on the quote the customer accepted, and how the goods came.'
        }
        actions={supply.tracked ? <SupplyBadge state={supply.state} label={supplyLabel(supply.supply)} /> : undefined}
      />
      {!supply.tracked && (
        <CardBody className="text-sm text-slate-600">
          This job was accepted before its goods were listed here. Its stock was noted as: <span className="font-medium text-slate-900">{legacyStock}</span>.
          {canChange && ' List what it needs to follow its orders and arrivals here; from then on its electrician and date wait for the goods like any other job.'}
        </CardBody>
      )}

      {checking && (
        <div className="border-b border-slate-100 px-4 py-3">
          <Alert tone="violet" title="Check this list against the quote">
            <p>
              {checkWords(supply.checkReason, fromQuote, { differences: differences.length > 0, doubts: unsure.length > 0 })} Nothing is ordered for this job, and nobody is booked, until it is checked.
            </p>
            <AssistantNotes notes={notes} className="mt-2" />
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <ActionButton action={markListCheckedAction.bind(null, orderId)} variant="primary" size="sm">
                Mark the list as checked
              </ActionButton>
              {(quote.reading?.documentIds ?? []).map((documentId, i) => (
                <a key={documentId} href={`/api/documents/${documentId}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
                  Open the quote{i > 0 ? ` (${i + 1})` : ''}
                </a>
              ))}
            </div>
          </Alert>
        </div>
      )}

      {canChange && differences.length > 0 && (
        <div className="border-b border-slate-100 px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Where the quote and the list differ</p>
          <ul className="mt-2 space-y-2">
            {differences.map((d) => (
              <li key={d.key} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
                <span className="min-w-0">{differenceWords(d)}</span>
                <ActionButton action={applyQuoteDifferenceAction.bind(null, orderId, d.key)} size="sm" confirm={d.type === 'TAKE_OFF' ? `Take ${d.name} off this job’s list?` : undefined}>
                  {d.type === 'ADD' ? 'Add to the list' : d.type === 'SET' ? `Set to ${d.to}` : 'Take off'}
                </ActionButton>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Leave a difference as it is where the list is right, for example goods the electrician brings. Marking the list as checked settles it.</p>
        </div>
      )}

      {canChange && unsure.length > 0 && (
        <div className="border-b border-slate-100 px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Where the quote is not clear</p>
          <ul className="mt-2 space-y-2">
            {unsure.map((d) => (
              <li key={d.key} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
                <span className="min-w-0">{differenceWords(d)}</span>
                <ActionButton action={applyQuoteDifferenceAction.bind(null, orderId, d.key)} size="sm">
                  {`Set to ${d.to}`}
                </ActionButton>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Leave it as it is where one line covers the others. Marking the list as checked settles it.</p>
        </div>
      )}

      {!canChange ? (
        supply.tracked && <SupplyLines supply={supply} linked />
      ) : (
        <>
          {supply.lines.length > 0 && <JobLineList lines={supply.lines} actions={lineActions} />}
          <CardBody className="space-y-3">
            {supply.tracked && supply.lines.length === 0 && (
              <p className="text-sm text-slate-600">Nothing is listed yet. Put everything on the quote here: the goods, work such as a backup circuit, and fees such as freight.</p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {catalogue.length === 0 ? (
                <p className="text-sm text-slate-600">
                  The catalogue is empty.{' '}
                  <Link href="/ops/purchasing/equipment" className="font-medium text-brand-700 hover:underline">
                    Add what you order first
                  </Link>
                  .
                </p>
              ) : (
                toAdd.length > 0 && (
                  <Modal trigger="Add goods" title="Add goods from the catalogue" variant={supply.lines.length === 0 ? 'primary' : 'secondary'}>
                    <ActionForm action={setJobEquipmentAction.bind(null, orderId)} className="space-y-4">
                      <div>
                        <Label htmlFor="line-equipment">Goods</Label>
                        <Select id="line-equipment" name="equipmentId" defaultValue="" required>
                          <option value="">Choose from the catalogue</option>
                          {catalogueOptions(toAdd)}
                        </Select>
                        <FieldError name="equipmentId" />
                      </div>
                      <div>
                        <Label htmlFor="line-quantity">How many</Label>
                        <Input id="line-quantity" name="quantity" required inputMode="numeric" />
                        <FieldError name="quantity" />
                      </div>
                      <SupplyFields id="line-new" warehouses={warehouses} free={null} line={null} />
                      <FormButtons label="Add to this job" pending="Adding…" />
                    </ActionForm>
                  </Modal>
                )
              )}
              <Modal trigger="Add work, a fee or other goods" title="Add to this job’s list" description="For what is on the quote and is not in the catalogue: work on site, a fee, or goods to be matched to the catalogue later.">
                <ActionForm action={addJobLineAction.bind(null, orderId)} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                    <div>
                      <Label htmlFor="line-kind">What it is</Label>
                      <Select id="line-kind" name="kind" defaultValue="WORK">
                        <option value="WORK">{LINE_KIND_LABEL.WORK}</option>
                        <option value="FEE">{LINE_KIND_LABEL.FEE}</option>
                        <option value="GOODS">Goods not in the catalogue</option>
                      </Select>
                      <FieldError name="kind" />
                    </div>
                    <div>
                      <Label htmlFor="line-text">Description</Label>
                      <Input id="line-text" name="text" required placeholder="As on the quote, for example: Backup circuit" />
                      <FieldError name="text" />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="line-count">How many</Label>
                    <Input id="line-count" name="quantity" defaultValue={1} required inputMode="numeric" />
                    <FieldError name="quantity" />
                  </div>
                  <FormButtons label="Add to this job" pending="Adding…" />
                </ActionForm>
              </Modal>
              {missing && !supply.checkDue && (
                <LinkButton href={`/ops/purchasing/new?order=${orderId}`} variant="primary" size="sm">
                  Enter a purchase order for this job
                </LinkButton>
              )}
              <Link href="/ops/purchasing" className="text-sm font-medium text-brand-700 hover:underline">
                Purchasing
              </Link>
            </div>
            <JobPurchaseOrders purchaseOrders={supply.purchaseOrders} linked className="border-t border-slate-100 pt-3" />
          </CardBody>
        </>
      )}

      {supply.held.length > 0 && (
        <CardBody className="space-y-2 border-t border-slate-100">
          <p className="text-sm font-medium text-slate-900">Held for this job at a warehouse</p>
          <ul className="space-y-1.5">
            {supply.held.map((h) => (
              <li key={`${h.equipmentId}|${h.warehouseId}`} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
                <span className="min-w-0">
                  {h.quantity} × {h.equipment} at {h.warehouse}
                </span>
                {canChange && (
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <Modal trigger="Sent to the site" title={`${h.equipment} sent to the site`} size="sm" variant="link" description={`From ${h.warehouse}: delivered, or picked up by the electrician.`}>
                      <ActionForm action={heldGoodsOutAction.bind(null, orderId)} className="space-y-4">
                        <input type="hidden" name="equipmentId" value={h.equipmentId} />
                        <input type="hidden" name="warehouseId" value={h.warehouseId} />
                        <input type="hidden" name="reason" value="SENT" />
                        <div>
                          <Label htmlFor={`sent-${h.equipmentId}-${h.warehouseId}`}>How many</Label>
                          <Input id={`sent-${h.equipmentId}-${h.warehouseId}`} name="quantity" defaultValue={h.quantity} required inputMode="numeric" />
                          <FieldError name="quantity" />
                        </div>
                        <div>
                          <Label htmlFor={`sent-note-${h.equipmentId}-${h.warehouseId}`} optional>
                            Note
                          </Label>
                          <Input id={`sent-note-${h.equipmentId}-${h.warehouseId}`} name="note" placeholder="For example: went with the delivery on Tuesday" />
                          <FieldError name="note" />
                        </div>
                        <FormButtons label="Sent to the site" />
                      </ActionForm>
                    </Modal>
                    <Modal
                      trigger="Damaged or lost"
                      title={`${h.equipment} damaged or lost`}
                      size="sm"
                      variant="link-danger"
                      description={`They come off the shelf at ${h.warehouse}, and the job needs that many again: they are to be ordered or taken from stock once more.`}
                    >
                      <ActionForm action={heldGoodsOutAction.bind(null, orderId)} className="space-y-4">
                        <input type="hidden" name="equipmentId" value={h.equipmentId} />
                        <input type="hidden" name="warehouseId" value={h.warehouseId} />
                        <input type="hidden" name="reason" value="LOST" />
                        <div>
                          <Label htmlFor={`lost-${h.equipmentId}-${h.warehouseId}`}>How many</Label>
                          <Input id={`lost-${h.equipmentId}-${h.warehouseId}`} name="quantity" defaultValue={1} required inputMode="numeric" />
                          <FieldError name="quantity" />
                        </div>
                        <div>
                          <Label htmlFor={`lost-note-${h.equipmentId}-${h.warehouseId}`}>What happened?</Label>
                          <Textarea id={`lost-note-${h.equipmentId}-${h.warehouseId}`} name="note" rows={2} required />
                          <FieldError name="note" />
                        </div>
                        <FormButtons label="Write them off" />
                      </ActionForm>
                    </Modal>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {canChange && <p className="text-xs text-slate-500">When the job is marked done, what it still holds counts as used, up to what it needs; anything beyond that goes back to free stock.</p>}
        </CardBody>
      )}

      {supply.goneOut.length > 0 && (
        <CardBody className="space-y-1 border-t border-slate-100 text-sm text-slate-600">
          <p className="font-medium text-slate-900">Gone out of the warehouses</p>
          <ul className="space-y-1">
            {supply.goneOut.map((g, i) => (
              <li key={i}>
                {fmtDate(g.at)}: {g.quantity} × {g.equipment} from {g.warehouse}, {STOCK_REASON_LABEL[g.reason].toLowerCase()}
                {g.note ? `. ${g.note}` : ''}
              </li>
            ))}
          </ul>
        </CardBody>
      )}

      {supply.tracked && (canChange || quote.reading) && (
        <CardBody className="space-y-2 border-t border-slate-100">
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
