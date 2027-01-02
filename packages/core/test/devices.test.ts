// The register of what is installed: written down when a job is done, its serial numbers, its
// warranties, what is replaced or taken out, who reads it, and the papers of the makers.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDevice,
  addEquipmentFile,
  createEquipment,
  createRequest,
  createWarehouse,
  getRequest,
  getStorage,
  listDevices,
  listEquipmentFiles,
  markJobDone,
  markJobNotDone,
  matchRequest,
  openEquipmentFile,
  parseDateOnly,
  putBackDevice,
  recordStockCount,
  registerOlderJobs,
  removeDevice,
  removeEquipmentFile,
  replaceDevice,
  saveDevice,
  saveSerials,
  searchDevices,
  setJobEquipment,
  setRequestDevice,
  systemCtx,
  takeOutDevice,
  undoReplacement,
  updateOpsJob,
} from '../src';
import { as, makeUser, pdf, resetDb, staged, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let sue: TestUser;
let panel: string;
let inverter: string;
let battery: string;
let rail: string;
let store: string;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const support = () => as(sue, w.clock);
// The clock starts on 10 November 2026.

const other = { firstName: 'Mia', lastName: 'Miller', phone: '0498 765 432', email: 'mia@example.com', address: '9 Example Rd', suburb: 'Newtown', postcode: '2042' };
const LIST: [() => string, number][] = [[() => panel, 10], [() => inverter, 1], [() => battery, 2], [() => rail, 4]];
const line = (orderId: string, equipmentId: string, quantity: number) => setJobEquipment(ops(), { orderId, equipmentId, quantity, stockByHand: true, fromStock: quantity, stockWarehouseId: store });

/** A job that was switched on the day before, with what it had put in. */
async function done(over: Partial<typeof other> = {}, commissionedOn = day('2026-11-09')): Promise<string> {
  const { orderId } = await orderAt(w, 'ACCEPTED', over);
  for (const [equipmentId, quantity] of LIST) await line(orderId, equipmentId(), quantity);
  await markJobDone(ops(), { orderId, commissionedOn });
  return orderId;
}
const at = (orderId: string) => listDevices(ops(), { orderId });
const one = async (orderId: string, name: string) => (await at(orderId)).find((d) => d.name === name && d.state === 'IN_USE')!;
const customerOf = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true } })).customerId;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  sue = await makeUser(['SUPPORT'], 'Sue Support');
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440', warrantyYears: 15, outputWarrantyYears: 25 })).id;
  inverter = (await createEquipment(ops(), { category: 'INVERTER', name: 'Corona 10', warrantyYears: 10 })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13' })).id;
  rail = (await createEquipment(ops(), { category: 'OTHER', name: 'Rail 4 m' })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  await recordStockCount(ops(), { warehouseId: store, counts: [panel, inverter, battery, rail].map((equipmentId) => ({ equipmentId, counted: 100 })) });
});

