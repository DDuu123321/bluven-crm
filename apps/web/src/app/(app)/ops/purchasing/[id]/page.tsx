import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CalendarDays, PenLine, Truck } from 'lucide-react';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, NotFoundError, arrivalGroup, can, dateOnlyString, formatCents, getPurchaseOrder, listEquipment, listJobsBeingArranged, listSuppliers, listWarehouses, warehouseFor, type PurchaseOrderView } from '@bluven/core';
import { rich, t } from '#i18n';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, MoreMenu, SubmitButton } from '@/components/client';
import { PaymentBadge } from '@/components/operations';
import { TickAll } from '@/components/tick-all';
import { Badge, Card, CardBody, CardHeader, Dl, EmptyState, Input, Label, RecordHeader, Select, Table, Td, Textarea } from '@/components/ui';
import { formatDateOnly, inputDate } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { ShipToField } from '../ship-to';
import {
  addPurchaseLineAction,
  deletePurchaseOrderAction,
  markPurchaseArrivedAction,
  markPurchasePaidAction,
  markPurchaseUnpaidAction,
  removePurchaseLineAction,
  undoPurchaseArrivalAction,
  updatePurchaseLineAction,
  updatePurchaseOrderAction,
} from '../../actions';

export const generateMetadata = pageTitle('Purchase order');

const dollars = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2));

