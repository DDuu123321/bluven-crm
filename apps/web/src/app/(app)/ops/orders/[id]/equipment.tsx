import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  LINE_KINDS,
  LINE_KIND_LABEL,
  STOCK_REASON_LABEL,
  differenceWords,
  keepFreeStock,
  warehouseFor,
  type AcceptedReading,
  type EquipmentRow,
  type FreeAt,
  type JobLine,
  type JobSupplyView,
  type OperationsView,
  type QuoteDifference,
  type WarehouseRow,
} from '@bluven/core';
import { retell, rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { GoodsRows, SupplyBadge, WorkAndFees } from '@/components/job-goods';
import { Alert, Card, CardBody, CardHeader, Input, Label, LinkButton, Select, Textarea } from '@/components/ui';
import { fmtDate, sentences } from '@/lib/fmt';
import {
  addJobLineAction,
  applyQuoteDifferenceAction,
  changeJobLineAction,
  heldGoodsOutAction,
  letStockBeKeptAction,
  markListCheckedAction,
  markListNotCheckedAction,
  removeJobLineAction,
  setJobEquipmentAction,
  takeBackGoodsOutAction,
  takeFromStockAction,
  unlinkJobLineAction,
} from '../../actions';
import { MatchLine, catalogueOptions } from '../../catalogue';
import { BringOver } from '../../transfers';

/** For each item: where it is free, at the warehouses in use. */
export type FreeStock = Map<string, FreeAt[]>;

/** What the list was made from, in a sentence: the reading of the quote, its design in Pylon, or both. */
export function readingWords(reading: AcceptedReading | null): string {
  if (!reading) return t('The quote has not been read.');
  if (reading.status === 'READ') {
    if (!reading.readAt) return t('The equipment is as the design in Pylon has it. The quote itself has not been read: work and fees may be missing.');
    return reading.design.length > 0
      ? t('The equipment is as the design in Pylon has it. The rest is what the assistant read from the quote {date}, which can be wrong: the quote is the record.', { date: fmtDate(reading.readAt) })
      : t('The assistant read the quote {date}. It can be wrong: the quote is the record.', { date: fmtDate(reading.readAt) });
  }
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
 * Who says what a line takes from stock. What is free is kept for the job by the CRM itself, so
 * nothing is to be filled in for it. A person who wants it otherwise takes the second choice, and
 * then says how many come from stock and where; the CRM leaves the line alone from then on.
 */
function FromStock({ line, warehouses, free }: { line: JobLine; warehouses: WarehouseRow[]; free: FreeAt[] }) {
  const id = `line-${line.id}`;
  const options = [...warehouses];
  // A warehouse that was switched off stays a choice on the line that takes from it.
  if (line.stockWarehouseId && !options.some((w) => w.id === line.stockWarehouseId)) options.push({ id: line.stockWarehouseId, name: t('{stockWarehouse} (switched off)', { stockWarehouse: line.stockWarehouse ?? t('Warehouse') }), states: [], isActive: false });
  const freeAt = (warehouseId: string): string => {
    const n = free.find((f) => f.warehouseId === warehouseId)?.free ?? 0;
    const mine = line.stockWarehouseId === warehouseId ? line.fromStock : 0;
    return mine > 0 ? t('({n} free, besides the {mine} this job takes)', { n, mine }) : t('({n} free)', { n });
  };
  // The choices, their labels and the fields are siblings: the fields show while the second choice is taken.
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-slate-600">{t('From stock')}</legend>
      <input type="radio" id={`${id}-by-itself`} name="stockByHand" value="" defaultChecked={!line.stockByHand} className="mr-2 size-4 align-middle accent-brand-600" />
      <label htmlFor={`${id}-by-itself`} className="align-middle text-sm text-slate-700">
        {t('What is free is kept for this job by itself')}
      </label>
      <br />
      <input type="radio" id={`${id}-by-hand`} name="stockByHand" value="on" defaultChecked={line.stockByHand} className="peer mt-1.5 mr-2 size-4 align-middle accent-brand-600" />
      <label htmlFor={`${id}-by-hand`} className="align-middle text-sm text-slate-700">
        {t('I say how many, and from which warehouse')}
      </label>
      <div className="mt-3 hidden gap-3 pl-6 peer-checked:grid sm:grid-cols-[7rem_1fr]">
        <div>
          <Label htmlFor={`${id}-stock`}>{t('How many')}</Label>
          <Input id={`${id}-stock`} name="fromStock" defaultValue={line.fromStock} required inputMode="numeric" />
          {line.lost > 0 && <p className="mt-1 text-xs text-slate-500">{t('{lost} written off: that many more can come from stock, to replace them.', { lost: line.lost })}</p>}
          <FieldError name="fromStock" />
        </div>
        <div>
          <Label htmlFor={`${id}-warehouse`}>{t('Warehouse')}</Label>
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
            <Select id={`${id}-warehouse`} name="stockWarehouseId" defaultValue={line.stockWarehouseId ?? ''}>
              <option value="">{t('Only when some come from stock')}</option>
              {options.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} {freeAt(w.id)}
                </option>
              ))}
            </Select>
          )}
          <FieldError name="stockWarehouseId" />
        </div>
      </div>
    </fieldset>
  );
}

