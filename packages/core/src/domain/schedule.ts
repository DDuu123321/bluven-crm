// The visits that are booked, laid out day by day, and what one electrician has on a day: the
// installations, coming back for what one of them left open, and visits after the sale.
// A day here is a date without a time, at midnight UTC, as the database keeps an installation date.
// Pure functions, safe for browser code.

import type { OrderStatus } from './status';
import type { MoveReason, VisitKind } from './visits';

const DAY_MS = 86_400_000;

/** The day so many days after another. */
export function addDays(day: Date, days: number): Date {
  return new Date(day.getTime() + days * DAY_MS);
}

/** The Monday of the week a day lies in. */
export function mondayOf(day: Date): Date {
  return addDays(day, -((day.getUTCDay() + 6) % 7));
}

/** How the day of a booked installation stands. */
export const BOOKING_STATES = ['DONE', 'DUE', 'WISH', 'CONFIRMED', 'ASKED', 'TO_CONFIRM', 'HELD_UP'] as const;
export type BookingState = (typeof BOOKING_STATES)[number];
export const BOOKING_STATE_LABEL: Record<BookingState, string> = {
  DONE: 'Done|a visit',
  DUE: 'To mark as done',
  WISH: 'Another day asked for',
  CONFIRMED: 'Agreed with the customer',
  ASKED: 'Customer asked by e-mail',
  TO_CONFIRM: 'Not agreed with the customer yet',
  HELD_UP: 'Booked, but the job is held up',
};

/**
 * How a booked installation stands. A job that is done is done whatever else is open on it. Goods
 * that are not all here are in its way, such as goods whose arrival was taken back; goods at a
 * warehouse that are still to be brought to the customer are not: the day stands, and the status
 * of the order says what comes before it. What the customer or the electrician said on their own
 * page shows as well: the work is finished, or another day is asked for.
 */
export function bookingState(job: { done: boolean; goodsHere: boolean; confirmed: boolean; asked: boolean; day: Date; today: Date; saidDone?: boolean; wish?: boolean }): BookingState {
  if (job.done) return 'DONE';
  if (!job.goodsHere) return 'HELD_UP';
  if (job.saidDone || job.today >= job.day) return 'DUE';
  if (job.wish) return 'WISH';
  if (job.confirmed) return 'CONFIRMED';
  return job.asked ? 'ASKED' : 'TO_CONFIRM';
}

/** One visit on the calendar. */
export interface ScheduleEntry {
  /** What tells it from the others: the order for its installation, the visit itself for any other. */
  key: string;
  kind: VisitKind;
  /** Null for an installation, which is changed on its job. */
  visitId: string | null;
  /** What is to be done on a visit that is no installation. */
  task: string;
  /** What the customer got in touch about, for a visit that came from it. */
  request: { id: string; requestNo: string } | null;
  /** Whether the person who reads may move it. */
  canChange: boolean;
  /** What the customer or the electrician asked for on their own page, in words. Null: nothing. */
  wish: string | null;
  /** The days it was to be on before, the first one first. */
  moves: { from: Date; to: Date | null; reason: MoveReason | null; note: string }[];
  orderId: string;
  orderNo: string;
  customer: string;
  /** Suburb and state: enough to see where the day takes somebody. */
  place: string;
  day: Date;
  installerId: string | null;
  /** The electrician who is booked. Null: nobody yet. */
  installer: string | null;
  state: BookingState;
  /** The status of the order, for a job that is held up: its words say by what. Null for a visit that is no installation. */
  status: Pick<OrderStatus, 'key' | 'label' | 'detail' | 'late'> | null;
  /** From when on the rebate gets smaller than the price counts on, in words. Null: nothing to say. */
  rebate: string | null;
  /** What the job puts in, as far as its list says: panels, a battery, or both. */
  solar: boolean;
  battery: boolean;
}

/**
 * How many installations one installer can claim certificates for on one day: two, panels and
 * batteries counted one each (Clean Energy Regulator, "Solar installers and designers", as
 * updated 4 December 2026). The calendar says when a day goes past it; it stops nobody.
 */