/** The form that marks arrivals. The tick boxes of the lines stand outside it, in the table, and belong to it by this name. */
const ARRIVALS = 'arrivals';

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const { id } = await params;
  let po: PurchaseOrderView;
  try {
    po = await getPurchaseOrder(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const [suppliers, equipment, jobs, warehouses] = await Promise.all([listSuppliers(ctx.db, { all: true }), listEquipment(ctx.db), listJobsBeingArranged(ctx), listWarehouses(ctx.db)]);
  // A supplier that was switched off since stays a choice on the order that has it.
  const choices = suppliers.filter((s) => s.isActive || s.id === po.supplierId);
  const waiting = po.lines.filter((l) => !l.arrivedOn);
  // Where the goods still to come come in: one choice for each job on the order, and one for what is for stock.
  const groups: { key: string; label: string; job: PurchaseOrderView['lines'][number]['job'] }[] = [];
  for (const l of waiting) {
    const key = arrivalGroup(l.job?.orderId ?? null);
    if (!groups.some((g) => g.key === key)) groups.push({ key, label: l.job ? `${l.job.orderNo}, ${l.job.customerName}` : t('Stock'), job: l.job });
  }
  const stockWaits = groups.some((g) => !g.job);
  // Where they came in, to begin with: where the order said they go, else the warehouse the job's goods are brought to.
  const shipTo = !po.shipTo ? '' : po.shipTo.site ? 'SITE' : po.shipTo.id;
  const placeOf = (job: (typeof groups)[number]['job']): string => {
    if (shipTo === 'SITE' && job) return 'SITE';
    const place = warehouses.find((w) => w.id === shipTo) ?? (job ? warehouseFor(warehouses, job.state) : null) ?? warehouses[0];
    return place?.id ?? 'SITE';
  };
  const today = inputDate(new Date());
  const units = po.lines.reduce((sum, l) => sum + l.quantity, 0);
  const unitsHere = po.lines.reduce((sum, l) => sum + (l.arrivedOn ? l.quantity : 0), 0);

  return (
    <>
      <RecordHeader
        back={{ href: '/ops/purchasing?tab=orders', label: t('Purchase orders') }}
        title={t('Purchase order {poNumber}', { poNumber: po.poNumber })}
        status={units > 0 && (unitsHere === units ? <Badge tone="green">{t('All here')}</Badge> : <Badge tone="blue">{t('{unitsHere} of {units} here', { unitsHere, units })}</Badge>)}
        facts={[
          { icon: <Truck />, label: t('Supplier'), text: po.supplier },
          { icon: <CalendarDays />, label: t('Ordered'), named: true, text: t('Ordered {date}', { date: formatDateOnly(po.orderedOn) }) },
          ...(po.enteredBy ? [{ icon: <PenLine />, label: t('Entered by'), named: true, text: t('entered by {name}', { name: po.enteredBy }) }] : []),
        ]}
        actions={
          po.canDelete && (
            <MoreMenu label={t('More')}>
              <ActionButton
                action={deletePurchaseOrderAction.bind(null, po.id)}
                inMenu="danger"
                confirm={t('Remove purchase order {poNumber}? Use this for an order that was entered by mistake. The jobs it covers go back to waiting for an order.', { poNumber: po.poNumber })}
              >
                {t('Remove this purchase order')}
              </ActionButton>
            </MoreMenu>
          )
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title={t('What is on the order')}
            description={
              waiting.length > 1
                ? t('Each line is for a job, or for stock. Tick the lines that have come in and mark them as arrived. The box at the top ticks them all.')
                : t('Each line is for a job, or for stock. Tick what has come in and mark it as arrived: all of it, or only the lines that came.')
            }
            actions={
              <>
                <Modal trigger={t('Add a line')} title={t('Add a line')} size="sm" description={t('For a job, the equipment has to be on that job’s list. Anything else is ordered for stock.')}>
                  <ActionForm action={addPurchaseLineAction.bind(null, po.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="line-equipment">{t('Equipment')}</Label>
                      <Select id="line-equipment" name="equipmentId" defaultValue="" required>
                        <option value="">{t('Choose from the catalogue')}</option>
                        {EQUIPMENT_CATEGORIES.filter((c) => equipment.some((e) => e.category === c)).map((c) => (
                          <optgroup key={c} label={t(EQUIPMENT_CATEGORY_LABEL[c])}>
                            {equipment
                              .filter((e) => e.category === c)
                              .map((e) => (
                                <option key={e.id} value={e.id}>
                                  {e.name}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </Select>
                      <FieldError name="equipmentId" />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="line-quantity">{t('How many')}</Label>
                        <Input id="line-quantity" name="quantity" required inputMode="numeric" />
                        <FieldError name="quantity" />
                      </div>
                      <div>
                        <Label htmlFor="line-for">{t('For')}</Label>
                        <Select id="line-for" name="orderId" defaultValue="">
                          <option value="">{t('Stock')}</option>
                          {jobs.map((j) => (
                            <option key={j.orderId} value={j.orderId}>
                              {j.orderNo}, {j.customerName}
                            </option>
                          ))}
                        </Select>
                        <FieldError name="orderId" />
                      </div>
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton pendingLabel={t('Adding…')}>{t('Add the line')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              </>
            }
          />
          {po.lines.length === 0 ? (
            <EmptyState title={t('Nothing is on this order yet')}>{t('Add its lines: what was ordered, how many, and whether for a job or for stock.')}</EmptyState>
          ) : (
            <>
              {/* With several lines still to come, none is ticked beforehand: what is marked as arrived is what somebody ticked. */}
              <Table head={[waiting.length > 1 ? <TickAll key={waiting.map((l) => l.id).join()} form={ARRIVALS} name="lineIds" label={t('Tick every line that is still to come')} /> : '', t('Equipment'), t('Arrived'), '']}>
                {po.lines.map((l) => (
                  <tr key={l.id}>
                    <Td className="w-8">
                      {!l.arrivedOn && (
                        <input
                          // A box keeps the tick it was drawn with, whatever the page says later. So it is drawn anew
                          // when a second line joins the one that was ticked, or when one line is left.
                          key={waiting.length === 1 ? 'the only one' : 'one of several'}
                          type="checkbox"
                          form={ARRIVALS}
                          name="lineIds"
                          value={l.id}
                          // The one line that is left is ticked: there is nothing to tell apart. Goods for stock come
                          // in at a warehouse: with none on the list, they cannot be marked yet.
                          defaultChecked={waiting.length === 1 && (!!l.job || warehouses.length > 0)}
                          aria-label={t('{quantity} × {equipment} has arrived', { quantity: l.quantity, equipment: l.equipment })}
                          className="size-4 rounded border-slate-300 accent-brand-600"
                        />
                      )}
                    </Td>
                    <Td>
                      <div className="font-medium text-slate-900">
                        {l.quantity} × {l.equipment}
                      </div>
                      <div className="text-xs text-slate-500">
                        {l.job ? (
                          <>
                            {rich(t('For <a>{orderNo}</a>, {customer}', { orderNo: l.job.orderNo, customer: l.job.customerName }), {
                              a: (text) => (
                <Link href={`/ops/orders/${l.job!.orderId}?tab=goods#equipment`} className="font-medium text-brand-700 hover:underline">
                  {text}
                </Link>
              ),
                            })}
                          </>
                        ) : (
                          t('For stock')
                        )}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {l.arrivedOn ? (
                        <>
                          <Badge tone="green">{formatDateOnly(l.arrivedOn)}</Badge>
                          <div className="mt-0.5 text-xs text-slate-500">{l.arrivedPlace === 'SITE' ? t('At the customer’s') : (l.warehouse ?? '')}</div>
                        </>
                      ) : (
                        <span className="text-slate-400">{t('Not yet')}</span>
                      )}
                    </Td>
                    <Td className="text-right whitespace-nowrap">
                      {l.arrivedOn ? (
                        l.canUndo && (
                          <ActionButton action={undoPurchaseArrivalAction.bind(null, l.id)} variant="link" size="sm" confirm={t('Mark {quantity} × {equipment} as not arrived after all?', { quantity: l.quantity, equipment: l.equipment })}>
                            {t('Not arrived after all')}
                          </ActionButton>
                        )
                      ) : (
                        <div className="flex items-center justify-end gap-3">
                          <Modal
                            trigger={t('Change')}
                            title={t('Change {quantity} × {equipment}', { quantity: l.quantity, equipment: l.equipment })}
                            variant="link"
                            size="sm"
                            description={t('For a number that was typed wrongly, or that the supplier changed. To order something else, or for another job or for stock, remove the line and add it again.')}
                          >
                            <ActionForm key={l.quantity} action={updatePurchaseLineAction.bind(null, l.id)} className="space-y-4">
                              <div>
                                <Label htmlFor={`quantity-${l.id}`}>{t('How many')}</Label>
                                <Input id={`quantity-${l.id}`} name="quantity" required inputMode="numeric" defaultValue={l.quantity} className="max-w-32" />
                                <FieldError name="quantity" />
                              </div>
                              <FormMessage />
                              <div className="flex justify-end gap-2">
                                <CancelButton />
                                <SubmitButton pendingLabel={t('Saving…')}>{t('Save')}</SubmitButton>
                              </div>
                            </ActionForm>
                          </Modal>
                          <ActionButton action={removePurchaseLineAction.bind(null, l.id)} variant="link-danger" size="sm" confirm={t('Take {quantity} × {equipment} off this order?', { quantity: l.quantity, equipment: l.equipment })}>
                            {t('Remove')}
                          </ActionButton>
                        </div>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
              {waiting.length > 0 && (
                <ActionForm id={ARRIVALS} action={markPurchaseArrivedAction.bind(null, po.id)} className="space-y-3 border-t border-slate-100 px-5 py-3">
                  <FieldError name="lineIds" />
                  <fieldset>
                    <legend className="mb-1.5 text-xs font-medium text-slate-600">{t('Where they came in')}</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {groups.map((g) => (
                        <div key={g.key}>
                          <Label htmlFor={`place-${g.key}`}>{g.job ? t('For {label}', { label: g.label }) : t('For stock')}</Label>
                          {!g.job && warehouses.length === 0 ? (
                            <p className="mt-1 text-sm text-amber-700">
                              {rich(t('Goods for stock come in at a warehouse, and none is on the list yet. <a>Add one</a>.'), {
              a: (text) => (
                <Link href="/ops/purchasing/stock" className="font-medium text-brand-700 hover:underline">
                  {text}
                </Link>
              ),
            })}
                            </p>
                          ) : (
                            <Select id={`place-${g.key}`} name={`place-${g.key}`} defaultValue={placeOf(g.job)} required>
                              {g.job && <option value="SITE">{t('At the customer’s')}</option>}
                              {warehouses.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name}
                                </option>
                              ))}
                            </Select>
                          )}
                          <FieldError name={`place-${g.key}`} />
                        </div>
                      ))}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">
                      {t('What comes in at a warehouse is held there for its job until it is delivered to the customer. When the job is marked done, what it still holds counts as used, up to what it needs; anything beyond that goes back to free stock.')}
                    </p>
                  </fieldset>
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <Label htmlFor="arrived-on">{t('Arrived on')}</Label>
                      <Input id="arrived-on" name="arrivedOn" type="date" defaultValue={today} required className="w-44" />
                    </div>
                    <div>
                      <Label htmlFor="arrived-freight" optional>
                        {t('Freight, without GST ($)')}
                      </Label>
                      <Input id="arrived-freight" name="freight" inputMode="decimal" defaultValue={dollars(po.freightCents)} className="w-32" />
                    </div>
                    <SubmitButton pendingLabel={t('Saving…')}>{t('Mark the ticked lines as arrived')}</SubmitButton>
                  </div>
                  <FieldError name="arrivedOn" />
                  <FieldError name="freight" />
                  <p className="text-xs text-slate-500">
                    {t('The freight is what it cost to bring this order in, as one amount for the order. It is shared out over its lines by weight. It can be filled in later.')}
                  </p>
                  {stockWaits && warehouses.length === 0 && <p className="text-xs text-amber-700">{t('The lines for stock are not ticked: they can be marked as arrived once a warehouse is on the list.')}</p>}
                  <FormMessage />
                </ActionForm>
              )}
            </>
          )}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title={t('Payment')}
              actions={
                po.paidOn ? (
                  <ActionButton action={markPurchaseUnpaidAction.bind(null, po.id)} size="sm" confirm={t('Mark this order as not paid yet? You are reminded again when it falls due.')}>
                    {t('Not paid after all')}
                  </ActionButton>
                ) : (
                  <Modal trigger={t('Mark as paid')} title={t('The supplier has been paid')} size="sm" variant="primary" description={t('The payment itself is made at the bank. Here you note that it is done, which ends the reminder.')}>
                    <ActionForm action={markPurchasePaidAction.bind(null, po.id)} className="space-y-4">
                      <div>
                        <Label htmlFor="paid-on">{t('Paid on')}</Label>
                        <Input id="paid-on" name="paidOn" type="date" defaultValue={today} required />
                        <FieldError name="paidOn" />
                      </div>
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>{t('Mark as paid')}</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                )
              }
            />
            <CardBody className="space-y-2">
              <PaymentBadge po={po} />
              {!po.paidOn && <p className="text-xs text-slate-500">{t('Operations is reminded the day before the payment falls due.')}</p>}
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title={t('The order')}
              actions={
                <Modal trigger={t('Edit')} title={t('Edit the purchase order')} size="sm">
                  <ActionForm action={updatePurchaseOrderAction.bind(null, po.id)} keepValues className="space-y-4">
                    <div>
                      <Label htmlFor="edit-supplier">{t('Supplier')}</Label>
                      <Select id="edit-supplier" name="supplierId" defaultValue={po.supplierId}>
                        {choices.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                            {s.isActive ? '' : t(' (switched off)')}
                          </option>
                        ))}
                      </Select>
                      <FieldError name="supplierId" />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="edit-number">{t('Purchase order number')}</Label>
                        <Input id="edit-number" name="poNumber" defaultValue={po.poNumber} required maxLength={50} />
                        <FieldError name="poNumber" />
                      </div>
                      <div>
                        <Label htmlFor="edit-quote">{t('Supplier’s quote number')}</Label>
                        <Input id="edit-quote" name="quoteNumber" defaultValue={po.quoteNumber} required maxLength={50} />
                        <FieldError name="quoteNumber" />
                      </div>
                      <div>
                        <Label htmlFor="edit-ordered">{t('Ordered on')}</Label>
                        <Input id="edit-ordered" name="orderedOn" type="date" defaultValue={dateOnlyString(po.orderedOn)} required />
                        <FieldError name="orderedOn" />
                      </div>
                      <div>
                        <Label htmlFor="edit-payby">{t('Pay by')}</Label>
                        <Input id="edit-payby" name="payBy" type="date" defaultValue={dateOnlyString(po.payBy)} />
                        <p className="mt-1 text-xs text-slate-500">{t('Emptied, it follows the supplier’s days to pay again.')}</p>
                        <FieldError name="payBy" />
                      </div>
                      <div>
                        <Label htmlFor="edit-expected" optional>
                          {t('Goods expected on')}
                        </Label>
                        <Input id="edit-expected" name="expectedOn" type="date" defaultValue={po.expectedOn ? dateOnlyString(po.expectedOn) : ''} />
                        <FieldError name="expectedOn" />
                      </div>
                      {/* A warehouse that was switched off since stays a choice on the order that goes there. */}
                      <ShipToField id="edit-ship-to" warehouses={po.shipTo && !po.shipTo.site && !warehouses.some((w) => w.id === shipTo) ? [...warehouses, { id: po.shipTo.id, name: po.shipTo.name }] : warehouses} value={shipTo} />
                      <div>
                        <Label htmlFor="edit-freight" optional>
                          {t('Freight, without GST ($)')}
                        </Label>
                        <Input id="edit-freight" name="freight" inputMode="decimal" defaultValue={dollars(po.freightCents)} />
                        <FieldError name="freight" />
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="edit-note" optional>
                        {t('Note')}
                      </Label>
                      <Textarea id="edit-note" name="note" rows={2} defaultValue={po.note} maxLength={2000} />
                      <FieldError name="note" />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>{t('Save')}</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              }
            />
            <CardBody>
              <Dl
                rows={[
                  [t('Supplier'), po.supplier],
                  [t('Purchase order number'), po.poNumber],
                  [t('Supplier’s quote number'), po.quoteNumber],
                  [t('Ordered on'), formatDateOnly(po.orderedOn)],
                  [t('Pay by'), formatDateOnly(po.payBy)],
                  [t('Goods expected on'), po.expectedOn ? formatDateOnly(po.expectedOn) : <span className="text-slate-400">{t('Not known')}</span>],
                  [t('The goods go to'), !po.shipTo ? <span className="text-slate-400">{t('Not known')}</span> : po.shipTo.site ? t('Straight to the customer') : po.shipTo.name],
                  [t('Freight, without GST'), po.freightCents === null ? <span className="text-slate-400">{t('Not noted')}</span> : formatCents(po.freightCents)],
                  ...(po.note ? ([[t('Note'), <span key="note" className="whitespace-pre-wrap">{po.note}</span>]] as [string, ReactNode][]) : []),
                ]}
              />
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
