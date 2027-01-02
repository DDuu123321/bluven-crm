// What belongs to an order and is kept somewhere else: the purchase orders that carry its goods,
// what the customer asked after-sales about it, the customer's other orders, and the pages the
// other teams have of the same order. Each page of an order leads to these from its top.
import { requireUser, type Ctx } from '../context';
import { can, isManager } from '../domain';
import { requireOrderView } from './orders';
import { customerOrdersWhere } from './queries';
import { requestsVisibleWhere } from './requests';

/** The pages there are of one order: the salesperson's, operations' page of the job, and finance's with the invoice and the cost. */
export const ORDER_PAGES = ['SALES', 'OPS', 'FINANCE'] as const;
export type OrderPage = (typeof ORDER_PAGES)[number];

export interface OrderRelated {
  /**
   * The purchase orders that have something for this job, the latest first, and whether any of
   * it has still to come. Empty for whoever does not do the ordering: the others do not open a
   * purchase order, and sales never reads whom the goods are ordered from.
   */
  purchaseOrders: { id: string; poNumber: string; awaited: boolean }[];
  /** What the customer asked about this order, as far as whoever asks may open it, the latest first. */
  requests: { id: string; requestNo: string; open: boolean }[];
  /** The customer's page, and how many other orders of theirs it shows to whoever asks. Null: the customers are not theirs to read. */
  customer: { id: string; otherOrders: number } | null;
  /** The pages of this order whoever asks may open. */
  pages: OrderPage[];
  /** How many pieces of equipment are on record at the address of the order. */
  devices: number;
}

/** What there is around one order for whoever asks. Not found for an order they may not see. */
export async function getOrderRelated(ctx: Ctx, orderId: string): Promise<OrderRelated> {
  const actor = requireUser(ctx);
  const { order, view } = await requireOrderView(ctx.db, ctx, orderId);
  const orders = can(actor, 'ops.handoffs');
  const [lines, requests, otherOrders, job, devices] = await Promise.all([
    orders
      ? ctx.db.purchaseOrderLine.findMany({
          where: { orderId },
          select: { arrivedOn: true, purchaseOrder: { select: { id: true, poNumber: true } } },
          orderBy: [{ purchaseOrder: { orderedOn: 'desc' } }, { purchaseOrder: { id: 'desc' } }],
        })
      : [],
    ctx.db.serviceRequest.findMany({ where: { AND: [{ orderId }, requestsVisibleWhere(actor)] }, select: { id: true, requestNo: true, state: true }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }] }),
    can(actor, 'customers.view') ? ctx.db.order.count({ where: { AND: [{ customerId: order.customerId, id: { not: orderId } }, customerOrdersWhere(actor)] } }) : null,
    ctx.db.opsJob.findUnique({ where: { orderId }, select: { orderId: true } }),
    // What stands at the address of the order, also what an earlier order put there.
    ctx.db.installedDevice.count({ where: { propertyId: order.propertyId, state: 'IN_USE' } }),
  ]);
  const purchaseOrders: OrderRelated['purchaseOrders'] = [];
  for (const l of lines) {
    const known = purchaseOrders.find((p) => p.id === l.purchaseOrder.id);
    if (known) known.awaited ||= !l.arrivedOn;
    else purchaseOrders.push({ id: l.purchaseOrder.id, poNumber: l.purchaseOrder.poNumber, awaited: !l.arrivedOn });
  }
  const pages: OrderPage[] = [];
  // The salesperson's page is for whoever reads the whole order: its salesperson and the managers.
  if (view === 'FULL') pages.push('SALES');
  // Operations have a page of an order from the day it is pushed to them.
  if (orders && order.firstPushedAt) pages.push('OPS');
  // Its invoice and its costs begin the day operations accepts it.
  if (job && (can(actor, 'finance.deposits') || isManager(actor))) pages.push('FINANCE');
  return {
    purchaseOrders,
    requests: requests.map((r) => ({ id: r.id, requestNo: r.requestNo, open: r.state !== 'CLOSED' })),
    customer: otherOrders === null ? null : { id: order.customerId, otherOrders },
    pages,
    devices,
  };
}
