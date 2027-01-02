// All the models there are, in the catalogue: taking the official lists in, recognising what the
// company has, finding a model among thousands, and counting stock of them. The products are invented.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addJobLine,
  clearData,
  createEquipment,
  createWarehouse,
  equipmentBrands,
  findEquipment,
  getOperationsView,
  getStockOverview,
  getWarehouse,
  heldData,
  libraryState,
  listEquipment,
  listsAreDue,
  noteListsNotRead,
  parseDateOnly,
  readOfficialList,
  recordStockCount,
  resetConfigCache,
  searchEquipment,
  setEquipmentInUse,
  setJobEquipment,
  systemCtx,
  takeInComponents,
  takeInListFiles,
  takeInLists,
  takeInPrices,
  updateEquipment,
  type OfficialList,
} from '../src';
import { as, makeUser, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
const day = (s: string) => parseDateOnly(s)!;
const TODAY = day('2026-11-10');
const ops = () => as(w.ops, w.clock);
const system = () => systemCtx(db, 'Equipment lists', w.clock.now);

const PANEL_HEAD = 'Licensee/Certificate Holder,Model Number,CEC Approved Date,Expiry Date,Fire Tested';
const INVERTER_HEAD = 'Manufacturer,Series,Model Number,AC Power (kW),Approval Date,Expiry date';
const BATTERY_HEAD = 'Manufacturer/Certificate Holder Account,Brand Name,Series,Model Number,Nominal Battery Capacity (kWh),Usable Capacity (kWh),CEC Approved Date,CEC Expiry Date';
const panelRow = (watts: number, until = '3/03/2029') => `"Helio Modules Co., Ltd",HX48D-${watts}/LR (IEC 61215-2021),3/03/2026,${until},Yes`;
const csv = (...lines: string[]) => lines.join('\r\n');
const PANELS = csv(PANEL_HEAD, ...[430, 435, 440, 445, 450].map((watts) => panelRow(watts)));
const INVERTERS = csv(INVERTER_HEAD, 'Corona Power Pty Ltd,Corona Home,CH10-T2 (AS4777-2 2020),10,1/02/2025,1/02/2028', 'Corona Power Pty Ltd,Corona Home,CH5-T2 (AS4777-2 2020),5,1/02/2025,1/02/2028', 'Stratus Storage GmbH,One,ST-ONE-13,5,1/02/2025,1/02/2028');
const BATTERIES = csv(BATTERY_HEAD, 'Stratus Storage GmbH,STRATUS,One,ST-ONE-13,14.2,13.5,1/02/2026,1/06/2028', 'Stratus Storage GmbH,STRATUS,Stack,ST-STACK-10,10.24,10,1/02/2026,1/06/2028');
const list = (text: string): OfficialList => readOfficialList(text, TODAY)!;
const all = () => [list(PANELS), list(INVERTERS), list(BATTERIES)];
const entry = (name: string) => db.equipment.findFirstOrThrow({ where: { name } });
const names = async (query: Parameters<typeof searchEquipment>[1]) => (await searchEquipment(ops(), query)).rows.map((r) => r.name);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('taking the official lists in', () => {
  it('puts every model into the catalogue, with nothing in stock, and the second time changes nothing', async () => {
    await expect(takeInLists(as(w.sam, w.clock), all())).rejects.toMatchObject({ code: 'forbidden' });
    // The battery with an inverter in it stands on both lists and is one entry.
    expect(await takeInLists(system(), all())).toEqual({ models: 9, added: 9, recognised: 0, ended: 0 });
    expect(await entry('Stratus ST-ONE-13')).toMatchObject({ category: 'BATTERY', watts: 5_000, usableWh: 13_500, nominalWh: 14_200, inUse: false, approvedUntil: day('2028-02-01') });
    expect(await db.stockMovement.count()).toBe(0);
    // They are for finding. What is offered without looking for it is what the company works with.
    expect(await listEquipment(db)).toEqual([]);
    const written = () => db.auditLog.count({ where: { action: 'equipment.library' } });
    expect(await written()).toBe(1);
    w.clock.advanceDays(1);
    expect(await takeInLists(system(), all())).toEqual({ models: 9, added: 0, recognised: 0, ended: 0 });
    expect([await written(), (await libraryState(db)).readAt]).toEqual([1, w.clock.now()]);
  });

  it('recognises what the company has and leaves what it wrote as it is', async () => {
    const own = (await createEquipment(ops(), { category: 'PANEL', name: 'Our 440 panel HX48D-440/LR', watts: 441, priceCents: 12_000 })).id;
    const typed = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus tower', brand: 'Stratus', model: 'ST-STACK-10' })).id;
    const none = (await createEquipment(ops(), { category: 'OTHER', name: 'Battery bollard' })).id;
    expect(await takeInLists(system(), all())).toMatchObject({ added: 7, recognised: 2 });
    expect(await db.equipment.findUniqueOrThrow({ where: { id: own } })).toMatchObject({ name: 'Our 440 panel HX48D-440/LR', watts: 441, priceCents: 12_000, brand: 'Helio Modules', model: 'HX48D-440/LR', inUse: true, listKey: expect.any(String) });
    expect(await db.equipment.findUniqueOrThrow({ where: { id: typed } })).toMatchObject({ name: 'Stratus tower', usableWh: 10_000, nominalWh: 10_240 });
    expect(await db.equipment.findUniqueOrThrow({ where: { id: none } })).toMatchObject({ listKey: null });
    expect(await db.equipment.count()).toBe(10);
  });

  it('takes one of the lists alone, and ends what is no longer on it', async () => {
    await takeInLists(system(), all());
    expect(await takeInLists(system(), [list(INVERTERS)])).toMatchObject({ added: 0, ended: 0 });
    // Four of five panels are left, and a new one has come.
    const next = csv(PANEL_HEAD, ...[435, 440, 445, 450, 455].map((watts) => panelRow(watts)));
    expect(await takeInLists(system(), [list(next)])).toEqual({ models: 5, added: 1, recognised: 0, ended: 1 });
    expect(await names({ q: 'HX48D' })).toEqual(['435', '440', '445', '450', '455'].map((n) => `Helio Modules HX48D-${n}/LR`));
    // It comes back: it is the same entry again.
    const { id } = await entry('Helio Modules HX48D-430/LR');
    expect(await takeInLists(system(), [list(PANELS)])).toMatchObject({ added: 0, ended: 1 });
    expect(await entry('Helio Modules HX48D-430/LR')).toMatchObject({ id, approvedUntil: day('2029-03-03') });
  });

  it('keeps a model the company has when its approval ends', async () => {
    await takeInLists(system(), all());
    const { id } = await entry('Helio Modules HX48D-430/LR');
    await setEquipmentInUse(ops(), { equipmentId: id, inUse: true });
    await takeInLists(system(), [list(csv(PANEL_HEAD, ...[435, 440, 445, 450].map((watts) => panelRow(watts))))]);
    expect((await searchEquipment(ops(), { q: '430' })).rows).toMatchObject([{ id, approvedUntil: day('2026-11-09') }]);
  });

  it('refuses a list that was cut short, and nothing is changed by it', async () => {
    await takeInLists(system(), all());
    await expect(takeInLists(system(), [list(csv(PANEL_HEAD, panelRow(430), panelRow(435)))])).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('It seems to be cut short') });
    expect((await searchEquipment(ops(), { q: 'HX48D' })).total).toBe(5);
  });

  it('is read once a day, and sooner after a try that failed', async () => {
    const due = async () => listsAreDue(await libraryState(db), w.clock.now());
    expect(await due()).toBe(true);
    await takeInLists(system(), all());
    expect(await due()).toBe(false);
    w.clock.advanceDays(1);
    expect(await due()).toBe(true);
    await noteListsNotRead(system(), 'cer.gov.au answered 503');
    expect([await due(), await libraryState(db)]).toEqual([false, { readAt: new Date(w.clock.now().getTime() - 86_400_000), failedAt: w.clock.now(), problem: 'cer.gov.au answered 503' }]);
    w.clock.advanceMinutes(181);
    expect(await due()).toBe(true);
  });

  it('takes files somebody fetched by hand', async () => {
    const files = [{ name: 'panels.csv', text: PANELS }, { name: 'batteries.csv', text: BATTERIES }];
    await expect(takeInListFiles(as(w.fin, w.clock), files)).rejects.toMatchObject({ code: 'forbidden' });
    for (const wrong of [[], [{ name: 'notes.csv', text: 'a,b\n1,2' }], [files[0]!, { name: 'again.csv', text: PANELS }]]) await expect(takeInListFiles(ops(), wrong)).rejects.toMatchObject({ fieldErrors: { files: expect.any(String) } });
    expect(await takeInListFiles(ops(), files)).toMatchObject({ models: 7, added: 7 });
    // The inverter's list comes later: the one in the battery does not become an entry of its own.
    expect(await takeInListFiles(ops(), [{ name: 'inverters.csv', text: INVERTERS }])).toMatchObject({ models: 2, added: 2 });
    expect(await db.equipment.count()).toBe(9);
  });
});

