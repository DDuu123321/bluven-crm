// Customers as such, whichever orders they have: the list of everybody we have worked for or are
// working for, and the page of one of them.
import { Prisma, type OrderStage, type SideState } from '@bluven/db';
import { nowOf, requireUser, type Ctx, type UserActor } from '../context';
import {
  CUSTOMER_VIEWS,
  OPERATIONS_STAGES,
  SOLD_STAGES,
  can,
  customerOrderGroup,
  formatAddress,
  fullName,
  hasRole,
  identifiersIn,
  isSalesEditableStage,
  listsBuyersOnly,
  orderViewFor,
  type CustomerView,
  type OrderStatus,
} from '../domain';
import { ForbiddenError, NotFoundError } from '../errors';
import { withOrderNo } from './order-numbers';
import { timelineVisibleTo } from './orders';
import { TIMELINE_LIMIT, customerOrdersWhere, searchWhere, type Paged, type TimelineEntry } from './queries';
import { requestsVisibleWhere } from './requests';
import { STATUS_SELECT } from './reference';
import { statusesOf } from './status';

function viewer(ctx: Ctx): UserActor {
  const actor = requireUser(ctx);
  if (!can(actor, 'customers.view')) throw new ForbiddenError();
  return actor;
}

const STANDING: Prisma.OrderWhereInput = { sideState: { in: ['NONE', 'ON_HOLD'] } };

/** The database form of customerOrderGroup(). */
function viewWhere(view: CustomerView): Prisma.OrderWhereInput {
  switch (view) {
    case 'jobs':
      return { ...STANDING, stage: { in: ['PUSHED', ...OPERATIONS_STAGES] } };
    case 'underway':
      return { ...STANDING, stage: { in: ['PUSHED', 'IN_PROGRESS', 'INSTALLED'] } };
    case 'done':
      return { ...STANDING, stage: 'COMPLETED' };
    case 'sales':
      return { ...STANDING, stage: { notIn: ['PUSHED', ...OPERATIONS_STAGES] } };
    case 'all':
      return {};
  }
}

/**
 * Which customers the list shows and a search goes over, on top of whose orders somebody may know
 * of: see listsBuyersOnly(). A closed request still counts as having got in touch.
 */
function listedWhere(actor: UserActor, q?: string | null): Prisma.CustomerWhereInput {
  if (!listsBuyersOnly(actor)) return {};
  const said = identifiersIn(q ?? '');
  const theirs: Prisma.OrderWhereInput[] = [{ stage: { in: SOLD_STAGES } }, { firstPushedAt: { not: null } }, withOrderNo(said.orderNos)];
  if (hasRole(actor, 'SALES')) theirs.push({ ownerId: actor.id });
  // Eight digits are a landline number the way it is said on the telephone, without its area code.
  const phones: Prisma.CustomerPhoneWhereInput[] = said.phones.map((number) => ({ normalized: number.length === 8 ? { endsWith: number } : number }));
  return { OR: [{ orders: { some: { OR: theirs } } }, { requests: { some: {} } }, { phones: { some: { OR: phones } } }, { emails: { some: { email: { in: said.emails } } } }] };
}

