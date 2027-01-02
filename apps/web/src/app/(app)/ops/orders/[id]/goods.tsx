import {
  getConfig,
  getJobCost,
  getOrderDocuments,
  jobShares,
  keepsDevices,
  listDevices,
  listVariations,
  listWarehouses,
  passingChoices,
  quoteDifferences,
  stockSources,
  todayDateOnly,
  type JobSupplyView,
  type OperationsView,
} from '@bluven/core';
import { t } from '#i18n';
import { DevicesCard } from '@/components/devices';
import { ComingIn } from '@/components/job-goods';
import { JobCostCard } from '@/components/operations';
import { Card, CardHeader, LinkButton, cx } from '@/components/ui';
import { VariationsCard } from '@/components/variations';
import { TransferSteps } from '../../transfers';
import { DeliveryCard } from './delivery';
import { JobGoodsRecord, JobListCard, freeOnShelves, type GoodsAround } from './equipment';
import type { OpsOrder } from './order';
import { OutlookCard } from './outlook';
import { quoteReaderFor } from './quote';

const NOTHING_AROUND: GoodsAround = { warehouses: [], sources: [], passing: [] };

/** What a job that is being arranged can take units from: our shelves, what is on its way to them, and the other jobs. */
async function goodsAround({ ctx }: OpsOrder, supply: JobSupplyView): Promise<GoodsAround> {
  const items = supply.lines.flatMap((l) => l.equipmentId ?? []);
  const [warehouses, sources, shares] = await Promise.all([listWarehouses(ctx.db), stockSources(ctx.db, items), jobShares(ctx.db, items)]);
  return { warehouses, sources, passing: passingChoices(shares) };
}

/**
 * The goods of a job: what it waits for, each item with where it comes from, and below that how
 * they get to the customer and what comes in for them. What was agreed differently since the
 * proposal follows, and once they are in, what is installed stands first.
 */
export async function GoodsTab({ o, view }: { o: OpsOrder; view: OperationsView }) {
  const { ctx, order, arranging, installed } = o;
  const { supply } = view;
  // A change can still be agreed on until the balance is settled.
  const changing = o.arranges && (arranging || installed);
  // The quote operations accepted, as it was read, and where the list differs from it. A line in
  // doubt shows only while the list is to be checked: saying that it is right settles it, or a quote
  // with a summary and its detail would show one for good.
  const [around, { changes, price }, devices, files, quote, reader] = await Promise.all([
    arranging ? goodsAround(o, supply) : NOTHING_AROUND,
    listVariations(ctx, order.id),
    view.jobDoneAt ? listDevices(ctx, { orderId: order.id }) : [],
    changing ? getOrderDocuments(ctx, order.id) : null,
    quoteDifferences(ctx.db, order.id, { unsure: supply.checkDue }),
    arranging ? quoteReaderFor(ctx, order.id) : undefined,
  ]);
  const delivering = supply.tracked && supply.lines.length > 0;
  const coming = supply.purchaseOrders.length > 0 || supply.transfers.length > 0;
  return (
    <div className="space-y-4">
      {view.jobDoneAt && <DevicesCard devices={devices} canKeep={keepsDevices(ctx)} orderId={order.id} today={o.today} />}
      {arranging && supply.tracked && !supply.closed && !supply.checkDue && (
        <OutlookCard orderId={order.id} supply={supply} elsewhere={(l) => freeOnShelves(around.sources, l.equipmentId).length > 0} today={todayDateOnly(new Date(), getConfig().timeZone)} />
      )}
      <JobListCard
        orderId={order.id}
        orderNo={order.orderNo}
        view={view}
        canChange={arranging}
        around={around}
        jobState={order.property.state}
        quote={quote}
        legacyStock={view.items.find((i) => i.key === 'purchase')!.detail}
      />
      {(delivering || coming) && (
        <div className={cx('grid grid-cols-1 items-start gap-4', delivering && coming && 'lg:grid-cols-2')}>
          {delivering && <DeliveryCard orderId={order.id} view={view} canChange={arranging} />}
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
      )}
      {(changing || changes.length > 0) && (
        <VariationsCard
          changes={changes}
          price={price}
          work={changing ? { orderId: order.id, lines: supply.lines, documents: (files?.documents ?? []).map((d) => ({ id: d.id, fileName: d.fileName })), listFixed: installed } : undefined}
        />
      )}
      <JobGoodsRecord orderId={order.id} supply={supply} canChange={arranging} quote={quote} reader={reader} />
    </div>
  );
}

/** What the job costs us. */
export async function CostTab({ o }: { o: OpsOrder }) {
  const cost = await getJobCost(o.ctx, o.order.id);
  return cost && <JobCostCard cost={cost} />;
}
