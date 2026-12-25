import 'server-only';
import { can, claimableLeadCount, installationCostMissingCount, invoicesToDoCount, openTaskCount, pendingHandoffCount, pendingRefundCount, purchasingCounts, requestsToDo, retentionAwaitingCount, unassignedCount, unreadNotificationCount, type Ctx, type SessionUser } from '@bluven/core';

/** The numbers shown as badges in the sidebar, limited to what the user works with. */
export async function navCounts(ctx: Ctx, user: SessionUser): Promise<Record<string, number>> {
  const [notifications, tasks, unassigned, finance, handoffs, purchasing, retention, costs, invoices, support] = await Promise.all([
    unreadNotificationCount(ctx),
    can(user, 'orders.work') ? openTaskCount(ctx).then((t) => t.overdue) : 0,
    can(user, 'orders.assign') ? unassignedCount(ctx.db) : claimableLeadCount(ctx),
    can(user, 'finance.deposits') ? pendingRefundCount(ctx.db) : 0,
    can(user, 'ops.handoffs') ? pendingHandoffCount(ctx.db) : 0,
    can(user, 'ops.handoffs') ? purchasingCounts(ctx).then((c) => c.jobsToOrder) : 0,
    can(user, 'orders.assign') ? retentionAwaitingCount(ctx.db) : 0,
    can(user, 'finance.costs') ? installationCostMissingCount(ctx.db) : 0,
    can(user, 'finance.invoices') ? invoicesToDoCount(ctx.db) : 0,
    requestsToDo(ctx),
  ]);
  return { notifications, tasks, unassigned, finance, handoffs, purchasing, retention, costs, invoices, support };
}
