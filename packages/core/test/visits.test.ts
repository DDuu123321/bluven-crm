// Who goes to the customer's house on which day: the installation with every day that was given up,
// coming back for what it left open, and visits for what a customer got in touch about.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  arrangeVisit,
  askForAnotherDay,
  cancelVisit,
  changeVisit,
  closeRequest,
  createInstaller,
  createRequest,
  finishVisit,
  getDeliveryReport,
  getOperationsView,
  getOrderTimeline,
  getRequest,
  getSchedule,
  keepVisitDay,
  listRequests,
  listVisits,
  markJobDone,
  markJobNotDone,
  matchRequest,
  notFinishedAfterAll,
  parseDateOnly,
  reopenVisit,
  requestListCounts,
  requestsToDo,
  sayDaySuits,
  sayFinished,
  setRequestOrder,
  setVisitAgreed,
  setVisitTask,
  systemCtx,
  takeBackFinished,
  updateInstaller,
  updateOpsJob,
} from '../src';
import { as, goodsFromStock, makeUser, resetDb, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let sue: TestUser;
let joe: string;
let ann: string;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const support = () => as(sue, w.clock);
const outside = () => systemCtx(db, 'The customer, on their page', w.clock.now);
// The clock starts on 10 November 2026, a Tuesday, around midday in Sydney.

const other = { firstName: 'Mia', lastName: 'Miller', phone: '0498 765 432', email: 'mia@example.com', address: '9 Example Rd', suburb: 'Newtown', postcode: '2042' };
const customerOf = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true } })).customerId;
const visitsOf = (orderId: string) => listVisits(ops(), { orderId });
const jobFields = { caStatus: 'TODO', caReference: '', stcPlatform: '', stcReference: '', deliveryMode: 'DELIVERY', deliveryEta: null } as const;
const book = (orderId: string, installDate: Date | null, installerId: string, moved?: { reason: string; note: string }) => updateOpsJob(ops(), { orderId, ...jobFields, installDate, installerId, moved });
const told = async (userId: string) => (await db.notification.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((n) => n.title.replace(/^BLV-\S+: /, ''));

/** A job whose goods are at the warehouse: a day can be set. */
async function ready(over: Partial<typeof other> = {}): Promise<string> {
  const { orderId } = await orderAt(w, 'ACCEPTED', over);
  await goodsFromStock(orderId);
  return orderId;
}

/** A request about a finished job, as after-sales takes it down. */
async function request(subject = 'A panel rattles') {
  const { orderId } = await orderAt(w, 'INSTALLED');
  const { id } = await createRequest(support(), { customerId: await customerOf(orderId), orderId, channel: 'PHONE', subject });
  return { orderId, requestId: id };
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  sue = await makeUser(['SUPPORT'], 'Sue Support');
  joe = (await createInstaller(ops(), { name: 'Joe Volt', contact: '0400 111 000' })).id;
  ann = (await createInstaller(ops(), { name: 'Ann Ampere' })).id;
});