/** Changes a line: what it is, where it is not in the catalogue, how many, and where they come from. */
function ChangeLine({ orderId, line: l, warehouses, free }: { orderId: string; line: JobLine; warehouses: WarehouseRow[]; free: FreeAt[] }) {
  return (
    <Modal trigger={t('Change')} title={l.name} size="sm" triggerClassName={MENU_ITEM}>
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
                <p className="text-sm break-words text-slate-900">{l.text}</p>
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
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={`line-quantity-${l.id}`}>{t('How many the job needs')}</Label>
            <Input id={`line-quantity-${l.id}`} name="quantity" defaultValue={l.quantity} required inputMode="numeric" />
            <FieldError name="quantity" />
          </div>
          {l.kind === 'GOODS' && (
            <div>
              <Label htmlFor={`line-other-${l.id}`}>{t('Of them come another way')}</Label>
              <Input id={`line-other-${l.id}`} name="otherSupply" defaultValue={l.otherSupply} required inputMode="numeric" />
              <p className="mt-1 text-xs text-slate-500">{t('The electrician brings them, or the customer has them. Nothing is ordered for them.')}</p>
              <FieldError name="otherSupply" />
            </div>
          )}
        </div>
        {l.kind === 'GOODS' && l.equipmentId && <FromStock line={l} warehouses={warehouses} free={free} />}
        <FormButtons label={t('Save')} />
      </ActionForm>
    </Modal>
  );
}

/**
 * What Not this entry does to a line that something was ordered or taken from stock for. Nothing to
 * ask about for any other, nor for one of which some are with the customer or left a warehouse for
 * the job: that line stays its entry, and the click is told why.
 */
function notThisEntryWords(l: JobLine, supply: JobSupplyView): string | undefined {
  if (l.ordered === 0 && l.fromStock === 0) return undefined;
  const goneOut = supply.goneOut.some((g) => g.equipmentId === l.equipmentId);
  if (l.onSite > 0 || goneOut) return undefined;
  return sentences(
    t('Not {name} after all?', { name: l.name }),
    l.ordered > 0 ? t('What was ordered for this job as {name} stays on its purchase order and comes in for stock.', { name: l.name }) : '',
    l.fromStock > 0 ? t('What it took from stock is free again.') : '',
    l.source === 'QUOTE' ? t('The line stays with the quote’s words, to be matched again.') : t('The line stays on the list, to be matched again.'),
  );
}