describe('finding a model', () => {
  beforeEach(async () => {
    await takeInLists(system(), all());
  });

  it('goes by the maker, the number in any spelling, and the kind, with what the company works with first', async () => {
    expect(await names({ q: 'ch10t2' })).toEqual(['Corona Power CH10-T2']);
    expect(await names({ q: 'stratus 10' })).toEqual(['Stratus ST-STACK-10']);
    expect(await names({ q: 'helio', category: 'INVERTER' })).toEqual([]);
    const { id } = await entry('Helio Modules HX48D-450/LR');
    await setEquipmentInUse(ops(), { equipmentId: id, inUse: true });
    expect((await names({ q: 'helio' }))[0]).toBe('Helio Modules HX48D-450/LR');
    expect(await names({ q: 'helio', inUse: true })).toEqual(['Helio Modules HX48D-450/LR']);
    const page = await findEquipment(ops(), { category: 'PANEL', page: 2, pageSize: 2 });
    expect(page).toMatchObject({ total: 5, page: 2, pageSize: 2, pageCount: 3 });
    expect(page.ids).toHaveLength(2);
    expect((await equipmentBrands(ops(), {})).map((b) => [b.brand, b.count])).toEqual(expect.arrayContaining([['Helio Modules', 5], ['Corona Power', 2], ['Stratus', 2]]));
  });

  it('is what the company adds by hand as well: the entry becomes the one of the list', async () => {
    const before = await db.equipment.count();
    const { id } = await createEquipment(ops(), { category: 'INVERTER', name: 'Corona CH10-T2', brand: '', model: '' });
    expect(await db.equipment.count()).toBe(before);
    expect(await db.equipment.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'Corona CH10-T2', watts: 10_000, inUse: true, listKey: expect.any(String) });
  });

  it('marks what the company uses, and no longer, which stays found', async () => {
    const { id, name } = await entry('Corona Power CH5-T2');
    for (const who of [w.sam, w.manager, w.fin]) await expect(setEquipmentInUse(as(who, w.clock), { equipmentId: id, inUse: true })).rejects.toMatchObject({ code: 'forbidden' });
    await setEquipmentInUse(ops(), { equipmentId: id, inUse: true });
    expect((await listEquipment(db)).map((e) => e.name)).toEqual([name]);
    await setEquipmentInUse(ops(), { equipmentId: id, inUse: false });
    expect(await listEquipment(db)).toEqual([]);
    expect(await names({ q: 'CH5' })).toEqual([name]);
    // What a job has stays among them, whatever the star says.
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await setJobEquipment(ops(), { orderId, equipmentId: id, quantity: 1, stockByHand: false, fromStock: 0, stockWarehouseId: null });
    expect((await listEquipment(db)).map((e) => e.name)).toEqual([name]);
    // Somebody who entered a price for it works with it.
    const other = await entry('Corona Power CH10-T2');
    await updateEquipment(ops(), { equipmentId: other.id, category: 'INVERTER', name: other.name, isActive: true, priceCents: 150_000 } as never);
    expect((await listEquipment(db)).map((e) => e.name)).toContain('Corona Power CH10-T2');
  });

  it('is done for the lines of a quote: the longer number wins', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await addJobLine(ops(), { orderId, kind: 'GOODS', text: '14 x Helio HX48D-440/LR black frame', quantity: 14 });
    const line = async () => (await getOperationsView(ops(), orderId))!.supply.lines[0]!;
    await takeInLists(system(), all());
    expect(await line()).toMatchObject({ name: 'Helio Modules HX48D-440/LR' });
  });
});