const orderSelect = {
  // What the status of an order is worked out from, for the orders somebody may open.
  ...STATUS_SELECT,
  orderNo: true,
  customerId: true,
  firstPushedAt: true,
  leadCreatedAt: true,
  completedAt: true,
  owner: { select: { name: true } },
  property: { select: { addressLine1: true, addressLine2: true, suburb: true, state: true, postcode: true } },
  quotes: { orderBy: { version: 'desc' as const }, take: 1, select: { dcWatts: true, storageWh: true } },
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

/** One of a customer's orders, as far as whoever is asking may know of it. */
export interface CustomerOrder {
  id: string;
  orderNo: string;
  stage: OrderStage;
  sideState: SideState;
  group: ReturnType<typeof customerOrderGroup>;
  salesperson: string | null;
  address: string;
  /** What was sold. Null while the order is still being sold, for somebody who may not open it. */
  system: { dcWatts: number | null; storageWh: number | null } | null;
  leadCreatedAt: Date;
  jobDoneAt: Date | null;
  completedAt: Date | null;
  /** Whether the order has a page for them. After-sales opens an order from the day it is pushed to operations. */
  opens: boolean;
  /** How far the order is, for somebody who may open it. Null: they know its stage and no more. */
  status: OrderStatus | null;
}

const opensFor = (actor: UserActor, o: OrderRow): boolean => !!orderViewFor(actor, { ownerId: o.ownerId, stage: o.stage, sideState: o.sideState, firstPushedAt: o.firstPushedAt, hasDepositRecord: false });

/** The orders as whoever is asking may know them: the ones they may open with their status. */
async function toCustomerOrders(ctx: Ctx, actor: UserActor, rows: OrderRow[]): Promise<Map<string, CustomerOrder>> {
  const statuses = await statusesOf(ctx.db, rows.filter((o) => opensFor(actor, o)), nowOf(ctx));
  return new Map(rows.map((o) => [o.id, toCustomerOrder(actor, o, statuses.get(o.id) ?? null)]));
}

function toCustomerOrder(actor: UserActor, o: OrderRow, status: OrderStatus | null): CustomerOrder {
  const opens = opensFor(actor, o);
  return {
    id: o.id,
    orderNo: o.orderNo,
    stage: o.stage,
    sideState: o.sideState,
    group: customerOrderGroup(o),
    salesperson: o.owner?.name ?? null,
    address: formatAddress(o.property),
    system: opens ? (o.quotes[0] ?? null) : null,
    leadCreatedAt: o.leadCreatedAt,
    jobDoneAt: o.jobDoneAt,
    completedAt: o.completedAt,
    opens,
    status,
  };
}

const contactInclude = {
  phones: { orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }], select: { id: true, raw: true, normalized: true } },
  emails: { orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }], select: { id: true, email: true, unconfirmed: true } },
} satisfies Prisma.CustomerInclude;

export interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  /** Newest first. */
  orders: CustomerOrder[];
  /** Requests of theirs that are not closed, as far as whoever is asking may see them. */
  openRequests: number;
}

export interface CustomerFilters {
  view?: CustomerView;
  q?: string | null;
  page?: number;
  pageSize?: number;
}

/**
 * The customers of one view, those whose job began last first, with all their orders whoever is
 * asking may know of. After-sales finds somebody who is still being sold to only by their whole
 * telephone number, e-mail address or order number.
 */
