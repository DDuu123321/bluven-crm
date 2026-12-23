// Removing a person from the CRM.
import type { Db, Prisma } from '@bluven/db';
import { inTx, nowOf, type Ctx } from '../context';
import { can } from '../domain';
import { ConflictError, ForbiddenError, ValidationError } from '../errors';
import { setOrderOwner } from './assignment';
import { audit } from './audit';
import { requireAssignableUser } from './intake';

/** Orders somebody still has to look after: the counterpart of isActiveOrder for a query. */
const UNFINISHED = (): Prisma.OrderWhereInput => ({ sideState: { in: ['NONE', 'ON_HOLD'] }, stage: { not: 'COMPLETED' } });

/** How many unfinished orders each person has, by user id. People with none are not in it. */
export async function unfinishedOrdersByOwner(db: Db): Promise<Map<string, number>> {
  const rows = await db.order.groupBy({ by: ['ownerId'], where: { ownerId: { not: null }, ...UNFINISHED() }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.ownerId!, r._count._all]));
}

/**
 * People who still own orders but can no longer be given any: they left, or have no sales role
 * now. Somebody who was deleted is among them only when an unfinished order is theirs again,
 * because a lost one was restored: it has to be passed on.
 */
export async function listFormerOwners(db: Db): Promise<{ id: string; name: string; isActive: boolean; isDeleted: boolean; orders: number }[]> {
  const people = await db.user.findMany({
    where: {
      NOT: { AND: [{ isActive: true }, { roles: { has: 'SALES' } }] },
      OR: [{ deletedAt: null, ownedOrders: { some: {} } }, { ownedOrders: { some: UNFINISHED() } }],
    },
    select: { id: true, name: true, isActive: true, deletedAt: true, _count: { select: { ownedOrders: true } } },
    orderBy: { name: 'asc' },
  });
  return people.map((p) => ({ id: p.id, name: p.name, isActive: p.isActive, isDeleted: !!p.deletedAt, orders: p._count.ownedOrders }));
}

export interface DeleteUserInput {
  userId: string;
  /** The salesperson who takes over their unfinished orders. Required when there are any. */
  ordersTo?: string | null;
}

/**
 * Deletes a user. They are signed out, cannot sign in again and are in no list any more, and
 * their e-mail address is free for a new user or a customer. The row itself stays, with the name
 * only: orders, documents and the audit log say who did what, and must go on saying it. A
 * connected mailbox is withdrawn by the worker within a minute (removeOrphanedMailboxes).
 */
export async function deleteUser(ctx: Ctx, input: DeleteUserInput): Promise<{ transferred: number }> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'admin.users')) throw new ForbiddenError();
  // An admin is always left: the one doing this.
  if (input.userId === ctx.actor.id) throw new ValidationError('You cannot delete your own account.');
  const user = await ctx.db.user.findUnique({ where: { id: input.userId } });
  if (!user || user.deletedAt) throw new ValidationError('User not found.');

  const where = { ownerId: user.id, ...UNFINISHED() };
  const orders = await ctx.db.order.findMany({ where, select: { id: true } });
  let transferred = 0;
  if (orders.length) {
    const count = `${orders.length} unfinished order${orders.length === 1 ? '' : 's'}`;
    if (!input.ordersTo || input.ordersTo === user.id) throw new ValidationError(`${user.name} still has ${count}.`, { ordersTo: 'Choose who takes them over.' });
    await requireAssignableUser(ctx.db, input.ordersTo);
    for (const { id } of orders) if (await inTx(ctx.db, (tx) => setOrderOwner(tx, ctx, id, input.ordersTo!, { kind: 'assign' }))) transferred++;
  }

  await inTx(ctx.db, async (tx) => {
    // Somebody may have given them an order in the meantime.
    if (await tx.order.count({ where })) throw new ConflictError(`${user.name} has just been given another order. Please try again.`);
    await tx.user.update({
      where: { id: user.id },
      // ".invalid" is reserved for addresses that can never exist. No password matches the hash.
      data: { isActive: false, deletedAt: nowOf(ctx), email: `${user.id.toLowerCase()}@deleted.invalid`, passwordHash: 'deleted', dailySummary: false },
    });
    await tx.session.deleteMany({ where: { userId: user.id } });
    // A customer's request that was passed on to them goes the way of their orders. Without a successor the managers have it.
    const requests = await tx.serviceRequest.updateMany({ where: { assigneeId: user.id, state: { not: 'CLOSED' } }, data: { assigneeId: transferred ? input.ordersTo! : null } });
    await audit(tx, ctx, {
      action: 'user.delete',
      entityType: 'User',
      entityId: user.id,
      summary: `Deleted user ${user.name} (${user.email})`,
      before: { email: user.email, name: user.name, roles: user.roles, isActive: user.isActive },
      meta: { ordersTransferred: transferred, requestsTransferred: requests.count, ordersTo: transferred ? input.ordersTo : null },
    });
  });
  return { transferred };
}