describe('the components of Pylon', () => {
  it('are the models of the list, and bring the price the company pays there', async () => {
    await takeInLists(system(), all());
    const before = await db.equipment.count();
    const panel = { sku: 'P-440', kind: 'PANEL' as const, name: 'Helio Modules HX48D-440/LR (IEC 61215-2021) (440W)', brand: 'Helio Modules', model: 'HX48D-440/LR' };
    expect(await takeInComponents(system(), [panel])).toEqual({ added: [], recognised: ['Helio Modules HX48D-440/LR'] });
    expect(await db.equipment.count()).toBe(before);
    const priced = [{ ...panel, costCents: 11_000 }, { sku: 'X-1', kind: 'OTHER' as const, name: 'Cirrus rail kit', brand: 'Cirrus', model: 'RK-1', costCents: null }];
    expect(await takeInPrices(system(), priced)).toEqual({ added: ['Cirrus rail kit'], recognised: [], prices: 1 });
    expect(await entry('Helio Modules HX48D-440/LR')).toMatchObject({ pylonSku: 'P-440', priceCents: 11_000, inUse: true });
    // A price somebody entered here is not written over.
    expect(await takeInPrices(system(), [{ ...panel, costCents: 9_000 }])).toMatchObject({ prices: 0 });
    expect(await entry('Helio Modules HX48D-440/LR')).toMatchObject({ priceCents: 11_000 });
  });
});