/** Part of what a warehouse holds for a line went to the customer ahead of the rest, or is damaged or lost. */
function HeldGoodsOut({ orderId, held: h, reason, several }: { orderId: string; held: JobSupplyView['held'][number]; reason: 'SENT' | 'LOST'; /** Another warehouse holds some of it too, so the button says which one is meant. */ several: boolean }) {
  const sent = reason === 'SENT';
  const id = `${sent ? 'sent' : 'lost'}-${h.equipmentId}-${h.warehouseId}`;
  const words = { equipment: h.equipment, warehouse: h.warehouse };
  const label = sent ? t('Some went to the customer already') : t('Damaged or lost');
  return (
    <Modal
      trigger={several ? t('{label} ({warehouse})', { label, warehouse: h.warehouse }) : label}
      title={sent ? t('{equipment}: went to the customer', words) : t('{equipment} damaged or lost', words)}
      size="sm"
      triggerClassName={MENU_ITEM}
      description={
        sent
          ? t('For a part that went ahead from {warehouse}. When everything is there, use Delivered instead.', words)
          : t('They come off the shelf at {warehouse}, and the job needs that many again.', words)
      }
    >
      <ActionForm action={heldGoodsOutAction.bind(null, orderId)} className="space-y-4">
        <input type="hidden" name="equipmentId" value={h.equipmentId} />
        <input type="hidden" name="warehouseId" value={h.warehouseId} />
        <input type="hidden" name="reason" value={reason} />
        <div>
          <Label htmlFor={id}>{t('How many')}</Label>
          <Input id={id} name="quantity" defaultValue={sent ? h.quantity : 1} required inputMode="numeric" />
          <FieldError name="quantity" />
        </div>
        <div>
          <Label htmlFor={`${id}-note`} optional={sent}>
            {sent ? t('Note') : t('What happened?')}
          </Label>
          {sent ? <Input id={`${id}-note`} name="note" /> : <Textarea id={`${id}-note`} name="note" rows={2} required />}
          <FieldError name="note" />
        </div>
        <FormButtons label={sent ? t('They are with the customer') : t('Write them off')} />
      </ActionForm>
    </Modal>
  );
}