describe('what a job that is done has put in', () => {
  it('is written down by itself: inverters and batteries one by one, panels as a lot, and nothing else', async () => {
    const orderId = await done();
    const devices = await at(orderId);
    expect(devices.map((d) => [d.name, d.quantity, d.state])).toEqual([
      ['Corona 10', 1, 'IN_USE'],
      ['Stratus 13', 1, 'IN_USE'],
      ['Stratus 13', 1, 'IN_USE'],
      ['Helio 440', 10, 'IN_USE'],
    ]);
    // The warranties count from the day it was switched on. The company stands for its own work for five years unless it says otherwise.
    expect(devices.every((d) => d.installedOn.getTime() === day('2026-11-09').getTime())).toBe(true);
    expect(devices.find((d) => d.name === 'Helio 440')!.warranties).toEqual({
      product: { years: 15, until: day('2041-11-09'), inside: true },
      output: { years: 25, until: day('2051-11-09'), inside: true },
      work: { years: 5, until: day('2031-11-09'), inside: true },
    });
    expect(devices.find((d) => d.name === 'Stratus 13')!.warranties).toMatchObject({ product: null, output: null, work: { years: 5 } });
  });

  it('goes again when the job is not done after all, except for what somebody has entered on it', async () => {
    const orderId = await done();
    await markJobNotDone(ops(), { orderId });
    expect(await at(orderId)).toEqual([]);
    await markJobDone(ops(), { orderId, commissionedOn: day('2026-11-09') });
    const lot = await one(orderId, 'Helio 440');
    await saveSerials(ops(), { orderId, lists: { [lot.id]: 'H-1, H-2' } });
    await markJobNotDone(ops(), { orderId });
    expect((await at(orderId)).map((d) => [d.id, d.serials])).toEqual([[lot.id, ['H-1', 'H-2']]]);
    // Two more panels went up in the meantime, and it was switched on a day later.
    await line(orderId, panel, 12);
    await markJobDone(ops(), { orderId, commissionedOn: day('2026-11-10') });
    const again = await at(orderId);
    expect(again.map((d) => [d.name, d.quantity])).toEqual([['Corona 10', 1], ['Stratus 13', 1], ['Stratus 13', 1], ['Helio 440', 12]]);
    expect(again.at(-1)).toMatchObject({ id: lot.id, serials: ['H-1', 'H-2'], installedOn: day('2026-11-10'), warrantyFrom: day('2026-11-10') });
  });

  it('counts from the right day once that is corrected, and what was replaced with a new warranty keeps its own', async () => {
    const orderId = await done();
    w.clock.advanceDays(10);
    const old = await one(orderId, 'Corona 10');
    await replaceDevice(ops(), { deviceId: old.id, on: day('2026-11-18'), serials: 'C-2', warrantyAnew: true });
    await updateOpsJob(ops(), { orderId, commissionedOn: day('2026-11-06') });
    const devices = await at(orderId);
    expect(devices.find((d) => d.id === old.id)).toMatchObject({ installedOn: day('2026-11-06'), warrantyFrom: day('2026-11-06') });
    expect(devices.find((d) => d.replaces?.id === old.id)).toMatchObject({ installedOn: day('2026-11-18'), warrantyFrom: day('2026-11-18'), warranties: { work: { until: day('2031-11-06') } } });
  });

  it('is written down for jobs done before there was a register, once', async () => {
    const orderId = await done();
    await db.installedDevice.deleteMany();
    await db.opsJob.update({ where: { orderId }, data: { devicesListedAt: null } });
    const worker = systemCtx(db, 'Worker', w.clock.now);
    expect(await registerOlderJobs(worker)).toBe(1);
    expect(await at(orderId)).toHaveLength(4);
    expect(await registerOlderJobs(worker)).toBe(0);
  });
});

describe('serial numbers', () => {
  it('go to the pieces of a model one by one, and a piece keeps its own', async () => {
    const orderId = await done();
    const [inv, bat, , lot] = await at(orderId);
    expect(await saveSerials(ops(), { orderId, lists: { [inv!.id]: 'C-1', [bat!.id]: 'S-1\nS-2', [lot!.id]: 'H-1; H-2' } })).toEqual({ missing: 8 });
    const serials = async () => (await at(orderId)).map((d) => d.serials.join(' '));
    expect(await serials()).toEqual(['C-1', 'S-1', 'S-2', 'H-1 H-2']);
    await saveSerials(ops(), { orderId, lists: { [bat!.id]: 'S-2\nS-1' } });
    expect(await serials()).toEqual(['C-1', 'S-1', 'S-2', 'H-1 H-2']);
    // One of them was read wrongly: the other battery stays as it is.
    await saveSerials(ops(), { orderId, lists: { [bat!.id]: 'S-9\nS-2' } });
    expect(await serials()).toEqual(['C-1', 'S-9', 'S-2', 'H-1 H-2']);
    await expect(saveSerials(ops(), { orderId, lists: { [bat!.id]: 'S-1, S-2, S-3', [inv!.id]: 'C-1, C-2' } })).rejects.toMatchObject({
      fieldErrors: { [`serials-${bat!.id}`]: 'These are 3 serial numbers, and there are 2 of them.', [`serials-${inv!.id}`]: 'Enter one serial number.' },
    });
  });

  it('are saved with the day and the warranty of a single piece', async () => {
    const orderId = await done();
    const bat = await one(orderId, 'Stratus 13');
    await expect(saveDevice(ops(), { deviceId: bat.id, serials: '', installedOn: null, warrantyYears: 99 })).rejects.toMatchObject({ fieldErrors: { installedOn: 'Enter the day.', warrantyYears: expect.any(String) } });
    await saveDevice(ops(), { deviceId: bat.id, serials: 'S-1', installedOn: day('2026-11-09'), warrantyYears: 12, note: 'In the garage' });
    expect((await at(orderId)).find((d) => d.id === bat.id)).toMatchObject({ serials: ['S-1'], own: { product: 12, output: null }, warranties: { product: { years: 12 } }, note: 'In the garage' });
  });
});

