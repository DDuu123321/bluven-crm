// The way from a page of an order to what belongs to it and is kept elsewhere.
import { ArrowUpRight, Contact, Headset, Package, PanelsTopLeft } from 'lucide-react';
import { getOrderRelated, type Ctx, type OrderPage } from '@bluven/core';
import { t } from '#i18n';
import type { RelatedLink } from './ui';

/** The name of another team's page of the order, and where it is. */
function pageLink(page: OrderPage, orderId: string): RelatedLink {
  const icon = <ArrowUpRight />;
  if (page === 'SALES') return { key: 'page-sales', icon, label: t('Sales page'), href: `/orders/${orderId}` };
  if (page === 'OPS') return { key: 'page-ops', icon, label: t('Job page'), href: `/ops/orders/${orderId}` };
  return { key: 'page-finance', icon, label: t('Invoice and cost'), href: `/finance/orders/${orderId}` };
}

/**
 * What a page of an order leads to from its top: the purchase orders with its goods, what the
 * customer asked after-sales about it, the customer's other orders, and the pages the other
 * teams have of the same order. Only what there is, and only what whoever reads may open: a
 * page with nothing around it shows nothing.
 */
export async function orderRelatedLinks(ctx: Ctx, orderId: string, here: OrderPage | 'SUPPORT'): Promise<RelatedLink[]> {
  const { purchaseOrders, requests, customer, pages, devices } = await getOrderRelated(ctx, orderId);
  const links: RelatedLink[] = [];
  if (purchaseOrders.length > 0) {
    const awaited = purchaseOrders.filter((p) => p.awaited).length;
    links.push({
      key: 'purchase-orders',
      icon: <Package />,
      label: t('Purchase orders'),
      count: purchaseOrders.length,
      note: awaited > 0 ? t('{n} not in yet', { n: awaited }) : t('all in'),
      // One is opened itself. Several are listed with the job's goods.
      href: purchaseOrders.length === 1 ? `/ops/purchasing/${purchaseOrders[0]!.id}` : `/ops/orders/${orderId}?tab=goods#purchase-orders`,
    });
  }
  if (requests.length > 0) {
    const open = requests.filter((r) => r.open).length;
    links.push({
      key: 'requests',
      icon: <Headset />,
      label: t('Requests|customers'),
      count: requests.length,
      note: open > 0 ? t('{n} open|requests', { n: open }) : t('all closed|requests'),
      href: requests.length === 1 || !customer ? `/support/${requests[0]!.id}` : `/customers/${customer.id}#requests`,
    });
  }
  // Operations and after-sales have it on their own page of the order, everybody else on the customer's.
  const installed = here === 'OPS' ? `/ops/orders/${orderId}?tab=goods#installed` : here === 'SUPPORT' ? `/support/orders/${orderId}#installed` : customer ? `/customers/${customer.id}#installed` : null;
  if (devices > 0 && installed) links.push({ key: 'installed', icon: <PanelsTopLeft />, label: t('Installed equipment'), count: devices, href: installed });
  if (customer && customer.otherOrders > 0) links.push({ key: 'other-orders', icon: <Contact />, label: t('Other orders of this customer'), count: customer.otherOrders, href: `/customers/${customer.id}` });
  for (const page of pages) if (page !== here) links.push(pageLink(page, orderId));
  return links;
}
