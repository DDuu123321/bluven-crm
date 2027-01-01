// The calendar of installations: what is booked on each day, and beside it the jobs that can be
// booked now and the ones that still wait for something. Everything on it is read from what the
// jobs already record; booking from here is the same step as on the job's own page
// (bookInstallation in services/operations.ts). Operations works from it; the managers read it.
import type { Prisma } from '@bluven/db';
import { getConfig } from '../config';
import { nowOf, type Ctx } from '../context';
import { addDays, bookingState, can, fullName, installKinds, installerLoads, isManager, mondayOf, scheduleWeeks, todayDateOnly, type OrderStatus, type ScheduleDay, type ScheduleEntry } from '../domain';
import { ForbiddenError } from '../errors';
import { listInstallers } from './installers';
import { STATUS_SELECT, standingsOf } from './status';

const SCHEDULE_SELECT = {
  ...STATUS_SELECT,
  orderNo: true,
  handedOverAt: true,
  customer: { select: { firstName: true, lastName: true } },
  property: { select: { suburb: true, state: true } },
  opsJob: { select: { ...STATUS_SELECT.opsJob.select, installer: { select: { name: true } } } },
  // What the job puts in, for what its day counts as: only goods that are matched to the catalogue say.
  equipment: { where: { kind: 'GOODS', equipmentId: { not: null } }, select: { equipment: { select: { category: true } } } },
} satisfies Prisma.OrderSelect;
type ScheduleSource = Prisma.OrderGetPayload<{ select: typeof SCHEDULE_SELECT }>;

/** A job that has no day yet. */
export interface ScheduleWaiting {
  orderId: string;
  orderNo: string;
  customer: string;
  place: string;
  status: OrderStatus;
  /** The electrician who is chosen already. */
  installerId: string | null;
  installer: string | null;
  /** When operations accepted the order: the job that has waited longest comes first. */
  acceptedAt: Date | null;
}

export interface ScheduleView {
  /** The Monday the calendar starts on. */
  from: Date;
  today: Date;
  weeks: ScheduleDay[][];
  /** How many installations each electrician has in these weeks. */
  loads: ReturnType<typeof installerLoads>;
  /** The electrician the calendar is narrowed down to. */
  only: string | null;
  /** Everything it needs is here, at a warehouse or with the customer: a day can be set. */
  toBook: ScheduleWaiting[];
  /** Not ready for a day yet: the list, the order or the goods come first. */
  coming: ScheduleWaiting[];
  /** The electricians who can be booked. */
  installers: { id: string; name: string }[];
  /** Whether this person books: operations. Everybody else reads. */
  canBook: boolean;
}

/** How many weeks the calendar shows at a time. */
export const SCHEDULE_WEEKS = 4;

const placeOf = (o: ScheduleSource): string => [o.property?.suburb, o.property?.state].filter(Boolean).join(' ');

/**
 * The calendar from the week of a day on, today's when none is given. Jobs that are cancelled or
 * on hold are not on it. A job shows on the day it is booked for, also once it is done.
 */
export async function getSchedule(ctx: Ctx, input: { from?: Date | null; installerId?: string | null } = {}): Promise<ScheduleView> {
  if (ctx.actor.kind !== 'user' || !(can(ctx.actor, 'ops.handoffs') || isManager(ctx.actor))) throw new ForbiddenError('Only operations and the managers see the schedule.');
  const now = nowOf(ctx);
  const today = todayDateOnly(now, getConfig().timeZone);
  const from = mondayOf(input.from ?? today);
  const until = addDays(from, SCHEDULE_WEEKS * 7 - 1);
  const [booked, waiting, installers] = await Promise.all([
    ctx.db.order.findMany({ where: { sideState: 'NONE', stage: { in: ['IN_PROGRESS', 'INSTALLED', 'COMPLETED'] }, opsJob: { installDate: { gte: from, lte: until } } }, select: SCHEDULE_SELECT, take: 1000 }),
    ctx.db.order.findMany({ where: { sideState: 'NONE', stage: 'IN_PROGRESS', opsJob: { installDate: null } }, select: SCHEDULE_SELECT, orderBy: [{ handedOverAt: 'asc' }, { orderNo: 'asc' }], take: 500 }),
    listInstallers(ctx.db),
  ]);
  const standings = await standingsOf(ctx.db, [...booked, ...waiting], now);
  // What a day waits for is the goods. That they are still to be brought to the customer is said by the status, and holds no day up.
  const goodsHere = (orderId: string): boolean => {
    const job = standings.get(orderId)!.job;
    return !!job && (job.supply === 'ARRIVED' || (job.supply === null && job.goodsSettled));
  };
  const entries: ScheduleEntry[] = booked.map((o) => {
    const { status, job } = standings.get(o.id)!;
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      customer: fullName(o.customer),
      place: placeOf(o),
      day: o.opsJob!.installDate!,
      installerId: o.opsJob!.installerId,
      installer: o.opsJob!.installer?.name ?? null,
      state: bookingState({ done: o.stage !== 'IN_PROGRESS', goodsHere: goodsHere(o.id), confirmed: !!o.opsJob!.installDateConfirmedAt, asked: !!job?.dateAsked, day: o.opsJob!.installDate!, today }),
      status: { key: status.key, label: status.label, detail: status.detail, late: status.late },
      ...installKinds(o.equipment.map((e) => e.equipment?.category)),
    };
  });
  const rows: ScheduleWaiting[] = waiting.map((o) => ({
    orderId: o.id,
    orderNo: o.orderNo,
    customer: fullName(o.customer),
    place: placeOf(o),
    status: standings.get(o.id)!.status,
    installerId: o.opsJob!.installerId,
    installer: o.opsJob!.installer?.name ?? null,
    acceptedAt: o.handedOverAt,
  }));
  // An electrician with nothing in these weeks has a calendar too, an empty one.
  const only = input.installerId && (installers.some((i) => i.id === input.installerId) || entries.some((e) => e.installerId === input.installerId)) ? input.installerId : null;
  return {
    from,
    today,
    weeks: scheduleWeeks(entries, from, SCHEDULE_WEEKS, today, only),
    loads: installerLoads(entries),
    only,
    toBook: rows.filter((r) => goodsHere(r.orderId)),
    coming: rows.filter((r) => !goodsHere(r.orderId)),
    installers: installers.map((i) => ({ id: i.id, name: i.name })),
    canBook: can(ctx.actor, 'ops.handoffs'),
  };
}