describe('a piece that is replaced', () => {
  it('stays on record with its serial number, and the one in its place goes on with what was left of the warranty', async () => {
    const orderId = await done();
    w.clock.advanceDays(30);
    const old = await one(orderId, 'Corona 10');
    await saveSerials(support(), { orderId, lists: { [old.id]: 'C-1' } });
    await expect(replaceDevice(support(), { deviceId: old.id, on: day('2026-11-01'), serials: 'C-2' })).rejects.toMatchObject({ fieldErrors: { on: 'It was installed on 9 Nov 2026.' } });
    const { id } = await replaceDevice(support(), { deviceId: old.id, on: day('2026-12-08'), serials: 'C-2', note: 'No output since the storm.' });
    const both = (await at(orderId)).filter((d) => d.category === 'INVERTER');
    expect(both).toMatchObject([
      { id, state: 'IN_USE', serials: ['C-2'], installedOn: day('2026-12-08'), warrantyFrom: day('2026-11-09'), replaces: { id: old.id, serials: ['C-1'] }, orderId },
      { id: old.id, state: 'REPLACED', endedOn: day('2026-12-08'), serials: ['C-1'], replacedBy: [{ id, serials: ['C-2'], on: day('2026-12-08') }] },
    ]);
    await expect(removeDevice(ops(), { deviceId: old.id })).rejects.toMatchObject({ code: 'conflict' });
    // Replaced once more, by another model: taken back in the order it was done, the last first.
    const other = (await createEquipment(ops(), { category: 'INVERTER', name: 'Corona 12' })).id;
    const third = await replaceDevice(ops(), { deviceId: id, equipmentId: other, on: day('2026-12-09'), serials: '', warrantyAnew: true });
    expect((await at(orderId)).find((d) => d.id === third.id)).toMatchObject({ name: 'Corona 12', warrantyFrom: day('2026-12-09') });
    await expect(undoReplacement(ops(), { deviceId: id })).rejects.toMatchObject({ code: 'conflict' });
    await undoReplacement(ops(), { deviceId: third.id });
    await undoReplacement(ops(), { deviceId: id });
    expect((await at(orderId)).filter((d) => d.category === 'INVERTER')).toMatchObject([{ id: old.id, state: 'IN_USE', endedOn: null, serials: ['C-1'], replacedBy: [] }]);
  });

  it('can be a few panels of a lot', async () => {
    const orderId = await done();
    const lot = await one(orderId, 'Helio 440');
    await saveSerials(ops(), { orderId, lists: { [lot.id]: Array.from({ length: 10 }, (_, i) => `H-${i + 1}`).join('\n') } });
    await expect(replaceDevice(ops(), { deviceId: lot.id, quantity: 2, oldSerials: 'H-3, X-1', serials: 'H-11, H-12', on: day('2026-11-10') })).rejects.toMatchObject({ fieldErrors: { oldSerials: 'Not one of its serial numbers: X-1' } });
    const { id } = await replaceDevice(ops(), { deviceId: lot.id, quantity: 2, oldSerials: 'h-3, H-4', serials: 'H-11, H-12', on: day('2026-11-10') });
    const lots = async () => (await at(orderId)).filter((d) => d.category === 'PANEL').map((d) => [d.id, d.quantity, d.serials.length]);
    expect(await lots()).toEqual([[lot.id, 8, 8], [id, 2, 2]]);
    await undoReplacement(ops(), { deviceId: id });
    expect(await lots()).toEqual([[lot.id, 10, 10]]);
  });

  it('or taken out without anything in its place, which is taken back as well', async () => {
    const orderId = await done();
    const bat = await one(orderId, 'Stratus 13');
    await takeOutDevice(ops(), { deviceId: bat.id, on: day('2026-11-10'), note: 'Moved to another house.' });
    await expect(replaceDevice(ops(), { deviceId: bat.id, on: day('2026-11-10') })).rejects.toMatchObject({ code: 'conflict' });
    expect((await at(orderId)).find((d) => d.id === bat.id)).toMatchObject({ state: 'REMOVED', endedOn: day('2026-11-10') });
    await putBackDevice(ops(), { deviceId: bat.id });
    expect((await at(orderId)).find((d) => d.id === bat.id)).toMatchObject({ state: 'IN_USE', endedOn: null });
    await removeDevice(ops(), { deviceId: bat.id });
    expect(await at(orderId)).toHaveLength(3);
  });
});

