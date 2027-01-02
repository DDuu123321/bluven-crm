// The calendar of installations as pure rules: the weeks, how a booking stands, and what one
// electrician has on a day.
import { describe, expect, it } from 'vitest';
import { INSTALLS_PER_DAY, addDays, bookingState, installKinds, installerLoads, installsOf, mondayOf, overBooked, parseDateOnly, scheduleWeeks, type ScheduleEntry } from '../src';

const day = (s: string) => parseDateOnly(s)!;
const entry = (over: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
  key: over.orderId ?? 'ord_1',
  kind: 'INSTALL',
  visitId: 'vis_1',
  task: '',
  request: null,
  canChange: true,
  wish: null,
  moves: [],
  rebate: null,
  orderId: 'ord_1',
  orderNo: 'BLV-2026-00001',
  customer: 'Jane Smith',
  place: 'Ryde NSW',
  day: day('2026-11-18'),
  installerId: 'ins_joe',
  installer: 'Joe Volt',
  state: 'CONFIRMED',
  status: { key: 'BOOKED', label: 'To install, electrician booked', detail: '', late: false },
  solar: true,
  battery: false,
  ...over,
});

describe('the weeks of the calendar', () => {
  it('start on a Monday, whatever day is asked for', () => {
    // 10 November 2026 is a Tuesday.
    expect(mondayOf(day('2026-11-10'))).toEqual(day('2026-11-09'));
    expect(mondayOf(day('2026-11-09'))).toEqual(day('2026-11-09'));
    expect(mondayOf(day('2026-11-15'))).toEqual(day('2026-11-09'));
    expect(addDays(day('2026-12-30'), 3)).toEqual(day('2027-01-02'));
  });

  it('are rows of seven days, with today and the days before it marked', () => {
    const weeks = scheduleWeeks([], day('2026-11-12'), 2, day('2026-11-10'));
    expect(weeks).toHaveLength(2);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0]![0]!.day).toEqual(day('2026-11-09'));
    expect(weeks[1]![6]!.day).toEqual(day('2026-11-22'));
    expect(weeks[0]!.map((d) => [d.past, d.today])).toEqual([[true, false], [false, true], [false, false], [false, false], [false, false], [false, false], [false, false]]);
  });

  it('put each installation on its day: by electrician, the ones without one last, and leave out what lies outside', () => {
    const entries = [
      entry({ orderId: 'a', orderNo: 'BLV-2026-00003', installerId: null, installer: null }),
      entry({ orderId: 'b', orderNo: 'BLV-2026-00002', installerId: 'ins_sue', installer: 'Sue Spark' }),
      entry({ orderId: 'c', orderNo: 'BLV-2026-00001' }),
      entry({ orderId: 'd', day: day('2026-11-08') }),
      entry({ orderId: 'e', day: day('2026-11-23') }),
    ];
    const days = scheduleWeeks(entries, day('2026-11-09'), 2, day('2026-11-10')).flat();
    expect(days.find((d) => d.day.getTime() === day('2026-11-18').getTime())!.entries.map((e) => e.orderId)).toEqual(['c', 'b', 'a']);
    expect(days.flatMap((d) => d.entries).map((e) => e.orderId).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('how a booking stands', () => {
  const booked = { done: false, goodsHere: true, confirmed: false, asked: false, day: day('2026-11-18'), today: day('2026-11-10') };

  it('goes by the customer’s answer, and is to be marked as done from its day on', () => {
    expect(bookingState(booked)).toBe('TO_CONFIRM');
    // The dates e-mail is out and the customer has not answered.
    expect(bookingState({ ...booked, asked: true })).toBe('ASKED');
    expect(bookingState({ ...booked, asked: true, confirmed: true })).toBe('CONFIRMED');
    expect(bookingState({ ...booked, confirmed: true, today: day('2026-11-18') })).toBe('DUE');
    expect(bookingState({ ...booked, today: day('2026-11-19') })).toBe('DUE');
  });

  it('is done once the job is, and held up when its goods are not all here although its day is on record', () => {
    expect(bookingState({ ...booked, done: true, goodsHere: false })).toBe('DONE');
    expect(bookingState({ ...booked, confirmed: true, goodsHere: false })).toBe('HELD_UP');
    expect(bookingState({ ...booked, goodsHere: false, today: day('2026-11-18') })).toBe('HELD_UP');
  });
});

describe('what an electrician has on one day', () => {
  it('counts panels and a battery one each, and a job with neither on its list as one', () => {
    expect(installKinds(['PANEL', 'INVERTER', null, undefined])).toEqual({ solar: true, battery: false });
    expect(installKinds(['BATTERY', 'PANEL'])).toEqual({ solar: true, battery: true });
    expect(installsOf({ solar: true, battery: true })).toBe(2);
    expect(installsOf({ solar: false, battery: true })).toBe(1);
    expect(installsOf({ solar: false, battery: false })).toBe(1);
  });

  it('says who has more than one installer can claim certificates for', () => {
    expect(INSTALLS_PER_DAY).toBe(2);
    // Two jobs with panels are what one installer can sign for.
    expect(overBooked([entry({ orderId: 'a' }), entry({ orderId: 'b' })])).toEqual([]);
    // Panels with a battery are two by themselves: a second job goes past it.
    expect(overBooked([entry({ orderId: 'a', battery: true }), entry({ orderId: 'b' })])).toEqual([{ installerId: 'ins_joe', installer: 'Joe Volt', installs: 3 }]);
    // Jobs nobody is booked for are nobody's load.
    expect(overBooked([entry({ installerId: null, installer: null }), entry({ installerId: null, installer: null }), entry({ installerId: null, installer: null })])).toEqual([]);
  });

  it('is counted over everybody’s installations before the calendar is narrowed to one electrician', () => {
    const entries = [entry({ orderId: 'a' }), entry({ orderId: 'b' }), entry({ orderId: 'c' }), entry({ orderId: 'd', installerId: 'ins_sue', installer: 'Sue Spark' })];
    const at = (only: string | null) => scheduleWeeks(entries, day('2026-11-16'), 1, day('2026-11-10'), only)[0]![2]!;
    expect(at(null).entries).toHaveLength(4);
    expect(at(null).over).toEqual([{ installerId: 'ins_joe', installer: 'Joe Volt', installs: 3 }]);
    expect(at('ins_joe').entries.map((e) => e.orderId)).toEqual(['a', 'b', 'c']);
    expect(at('ins_joe').over).toHaveLength(1);
    expect(at('ins_sue').entries.map((e) => e.orderId)).toEqual(['d']);
    expect(at('ins_sue').over).toEqual([]);
  });

  it('adds up to a load for each electrician, the busiest first and the jobs without one last', () => {
    const entries = [entry({ orderId: 'a', installerId: 'ins_sue', installer: 'Sue Spark' }), entry({ orderId: 'b' }), entry({ orderId: 'c' }), entry({ orderId: 'd', installerId: null, installer: null })];
    expect(installerLoads(entries)).toEqual([
      { installerId: 'ins_joe', installer: 'Joe Volt', jobs: 2 },
      { installerId: 'ins_sue', installer: 'Sue Spark', jobs: 1 },
      { installerId: null, installer: null, jobs: 1 },
    ]);
  });
});