export async function listCustomers(ctx: Ctx, filters: CustomerFilters): Promise<Paged<CustomerRow>> {
  const actor = viewer(ctx);
  const known = customerOrdersWhere(actor);
  const view = filters.view ?? 'jobs';
  const where: Prisma.OrderWhereInput = { AND: [known, { customer: listedWhere(actor, filters.q) }, viewWhere(view), ...(filters.q ? [searchWhere(filters.q)] : [])] };
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const total = await ctx.db.customer.count({ where: { orders: { some: where } } });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(filters.page ?? 1, 1), pageCount);
  const groups = await ctx.db.order.groupBy({
    by: ['customerId'],
    where,
    // A job that operations has not accepted yet has no date there, and PostgreSQL puts it first: it is the newest.
    orderBy: [...(view === 'sales' || view === 'all' ? [] : [{ _max: { handedOverAt: 'desc' as const } }]), { _max: { leadCreatedAt: 'desc' as const } }, { customerId: 'asc' as const }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  const ids = groups.map((g) => g.customerId);
  const [customers, orders, requests] = await Promise.all([
    ctx.db.customer.findMany({ where: { id: { in: ids } }, include: contactInclude }),
    ctx.db.order.findMany({ where: { AND: [{ customerId: { in: ids } }, known] }, select: orderSelect, orderBy: [{ leadCreatedAt: 'desc' }, { id: 'desc' }] }),
    ctx.db.serviceRequest.groupBy({ by: ['customerId'], where: { AND: [{ customerId: { in: ids }, state: { not: 'CLOSED' } }, requestsVisibleWhere(actor)] }, _count: { _all: true } }),
  ]);
  const byId = new Map(customers.map((c) => [c.id, c]));
  const open = new Map(requests.map((r) => [r.customerId, r._count._all]));
  const listed = await toCustomerOrders(ctx, actor, orders);
  return {
    rows: ids.map((id) => {
      const c = byId.get(id)!;
      return { id, name: fullName(c), phone: c.phones[0]?.raw ?? null, email: c.emails[0]?.email ?? null, orders: orders.filter((o) => o.customerId === id).map((o) => listed.get(o.id)!), openRequests: open.get(id) ?? 0 };
    }),
    total,
    page,
    pageSize,
    pageCount,
  };
}

/** How many customers each view has. */
export async function customerViewCounts(ctx: Ctx): Promise<Record<CustomerView, number>> {
  const actor = viewer(ctx);
  const known = customerOrdersWhere(actor);
  const listed = listedWhere(actor);
  const counts = await Promise.all(CUSTOMER_VIEWS.map((view) => ctx.db.customer.count({ where: { AND: [listed, { orders: { some: { AND: [known, viewWhere(view)] } } }] } })));
  return Object.fromEntries(CUSTOMER_VIEWS.map((view, i) => [view, counts[i]!])) as Record<CustomerView, number>;
}

export interface CustomerCard {
  id: string;
  name: string;
  notes: string;
  phones: { id: string; raw: string; normalized: string }[];
  emails: { id: string; email: string; unconfirmed: boolean }[];
  /** Newest first. */
  orders: CustomerOrder[];
}

/**
 * One customer with their orders. Not found for somebody who knows none of these orders. After-sales
 * opens everybody's: they get here from a request, a search or a colleague's link, for somebody in particular.
 */
export async function getCustomerCard(ctx: Ctx, customerId: string): Promise<CustomerCard> {
  const actor = viewer(ctx);
  const [customer, orders] = await Promise.all([
    ctx.db.customer.findUnique({ where: { id: customerId }, include: contactInclude }),
    ctx.db.order.findMany({ where: { AND: [{ customerId }, customerOrdersWhere(actor)] }, select: orderSelect, orderBy: [{ leadCreatedAt: 'desc' }, { id: 'desc' }] }),
  ]);
  if (!customer || (orders.length === 0 && !can(actor, 'support.work'))) throw new NotFoundError('Customer not found.');
  return { id: customer.id, name: fullName(customer), notes: customer.notes, phones: customer.phones, emails: customer.emails, orders: [...(await toCustomerOrders(ctx, actor, orders)).values()] };
}

/** Whether whoever is asking knows this customer: the check without the data. */
export async function knowsCustomer(ctx: Ctx, customerId: string): Promise<boolean> {
  const actor = viewer(ctx);
  if (can(actor, 'support.work')) return (await ctx.db.customer.count({ where: { id: customerId } })) > 0;
  return (await ctx.db.order.count({ where: { AND: [{ customerId }, customerOrdersWhere(actor)] } })) > 0;
}

/** What happened with a customer, over all their orders and requests that whoever is asking may read, newest first. */
export async function getCustomerTimeline(ctx: Ctx, customerId: string, limit = TIMELINE_LIMIT): Promise<(TimelineEntry & { order: { orderNo: string } | null })[]> {
  const actor = viewer(ctx);
  const card = await getCustomerCard(ctx, customerId);
  const opened = card.orders.filter((o) => o.opens).map((o) => o.id);
  return ctx.db.activity.findMany({
    where: {
      customerId,
      ...(can(actor, 'orders.assign')
        ? {}
        : {
            AND: [
              timelineVisibleTo(ctx),
              {
                OR: [
                  { orderId: { in: opened } },
                  { request: { is: requestsVisibleWhere(actor) } },
                  // Mail that is on none of their orders yet.
                  ...(can(actor, 'support.work') ? [{ orderId: null }] : []),
                ],
              },
            ],
          }),
    },
    include: { actor: { select: { name: true } }, order: { select: { orderNo: true } } },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: limit,
  });
}

/** Whether an order still being sold is only shown as a line, for the page to say why. */
export const stillWithSales = (o: Pick<CustomerOrder, 'opens' | 'stage'>): boolean => !o.opens && isSalesEditableStage(o.stage);