describe('who reads it, and finds something in it', () => {
  it('shows what stands at an address, also what was there before the job', async () => {
    const orderId = await done();
    await addDevice(support(), { orderId, name: 'Older 5 kW inverter', category: 'INVERTER', serials: 'OLD-1', installedOn: day('2018-03-01'), warrantyYears: 5 });
    // The company does not answer for work it did not do.
    expect((await at(orderId)).find((d) => d.name === 'Older 5 kW inverter')).toMatchObject({ orderId: null, warranties: { product: { inside: false }, work: null } });
    await addDevice(ops(), { orderId, equipmentId: rail, quantity: 3, serials: '', installedOn: day('2026-11-10') });
    expect((await at(orderId)).find((d) => d.name === 'Rail 4 m')).toMatchObject({ orderId, quantity: 3 });
    expect(await listDevices(ops(), { customerId: await customerOf(orderId) })).toHaveLength(6);
    // The salesperson reads what stands with their own orders, and finance has no business here.
    expect(await listDevices(as(w.sam, w.clock), { orderId })).toHaveLength(6);
    expect(await listDevices(as(w.alex, w.clock), { orderId })).toEqual([]);
    expect(await listDevices(as(w.fin, w.clock), { orderId })).toEqual([]);
    const [first] = await at(orderId);
    for (const who of [w.sam, w.fin]) {
      await expect(searchDevices(as(who, w.clock), {})).rejects.toMatchObject({ code: 'forbidden' });
      await expect(removeDevice(as(who, w.clock), { deviceId: first!.id })).rejects.toMatchObject({ code: 'forbidden' });
    }
  });

  it('is searched by serial number, model, customer and warranty', async () => {
    const orderId = await done();
    await done(other);
    const inv = await one(orderId, 'Corona 10');
    await saveSerials(ops(), { orderId, lists: { [inv.id]: 'C-77' } });
    await replaceDevice(ops(), { deviceId: inv.id, on: day('2026-11-10'), serials: 'C-78' });
    const found = async (filters: Parameters<typeof searchDevices>[1]) => {
      const { rows, total } = await searchDevices(support(), filters);
      return [total, ...rows.map((r) => `${r.name} ${r.serials.join(' ')}`.trim())];
    };
    // What was replaced is found by its number, and left out of the list otherwise.
    expect(await found({ q: 'c-77' })).toEqual([2, 'Corona 10 C-78', 'Corona 10 C-77']);
    expect(await found({ category: 'INVERTER' })).toEqual([2, 'Corona 10 C-78', 'Corona 10']);
    expect((await found({ category: 'INVERTER', all: true }))[0]).toBe(3);
    expect(await found({ q: 'miller corona' })).toEqual([1, 'Corona 10']);
    expect((await searchDevices(support(), { q: 'miller corona' })).rows[0]).toMatchObject({ customer: { name: 'Mia Miller', phone: '0498 765 432' }, address: expect.stringContaining('9 Example Rd') });
    expect((await found({ warranty: 'UNKNOWN' }))[0]).toBe(4);
    expect((await found({ warranty: 'IN' }))[0]).toBe(4);
    expect((await found({ warranty: 'OUT' }))[0]).toBe(0);
    w.clock.current = new Date('2037-01-01T01:00:00Z');
    // Ten years on the inverters are over, fifteen on the panels are not.
    expect([(await found({ warranty: 'IN' }))[0], (await found({ warranty: 'OUT' }))[0]]).toEqual([2, 2]);
  });
});

