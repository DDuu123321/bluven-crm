// What a job needs from somebody outside: what it gets by itself when it is accepted, the rows
// operations keep, the approval of the connection, and how long everybody takes.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptHandoff,
  addFormality,
  getDeliveryReport,
  getOperationsSettings,
  getOperationsView,
  getOrderTimeline,
  listFormalities,
  markJobDone,
  parseDateOnly,
  pushOrder,
  removeFormality,
  returnHandoff,
  updateFormality,
  updateOperationsSettings,
  updateOpsJob,
  type FormalityKind,
} from '../src';
import { as, goodsFromStock, makeUser, resetDb, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let admin: TestUser;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const QLD = { firstName: 'Quinn', lastName: 'Lane', phone: '0400 900 100', email: 'quinn@example.com', address: '5 River Rd', suburb: 'Ipswich', state: 'QLD', postcode: '4305' };
const rows = async (orderId: string) => (await getOperationsView(ops(), orderId))!.formalities;
const todo = async (orderId: string) => (await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'formality');

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  admin = await makeUser(['ADMIN']);
});

describe('what a job gets by itself', () => {
  it('goes by its state, as the settings have it, and comes once however often it is accepted', async () => {
    const nsw = (await orderAt(w, 'ACCEPTED')).orderId;
    const qld = (await orderAt(w, 'ACCEPTED', QLD)).orderId;
    expect(await rows(nsw)).toEqual([]);
    expect(await rows(qld)).toMatchObject([{ kind: 'EWR', name: 'Electrical work request', state: 'TODO', step: { state: 'LATER' } }]);
    await returnHandoff(ops(), { orderId: qld, reason: 'The roof is another one.' });
    await pushOrder(as(w.sam, w.clock), { orderId: qld });
    await acceptHandoff(ops(), { orderId: qld, depositReceived: true });
    expect(await rows(qld)).toHaveLength(1);
  });

  it('is set by an administrator for each state', async () => {
    const settings = await getOperationsSettings(db);
    expect([settings.formalitiesByState, settings.workmanshipYears, settings.waits.formality]).toEqual([{ QLD: ['EWR'] }, 5, 10]);
    await expect(updateOperationsSettings(ops(), settings)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updateOperationsSettings(as(admin, w.clock), { ...settings, workmanshipYears: 0, waits: { ...settings.waits, formality: 0 } })).rejects.toMatchObject({ fieldErrors: { workmanshipYears: expect.any(String), 'waits.formality': expect.any(String) } });
    await updateOperationsSettings(as(admin, w.clock), { ...settings, formalitiesByState: { NSW: ['METER', 'RETAILER', 'NONSENSE' as FormalityKind] }, workmanshipYears: 7 });
    expect((await getOperationsSettings(db)).formalitiesByState).toEqual({ NSW: ['METER', 'RETAILER'] });
    const { orderId } = await orderAt(w, 'ACCEPTED');
    expect((await rows(orderId)).map((f) => f.kind).sort()).toEqual(['METER', 'RETAILER']);
    expect(await rows((await orderAt(w, 'ACCEPTED', QLD)).orderId)).toEqual([]);
  });
});

