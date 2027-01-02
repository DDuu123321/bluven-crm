// The calendar: who goes to which customer on which day. The installations, with the jobs that can
// be booked now and the ones that still wait for something beside them; and the visits to come back
// for what an installation left open, or for what a customer got in touch about. Everything on it
// is read from what the jobs and the visits record; booking from here is the same step as on the
// job's own page (bookInstallation in operations.ts, changeVisit in visits.ts). Operations works
// from it. The managers read it, and so does after-sales, which moves the visits of its requests.
import type { Prisma } from '@bluven/db';
import { getConfig } from '../config';
import { nowOf, requireUser, type Ctx } from '../context';
import {
  addDays,
  bookingState,
  can,
  fullName,
  handlesRequest,
  installKinds,
  installerLoads,
  mondayOf,
  moveReasonOf,
  rebateShiftAhead,
  rebateShiftWords,
  scheduleWeeks,
  todayDateOnly,
  wishWords,
  type OrderStatus,
  type ScheduleDay,
  type ScheduleEntry,
  type VisitKind,
} from '../domain';
import { ForbiddenError } from '../errors';
import { listInstallers } from './installers';
import { rebateBasisOf } from './pricing';
import { STATUS_SELECT } from './reference';
import { standingsOf } from './status';
import { readsSchedule, wishOf } from './visits';

const PLACE = { select: { suburb: true, state: true } } as const;
const PERSON = { select: { firstName: true, lastName: true } } as const;
const MOVES = { orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { fromDay: true, toDay: true, reason: true, note: true } } satisfies Prisma.Visit$movesArgs;

const WISH = { wishBy: true, wishDay: true, wishNote: true } satisfies Prisma.VisitSelect;
const SCHEDULE_SELECT = {
  ...STATUS_SELECT,
  orderNo: true,
  handedOverAt: true,
  customer: PERSON,
  property: PLACE,
  opsJob: { select: { ...STATUS_SELECT.opsJob.select, installer: { select: { name: true } } } },
  // What the job puts in, for what its day counts as: only goods that are matched to the catalogue say.
  equipment: { where: { kind: 'GOODS', equipmentId: { not: null } }, select: { equipment: { select: { category: true } } } },
  visits: { where: { kind: 'INSTALL' }, take: 1, select: { ...WISH, saidDoneAt: true, moves: MOVES } },
} satisfies Prisma.OrderSelect;
type ScheduleSource = Prisma.OrderGetPayload<{ select: typeof SCHEDULE_SELECT }>;

const OTHER_VISIT = {
  id: true,
  kind: true,
  orderId: true,
  day: true,
  doneOn: true,
  state: true,
  task: true,
  installerId: true,
  agreedAt: true,
  ...WISH,
  saidDoneAt: true,
  createdAt: true,
  installer: { select: { name: true } },
  request: { select: { id: true, requestNo: true, line: true, assigneeId: true } },
  moves: MOVES,
  order: { select: { orderNo: true, customer: PERSON, property: PLACE } },
} satisfies Prisma.VisitSelect;
type OtherVisit = Prisma.VisitGetPayload<{ select: typeof OTHER_VISIT }>;

/** A job or a visit that has no day yet. */
export interface ScheduleWaiting {
  key: string;
  kind: VisitKind;
  /** Null for an installation. */
  visitId: string | null;
  task: string;
  request: { id: string; requestNo: string } | null;
  /** Whether the person who reads may book it. */
  canChange: boolean;
  orderId: string;
  orderNo: string;
  customer: string;
  place: string;
  /** Null for a visit that is no installation: it waits for nothing but its day. */
  status: OrderStatus | null;
  /** The electrician who is chosen already. */
  installerId: string | null;
  installer: string | null;
  /** When operations accepted the order, or the visit was arranged: what has waited longest comes first. */
  since: Date | null;
  /** From when on the rebate gets smaller than the price counts on, in words. Null: nothing to say. */
  rebate: string | null;
}