describe('the stock of thousands of models', () => {
  it('shows every model at every warehouse, what is there first, and counts any of them', async () => {
    await takeInLists(system(), all());
    const store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
    const panel = await entry('Helio Modules HX48D-440/LR');
    const fresh = await getWarehouse(ops(), store);
    expect(fresh.stock).toMatchObject({ total: 9 });
    expect(fresh.stock.items.every((i) => i.onShelf === 0 && i.free === 0)).toBe(true);
    expect(fresh.totals).toEqual({ models: 0, onShelf: 0, held: 0, free: 0 });
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel.id, counted: 30 }] });
    const view = await getWarehouse(ops(), store);
    expect(view.stock.items[0]).toMatchObject({ equipment: panel.name, onShelf: 30, free: 30 });
    expect(view.totals).toEqual({ models: 1, onShelf: 30, held: 0, free: 30 });
    expect((await getWarehouse(ops(), store, { inStock: true })).stock.items.map((i) => i.equipment)).toEqual([panel.name]);
    expect((await getWarehouse(ops(), store, { q: 'stack' })).stock.items.map((i) => i.equipment)).toEqual(['Stratus ST-STACK-10']);
    const overview = await getStockOverview(ops(), { category: 'PANEL' });
    expect(overview.warehouses).toMatchObject([{ name: 'Main warehouse', models: 1, onShelf: 30, free: 30 }]);
    // The overview is of the models the company works with: the other approved ones are counted, and found by their name.
    expect(overview.stock).toMatchObject({ total: 1, items: [{ equipment: panel.name, inUse: true, at: [{ warehouseId: store, warehouse: 'Main warehouse', onShelf: 30, held: 0, free: 30 }], steps: [] }] });
    expect(overview.notInUse).toBe(8);
    const found = await getStockOverview(ops(), { category: 'PANEL', q: 'helio' });
    expect(found.stock.items.map((i) => [i.equipment, i.inUse])[0]).toEqual([panel.name, true]);
    expect(found.stock.total).toBeGreaterThan(1);
    expect(found.stock.items.slice(1).every((i) => !i.inUse && i.onShelf === 0 && i.at.length === 0)).toBe(true);
    // What was counted is one of the models the company works with.
    expect((await listEquipment(db)).map((e) => e.name)).toEqual([panel.name]);
  });

  it('is emptied with the lists of operations when those are cleared, and is then due to be read again', async () => {
    await takeInLists(system(), all());
    const admin = as(await makeUser(['ADMIN']), w.clock);
    const before = process.env.ALLOW_CLEARING_DATA;
    process.env.ALLOW_CLEARING_DATA = 'yes';
    resetConfigCache();
    try {
      // The models nobody uses are not counted as something the company has entered.
      expect((await heldData(db)).lists.equipment).toBe(0);
      await clearData(admin, { word: 'clear', lists: false });
      expect([await db.equipment.count(), listsAreDue(await libraryState(db), w.clock.now())]).toEqual([9, false]);
      await clearData(admin, { word: 'clear', lists: true });
      expect([await db.equipment.count(), listsAreDue(await libraryState(db), w.clock.now())]).toEqual([0, true]);
    } finally {
      if (before === undefined) delete process.env.ALLOW_CLEARING_DATA;
      else process.env.ALLOW_CLEARING_DATA = before;
      resetConfigCache();
    }
  });
});