describe('the device a request is about', () => {
  it('is one at the customer’s, and is left behind when the request turns out to be somebody else’s', async () => {
    const orderId = await done();
    const mia = await done(other);
    const { id } = await createRequest(support(), { customerId: await customerOf(orderId), orderId, channel: 'PHONE', subject: 'No output' });
    await expect(setRequestDevice(support(), { requestId: id, deviceId: (await one(mia, 'Corona 10')).id })).rejects.toMatchObject({ fieldErrors: { deviceId: expect.any(String) } });
    const mine = await one(orderId, 'Corona 10');
    await setRequestDevice(support(), { requestId: id, deviceId: mine.id });
    expect((await getRequest(support(), id)).deviceId).toBe(mine.id);
    await matchRequest(support(), { requestId: id, customerId: await customerOf(mia), keepAddress: false });
    expect((await getRequest(support(), id)).deviceId).toBeNull();
  });
});

describe('what the makers wrote', () => {
  it('is filed with the model, stands with every one of it that is installed, and goes with its file', async () => {
    const orderId = await done();
    const file = async (kind: string, content: string, name: string) => addEquipmentFile(ops(), { equipmentId: inverter, kind, file: await staged(pdf(content), name) });
    await expect(file('NOTE', 'x', 'x.pdf')).rejects.toMatchObject({ code: 'validation' });
    const manual = await file('MANUAL', 'manual', 'corona-manual.pdf');
    await file('WARRANTY', 'terms', 'corona-terms.pdf');
    await expect(file('MANUAL', 'manual', 'the-same.pdf')).rejects.toMatchObject({ code: 'conflict' });
    expect((await one(orderId, 'Corona 10')).files.map((f) => [f.kind, f.fileName])).toEqual([['MANUAL', 'corona-manual.pdf'], ['WARRANTY', 'corona-terms.pdf']]);
    expect((await listEquipmentFiles(db)).get(inverter)).toHaveLength(2);
    const opened = await openEquipmentFile(as(w.sam, w.clock), manual.id);
    expect(await getStorage().size(opened.storageKey)).toBeGreaterThan(0);
    await expect(openEquipmentFile(as(w.fin, w.clock), manual.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(removeEquipmentFile(as(w.sam, w.clock), { fileId: manual.id })).rejects.toMatchObject({ code: 'forbidden' });
    await removeEquipmentFile(ops(), { fileId: manual.id });
    expect((await one(orderId, 'Corona 10')).files.map((f) => f.kind)).toEqual(['WARRANTY']);
    await expect(openEquipmentFile(ops(), manual.id)).rejects.toMatchObject({ code: 'not_found' });
    expect(await getStorage().size(opened.storageKey)).toBeNull();
  });
});