export const INSTALLS_PER_DAY = 2;

/** What a job puts in, read from the kinds of goods on its list. */
export function installKinds(categories: readonly (string | null | undefined)[]): { solar: boolean; battery: boolean } {
  return { solar: categories.includes('PANEL'), battery: categories.includes('BATTERY') };
}

/** How many installations a job counts as on its day: its panels are one and its battery another. A job with neither on its list counts as one. */
export function installsOf(entry: Pick<ScheduleEntry, 'solar' | 'battery'>): number {
  return Math.max(1, Number(entry.solar) + Number(entry.battery));
}

/** An electrician with more on one day than can be claimed for. */
export interface OverBooked {
  installerId: string;
  installer: string;
  installs: number;
}

export interface ScheduleDay {
  day: Date;
  today: boolean;
  /** Before today. */
  past: boolean;
  /** The installations of the day: by electrician, the ones without one last, then by order number. */
  entries: ScheduleEntry[];
  over: OverBooked[];
}

/** The electricians who have more on a day than one installer can claim for. Only installations count: nothing is claimed for coming back. */
export function overBooked(entries: readonly (Pick<ScheduleEntry, 'installerId' | 'installer' | 'solar' | 'battery'> & { kind?: VisitKind })[]): OverBooked[] {
  const byInstaller = new Map<string, OverBooked>();
  for (const e of entries) {
    if (!e.installerId || !e.installer || (e.kind && e.kind !== 'INSTALL')) continue;
    const sum = byInstaller.get(e.installerId) ?? { installerId: e.installerId, installer: e.installer, installs: 0 };
    sum.installs += installsOf(e);
    byInstaller.set(e.installerId, sum);
  }
  return [...byInstaller.values()].filter((s) => s.installs > INSTALLS_PER_DAY).sort((a, b) => a.installer.localeCompare(b.installer));
}

/**
 * The calendar: so many weeks from a Monday, each a row of seven days. Installations outside
 * these weeks are left out. The limit of a day is counted over everybody's installations, so it
 * is worked out before the calendar is narrowed down to one electrician.
 */
export function scheduleWeeks(entries: readonly ScheduleEntry[], from: Date, weeks: number, today: Date, only: string | null = null): ScheduleDay[][] {
  const start = mondayOf(from);
  const byDay = new Map<number, ScheduleEntry[]>();
  for (const e of entries) byDay.set(e.day.getTime(), [...(byDay.get(e.day.getTime()) ?? []), e]);
  const order = (a: ScheduleEntry, b: ScheduleEntry) =>
    Number(!a.installer) - Number(!b.installer) || (a.installer ?? '').localeCompare(b.installer ?? '') || a.orderNo.localeCompare(b.orderNo);
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const day = addDays(start, w * 7 + d);
      const all = byDay.get(day.getTime()) ?? [];
      return {
        day,
        today: day.getTime() === today.getTime(),
        past: day.getTime() < today.getTime(),
        entries: all.filter((e) => !only || e.installerId === only).sort(order),
        over: overBooked(all).filter((o) => !only || o.installerId === only),
      };
    }),
  );
}

/** How many visits each electrician has in the weeks shown, the busiest first. The ones nobody is booked for come under no name. */
export function installerLoads(entries: readonly ScheduleEntry[]): { installerId: string | null; installer: string | null; jobs: number }[] {
  const loads = new Map<string, { installerId: string | null; installer: string | null; jobs: number }>();
  for (const e of entries) {
    const key = e.installerId ?? '';
    const load = loads.get(key) ?? { installerId: e.installerId, installer: e.installer, jobs: 0 };
    load.jobs += 1;
    loads.set(key, load);
  }
  return [...loads.values()].sort((a, b) => Number(!a.installerId) - Number(!b.installerId) || b.jobs - a.jobs || (a.installer ?? '').localeCompare(b.installer ?? ''));
}
