import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can, listOpenNeeds, listSuppliers, listWarehouses, warehouseFor } from '@bluven/core';
import { rich, t } from '#i18n';
import { ActionForm, FieldError, FormMessage, SubmitButton } from '@/components/client';
import { RecordCell } from '@/components/record-cells';
import { Card, CardBody, CardHeader, EmptyState, Input, Label, LinkButton, PageHeader, Select, Table, Td, Textarea } from '@/components/ui';
import { inputDate } from '@/lib/fmt';
import { pageTitle, requireSession } from '@/lib/session';
import { createPurchaseOrderAction } from '../../actions';
import { ShipToField } from '../ship-to';

export const generateMetadata = pageTitle('Enter a purchase order');

const many = (value: string | string[] | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

export default async function NewPurchaseOrderPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ctx } = await requireSession();
  if (!can(user, 'ops.handoffs')) notFound();
  const sp = await searchParams;
  // Ticked on the list of what is to order, or everything one job still needs.
  const tickedNeeds = new Set(many(sp.need));
  const tickedJobs = new Set(many(sp.order));
  const [suppliers, needs, warehouses] = await Promise.all([listSuppliers(ctx.db), listOpenNeeds(ctx), listWarehouses(ctx.db)]);
  const ticked = needs.filter((n) => !n.blocked && (tickedNeeds.has(n.needId) || tickedJobs.has(n.orderId)));
  // Where the goods go, to begin with: the warehouse of the jobs that are ticked, where that is one and the same, or the only one there is.
  const places = new Set(ticked.map((n) => warehouseFor(warehouses, n.state)?.id ?? ''));
  const shipTo = places.size === 1 ? [...places][0]! : places.size === 0 && warehouses.length === 1 ? warehouses[0]!.id : '';

  return (
    <>
      <PageHeader
        back={{ href: '/ops/purchasing', label: t('Purchasing') }}
        title={t('Enter a purchase order')}
        description={t('For an order you have placed with a supplier. Tick what it covers: the lines of one job for one customer, or of several jobs for a batch. Lines for stock are added on the next page.')}
      />
      {suppliers.length === 0 ? (
        <Card>
          <EmptyState title={t('No supplier is on the list yet')}>
            {rich(t('A purchase order needs its supplier. <a>Add the supplier first</a>.'), {
              a: (text) => (
                <Link href="/ops/purchasing/suppliers" className="font-medium text-brand-700 hover:underline">
                  {text}
                </Link>
              ),
            })}
          </EmptyState>
        </Card>
      ) : (
        <ActionForm action={createPurchaseOrderAction} keepValues className="space-y-4">
          <Card>
            <CardHeader title={t('The order')} />
            <CardBody>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="po-supplier">{t('Supplier')}</Label>
                  <Select id="po-supplier" name="supplierId" defaultValue={suppliers.length === 1 ? suppliers[0]!.id : ''} required>
                    <option value="">{t('Choose a supplier')}</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.termsDays === 0 ? t('paid with the order') : t('{termsDays} days to pay', { termsDays: s.termsDays })})
                      </option>
                    ))}
                  </Select>
                  <FieldError name="supplierId" />
                </div>
                <div>
                  <Label htmlFor="po-ordered">{t('Ordered on')}</Label>
                  <Input id="po-ordered" name="orderedOn" type="date" defaultValue={inputDate(new Date())} required />
                  <FieldError name="orderedOn" />
                </div>
                <div>
                  <Label htmlFor="po-number">{t('Purchase order number')}</Label>
                  <Input id="po-number" name="poNumber" required maxLength={50} />
                  <FieldError name="poNumber" />
                </div>
                <div>
                  <Label htmlFor="po-quote">{t('Supplier’s quote number')}</Label>
                  <Input id="po-quote" name="quoteNumber" required maxLength={50} />
                  <FieldError name="quoteNumber" />
                </div>
                <div>
                  <Label htmlFor="po-payby" optional>
                    {t('Pay by')}
                  </Label>
                  <Input id="po-payby" name="payBy" type="date" />
                  <p className="mt-1 text-xs text-slate-500">{t('Left empty, it is worked out from the day of the order and the supplier’s days to pay. You are reminded the day before.')}</p>
                  <FieldError name="payBy" />
                </div>
                <div>
                  <Label htmlFor="po-expected" optional>
                    {t('Goods expected on')}
                  </Label>
                  <Input id="po-expected" name="expectedOn" type="date" />
                  <p className="mt-1 text-xs text-slate-500">{t('The day the supplier gives. The jobs that wait for these goods show it, and so does the salesperson’s view of them.')}</p>
                  <FieldError name="expectedOn" />
                </div>
                <ShipToField id="po-ship-to" warehouses={warehouses} value={shipTo} />
                <div>
                  <Label htmlFor="po-note" optional>
                    {t('Note')}
                  </Label>
                  <Textarea id="po-note" name="note" rows={2} maxLength={2000} />
                  <FieldError name="note" />
                </div>
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('What it covers')} description={t('What the jobs being arranged still need ordered, after what stock covers. For each ticked line, what is missing goes on the order, marked for that job. The price is without GST and starts as the catalogue has it: put in what the supplier charges this time, and the job costs that.')} />
            {needs.length === 0 ? (
              <EmptyState title={t('No job is waiting for an order')}>{t('The order can be entered all the same: add its lines, for stock, on the next page.')}</EmptyState>
            ) : (
              <Table head={['', t('Order'), t('Goods'), t('To order'), t('Price of one')]}>
                {needs.map((n) => (
                  <tr key={n.needId} className={n.blocked ? 'bg-slate-50/60' : 'hover:bg-slate-50/60'}>
                    <Td className="w-8">
                      <input
                        type="checkbox"
                        name="needIds"
                        value={n.needId}
                        disabled={n.blocked !== null}
                        defaultChecked={ticked.includes(n)}
                        aria-label={`${n.orderNo}: ${n.missing} × ${n.equipment}`}
                        className="size-4 rounded border-slate-300 accent-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                      {/* What the line had to order when this page was drawn: the order is entered for that many, or not at all. */}
                      {!n.blocked && <input type="hidden" name={`missing-${n.needId}`} value={n.missing} />}
                    </Td>
                    {/* Not a link: leaving this page would lose what is ticked and typed. */}
                    <RecordCell name={n.customerName} code={n.orderNo} />
                    <Td>
                      <div className={n.blocked ? 'text-slate-500' : 'text-slate-900'}>{n.equipment}</div>
                      {n.blocked && (
                        <div className="text-xs text-amber-700">
                          {rich(n.blocked === 'CHECK' ? t('To tick it, first <a>check the job’s list against the quote</a>.') : t('To tick it, first <a>match it to the catalogue</a>.'), {
                            a: (text) => (
                              <Link href={n.blocked === 'CHECK' ? `/ops/orders/${n.orderId}?tab=goods#equipment` : '/ops/purchasing'} className="font-medium underline">
                                {text}
                              </Link>
                            ),
                          })}
                        </div>
                      )}
                    </Td>
                    <Td className="tabular-nums text-slate-900">{n.missing}</Td>
                    <Td className="w-36">
                      {!n.blocked && (
                        <>
                          <Input
                            name={`price-${n.needId}`}
                            inputMode="decimal"
                            defaultValue={n.priceCents === null ? '' : (n.priceCents / 100).toFixed(2)}
                            aria-label={t('What one {equipment} costs, without GST', { equipment: n.equipment })}
                            className="w-28 text-right tabular-nums"
                          />
                          <FieldError name={`price-${n.needId}`} />
                        </>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          <FormMessage />
          <div className="flex gap-2">
            <SubmitButton pendingLabel={t('Saving…')}>{t('Enter the purchase order')}</SubmitButton>
            <LinkButton href="/ops/purchasing" variant="secondary">
              {t('Cancel')}
            </LinkButton>
          </div>
        </ActionForm>
      )}
    </>
  );
}
