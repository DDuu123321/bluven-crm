// A job whose installation falls in another period of the federal rebate than its price was worked
// out for brings in less than was counted on. Operations and the managers are told while the day can
// still be moved; if it stays, somebody says so, and the question is settled.
import { Prisma, type DbOrTx, type Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx } from '../context';
import { can, rebateShift, rebateShiftWords, type RebateShift } from '../domain';
import { ConflictError, ForbiddenError } from '../errors';
import { addActivity } from './activity';
import { audit } from './audit';
import { managerIds, notifyUsers } from './notify';
import { lockForOperations } from './operations';
import { orderHref } from './orders';
import { rebateBasisOf } from './pricing';

/** What a job loses on the day it is booked for, and whether somebody has said that it goes ahead all the same. */
export interface JobRebateShift extends RebateShift {
  accepted: boolean;
}

/** The jobs still to be installed whose day falls in a period that brings in less than their price counts on. */
export async function rebateShiftsOf(db: DbOrTx, orderIds: readonly string[]): Promise<Map<string, JobRebateShift>> {
  const jobs = orderIds.length === 0 ? [] : await db.opsJob.findMany({ where: { orderId: { in: [...orderIds] }, installDate: { not: null }, order: { jobDoneAt: null, sideState: { not: 'CANCELLED' } } }, select: { orderId: true, installDate: true, rebatePeriodOk: true } });
  const basis = await rebateBasisOf(db, jobs.map((j) => j.orderId));
  return new Map(
    jobs.flatMap((j) => {
      const sold = basis.get(j.orderId);
      const shift = sold && rebateShift(sold, j.installDate!);
      return shift ? [[j.orderId, { ...shift, accepted: j.rebatePeriodOk === shift.to }] as const] : [];
    }),
  );
}

/** Tells the managers, once a job has been booked into a period that brings in less: the price is theirs to look at. */
export async function tellRebateShift(tx: Tx, ctx: Ctx, order: { id: string; orderNo: string }, shift: RebateShift): Promise<void> {
  await notifyUsers(tx, ctx, await managerIds(tx), {
    type: 'ops.rebate_period',
    title: `${order.orderNo}: the installation falls in another rebate period`,
    body: rebateShiftWords(shift),
    href: orderHref(order.id),
    orderId: order.id,
  });
}

/**
 * Operations says that the installation goes ahead on its day although the rebate gets smaller, or
 * that this is open after all. It counts for that period: a day in yet another one asks again.
 */
export async function setRebatePeriodOk(ctx: Ctx, input: { orderId: string; ok: boolean }): Promise<void> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can do this.');
  const actor = ctx.actor;
  await inTx(ctx.db, async (tx) => {
    const order = await lockForOperations(tx, input.orderId, ['IN_PROGRESS']);
    const shift = (await rebateShiftsOf(tx, [order.id])).get(order.id);
    if (input.ok && !shift) throw new ConflictError('The installation no longer falls in another rebate period.');
    if (shift && shift.accepted === input.ok) return;
    await tx.opsJob.update({
      where: { orderId: order.id },
      data: { rebatePeriodOk: input.ok ? shift!.to : null, rebatePeriodOkAt: input.ok ? nowOf(ctx) : null, rebatePeriodOkById: input.ok ? actor.id : null, updatedById: actor.id },
    });
    const body = [input.ok ? 'The installation goes ahead on its day.' : 'Whether the installation goes ahead on its day is open again.', ...(shift ? [rebateShiftWords(shift)] : [])].join('\n');
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Rebate period looked at', body, payload: { items: ['installDate'] } as Prisma.InputJsonValue, opsSide: true });
    await audit(tx, ctx, {
      action: 'ops.rebate_period',
      entityType: 'OpsJob',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: the smaller rebate of the later period was ${input.ok ? 'accepted' : 'opened again'}`,
      after: { ok: input.ok, period: shift?.to ?? null },
    });
  });
}