export interface ScheduleView {
  /** The Monday the calendar starts on. */
  from: Date;
  today: Date;
  weeks: ScheduleDay[][];
  /** How many visits each electrician has in these weeks. */
  loads: ReturnType<typeof installerLoads>;
  /** The electrician the calendar is narrowed down to. */
  only: string | null;
  /** Everything it needs is here, at a warehouse or with the customer: a day can be set. */
  toBook: ScheduleWaiting[];
  /** Not ready for a day yet: the list, the order or the goods come first. */
  coming: ScheduleWaiting[];
  /** The electricians who can be booked. */
  installers: { id: string; name: string }[];
  /** Whether this person books installations: operations. Everybody else reads them. */
  canBook: boolean;
}

/** How many weeks the calendar shows at a time. */
export const SCHEDULE_WEEKS = 4;

const askedFor = (v: Parameters<typeof wishOf>[0]): string | null => {
  const wish = wishOf(v);
  return wish && wishWords(wish);
};
const placeOf = (o: Pick<ScheduleSource, 'property'>): string => [o.property?.suburb, o.property?.state].filter(Boolean).join(' ');
const movesOf = (moves: readonly { fromDay: Date; toDay: Date | null; reason: string; note: string }[]): ScheduleEntry['moves'] => moves.map((m) => ({ from: m.fromDay, to: m.toDay, reason: moveReasonOf(m.reason), note: m.note }));

/**
 * The calendar from the week of a day on, today's when none is given. Jobs that are cancelled or
 * on hold are not on it, and neither are visits that were called off. A visit shows on the day it
 * is booked for; once it is done, an installation stays there and any other shows on the day it was.
 */
