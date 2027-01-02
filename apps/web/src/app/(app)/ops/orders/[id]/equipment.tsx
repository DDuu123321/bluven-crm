import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  LINE_KINDS,
  LINE_KIND_LABEL,
  STOCK_REASON_LABEL,
  differenceWords,
  keepFreeStock,
  orderedForJob,
  sourceKey,
  warehouseFor,
  type AcceptedReading,
  type FreeAt,
  type JobLine,
  type JobSupplyView,
  type NamedSource,
  type OperationsView,
  type PassingChoice,
  type QuoteDifference,
  type WarehouseRow,
} from '@bluven/core';
import { retell, rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, MENU_ITEM, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { GoodsRows, SupplyBadge, WorkAndFees } from '@/components/job-goods';
import { ModelPicker } from '@/components/model-picker';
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
import { MatchLine } from '../../catalogue';
import { PassOn, TakeOver, passFrom } from '../../passing';
import { BringOver } from '../../transfers';
import { ChangeSources, canChangeSources } from './sources';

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

/** The button that takes units for a line from where they are free. */
function takeWords(n: number, source: NamedSource): string {
  if (source.kind === 'SHELF') return t('Take {n} from {warehouse}', { n, warehouse: source.warehouse });
  if (source.order) return t('Take {n} of PO {poNumber}', { n, poNumber: source.order.poNumber });
  return t('Take {n} on the way from {warehouse}', { n, warehouse: source.from ?? source.warehouse });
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

/** Changes a line: what it is, where it is not in the catalogue, how many, and how many of them come another way. */
function ChangeLine({ orderId, line: l }: { orderId: string; line: JobLine }) {
  return (
    <Modal trigger={t('Change')} title={l.name} size="sm" triggerClassName={MENU_ITEM}>
      {/* Keyed by what the line is: once it has changed, by this form or by itself, the window starts from the new numbers. */}
      <ActionForm key={[l.kind, l.text, l.quantity, l.otherSupply].join('|')} action={changeJobLineAction.bind(null, orderId, l.id)} keepValues className="space-y-4">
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
  const kept = l.kept.length > 0;
  const ordered = orderedForJob(l) > 0;
  if (!ordered && !kept) return undefined;
  const goneOut = supply.goneOut.some((g) => g.equipmentId === l.equipmentId);
  if (l.onSite > 0 || goneOut) return undefined;
  return sentences(
    t('Not {name} after all?', { name: l.name }),
    ordered ? t('What was ordered for this job as {name} stays on its purchase order and comes in for stock.', { name: l.name }) : '',
    kept ? t('What it took from stock is free again.') : '',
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

/** What a job can take units from, and who else has some. All of it empty where the list cannot be changed. */
export interface GoodsAround {
  /** The warehouses in use. */
  warehouses: WarehouseRow[];
  /** For each item, the places the CRM keeps goods at: the shelves, and what is on its way to them for stock. */
  sources: NamedSource[];
  /** What could be passed from which job to which, of the items on the list. */
  passing: PassingChoice[];
}

/** Where an item is free on a shelf, the one with the most first: what can be brought over from there. */
export const freeOnShelves = (sources: readonly NamedSource[], equipmentId: string | null): FreeAt[] =>
  sources
    .filter((s) => s.kind === 'SHELF' && s.equipmentId === equipmentId && s.free > 0)
    .map((s) => ({ warehouseId: s.warehouseId, warehouse: s.warehouse, free: s.free }))
    .sort((a, b) => b.free - a.free);

/**
 * The goods of a job: each with how many it needs, where they come from, and the one step that is
 * next with it. What is free in stock is kept for the job by itself, so a step is there only for
 * what is missing: bring it over from another warehouse, or order it. Operations keeps the list
 * while the job is being arranged. Afterwards it is there to read.
 */
export function JobListCard({
  orderId,
  orderNo,
  view,
  canChange,
  around,
  jobState,
  quote,
  legacyStock,
}: {
  orderId: string;
  orderNo: string;
  view: OperationsView;
  canChange: boolean;
  around: GoodsAround;
  /** The state the job's address is in. Empty when the address does not say. */
  jobState: string;
  /** The reading of the quote operations accepted, and where it and the list differ: lines in doubt as well, while the list is to be checked. */
  quote: { reading: AcceptedReading | null; differences: QuoteDifference[] };
  /** What was noted about stock on a job from before its goods were listed here. */
  legacyStock: string;
}) {
  const { supply } = view;
  const listed = supply.lines.flatMap((l) => (l.equipmentId ? [l.equipmentId] : []));
  const short = supply.lines.filter((l) => l.missing > 0 && l.equipmentId);
  const checking = canChange && supply.checkDue;
  const { warehouses, sources, passing } = around;
  const freeOf = (l: JobLine): FreeAt[] => freeOnShelves(sources, l.equipmentId);

  /**
   * What is missing of a line: taken from a place that serves the job, which only happens where a
   * person decides what comes from stock, or brought over from another warehouse that has it free.
   * The place to take it from is the one the CRM itself would keep it at. Ordering it is offered
   * beside these, and where several items are short; else the card above has that step.
   */
  const supplyIt = (l: JobLine): ReactNode => {
    const { equipmentId } = l;
    if (l.missing <= 0 || supply.checkDue || !equipmentId) return null;
    const own = (l.stockWarehouseId && warehouses.find((w) => w.id === l.stockWarehouseId)) || warehouseFor(warehouses, jobState);
    const places = sources.filter((s) => s.equipmentId === equipmentId);
    const take = keepFreeStock([{ lineId: l.id, orderId, equipmentId, missing: l.missing, kept: l.kept, state: jobState }], places).find((c) => c.quantity > 0);
    const source = take && places.find((s) => sourceKey(s) === sourceKey(take));
    const free = freeOf(l);
    // A warehouse that covers the whole of it first.
    const from = [...free.filter((f) => f.free >= l.missing), ...free.filter((f) => f.free < l.missing)];
    const first = source ? undefined : from[0];
    const choice = !!source || !!first;
    if (!choice && short.length < 2) return null;
    return (
      <>
        {take && source && (
          <ActionButton action={takeFromStockAction.bind(null, orderId, l.id, sourceKey(source), String(take.quantity))} size="sm" variant="primary">
            {takeWords(take.quantity, source)}
          </ActionButton>
        )}
        {first && (
          <BringOver
            id={`bring-${l.id}`}
            trigger={t('Bring {n} over from {warehouse}', { n: Math.min(l.missing, first.free), warehouse: first.warehouse })}
            title={t('{equipment} from another warehouse', { equipment: l.name })}
            equipmentId={equipmentId}
            orderId={orderId}
            from={from}
            to={warehouses}
            toFirst={own?.id ?? 'SITE'}
            toCustomer
            quantity={Math.min(l.missing, first.free)}
            variant="primary"
          />
        )}
        <LinkButton href={`/ops/purchasing/new?need=${l.id}`} size="sm">
          {t('Order {n}', { n: l.missing })}
        </LinkButton>
      </>
    );
  };

  const ofItem = (l: JobLine): PassingChoice[] => passing.filter((c) => c.from.equipmentId === l.equipmentId);

  const lineMenu = (l: JobLine): ReactNode => {
    const held = l.equipmentId ? supply.held.filter((h) => h.equipmentId === l.equipmentId) : [];
    return (
      <MoreMenu quiet label={t('More on {name}', { name: l.name })}>
        <ChangeLine orderId={orderId} line={l} />
        {l.equipmentId && (
          <>
            <PassOn id={`pass-${l.id}`} equipmentId={l.equipmentId} equipment={l.name} from={passFrom(ofItem(l), { from: orderId })} triggerClassName={MENU_ITEM} />
            <TakeOver id={`take-${l.id}`} equipmentId={l.equipmentId} equipment={l.name} job={orderNo} from={passFrom(ofItem(l), { to: orderId })} triggerClassName={MENU_ITEM} />
          </>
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
          confirm={orderedForJob(l) > 0 ? t('Take {name} off this job’s list? What was ordered for this job stays on its purchase order and comes in for stock.', { name: l.name }) : t('Take {name} off this job’s list?', { name: l.name })}
        >
          {t('Remove')}
        </ActionButton>
      </MoreMenu>
    );
  };

  /**
   * Under where the units are: what is to do about the line, and while nothing can be ordered yet,
   * where more of it is free. That a person decides where the units come from is said where the line
   * is short: there it is why free stock is not kept by itself.
   */
  const under = (l: JobLine): ReactNode => {
    const free = checking && l.missing > 0 ? freeOf(l) : [];
    const byHand = l.stockByHand && l.missing > 0;
    const next = l.equipmentId ? supplyIt(l) : <MatchLine orderId={orderId} lineId={l.id} text={l.text} taken={listed} variant="primary" />;
    if (!next && !byHand && free.length === 0) return null;
    return (
      <div className="pl-6">
        {free.length > 0 && <p className="mt-1 text-xs text-slate-500">{t('Free: {places}', { places: free.map((f) => t('{free} at {warehouse}', { free: f.free, warehouse: f.warehouse })).join(t(', ')) })}</p>}
        {byHand && <p className="mt-1 text-xs text-slate-500">{t('Where they come from was set by hand, so nothing is kept by itself.')}</p>}
        {next && <div className="mt-2 flex flex-wrap items-center gap-2">{next}</div>}
      </div>
    );
  };

  const addMenu = canChange && (
    <MoreMenu label={t('Add an item')} size="sm">
      <Modal trigger={t('Goods from the catalogue')} title={t('Add goods from the catalogue')} size="sm" triggerClassName={MENU_ITEM}>
        <ActionForm action={setJobEquipmentAction.bind(null, orderId)} className="space-y-4">
          <div>
            <Label htmlFor="line-equipment">{t('Goods')}</Label>
            <ModelPicker id="line-equipment" name="equipmentId" except={listed} free />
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
        description={canChange && supply.tracked ? t('Kept for it by itself: what is on a shelf first, then what is on its way. Only what neither has is still to order.') : undefined}
        actions={
          <>
            {supply.tracked && !supply.closed && supply.lines.length > 0 && <SupplyBadge supply={supply} />}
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
      <GoodsRows
        supply={supply}
        ownNames={checking}
        linked
        under={canChange ? under : undefined}
        actions={
          canChange
            ? (l) => (
                <>
                  {canChangeSources(l) && <ChangeSources orderId={orderId} line={l} sources={sources} />}
                  {lineMenu(l)}
                </>
              )
            : undefined
        }
      />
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
