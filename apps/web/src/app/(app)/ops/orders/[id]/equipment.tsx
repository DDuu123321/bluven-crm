import Link from 'next/link';
import { EQUIPMENT_CATEGORIES, EQUIPMENT_CATEGORY_LABEL, SUPPLY_STATE_LABEL, type EquipmentRow, type OperationsView } from '@bluven/core';
import { ActionButton, ActionForm, CancelButton, FieldError, FormMessage, Modal, SubmitButton } from '@/components/client';
import { JobPurchaseOrders, NeedList, SupplyBadge, SupplyLines } from '@/components/operations';
import { Card, CardBody, CardHeader, Input, Label, LinkButton, Select } from '@/components/ui';
import { removeJobEquipmentAction, setJobEquipmentAction } from '../../actions';

/**
 * What the job needs, what is ordered for it and what has arrived. Operations keeps the list
 * while the job is being arranged; afterwards it is there to read.
 */
export function EquipmentCard({ orderId, view, canChange, catalogue, legacyStock }: { orderId: string; view: OperationsView; canChange: boolean; catalogue: EquipmentRow[]; /** What was noted about stock on a job from before equipment was listed here. */ legacyStock: string }) {
  const { supply } = view;
  const listed = new Set(supply.needs.map((n) => n.equipmentId));
  const toAdd = catalogue.filter((e) => !listed.has(e.id));
  const missing = supply.needs.some((n) => n.missing > 0);

  return (
    <Card id="equipment">
      <CardHeader
        title="Equipment"
        description={
          canChange
            ? 'What this job needs, by make and model. What is not taken from stock has to be on a purchase order. The electrician and the installation date can be booked once all of it is here.'
            : 'What this job needed, and the purchase orders it came on.'
        }
        actions={supply.tracked ? <SupplyBadge state={supply.state} /> : undefined}
      />
      {!supply.tracked && (
        <CardBody className="text-sm text-slate-600">
          This job was accepted before equipment was listed here. Its stock was noted as: <span className="font-medium text-slate-900">{legacyStock}</span>.
          {canChange && ' List what it needs to follow its orders and arrivals here; from then on its electrician and date wait for the goods like any other job.'}
        </CardBody>
      )}
      {!canChange ? (
        supply.tracked && <SupplyLines supply={supply} linked />
      ) : (
        <>
          {supply.needs.length > 0 && (
            <NeedList
              needs={supply.needs}
              actions={(n) => (
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <Modal trigger="Change" title={n.name} size="sm" variant="link">
                    <ActionForm action={setJobEquipmentAction.bind(null, orderId)} keepValues className="space-y-4">
                      <input type="hidden" name="equipmentId" value={n.equipmentId} />
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor={`need-quantity-${n.id}`}>Needed</Label>
                          <Input id={`need-quantity-${n.id}`} name="quantity" defaultValue={n.quantity} required inputMode="numeric" />
                          <FieldError name="quantity" />
                        </div>
                        <div>
                          <Label htmlFor={`need-stock-${n.id}`}>Of them from stock</Label>
                          <Input id={`need-stock-${n.id}`} name="fromStock" defaultValue={n.fromStock} required inputMode="numeric" />
                          <FieldError name="fromStock" />
                        </div>
                      </div>
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton>Save</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                  <ActionButton
                    action={removeJobEquipmentAction.bind(null, orderId, n.id)}
                    variant="link-danger"
                    size="sm"
                    confirm={`Take ${n.name} off this job’s list?${n.ordered > 0 ? ' What was ordered for this job stays on its purchase order and comes in for stock.' : ''}`}
                  >
                    Remove
                  </ActionButton>
                </span>
              )}
            />
          )}
          <CardBody className="space-y-3">
            {supply.tracked && supply.needs.length === 0 && <p className="text-sm text-slate-600">{SUPPLY_STATE_LABEL.UNLISTED}. List what this job needs, so that it can be ordered or taken from stock.</p>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {catalogue.length === 0 ? (
                <p className="text-sm text-slate-600">
                  The catalogue of equipment is empty.{' '}
                  <Link href="/ops/purchasing/equipment" className="font-medium text-brand-700 hover:underline">
                    Add what you order first
                  </Link>
                  .
                </p>
              ) : (
                toAdd.length > 0 && (
                  <Modal trigger="Add equipment" title="Add equipment to this job" size="md" variant={supply.needs.length === 0 ? 'primary' : 'secondary'}>
                    <ActionForm action={setJobEquipmentAction.bind(null, orderId)} className="space-y-4">
                      <div>
                        <Label htmlFor="need-equipment">Equipment</Label>
                        <Select id="need-equipment" name="equipmentId" defaultValue="" required>
                          <option value="">Choose from the catalogue</option>
                          {EQUIPMENT_CATEGORIES.filter((c) => toAdd.some((e) => e.category === c)).map((c) => (
                            <optgroup key={c} label={EQUIPMENT_CATEGORY_LABEL[c]}>
                              {toAdd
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
                          <Label htmlFor="need-quantity">Needed</Label>
                          <Input id="need-quantity" name="quantity" required inputMode="numeric" />
                          <FieldError name="quantity" />
                        </div>
                        <div>
                          <Label htmlFor="need-stock">Of them from stock</Label>
                          <Input id="need-stock" name="fromStock" defaultValue={0} required inputMode="numeric" />
                          <p className="mt-1 text-xs text-slate-500">What is on the shelf already. The rest has to be ordered.</p>
                          <FieldError name="fromStock" />
                        </div>
                      </div>
                      <FormMessage />
                      <div className="flex justify-end gap-2">
                        <CancelButton />
                        <SubmitButton pendingLabel="Adding…">Add to this job</SubmitButton>
                      </div>
                    </ActionForm>
                  </Modal>
                )
              )}
              {missing && (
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
    </Card>
  );
}