describe('the visit of the installation', () => {
  it('follows the job: every day that was given up stays on record with its reason', async () => {
    const orderId = await ready();
    expect(await visitsOf(orderId)).toEqual([]);
    await book(orderId, day('2026-11-18'), joe);
    expect(await visitsOf(orderId)).toMatchObject([{ kind: 'INSTALL', day: day('2026-11-18'), installer: 'Joe Volt', state: 'BOOKED', moves: [], step: null }]);
    await book(orderId, day('2026-11-20'), joe, { reason: 'WEATHER', note: ' Storm warning ' });
    // Another electrician on the same day is no move.
    await book(orderId, day('2026-11-20'), ann);
    await book(orderId, null, ann);
    expect((await visitsOf(orderId))[0]).toMatchObject({
      installer: 'Ann Ampere',
      day: null,
      moves: [
        { from: day('2026-11-18'), to: day('2026-11-20'), reason: 'WEATHER', note: 'Storm warning', by: 'Olly Ops' },
        { from: day('2026-11-20'), to: null, reason: null, note: '' },
      ],
    });
  });

  it('is over with the installation, and open again when that turns out not to be done', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    // Nobody had booked anything: there is nothing to keep.
    expect(await visitsOf(orderId)).toEqual([]);
    const second = await ready(other);
    await book(second, day('2026-11-10'), joe);
    await markJobDone(ops(), { orderId: second, commissionedOn: day('2026-11-10') });
    expect((await visitsOf(second))[0]).toMatchObject({ state: 'DONE', doneOn: day('2026-11-10'), closedBy: 'Olly Ops' });
    await markJobNotDone(ops(), { orderId: second });
    expect((await visitsOf(second))[0]).toMatchObject({ state: 'BOOKED', doneOn: null, closedBy: null });
  });

  it('is moved on the job and not like any other visit, but takes a note for the electrician', async () => {
    const orderId = await ready();
    await book(orderId, day('2026-11-18'), joe);
    const [visit] = await visitsOf(orderId);
    await expect(changeVisit(ops(), { visitId: visit!.id, day: day('2026-11-19'), installerId: joe, task: 'x' })).rejects.toMatchObject({ code: 'conflict' });
    await setVisitTask(ops(), { visitId: visit!.id, task: 'The dog is in the garden.' });
    expect((await visitsOf(orderId))[0]!.task).toBe('The dog is in the garden.');
    await setVisitTask(ops(), { visitId: visit!.id, task: '' });
    expect((await visitsOf(orderId))[0]!.task).toBe('');
  });

  it('is asked for on another day from outside, which ends with a new day or with a word that it stays', async () => {
    const orderId = await ready();
    await book(orderId, day('2026-11-18'), joe);
    const visitId = (await visitsOf(orderId))[0]!.id;
    await sayDaySuits(outside(), { visitId, by: 'CUSTOMER' });
    expect(await db.opsJob.findUniqueOrThrow({ where: { orderId } })).toMatchObject({ installDateConfirmedById: null, installDateConfirmedAt: expect.any(Date) });
    // With another day asked for, the yes is over.
    await askForAnotherDay(outside(), { visitId, by: 'CUSTOMER', day: day('2026-11-23'), note: 'We are away.' });
    expect((await visitsOf(orderId))[0]).toMatchObject({ agreedAt: null, agreedOnPage: false, wish: { by: 'CUSTOMER', day: day('2026-11-23'), note: 'We are away.' } });
    expect((await db.opsJob.findUniqueOrThrow({ where: { orderId } })).installDateConfirmedAt).toBeNull();
    expect((await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'otherDay')).toMatchObject({ state: 'URGENT', title: 'The customer asks for another day', detail: 'They ask for 23 Nov 2026: We are away.' });
    expect(await told(w.ops.id)).toContain('the customer asks for another day');
    await keepVisitDay(ops(), { visitId });
    expect((await visitsOf(orderId))[0]).toMatchObject({ wish: null, agreedAt: null, day: day('2026-11-18') });
    // Moving the day settles it as well.
    await askForAnotherDay(outside(), { visitId, by: 'ELECTRICIAN', day: null, note: 'The van is in for service.' });
    await book(orderId, day('2026-11-19'), joe, { reason: 'ELECTRICIAN', note: '' });
    expect((await visitsOf(orderId))[0]).toMatchObject({ wish: null, takenAt: null, day: day('2026-11-19') });
  });
});