/** What the quote and the list say differently, each with the button that makes the list say what the quote says. */
function Differences({ orderId, differences }: { orderId: string; differences: QuoteDifference[] }) {
  if (differences.length === 0) return null;
  return (
    <div>
      <p className="text-sm font-medium text-slate-900">{t('Where the quote reads differently')}</p>
      <ul className="mt-2 space-y-2">
        {differences.map((d) => (
          <li key={d.key} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
            <span className="min-w-0">{differenceWords(d)}</span>
            <ActionButton action={applyQuoteDifferenceAction.bind(null, orderId, d.key)} size="sm" confirm={d.type === 'TAKE_OFF' ? t('Take {name} off this job’s list?', { name: d.name }) : undefined}>
              {d.type === 'ADD' ? t('Add to the list') : d.type === 'TAKE_OFF' ? t('Take off') : t('Set to {to}', { to: d.to })}
            </ActionButton>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500">{t('Leave it as it is where the list is right.')}</p>
    </div>
  );
}

/** Why the list is to be checked. */
function checkWords(supply: JobSupplyView): string {
  if (supply.checkReason === 'DIFFERS') return t('The quote reads differently from this list.');
  if (supply.checkReason === 'ACCEPTED_AGAIN') return t('Sales pushed the order again, and this list was made for the submission before.');
  return supply.lines.some((l) => l.source === 'QUOTE') ? t('The list was written from the quote the customer accepted.') : t('The list is to say what the quote the customer accepted says.');
}

/**
 * The goods of a job: each with how many it needs, where they are, and the one step that is next
 * with it. What is free in stock is kept for the job by itself, so a step is there only for what is
 * missing: bring it over from another warehouse, or order it. Operations keeps the list while the
 * job is being arranged. Afterwards it is there to read.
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
  /** What was noted about stock on a job from before its goods were listed here. */
  legacyStock: string;
}) {
  const { supply } = view;
  const listed = new Set(supply.lines.flatMap((l) => (l.equipmentId ? [l.equipmentId] : [])));
  const toAdd = catalogue.filter((e) => !listed.has(e.id));
  const short = supply.lines.filter((l) => l.missing > 0 && l.equipmentId);
  const checking = canChange && supply.checkDue;
  const freeOf = (l: JobLine): FreeAt[] => (l.equipmentId ? (freeStock.get(l.equipmentId) ?? []) : []);
  const freeWords = (equipmentId: string): string => {
    const at = freeStock.get(equipmentId) ?? [];
    return at.length === 0 ? '' : ` ${t('(free: {places})', { places: at.map((f) => t('{free} at {warehouse}', { free: f.free, warehouse: f.warehouse })).join(t(', ')) })}`;
  };

  /**
   * What is missing of a line: taken from a warehouse that serves the job, which only happens where
   * a person decides what comes from stock, brought over from another that has it free, or ordered.
   * The warehouse to take it from is the one the CRM itself would keep it at.
   */
  const supplyIt = (l: JobLine): ReactNode => {
    if (l.missing <= 0 || supply.checkDue) return null;
    const own = (l.stockWarehouseId && warehouses.find((w) => w.id === l.stockWarehouseId)) || warehouseFor(warehouses, jobState);
    const free = freeOf(l);
    const equipmentId = l.equipmentId ?? '';
    const [shelf] = keepFreeStock(
      [{ lineId: l.id, orderId, equipmentId, missing: l.missing, warehouseId: l.stockWarehouseId, state: jobState }],
      free.map((f) => ({ equipmentId, warehouseId: f.warehouseId, states: warehouses.find((w) => w.id === f.warehouseId)?.states ?? [], free: f.free })),
    );
    const here = free.find((f) => f.warehouseId === shelf?.warehouseId);
    // A warehouse that covers the whole of it first.
    const from = [...free.filter((f) => f.free >= l.missing), ...free.filter((f) => f.free < l.missing)];
    const first = here ? undefined : from[0];
    const n = Math.min(l.missing, (here ?? first)?.free ?? 0);
    return (
      <>
        {here && (
          <ActionButton action={takeFromStockAction.bind(null, orderId, l.id, here.warehouseId, String(n))} size="sm" variant="primary">
            {t('Take {n} from {warehouse}', { n, warehouse: here.warehouse })}
          </ActionButton>
        )}
        {first && (
          <BringOver
            id={`bring-${l.id}`}
            trigger={t('Bring {n} over from {warehouse}', { n, warehouse: first.warehouse })}
            title={t('{equipment} from another warehouse', { equipment: l.name })}
            equipmentId={l.equipmentId!}
            orderId={orderId}
            from={from}
            to={warehouses}
            toFirst={own?.id ?? 'SITE'}
            toCustomer
            quantity={n}
          />
        )}
        <LinkButton href={`/ops/purchasing/new?need=${l.id}`} size="sm" variant={here || first ? 'secondary' : 'primary'}>
          {t('Order {n}', { n: l.missing })}
        </LinkButton>
      </>
    );
  };

  const lineMenu = (l: JobLine): ReactNode => {
    const held = l.equipmentId ? supply.held.filter((h) => h.equipmentId === l.equipmentId) : [];
    return (
      <MoreMenu quiet label={t('More on {name}', { name: l.name })}>
        <ChangeLine orderId={orderId} line={l} warehouses={warehouses} free={freeOf(l)} />
        {l.stockByHand && (
          <ActionButton inMenu action={letStockBeKeptAction.bind(null, orderId, l.id)}>
            {t('Keep stock by itself again')}
          </ActionButton>
        )}
        {l.equipmentId && (
          <ActionButton inMenu action={unlinkJobLineAction.bind(null, orderId, l.id)} confirm={notThisEntryWords(l, supply)}>
            {t('Not this entry')}
          </ActionButton>
        )}
        {held.map((h) => (
          <HeldGoodsOut key={`sent-${h.warehouseId}`} orderId={orderId} held={h} reason="SENT" several={held.length > 1} />
        ))}
        {held.map((h) => (
          <HeldGoodsOut key={`lost-${h.warehouseId}`} orderId={orderId} held={h} reason="LOST" several={held.length > 1} />
        ))}
        <ActionButton
          inMenu="danger"
          action={removeJobLineAction.bind(null, orderId, l.id)}
          confirm={l.ordered > 0 ? t('Take {name} off this job’s list? What was ordered for this job stays on its purchase order and comes in for stock.', { name: l.name }) : t('Take {name} off this job’s list?', { name: l.name })}
        >
          {t('Remove')}
        </ActionButton>
      </MoreMenu>
    );
  };

  /**
   * Under where the units are: what is to do about the line, and while nothing can be ordered yet,
   * where more of it is free. That a person decides what comes from stock is said where the line is
   * short: there it is why free stock is not kept by itself.
   */
  const under = (l: JobLine): ReactNode => {
    const free = checking && l.missing > 0 ? freeOf(l) : [];
    const byHand = l.stockByHand && l.missing > 0;
    const next = l.equipmentId ? supplyIt(l) : <MatchLine orderId={orderId} lineId={l.id} text={l.text} entries={toAdd} more={freeWords} variant="primary" />;
    if (!next && !byHand && free.length === 0) return null;
    return (
      <div className="pl-3.5">
        {free.length > 0 && <p className="mt-1 text-xs text-slate-500">{t('Free: {places}', { places: free.map((f) => t('{free} at {warehouse}', { free: f.free, warehouse: f.warehouse })).join(t(', ')) })}</p>}
        {byHand && <p className="mt-1 text-xs text-slate-500">{t('What comes from stock was set by hand, so nothing is kept by itself.')}</p>}
        {next && <div className="mt-2 flex flex-wrap items-center gap-2">{next}</div>}
      </div>
    );
  };

  const addMenu = canChange && (
    <MoreMenu label={t('Add an item')} size="sm">
      {toAdd.length > 0 && (
        <Modal trigger={t('Goods from the catalogue')} title={t('Add goods from the catalogue')} size="sm" triggerClassName={MENU_ITEM}>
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
            <FormButtons label={t('Add to this job')} pending={t('Adding…')} />
          </ActionForm>
        </Modal>
      )}
      <Modal trigger={t('Work, a fee or other goods')} title={t('Add to this job’s list')} triggerClassName={MENU_ITEM} description={t('For what is on the quote and is not in the catalogue: work on site, a fee, or goods to be matched to the catalogue later.')}>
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
    </MoreMenu>
  );

  return (
    <Card id="equipment">
      <CardHeader
        title={t('What this job needs')}
        actions={
          <>
            {supply.tracked && !supply.closed && supply.lines.length > 0 && <SupplyBadge supply={supply} />}
            {canChange && !supply.checkDue && short.length > 1 && (
              <LinkButton href={`/ops/purchasing/new?order=${orderId}`} size="sm">
                {t('Order all that is missing')}
              </LinkButton>
            )}
            {addMenu}
          </>
        }
      />
      {!supply.tracked && (
        <CardBody className="text-sm text-slate-600">
          {rich(t('This job was accepted before its goods were listed here. Its stock was noted as: <b>{legacyStock}</b>.', { legacyStock }), { b: (text) => <span className="font-medium text-slate-900">{text}</span> })}{' '}
          {canChange && t('List what it needs to follow its orders and arrivals here; from then on its electrician and date wait for the goods like any other job.')}
        </CardBody>
      )}

      {checking && (
        <div className="border-b border-slate-100 px-5 py-4">
          <Alert tone="violet" title={t('Check this list against the quote')}>
            <p>{sentences(checkWords(supply), t('See that every item and number is right. Nothing is ordered for this job, and nobody is booked, until it is checked.'))}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
              <ActionButton action={markListCheckedAction.bind(null, orderId)} variant="primary" size="sm">
                {t('The list is right')}
              </ActionButton>
              {(quote.reading?.documentIds ?? []).map((documentId, i) => (
                <a key={documentId} href={`/api/documents/${documentId}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
                  {i > 0 ? t('Open the quote ({n})', { n: i + 1 }) : t('Open the quote')}
                </a>
              ))}
            </div>
          </Alert>
          {quote.differences.length > 0 && (
            <div className="mt-4">
              <Differences orderId={orderId} differences={quote.differences} />
            </div>
          )}
        </div>
      )}

      {supply.tracked && supply.lines.length === 0 && (
        <CardBody className="text-sm text-slate-600">{canChange ? t('Nothing is listed yet. Put everything on the quote here: the goods, work such as a backup circuit, and fees such as freight.') : t('Nothing is listed yet.')}</CardBody>
      )}
      <GoodsRows supply={supply} ownNames={checking} under={canChange ? under : undefined} menu={canChange ? lineMenu : undefined} />
      <WorkAndFees supply={supply} open={checking} actions={canChange ? lineMenu : undefined} />
    </Card>
  );
}

/** What went out of the warehouses for a job, what the assistant made of its quote, and who checked its list: kept to be looked up, and out of the way until then. */
export function JobGoodsRecord({
  orderId,
  supply,
  canChange,
  quote,
  reader,
}: {
  orderId: string;
  supply: JobSupplyView;
  canChange: boolean;
  quote: { reading: AcceptedReading | null; differences: QuoteDifference[] };
  /** The button that has the quote read, where the assistant reads quotes. */
  reader?: ReactNode;
}) {
  const notes = readingNotes(quote.reading);
  const checked = !supply.checkDue && supply.checked;
  // While the list is being checked the differences stand beside it.
  const differences = canChange && !supply.checkDue ? quote.differences.filter((d) => d.type !== 'UNSURE') : [];
  const showReading = supply.tracked && (canChange || !!quote.reading);
  if (!checked && !showReading && supply.goneOut.length === 0) return null;
  return (
    <Card>
      <details className="group">
        <summary className="cursor-pointer px-5 py-3.5 text-sm font-semibold text-slate-900 hover:text-slate-700">{t('Records of the goods')}</summary>
        <div className="space-y-4 border-t border-slate-100 px-5 py-4 text-sm text-slate-600">
          {supply.goneOut.length > 0 && (
            <div>
              <p className="font-medium text-slate-900">{t('Gone out of the warehouses')}</p>
              <ul className="mt-1 space-y-1.5">
                {supply.goneOut.map((g) => {
                  const lost = g.reason === 'LOST';
                  const words = { quantity: g.quantity, equipment: g.equipment, warehouse: g.warehouse };
                  const said = { date: fmtDate(g.at), ...words, label: retell(STOCK_REASON_LABEL[g.reason].toLowerCase()) };
                  return (
                    <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <span className="min-w-0">{g.note ? t('{date}: {quantity} × {equipment} from {warehouse}, {label}. {note}', { ...said, note: retell(g.note) }) : t('{date}: {quantity} × {equipment} from {warehouse}, {label}', said)}</span>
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
                          {lost ? t('Not lost after all') : t('Not with the customer after all')}
                        </ActionButton>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {checked && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{checked.by ? t('List checked against the quote on {date} by {name}.', { date: fmtDate(checked.at), name: checked.by }) : t('List checked against the quote on {date}.', { date: fmtDate(checked.at) })}</span>
              {canChange && (
                <ActionButton
                  action={markListNotCheckedAction.bind(null, orderId)}
                  variant="link"
                  size="sm"
                  saysOnPage
                  confirm={t('Mark the list as not checked after all? Nothing more is ordered for this job, and nobody is booked, until it is checked. What was ordered, kept or booked since stays.')}
                >
                  {t('Not checked after all')}
                </ActionButton>
              )}
            </div>
          )}
          <Differences orderId={orderId} differences={differences} />
          {showReading && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{readingWords(quote.reading)}</span>
                {canChange && reader}
              </div>
              <AssistantNotes notes={notes} className="text-slate-700" />
            </div>
          )}
        </div>
      </details>
    </Card>
  );
}
