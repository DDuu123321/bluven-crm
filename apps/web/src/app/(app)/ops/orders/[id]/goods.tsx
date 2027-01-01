import { freeStockOf, getJobCost, listEquipment, listWarehouses, quoteDifferences, type OperationsView } from '@bluven/core';
import { t } from '#i18n';
import { ComingIn } from '@/components/job-goods';
import { JobCostCard } from '@/components/operations';
import { Card, CardHeader, LinkButton } from '@/components/ui';
import { TransferSteps } from '../../transfers';
import { DeliveryCard } from './delivery';
import { JobGoodsRecord, JobListCard } from './equipment';
import type { OpsOrder } from './order';
import { quoteReaderFor } from './quote';

/** What the job needs and where it is: the goods, what is on its way for them, and how they get to the customer. */
export async function GoodsTab({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { ctx, order, arranging } = o;
  const { supply } = view;
  // What can be listed on the job, while it is being arranged, and what is free in stock.
  const [catalogue, warehouses] = arranging ? await Promise.all([listEquipment(ctx.db), listWarehouses(ctx.db)]) : [[], []];
  // The quote operations accepted, as it was read, and where the list differs from it. A line in
  // doubt shows only while the list is to be checked: saying that it is right settles it, or a quote
  // with a summary and its detail would show one for good.
  const [freeStock, quote, reader] = await Promise.all([
    freeStockOf(ctx.db, catalogue.map((e) => e.id)),
    quoteDifferences(ctx.db, order.id, { unsure: supply.checkDue }),
    arranging ? quoteReaderFor(ctx, order.id) : undefined,
  ]);
  const coming = supply.purchaseOrders.length > 0 || supply.transfers.length > 0;
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <JobListCard
          orderId={order.id}
          view={view}
          canChange={arranging}
          catalogue={catalogue}
          warehouses={warehouses}
          freeStock={freeStock}
          jobState={order.property.state}
          quote={quote}
          legacyStock={view.items.find((i) => i.key === 'purchase')!.detail}
        />
        <JobGoodsRecord orderId={order.id} supply={supply} canChange={arranging} quote={quote} reader={reader} />
      </div>
      <div className="space-y-4">
        {supply.tracked && supply.lines.length > 0 && <DeliveryCard orderId={order.id} view={view} canChange={arranging} />}
        {coming && (
          <Card id="purchase-orders">
            <CardHeader title={t('Ordered and brought over')} />
            <ComingIn
              supply={supply}
              linked
              orderActions={(po) =>
                po.lines.some((l) => !l.arrivedOn) ? (
                  <LinkButton href={`/ops/purchasing/${po.id}`} size="sm">
                    {t('Enter the arrival')}
                  </LinkButton>
                ) : null
              }
              transferActions={arranging ? (transfer) => <TransferSteps transfer={transfer} /> : undefined}
            />
          </Card>
        )}
      </div>
    </div>
  );
}

/** What the job costs us. */
export async function CostTab({ o }: { o: OpsOrder }) {
  const cost = await getJobCost(o.ctx, o.order.id);
  return cost && <JobCostCard cost={cost} />;
}