export async function getSchedule(ctx: Ctx, input: { from?: Date | null; installerId?: string | null } = {}): Promise<ScheduleView> {
  if (!readsSchedule(ctx)) throw new ForbiddenError('Only operations, after-sales and the managers see the schedule.');
  const actor = requireUser(ctx);
  const canBook = can(actor, 'ops.handoffs');
  const now = nowOf(ctx);
  const today = todayDateOnly(now, getConfig().timeZone);
  const from = mondayOf(input.from ?? today);
  const until = addDays(from, SCHEDULE_WEEKS * 7 - 1);
  const within = { gte: from, lte: until };
  const [booked, waiting, installers, others] = await Promise.all([
    ctx.db.order.findMany({ where: { sideState: 'NONE', stage: { in: ['IN_PROGRESS', 'INSTALLED', 'COMPLETED'] }, opsJob: { installDate: within } }, select: SCHEDULE_SELECT, take: 1000 }),
    ctx.db.order.findMany({ where: { sideState: 'NONE', stage: 'IN_PROGRESS', opsJob: { installDate: null } }, select: SCHEDULE_SELECT, orderBy: [{ handedOverAt: 'asc' }, { orderNo: 'asc' }], take: 500 }),
    listInstallers(ctx.db),
    ctx.db.visit.findMany({
      where: { kind: { not: 'INSTALL' }, order: { is: { sideState: 'NONE' } }, OR: [{ state: 'BOOKED', OR: [{ day: within }, { day: null }] }, { state: 'DONE', doneOn: within }] },
      select: OTHER_VISIT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 1000,
    }),
  ]);
  const [standings, basis] = await Promise.all([standingsOf(ctx.db, [...booked, ...waiting], now), rebateBasisOf(ctx.db, [...booked, ...waiting].filter((o) => o.stage === 'IN_PROGRESS').map((o) => o.id))]);
  // What a day waits for is the goods. That they are still to be brought to the customer is said by the status, and holds no day up.
  const goodsHere = (orderId: string): boolean => {
    const job = standings.get(orderId)!.job;
    return !!job && (job.supply === 'ARRIVED' || (job.supply === null && job.goodsSettled));
  };
  const rebateOf = (orderId: string): string | null => {
    const sold = basis.get(orderId);
    const ahead = sold && rebateShiftAhead(sold, today);
    return ahead ? rebateShiftWords(ahead) : null;
  };
  const changes = (v: OtherVisit): boolean => canBook || (v.kind === 'SERVICE' && can(actor, 'support.work') && (!v.request || handlesRequest(actor, v.request)));
  const entries: ScheduleEntry[] = [
    ...booked.map((o): ScheduleEntry => {
      const { status, job } = standings.get(o.id)!;
      const visit = o.visits[0];
      const day = o.opsJob!.installDate!;
      return {
        key: o.id,
        kind: 'INSTALL',
        visitId: null,
        task: '',
        request: null,
        canChange: canBook && o.stage === 'IN_PROGRESS',
        wish: o.stage === 'IN_PROGRESS' && visit ? askedFor(visit) : null,
        moves: movesOf(visit?.moves ?? []),
        orderId: o.id,
        orderNo: o.orderNo,
        customer: fullName(o.customer),
        place: placeOf(o),
        day,
        installerId: o.opsJob!.installerId,
        installer: o.opsJob!.installer?.name ?? null,
        state: bookingState({ done: o.stage !== 'IN_PROGRESS', goodsHere: goodsHere(o.id), confirmed: !!o.opsJob!.installDateConfirmedAt, asked: !!job?.dateAsked, day, today, saidDone: !!visit?.saidDoneAt, wish: !!visit?.wishBy }),
        status: { key: status.key, label: status.label, detail: status.detail, late: status.late },
        rebate: o.stage === 'IN_PROGRESS' ? rebateOf(o.id) : null,
        ...installKinds(o.equipment.map((e) => e.equipment?.category)),
      };
    }),
    ...others.flatMap((v): ScheduleEntry[] => {
      const day = v.state === 'DONE' ? v.doneOn : v.day;
      if (!day) return [];
      return [
        {
          key: v.id,
          kind: v.kind as VisitKind,
          visitId: v.id,
          task: v.task,
          request: v.request ? { id: v.request.id, requestNo: v.request.requestNo } : null,
          canChange: v.state === 'BOOKED' && changes(v),
          wish: v.state === 'BOOKED' ? askedFor(v) : null,
          moves: movesOf(v.moves),
          orderId: v.orderId,
          orderNo: v.order.orderNo,
          customer: fullName(v.order.customer),
          place: placeOf(v.order),
          day,
          installerId: v.installerId,
          installer: v.installer?.name ?? null,
          state: bookingState({ done: v.state === 'DONE', goodsHere: true, confirmed: !!v.agreedAt, asked: false, day, today, saidDone: !!v.saidDoneAt, wish: !!v.wishBy }),
          status: null,
          rebate: null,
          solar: false,
          battery: false,
        },
      ];
    }),
  ];
  const jobs = waiting.map(
    (o): ScheduleWaiting => ({
      key: o.id,
      kind: 'INSTALL',
      visitId: null,
      task: '',
      request: null,
      canChange: canBook,
      orderId: o.id,
      orderNo: o.orderNo,
      customer: fullName(o.customer),
      place: placeOf(o),
      status: standings.get(o.id)!.status,
      installerId: o.opsJob!.installerId,
      installer: o.opsJob!.installer?.name ?? null,
      since: o.handedOverAt,
      rebate: rebateOf(o.id),
    }),
  );
  const unset = others
    .filter((v) => v.state === 'BOOKED' && !v.day)
    .map(
      (v): ScheduleWaiting => ({
        key: v.id,
        kind: v.kind as VisitKind,
        visitId: v.id,
        task: v.task,
        request: v.request ? { id: v.request.id, requestNo: v.request.requestNo } : null,
        canChange: changes(v),
        orderId: v.orderId,
        orderNo: v.order.orderNo,
        customer: fullName(v.order.customer),
        place: placeOf(v.order),
        status: null,
        installerId: v.installerId,
        installer: v.installer?.name ?? null,
        since: v.createdAt,
        rebate: null,
      }),
    );
  // An electrician with nothing in these weeks has a calendar too, an empty one.
  const only = input.installerId && (installers.some((i) => i.id === input.installerId) || entries.some((e) => e.installerId === input.installerId)) ? input.installerId : null;
  return {
    from,
    today,
    weeks: scheduleWeeks(entries, from, SCHEDULE_WEEKS, today, only),
    loads: installerLoads(entries),
    only,
    toBook: [...jobs.filter((r) => goodsHere(r.orderId)), ...unset],
    coming: jobs.filter((r) => !goodsHere(r.orderId)),
    installers: installers.map((i) => ({ id: i.id, name: i.name })),
    canBook,
  };
}