describe('coming back for what the installation left open', () => {
  it('is arranged by operations, and is on the job’s list until it is over', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    for (const who of [w.sam, w.fin, w.manager, sue]) await expect(arrangeVisit(as(who, w.clock), { orderId, day: null, installerId: '', task: 'Fit the cover' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(arrangeVisit(ops(), { orderId, day: null, installerId: 'ins_nobody', task: ' ' })).rejects.toMatchObject({ fieldErrors: { task: 'Say what is to be done there.', installerId: 'Choose an electrician from the list.' } });
    const { id } = await arrangeVisit(ops(), { orderId, day: null, installerId: '', task: 'Fit the cover' });
    const todo = async () => (await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'visit');
    expect(await todo()).toMatchObject({ state: 'NOW', title: 'Book the return visit', detail: 'Fit the cover' });
    await changeVisit(ops(), { visitId: id, day: day('2026-11-16'), installerId: joe, task: 'Fit the cover' });
    expect(await todo()).toMatchObject({ state: 'NOW', title: 'Agree the day of the return visit with the customer' });
    await setVisitAgreed(ops(), { visitId: id, agreed: true });
    expect(await todo()).toMatchObject({ state: 'WAITING', title: 'The return visit', detail: 'On 16 Nov 2026' });
    // Moved: the customer has to be asked again.
    await changeVisit(ops(), { visitId: id, day: day('2026-11-17'), installerId: joe, task: 'Fit the cover', reason: 'GOODS', note: 'The cover is late' });
    expect((await visitsOf(orderId)).find((v) => v.id === id)).toMatchObject({ agreedAt: null, moves: [{ from: day('2026-11-16'), to: day('2026-11-17'), reason: 'GOODS', note: 'The cover is late' }] });
    w.clock.current = new Date('2026-11-18T01:00:00Z');
    expect(await todo()).toMatchObject({ state: 'URGENT', title: 'Say what came of the return visit' });
    await expect(finishVisit(ops(), { visitId: id, doneOn: day('2026-11-19'), outcome: '' })).rejects.toMatchObject({ fieldErrors: { doneOn: 'This day is still to come.', outcome: 'Say what was found and done.' } });
    expect(await finishVisit(ops(), { visitId: id, doneOn: day('2026-11-17'), outcome: 'Cover fitted.' })).toEqual({ nextId: null });
    expect(await todo()).toBeUndefined();
    await expect(changeVisit(ops(), { visitId: id, day: null, installerId: '', task: 'x' })).rejects.toMatchObject({ code: 'conflict' });
    await reopenVisit(ops(), { visitId: id });
    expect(await todo()).toMatchObject({ state: 'URGENT' });
  });

  it('opens the next visit at once when somebody has to come back again', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const { id } = await arrangeVisit(ops(), { orderId, day: day('2026-11-10'), installerId: joe, task: 'Fit the cover' });
    const { nextId } = await finishVisit(ops(), { visitId: id, doneOn: day('2026-11-10'), outcome: 'The cover was the wrong one.', comeBack: 'Bring the grey cover' });
    expect((await visitsOf(orderId)).map((v) => [v.id, v.state, v.task, v.installer])).toEqual([
      [id, 'DONE', 'Fit the cover', 'Joe Volt'],
      [nextId, 'BOOKED', 'Bring the grey cover', 'Joe Volt'],
    ]);
  });

  it('cannot be arranged with an electrician who is switched off, though one who has it keeps it', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const { id } = await arrangeVisit(ops(), { orderId, day: null, installerId: joe, task: 'Fit the cover' });
    await updateInstaller(ops(), { installerId: joe, name: 'Joe Volt', contact: '', licence: '', isActive: false });
    await expect(arrangeVisit(ops(), { orderId, day: null, installerId: joe, task: 'Another' })).rejects.toMatchObject({ fieldErrors: { installerId: expect.any(String) } });
    await changeVisit(ops(), { visitId: id, day: day('2026-11-16'), installerId: joe, task: 'Fit the cover' });
    expect((await visitsOf(orderId))[0]).toMatchObject({ installer: 'Joe Volt', day: day('2026-11-16') });
  });
});