describe('the rows operations keep', () => {
  it('say what is to be done about each, and can be gone back to from every state', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    for (const who of [w.sam, w.fin, w.manager]) await expect(addFormality(as(who, w.clock), { orderId, kind: 'METER' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(addFormality(ops(), { orderId, kind: 'OTHER', waitDays: 1000 })).rejects.toMatchObject({ fieldErrors: { title: 'Say what it is.', waitDays: expect.any(String) } });
    await expect(addFormality(ops(), { orderId, kind: 'METER', state: 'DONE', appliedOn: day('2026-11-09'), doneOn: day('2026-11-02') })).rejects.toMatchObject({ fieldErrors: { doneOn: 'It cannot be settled before it was applied for.' } });
    await expect(addFormality(ops(), { orderId, kind: 'METER', state: 'APPLIED', appliedOn: day('2026-11-11') })).rejects.toMatchObject({ fieldErrors: { appliedOn: 'This day is still to come.' } });

    const { id } = await addFormality(ops(), { orderId, kind: 'OTHER', title: 'Heritage permit', party: 'The council' });
    expect(await todo(orderId)).toMatchObject({ state: 'NOW', title: 'Deal with the formalities', detail: 'Heritage permit' });
    await updateFormality(ops(), { formalityId: id, state: 'APPLIED', reference: 'HP-7' });
    // Ten working days, unless this one has its own.
    expect(await rows(orderId)).toMatchObject([{ name: 'Heritage permit', party: 'The council', reference: 'HP-7', state: 'APPLIED', appliedOn: day('2026-11-10'), by: day('2026-11-24') }]);
    expect(await todo(orderId)).toMatchObject({ state: 'WAITING', detail: 'Heritage permit: expected by 24 Nov 2026' });
    await updateFormality(ops(), { formalityId: id, waitDays: 2 });
    w.clock.current = new Date('2026-11-13T01:00:00Z');
    expect(await todo(orderId)).toMatchObject({ state: 'URGENT', title: 'Ask where a formality stands', detail: 'Heritage permit: applied for on 10 Nov 2026, expected by 12 Nov 2026' });
    await updateFormality(ops(), { formalityId: id, state: 'DONE' });
    expect(await rows(orderId)).toMatchObject([{ state: 'DONE', appliedOn: day('2026-11-10'), doneOn: day('2026-11-13'), step: null }]);
    expect(await todo(orderId)).toBeUndefined();
    await updateFormality(ops(), { formalityId: id, state: 'TODO' });
    expect(await rows(orderId)).toMatchObject([{ state: 'TODO', appliedOn: null, doneOn: null }]);
    await updateFormality(ops(), { formalityId: id, state: 'NOT_NEEDED' });
    expect(await todo(orderId)).toBeUndefined();
    // Saving what is there already is no news.
    const written = () => db.activity.count({ where: { orderId, summary: { startsWith: 'Formality updated' } } });
    const before = await written();
    await updateFormality(ops(), { formalityId: id, state: 'NOT_NEEDED' });
    expect(await written()).toBe(before);
    await removeFormality(ops(), { formalityId: id });
    expect(await rows(orderId)).toEqual([]);
    await expect(updateFormality(ops(), { formalityId: id, state: 'DONE' })).rejects.toMatchObject({ code: 'not_found' });
    // What operations settle with others is not on the salesperson's timeline.
    expect((await getOrderTimeline(as(w.sam, w.clock), orderId)).filter((e) => e.summary.startsWith('Formality'))).toEqual([]);
  });

  it('wait for the installation where nothing can be applied for before it', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED', QLD);
    expect(await todo(orderId)).toBeUndefined();
    await markJobDone(ops(), { orderId });
    expect(await todo(orderId)).toMatchObject({ state: 'NOW', detail: 'Electrical work request' });
    const settings = await getOperationsSettings(db);
    expect((await listFormalities(db, orderId, { installed: true, today: day('2026-11-10'), settings })).map((f) => f.step)).toEqual([{ state: 'NOW', detail: 'Electrical work request' }]);
  });
});

describe('the approval of the connection', () => {
  it('is kept with the network and the day it came through', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await updateOpsJob(ops(), { orderId, caStatus: 'APPLIED', caParty: 'Endeavour Energy', caReference: 'EE-1' });
    const connection = async () => (await getOperationsView(ops(), orderId))!.connection;
    expect(await connection()).toMatchObject({ party: 'Endeavour Energy', approvedOn: null, by: day('2026-11-24') });
    await expect(updateOpsJob(ops(), { orderId, caStatus: 'APPROVED', caApprovedOn: day('2026-11-20') })).rejects.toMatchObject({ fieldErrors: { caApprovedOn: 'This day is still to come.' } });
    w.clock.advanceDays(7);
    await updateOpsJob(ops(), { orderId, caStatus: 'APPROVED' });
    expect(await connection()).toMatchObject({ approvedOn: day('2026-11-17') });
    await updateOpsJob(ops(), { orderId, caApprovedOn: day('2026-11-16') });
    // A later save of something else leaves the day alone.
    await updateOpsJob(ops(), { orderId, caReference: 'EE-2' });
    expect(await connection()).toMatchObject({ approvedOn: day('2026-11-16') });
    await updateOpsJob(ops(), { orderId, caStatus: 'APPLIED' });
    expect(await connection()).toMatchObject({ approvedOn: null });
  });
});

describe('how long others take', () => {
  it('is in the report by network and by kind, with what is still open', async () => {
    const jobs = [
      { ...QLD, party: 'Energex', days: 4 },
      { ...QLD, firstName: 'Remy', phone: '0400 900 101', email: 'remy@example.com', address: '6 River Rd', party: 'Energex', days: 10 },
      { ...QLD, firstName: 'Sasha', phone: '0400 900 102', email: 'sasha@example.com', address: '7 River Rd', party: 'Ergon Energy', days: null },
    ];
    const start = w.clock.current;
    for (const { party, days, ...over } of jobs) {
      w.clock.current = start;
      const { orderId } = await orderAt(w, 'ACCEPTED', over);
      await goodsFromStock(orderId);
      const applied = new Date(w.clock.current);
      await updateOpsJob(ops(), { orderId, caStatus: 'APPLIED', caParty: party });
      if (days === null) continue;
      w.clock.current = new Date(applied.getTime() + days * 86_400_000);
      await updateOpsJob(ops(), { orderId, caStatus: 'APPROVED' });
      await addFormality(ops(), { orderId, kind: 'METER', state: 'DONE', appliedOn: day('2026-11-02'), doneOn: day('2026-11-06') });
    }
    const report = await getDeliveryReport(as(w.fin, w.clock), { from: '2026-11-01', to: '2026-12-31' });
    expect(report.outside).toEqual([
      { kind: 'CONNECTION', network: 'Energex', count: 2, medianDays: 7, longestDays: 10, open: 0 },
      { kind: 'METER', network: '', count: 2, medianDays: 4, longestDays: 4, open: 0 },
      { kind: 'CONNECTION', network: 'Ergon Energy', count: 0, medianDays: null, longestDays: null, open: 1 },
    ]);
  });
});
