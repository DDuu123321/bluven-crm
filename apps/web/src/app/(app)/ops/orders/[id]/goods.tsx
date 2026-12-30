import { getJobCost, listEquipment, listStock, listWarehouses, quoteDifferences, type OperationsView } from '@bluven/core';
import { JobCostCard } from '@/components/operations';
import { JobListCard, type FreeStock } from './equipment';
import type { OpsOrder } from './order';
import { quoteReaderFor } from './quote';

/** What the job needs, where it comes from and what the job costs us. */
export async function GoodsTab({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { ctx, order, arranging } = o;
  // What can be listed on the job, while it is being arranged, and what is free in stock to take.
  const [catalogue, warehouses, stock] = arranging ? await Promise.all([listEquipment(ctx.db), listWarehouses(ctx.db), listStock(ctx)]) : [[], [], []];
  const freeStock: FreeStock = new Map();
  for (const w of stock) {
    if (!w.warehouse.isActive) continue;
    for (const item of w.items) freeStock.set(item.equipmentId, [...(freeStock.get(item.equipmentId) ?? []), { warehouseId: w.warehouse.id, warehouse: w.warehouse.name, state: w.warehouse.state, free: item.free }]);
  }
  // The quote operations accepted, as it was read, and where the list differs from it. A line in
  // doubt shows only while the list is to be checked: marking it as checked settles it, or a quote
  // with a summary and its detail would show one for good.
  const [quote, cost, reader] = await Promise.all([quoteDifferences(ctx.db, order.id, { unsure: view.supply.checkDue }), getJobCost(ctx, order.id), arranging ? quoteReaderFor(ctx, order.id) : undefined]);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <JobListCard
        orderId={order.id}
        view={view}
        canChange={arranging}
        catalogue={catalogue}
        warehouses={warehouses}
        freeStock={freeStock}
        jobState={order.property.state}
        quote={quote}
        reader={reader}
        legacyStock={view.items.find((i) => i.key === 'purchase')!.detail}
      />
      {cost && <JobCostCard cost={cost} />}
    </div>
  );
}
