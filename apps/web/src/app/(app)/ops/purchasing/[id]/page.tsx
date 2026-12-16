import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_LABEL,
  NotFoundError,
  arrivalGroup,
  can,
  dateOnlyString,
  formatCents,
  formatDateOnly,
  getPurchaseOrder,
  listEquipment,
  listJobsBeingArranged,
  listSuppliers,
  listWarehouses,
  type PurchaseOrderView,
} from '@bluven/core';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { PaymentBadge } from '@/components/operations';
import { Badge, Card, CardBody, CardHeader, Dl, EmptyState, Input, Label, PageHeader, Select, Table, Td, Textarea } from '@/components/ui';
import { inputDate } from '@/lib/fmt';
import { requireSession } from '@/lib/session';
import {
  addPurchaseLineAction,
  deletePurchaseOrderAction,
  markPurchaseArrivedAction,
  markPurchasePaidAction,
  markPurchaseUnpaidAction,
  removePurchaseLineAction,
  undoPurchaseArrivalAction,
  updatePurchaseOrderAction,
} from '../../actions';

export const metadata: Metadata = { title: 'Purchase order' };

const dollars = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2));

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
    if (!groups.some((g) => g.key === key)) groups.push({ key, label: l.job ? `${l.job.orderNo}, ${l.job.customerName}` : 'Stock', job: l.job });
  }
  const stockWaits = groups.some((g) => !g.job);
  const today = inputDate(new Date());
  const units = po.lines.reduce((sum, l) => sum + l.quantity, 0);
  const unitsHere = po.lines.reduce((sum, l) => sum + (l.arrivedOn ? l.quantity : 0), 0);

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing?tab=orders', label: 'Purchase orders' }}
        title={`Purchase order ${po.poNumber}`}
        description={`${po.supplier}, ordered ${formatDateOnly(po.orderedOn)}${po.enteredBy ? `. Entered by ${po.enteredBy}` : ''}.`}
        actions={
          po.canDelete && (
            <ActionButton action={deletePurchaseOrderAction.bind(null, po.id)} variant="link-danger" confirm={`Remove purchase order ${po.poNumber}? Use this for an order that was entered by mistake. The jobs it covers go back to waiting for an order.`}>
              Remove this purchase order
            </ActionButton>
          )
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="What is on the order"
            description="Each line is for a job, or for stock. Tick what has come in and mark it as arrived: all of it, or only the lines that came."
            actions={
              <>
                {units > 0 && (unitsHere === units ? <Badge tone="green">All here</Badge> : <Badge tone="blue">{`${unitsHere} of ${units} here`}</Badge>)}
                <Modal trigger="Add a line" title="Add a line" size="md" description="For a job, the equipment has to be on that job’s list. Anything else is ordered for stock.">
                  <ActionForm action={addPurchaseLineAction.bind(null, po.id)} className="space-y-4">
                    <div>
                      <Label htmlFor="line-equipment">Equipment</Label>
                      <Select id="line-equipment" name="equipmentId" defaultValue="" required>
                        <option value="">Choose from the catalogue</option>
                        {EQUIPMENT_CATEGORIES.filter((c) => equipment.some((e) => e.category === c)).map((c) => (
                          <optgroup key={c} label={EQUIPMENT_CATEGORY_LABEL[c]}>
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
                        <Label htmlFor="line-quantity">How many</Label>
                        <Input id="line-quantity" name="quantity" required inputMode="numeric" />
                        <FieldError name="quantity" />
                      </div>
                      <div>
                        <Label htmlFor="line-for">For</Label>
                        <Select id="line-for" name="orderId" defaultValue="">
                          <option value="">Stock</option>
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
                      <SubmitButton pendingLabel="Adding…">Add the line</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              </>
            }
          />
          {po.lines.length === 0 ? (
            <EmptyState title="Nothing is on this order yet">Add its lines: what was ordered, how many, and whether for a job or for stock.</EmptyState>
          ) : (
            <ActionForm action={markPurchaseArrivedAction.bind(null, po.id)}>
              <Table head={['', 'Equipment', 'Arrived', '']}>
                {po.lines.map((l) => (
                  <tr key={l.id}>
                    <Td className="w-8">
                      {!l.arrivedOn && (
                        <input
                          type="checkbox"
                          name="lineIds"
                          value={l.id}
                          // Goods for stock come in at a warehouse: with none on the list, they cannot be marked yet.
                          defaultChecked={!!l.job || warehouses.length > 0}
                          aria-label={`${l.quantity} × ${l.equipment} has arrived`}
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
                            For{' '}
                            <Link href={`/ops/orders/${l.job.orderId}#equipment`} className="font-medium text-brand-700 hover:underline">
                              {l.job.orderNo}
                            </Link>
                            , {l.job.customerName}
                          </>
                        ) : (
                          'For stock'
                        )}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {l.arrivedOn ? (
                        <>
                          <Badge tone="green">{formatDateOnly(l.arrivedOn)}</Badge>
                          <div className="mt-0.5 text-xs text-slate-500">{l.arrivedPlace === 'SITE' ? 'On site' : (l.warehouse ?? '')}</div>
                        </>
                      ) : (
                        <span className="text-slate-400">Not yet</span>
                      )}
                    </Td>
                    <Td className="text-right whitespace-nowrap">
                      {l.arrivedOn ? (
                        l.canUndo && (
                          <ActionButton action={undoPurchaseArrivalAction.bind(null, l.id)} variant="link" size="sm" confirm={`Mark ${l.quantity} × ${l.equipment} as not arrived after all?`}>
                            Not arrived after all
                          </ActionButton>
                        )
                      ) : (
                        <ActionButton action={removePurchaseLineAction.bind(null, l.id)} variant="link-danger" size="sm" confirm={`Take ${l.quantity} × ${l.equipment} off this order?`}>
                          Remove
                        </ActionButton>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
              {waiting.length > 0 && (
                <div className="space-y-3 border-t border-slate-100 px-4 py-3">
                  <FieldError name="lineIds" />
                  <fieldset>
                    <legend className="mb-1.5 text-xs font-medium text-slate-600">Where they came in</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {groups.map((g) => (
                        <div key={g.key}>
                          <Label htmlFor={`place-${g.key}`}>{g.job ? `For ${g.label}` : 'For stock'}</Label>
                          {!g.job && warehouses.length === 0 ? (
                            <p className="mt-1 text-sm text-amber-700">
                              Goods for stock come in at a warehouse, and none is on the list yet.{' '}
                              <Link href="/ops/purchasing/stock" className="font-medium text-brand-700 hover:underline">
                                Add one
                              </Link>
                              .
                            </p>
                          ) : (
                            <Select id={`place-${g.key}`} name={`place-${g.key}`} defaultValue={g.job?.deliveryMode === 'DELIVERY' || warehouses.length === 0 ? 'SITE' : (warehouses[0]?.id ?? '')} required>
                              {g.job && <option value="SITE">On the customer’s site</option>}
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
                      What comes in at a warehouse is held there for its job until it is sent to the site. When the job is marked done, what it still holds counts as used, up to what it needs; anything beyond that goes back to free stock.
                    </p>
                  </fieldset>
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <Label htmlFor="arrived-on">Arrived on</Label>
                      <Input id="arrived-on" name="arrivedOn" type="date" defaultValue={today} required className="w-44" />
                    </div>
                    <div>
                      <Label htmlFor="arrived-freight" optional>
                        Freight, without GST ($)
                      </Label>
                      <Input id="arrived-freight" name="freight" inputMode="decimal" defaultValue={dollars(po.freightCents)} className="w-32" />
                    </div>
                    <SubmitButton pendingLabel="Saving…">Mark the ticked lines as arrived</SubmitButton>
                  </div>
                  <FieldError name="arrivedOn" />
                  <FieldError name="freight" />
                  <p className="text-xs text-slate-500">
                    The freight is what it cost to bring this order in, as one amount for the order. It is shared out over its lines by weight. It can be filled in later.
                  </p>
                  {stockWaits && warehouses.length === 0 && <p className="text-xs text-amber-700">The lines for stock are not ticked: they can be marked as arrived once a warehouse is on the list.</p>}
                  <FormMessage />
                </div>
              )}
            </ActionForm>
          )}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Payment"
              actions={
                po.paidOn ? (
                  <ActionButton action={markPurchaseUnpaidAction.bind(null, po.id)} size="sm" confirm="Mark this order as not paid yet? You are reminded again when it falls due.">
                    Not paid after all
                  </ActionButton>
                ) : (
                  <Modal trigger="Mark as paid" title="The supplier has been paid" size="sm" variant="primary" description="The payment itself is made at the bank. Here you note that it is done, which ends the reminder.">
                    <ActionForm action={markPurchasePaidAction.bind(null, po.id)} className="space-y-4">
                      <div>
                        <Label htmlFor="paid-on">Paid on</Label>
                        <Input id="paid-on" name="paidOn" type="date" defaultValue={today} required />
                        <FieldError name="paidOn" />
                      </div>
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>Mark as paid</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                )
              }
            />
            <CardBody className="space-y-2">
              <PaymentBadge po={po} />
              {!po.paidOn && <p className="text-xs text-slate-500">Operations is reminded the day before the payment falls due.</p>}
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title="The order"
              actions={
                <Modal trigger="Edit" title="Edit the purchase order" size="md">
                  <ActionForm action={updatePurchaseOrderAction.bind(null, po.id)} keepValues className="space-y-4">
                    <div>
                      <Label htmlFor="edit-supplier">Supplier</Label>
                      <Select id="edit-supplier" name="supplierId" defaultValue={po.supplierId}>
                        {choices.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                            {s.isActive ? '' : ' (switched off)'}
                          </option>
                        ))}
                      </Select>
                      <FieldError name="supplierId" />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="edit-number">Purchase order number</Label>
                        <Input id="edit-number" name="poNumber" defaultValue={po.poNumber} required maxLength={50} />
                        <FieldError name="poNumber" />
                      </div>
                      <div>
                        <Label htmlFor="edit-quote">Supplier’s quote number</Label>
                        <Input id="edit-quote" name="quoteNumber" defaultValue={po.quoteNumber} required maxLength={50} />
                        <FieldError name="quoteNumber" />
                      </div>
                      <div>
                        <Label htmlFor="edit-ordered">Ordered on</Label>
                        <Input id="edit-ordered" name="orderedOn" type="date" defaultValue={dateOnlyString(po.orderedOn)} required />
                        <FieldError name="orderedOn" />
                      </div>
                      <div>
                        <Label htmlFor="edit-payby">Pay by</Label>
                        <Input id="edit-payby" name="payBy" type="date" defaultValue={dateOnlyString(po.payBy)} />
                        <p className="mt-1 text-xs text-slate-500">Emptied, it follows the supplier’s days to pay again.</p>
                        <FieldError name="payBy" />
                      </div>
                      <div>
                        <Label htmlFor="edit-freight" optional>
                          Freight, without GST ($)
                        </Label>
                        <Input id="edit-freight" name="freight" inputMode="decimal" defaultValue={dollars(po.freightCents)} />
                        <FieldError name="freight" />
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="edit-note" optional>
                        Note
                      </Label>
                      <Textarea id="edit-note" name="note" rows={2} defaultValue={po.note} maxLength={2000} />
                      <FieldError name="note" />
                    </div>
                    <FormMessage />
                    <div className="flex justify-end gap-2">
                      <CancelButton />
                      <SubmitButton>Save</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              }
            />
            <CardBody>
              <Dl
                rows={[
                  ['Supplier', po.supplier],
                  ['Purchase order number', po.poNumber],
                  ['Supplier’s quote number', po.quoteNumber],
                  ['Ordered on', formatDateOnly(po.orderedOn)],
                  ['Pay by', formatDateOnly(po.payBy)],
                  ['Freight, without GST', po.freightCents === null ? <span className="text-slate-400">Not noted</span> : formatCents(po.freightCents)],
                  ...(po.note ? ([['Note', <span key="note" className="whitespace-pre-wrap">{po.note}</span>]] as [string, ReactNode][]) : []),
                ]}
              />
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