describe('a visit for what a customer got in touch about', () => {
  it('is arranged by whoever has the request, on the order it is about', async () => {
    const { orderId, requestId } = await request();
    for (const who of [w.sam, w.fin]) await expect(arrangeVisit(as(who, w.clock), { orderId, requestId, day: null, installerId: '', task: 'Look at it' })).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|not_found/) });
    const { id } = await arrangeVisit(support(), { orderId: '', requestId, day: day('2026-11-16'), installerId: joe, task: 'Check the clamps' });
    expect(await listVisits(support(), { requestId })).toMatchObject([{ id, kind: 'SERVICE', orderId, request: { id: requestId, subject: 'A panel rattles' }, installer: 'Joe Volt' }]);
    // It stands on the order and on the request.
    const entry = (await db.activity.findMany({ where: { requestId }, orderBy: { occurredAt: 'asc' } })).at(-1)!;
    expect(entry).toMatchObject({ orderId, type: 'REQUEST', summary: 'Service visit arranged', body: 'Day: 16 Nov 2026\nElectrician: Joe Volt\nTo be done: Check the clamps', opsSide: true });
    // The salesperson reads the progress of the order, and not what is settled with the electrician.
    expect(await listVisits(as(w.sam, w.clock), { orderId })).toEqual([]);
    expect((await getOrderTimeline(as(w.sam, w.clock), orderId)).map((e) => e.summary)).not.toContain('Service visit arranged');
  });

  it('lets its request wait once the day is agreed, and brings it back when the day has come, is asked to be another, or is over', async () => {
    const { requestId } = await request();
    const { id } = await arrangeVisit(support(), { orderId: '', requestId, day: day('2026-11-16'), installerId: joe, task: 'Check the clamps' });
    const standing = async () => ({ state: (await getRequest(support(), requestId)).state, toDo: await requestsToDo(support()), counts: await requestListCounts(support()) });
    expect(await standing()).toMatchObject({ state: 'OPEN', toDo: 1 });
    await setVisitAgreed(support(), { visitId: id, agreed: true });
    expect(await standing()).toMatchObject({ state: 'WAITING', toDo: 0, counts: { todo: 0, waiting: 1 } });
    await askForAnotherDay(outside(), { visitId: id, by: 'CUSTOMER', day: day('2026-11-17'), note: '' });
    expect(await standing()).toMatchObject({ state: 'WAITING', toDo: 1, counts: { todo: 1, waiting: 0 } });
    expect((await listRequests(support(), { list: 'todo' })).rows[0]).toMatchObject({ visit: { state: 'URGENT', title: 'The customer asks for another day' } });
    await changeVisit(support(), { visitId: id, day: day('2026-11-17'), installerId: joe, task: 'Check the clamps', reason: 'CUSTOMER' });
    await sayDaySuits(outside(), { visitId: id, by: 'CUSTOMER' });
    expect(await standing()).toMatchObject({ toDo: 0 });
    w.clock.current = new Date('2026-11-17T01:00:00Z');
    expect(await standing()).toMatchObject({ state: 'WAITING', toDo: 1 });
    await finishVisit(support(), { visitId: id, doneOn: day('2026-11-17'), outcome: 'Two clamps were loose.' });
    expect(await standing()).toMatchObject({ state: 'OPEN', toDo: 1, counts: { todo: 1, waiting: 0 } });
  });

  it('keeps its request open until somebody has said what came of it', async () => {
    const { requestId } = await request();
    const { id } = await arrangeVisit(support(), { orderId: '', requestId, day: null, installerId: '', task: 'Check the clamps' });
    await expect(closeRequest(support(), { requestId, resolution: 'Done.' })).rejects.toMatchObject({ code: 'conflict' });
    await expect(cancelVisit(support(), { visitId: id, why: ' ' })).rejects.toMatchObject({ fieldErrors: { why: 'Say why.' } });
    await cancelVisit(support(), { visitId: id, why: 'It was the gutter.' });
    await closeRequest(support(), { requestId, resolution: 'It was the gutter.' });
    await expect(arrangeVisit(support(), { orderId: '', requestId, day: null, installerId: '', task: 'Again' })).rejects.toMatchObject({ message: 'This request is closed. Open it again first.' });
    await expect(reopenVisit(support(), { visitId: id })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('needs the order, and keeps its request with that order while somebody is to go there', async () => {
    const { orderId, requestId } = await request();
    await setRequestOrder(support(), { requestId, orderId: null });
    await expect(arrangeVisit(support(), { orderId: '', requestId, day: null, installerId: '', task: 'Look at it' })).rejects.toMatchObject({ code: 'conflict' });
    await setRequestOrder(support(), { requestId, orderId });
    const { id } = await arrangeVisit(support(), { orderId: '', requestId, day: null, installerId: '', task: 'Look at it' });
    const mia = (await orderAt(w, 'INSTALLED', other)).orderId;
    await expect(setRequestOrder(support(), { requestId, orderId: null })).rejects.toMatchObject({ code: 'conflict' });
    await expect(matchRequest(support(), { requestId, customerId: await customerOf(mia), keepAddress: false })).rejects.toMatchObject({ code: 'conflict' });
    await cancelVisit(support(), { visitId: id, why: 'The wrong customer.' });
    await matchRequest(support(), { requestId, customerId: await customerOf(mia), keepAddress: false });
    // What was called off stays with the house it was for.
    expect((await visitsOf(orderId)).map((v) => v.id)).toEqual([id]);
    await arrangeVisit(support(), { orderId: '', requestId, day: null, installerId: '', task: 'Look at it' });
    expect(await visitsOf(mia)).toMatchObject([{ kind: 'SERVICE', orderId: mia }]);
  });
});

describe('what the electrician says on their page', () => {
  it('closes nothing by itself, and can be taken back by either side', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const { id } = await arrangeVisit(ops(), { orderId, day: day('2026-11-10'), installerId: joe, task: 'Fit the cover' });
    const electrician = systemCtx(db, 'The electrician, on their page', w.clock.now);
    await sayDaySuits(electrician, { visitId: id, by: 'ELECTRICIAN' });
    expect((await visitsOf(orderId))[0]!.takenAt).not.toBeNull();
    await expect(sayFinished(electrician, { visitId: id, on: null, comeBack: true, note: '' })).rejects.toMatchObject({ fieldErrors: { on: 'Enter the day.', note: 'Write what is left to do.' } });
    await sayFinished(electrician, { visitId: id, on: day('2026-11-10'), comeBack: true, note: 'The cover does not fit.' });
    expect((await visitsOf(orderId))[0]).toMatchObject({ state: 'BOOKED', said: { on: day('2026-11-10'), comeBack: true, note: 'The cover does not fit.' }, step: { state: 'URGENT', title: 'Check what was done on the return visit' } });
    expect(await told(w.ops.id)).toContain('the electrician has to come back');
    await takeBackFinished(electrician, { visitId: id });
    expect((await visitsOf(orderId))[0]!.said).toBeNull();
    await sayFinished(electrician, { visitId: id, on: day('2026-11-10'), comeBack: false, note: '' });
    await notFinishedAfterAll(ops(), { visitId: id });
    expect((await visitsOf(orderId))[0]).toMatchObject({ said: null, state: 'BOOKED' });
  });

  it('is refused once the visit is over', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const { id } = await arrangeVisit(ops(), { orderId, day: day('2026-11-16'), installerId: joe, task: 'Fit the cover' });
    await expect(askForAnotherDay(outside(), { visitId: id, by: 'CUSTOMER', day: null, note: ' ' })).rejects.toMatchObject({ fieldErrors: { day: expect.any(String) } });
    await expect(askForAnotherDay(outside(), { visitId: id, by: 'CUSTOMER', day: day('2026-11-16'), note: '' })).rejects.toMatchObject({ fieldErrors: { day: 'This is the day it is booked for.' } });
    await expect(askForAnotherDay(outside(), { visitId: id, by: 'CUSTOMER', day: day('2026-11-10'), note: '' })).rejects.toMatchObject({ fieldErrors: { day: 'Choose a day that is still to come.' } });
    await cancelVisit(ops(), { visitId: id, why: 'Not needed.' });
    await expect(sayDaySuits(outside(), { visitId: id, by: 'CUSTOMER' })).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('the calendar', () => {
  it('shows every kind of visit, with what was asked for, and after-sales move only their own', async () => {
    const { orderId, requestId } = await request();
    const back = (await arrangeVisit(ops(), { orderId, day: day('2026-11-16'), installerId: joe, task: 'Fit the cover' })).id;
    const service = (await arrangeVisit(support(), { orderId: '', requestId, day: day('2026-11-16'), installerId: joe, task: 'Check the clamps' })).id;
    const undated = (await arrangeVisit(ops(), { orderId, day: null, installerId: '', task: 'Label the switch' })).id;
    await askForAnotherDay(outside(), { visitId: service, by: 'CUSTOMER', day: day('2026-11-18'), note: '' });
    const entries = (view: Awaited<ReturnType<typeof getSchedule>>) => view.weeks.flat().flatMap((d) => d.entries);
    const view = await getSchedule(ops());
    expect(entries(view).map((e) => [e.visitId, e.kind, e.state, e.wish, e.canChange])).toEqual(
      expect.arrayContaining([
        [back, 'RETURN', 'TO_CONFIRM', null, true],
        [service, 'SERVICE', 'WISH', 'They ask for 18 Nov 2026', true],
      ]),
    );
    expect(view.toBook.map((r) => [r.visitId, r.kind, r.task])).toEqual([[undated, 'RETURN', 'Label the switch']]);
    expect(view.loads.find((l) => l.installerId === joe)).toMatchObject({ jobs: 2 });
    const hers = entries(await getSchedule(support()));
    expect(hers.map((e) => [e.visitId, e.canChange])).toEqual(expect.arrayContaining([[back, false], [service, true]]));
    await expect(changeVisit(support(), { visitId: back, day: day('2026-11-17'), installerId: joe, task: 'Fit the cover' })).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('the report', () => {
  it('counts what was done in the time by electrician, and why days were moved', async () => {
    const first = await ready();
    await book(first, day('2026-11-12'), joe);
    await book(first, day('2026-11-11'), joe, { reason: 'CUSTOMER', note: '' });
    await book(first, day('2026-11-10'), joe);
    await markJobDone(ops(), { orderId: first, commissionedOn: day('2026-11-10') });
    const { id } = await arrangeVisit(ops(), { orderId: first, day: day('2026-11-10'), installerId: ann, task: 'Fit the cover' });
    await finishVisit(ops(), { visitId: id, doneOn: day('2026-11-10'), outcome: 'Fitted.' });
    // Still to take place: it counts once it is done.
    await arrangeVisit(ops(), { orderId: first, day: day('2026-11-10'), installerId: ann, task: 'Another' });
    const report = await getDeliveryReport(as(w.manager, w.clock), { from: '2026-11-01', to: '2026-11-30' });
    expect(report.visits).toEqual({
      installs: 1,
      movedOnce: 0,
      movedMore: 1,
      reasons: [
        { reason: 'CUSTOMER', moves: 1 },
        { reason: null, moves: 1 },
      ],
      returns: 1,
      services: 0,
      electricians: [
        { installerId: joe, name: 'Joe Volt', installs: 1, returns: 0, services: 0 },
        { installerId: ann, name: 'Ann Ampere', installs: 0, returns: 1, services: 0 },
      ],
    });
  });
});
