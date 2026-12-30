// The pricing calculator on the orders: who works with it, the standard figures, what the
// calculation of an order begins with, saving one, the costs on record, the equipment of the job
// and the list of orders. Every figure in here is made up.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  NO_EQUIPMENT,
  addJobCost,
  createEquipment,
  figureSources,
  getOrderPricing,
  getOrderTimeline,
  getPricingStandard,
  listOrderPricing,
  listPricedEquipment,
  markLost,
  newId,
  pricingStandardFrom,
  saveOrderPricing,
  setHasRebate,
  setJobEquipment,
  updateEquipment,
  updatePricingStandard,
  parseDateOnly,
  type EquipmentInput,
  type PricingStandard,
} from '../src';
import { as, resetDb, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd', firstName: 'Noor', lastName: 'Haddad' };
const STANDARD: PricingStandard = pricingStandardFrom({
  pvWatts: 6000, batteryKwh: 20, pvRetail: 0.9, batteryRetail: 9000, pvStcPrice: 35, batteryStcPrice: 36, zone: 2,
  pvCost: 0.3, batteryCost: 6000, inverterCost: 1000, installationCost: 1800, logisticsCost: 200, otherCost: 400,
  commissionNew: 700, commissionBatteryAdded: 300, leadCost: 100, warrantyCost: 150, overheadCost: 250, targetProfit: 2000, minMargin: 15,
});
const on = (u: TestUser) => as(u, w.clock);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('who works with it', () => {
  it('is for the managers and finance, not for sales or operations', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    for (const u of [w.sam, w.ops]) {
      await expect(getPricingStandard(on(u))).rejects.toThrow('not allowed');
      await expect(updatePricingStandard(on(u), STANDARD)).rejects.toThrow('not allowed');
      await expect(getOrderPricing(on(u), orderId)).rejects.toThrow('not allowed');
      await expect(saveOrderPricing(on(u), orderId, {})).rejects.toThrow('not allowed');
      await expect(listOrderPricing(on(u))).rejects.toThrow('not allowed');
    }
    await updatePricingStandard(on(w.fin), STANDARD);
    for (const u of [w.manager, w.fin]) expect((await getOrderPricing(on(u), orderId)).standard).toEqual(STANDARD);
  });

  it('shows finance the orders they see, those with a deposit', async () => {
    const early = await orderAt(w, 'QUOTED');
    const paid = await orderAt(w, 'DEPOSIT_PAID', second);
    await expect(getOrderPricing(on(w.fin), early.orderId)).rejects.toThrow('Order not found.');
    await expect(saveOrderPricing(on(w.fin), early.orderId, (await getOrderPricing(on(w.fin), paid.orderId)).inputs)).rejects.toThrow();
    expect((await listOrderPricing(on(w.fin))).rows.map((r) => r.orderId)).toEqual([paid.orderId]);
    expect((await listOrderPricing(on(w.manager))).rows.map((r) => r.orderId).sort()).toEqual([early.orderId, paid.orderId].sort());
  });
});

describe('the standard figures', () => {
  it('are empty but for the tax until somebody enters them', async () => {
    expect(await getPricingStandard(on(w.fin))).toEqual(pricingStandardFrom(null));
    expect(await updatePricingStandard(on(w.fin), STANDARD)).toEqual(STANDARD);
    expect(await getPricingStandard(on(w.manager))).toEqual(STANDARD);
    const [entry] = await db.auditLog.findMany({ where: { action: 'pricing.standard' } });
    expect(entry).toMatchObject({ actorId: w.fin.id, summary: 'Updated the standard figures for pricing' });
    // A figure can be taken out again.
    expect(await updatePricingStandard(on(w.fin), { ...STANDARD, leadCost: null })).toEqual({ ...STANDARD, leadCost: null });
  });

  it('are refused field by field', async () => {
    const wrong = updatePricingStandard(on(w.fin), { ...STANDARD, minMargin: 100, leadCost: -1, pvWatts: 200_000, gst: Number.NaN });
    await expect(wrong).rejects.toMatchObject({ fieldErrors: { minMargin: 'Enter a figure from 0 to 99.99.', leadCost: 'Enter a figure from 0 to 1,000,000.', pvWatts: 'Enter a figure from 0 to 100,000.', gst: 'Enter a figure from 0 to 100.' } });
    expect(await getPricingStandard(on(w.fin))).toEqual(pricingStandardFrom(null));
  });
});

describe('the calculation of an order', () => {
  beforeEach(async () => {
    await updatePricingStandard(on(w.fin), STANDARD);
  });

  it('begins with what the customer asked for, then with the proposal', async () => {
    const asked = await orderAt(w, 'OPENED', { components: ['Battery'], systemKw: null, batteryKwh: 13.5, postcode: '3000', state: 'VIC' });
    expect(await getOrderPricing(on(w.manager), asked.orderId)).toMatchObject({
      saved: null,
      quote: null,
      recorded: null,
      installedOn: null,
      inputs: { kind: 'BATTERY_ADDED', priceMode: 'AUTO', pvWatts: 0, batteryKwh: 13.5, totalPrice: null, zone: 4, period: '2026-12', commission: 300, pvCost: 0.3 },
    });
    // Proposed: 6.6 kW without a battery for $9,000.
    const quoted = await orderAt(w, 'QUOTED', second);
    expect(await getOrderPricing(on(w.manager), quoted.orderId)).toMatchObject({
      quote: { version: 1, accepted: false },
      inputs: { kind: 'NEW', priceMode: 'TOTAL', pvWatts: 6600, batteryKwh: 0, totalPrice: 9000, zone: 3, commission: 700, pvEligible: true },
    });
  });

  it('goes by the day of the installation, and by whether there is a rebate', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    expect((await getOrderPricing(on(w.fin), orderId)).quote).toEqual({ version: 1, accepted: true });
    await db.opsJob.update({ where: { orderId }, data: { installDate: parseDateOnly('2027-04-06') } });
    expect(await getOrderPricing(on(w.fin), orderId)).toMatchObject({ installedOn: '2027-04-06', fresh: { period: '2027-04' } });
    await setHasRebate(on(w.ops), { orderId, hasRebate: false });
    expect((await getOrderPricing(on(w.fin), orderId)).fresh).toMatchObject({ pvEligible: false, batteryEligible: false });
  });

  it('is kept with every figure it was made from, whatever changes afterwards', async () => {
    const { orderId } = await orderAt(w, 'DEPOSIT_PAID');
    const { inputs } = await getOrderPricing(on(w.manager), orderId);
    const mine = { ...inputs, installationCost: 2100, commission: 650 };
    await saveOrderPricing(on(w.manager), orderId, mine);
    await updatePricingStandard(on(w.fin), { ...STANDARD, installationCost: 2500, commissionNew: 900 });
    const later = await getOrderPricing(on(w.fin), orderId);
    expect(later.inputs).toEqual(mine);
    expect(later.fresh).toMatchObject({ installationCost: 2500, commission: 900 });
    expect(later.saved).toEqual({ at: w.clock.now(), by: 'Morgan Manager' });

    await saveOrderPricing(on(w.fin), orderId, later.fresh);
    expect(await getOrderPricing(on(w.manager), orderId)).toMatchObject({ inputs: later.fresh, saved: { by: 'Fay Finance' } });
    const log = await db.auditLog.findMany({ where: { action: 'pricing.save' }, orderBy: { id: 'asc' } });
    expect(log.map((e) => e.summary)).toEqual([expect.stringMatching(/^BLV-\d{4}-\d+: saved the pricing, the customer pays \$9,000\.00$/), expect.stringMatching(/pays \$9,000\.00$/)]);
    // Sales and operations read the order's timeline, so nothing of it is said there.
    expect(JSON.stringify(await getOrderTimeline(on(w.manager), orderId))).not.toMatch(/pricing/i);
  });

  it('is not kept while it has no answer', async () => {
    const { orderId } = await orderAt(w, 'DEPOSIT_PAID');
    const { inputs } = await getOrderPricing(on(w.manager), orderId);
    await expect(saveOrderPricing(on(w.manager), orderId, { ...inputs, batteryCost: null })).rejects.toThrow('Fill in every figure');
    await expect(saveOrderPricing(on(w.manager), orderId, { ...inputs, batteryKwh: 10, batteryNominalKwh: 9 })).rejects.toThrow('cannot be smaller');
    await expect(saveOrderPricing(on(w.manager), orderId, 'nonsense')).rejects.toThrow('Fill in every figure');
    expect(await db.orderPricing.count()).toBe(0);
  });

  it('has the costs on record at hand once operations has the job', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const panel = await createEquipment(on(w.ops), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000 });
    await setJobEquipment(on(w.ops), { orderId, equipmentId: panel.id, quantity: 15, fromStock: 0, stockWarehouseId: null });
    await addJobCost(on(w.fin), { orderId, kind: 'INSTALLATION', amountCents: 155_000, note: '' });
    expect((await getOrderPricing(on(w.fin), orderId)).recorded).toEqual({ panels: 1500, battery: null, inverter: null, installation: 1550, logistics: null, other: null });
  });
});

describe('the equipment of the job', () => {
  beforeEach(async () => {
    await updatePricingStandard(on(w.fin), STANDARD);
  });
  const entry = async (category: string, name: string, more: Partial<EquipmentInput> = {}) => (await createEquipment(on(w.ops), { category, name, ...more })).id;
  const need = (orderId: string, equipmentId: string, quantity: number, otherSupply = 0) => setJobEquipment(on(w.ops), { orderId, equipmentId, quantity, fromStock: 0, stockWarehouseId: null, otherSupply });
  /** What the assistant read from the quote of the order's latest submission. */
  const read = async (orderId: string, items: { text: string; quantity: number; kind: string; catalogueId: string | null }[]) => {
    const submission = await db.handoffPackage.findFirstOrThrow({ where: { orderId }, orderBy: { version: 'desc' } });
    await db.quoteReading.create({ data: { id: newId('qrd'), orderId, packageId: submission.id, status: 'READ', documentIds: [], items, notes: '', model: 'test' } });
  };

  it('comes from the job’s list, with its sizes and purchase prices from the catalogue, and the costs on record on top', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const panel = await entry('PANEL', 'Helio panel', { priceCents: 11_000, watts: 440 });
    const battery = await entry('BATTERY', 'Stratus battery', { usableWh: 12_800, nominalWh: 13_500 });
    const inverter = await entry('INVERTER', 'Corona inverter', { priceCents: 95_000 });
    // Sixteen panels, of which the customer has four already; a battery nobody has a price for yet; an inverter.
    await need(orderId, panel, 16, 4);
    await need(orderId, battery, 1);
    await need(orderId, inverter, 1);
    await addJobCost(on(w.fin), { orderId, kind: 'INSTALLATION', amountCents: 155_000, note: '' });

    const view = await getOrderPricing(on(w.manager), orderId);
    const choice = { PANEL: { id: panel, count: 16 }, BATTERY: { id: battery, count: 1 }, INVERTER: { id: inverter, count: 1 } };
    expect(view.equipment).toEqual({ choice, from: 'LIST', several: [] });
    expect(view.recorded).toEqual({ panels: 1320, battery: null, inverter: 950, installation: 1550, logistics: null, other: null });
    // The proposal says 6.6 kW and no battery: the list knows better. Twelve panels were paid for, over 7,040 W.
    expect(view.fresh).toMatchObject({ kind: 'NEW', priceMode: 'TOTAL', totalPrice: 9000, equipment: choice, pvWatts: 7040, batteryKwh: 12.8, batteryNominalKwh: 13.5, pvCost: 0.1875, batteryCost: 6000, inverterCost: 950, installationCost: 1550, logisticsCost: 200, otherCost: 400 });
    // Nobody has saved a calculation, so it opens with all of that.
    expect(view.saved).toBeNull();
    expect(view.inputs).toEqual(view.fresh);
    expect(figureSources(view.inputs, view)).toEqual({
      pvWatts: { from: 'CATALOGUE', name: 'Helio panel', sizeFromName: false },
      batteryKwh: { from: 'CATALOGUE', name: 'Stratus battery', sizeFromName: false },
      batteryNominalKwh: { from: 'CATALOGUE', name: 'Stratus battery', sizeFromName: false },
      pvCost: { from: 'RECORD' },
      batteryCost: { from: 'STANDARD' },
      inverterCost: { from: 'RECORD' },
      installationCost: { from: 'RECORD' },
      logisticsCost: { from: 'STANDARD' },
      otherCost: { from: 'STANDARD' },
    });
  });

  it('is kept with a saved calculation, which later costs and another list do not change', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const panel = await entry('PANEL', 'Helio panel', { priceCents: 11_000, watts: 440 });
    const inverter = await entry('INVERTER', 'Corona inverter', { priceCents: 95_000 });
    await need(orderId, panel, 15);
    const { inputs } = await getOrderPricing(on(w.manager), orderId);
    expect(inputs).toMatchObject({ pvWatts: 6600, pvCost: 0.25, inverterCost: 1000, installationCost: 1800 });
    await saveOrderPricing(on(w.manager), orderId, inputs);

    await need(orderId, inverter, 1);
    await need(orderId, panel, 16);
    await addJobCost(on(w.fin), { orderId, kind: 'INSTALLATION', amountCents: 155_000, note: '' });
    const later = await getOrderPricing(on(w.fin), orderId);
    expect(later.inputs).toEqual(inputs);
    expect(later.inputs.equipment).toEqual({ PANEL: { id: panel, count: 15 }, BATTERY: null, INVERTER: null });
    // Begun anew it has all of it, and the costs are there to be used.
    expect(later.fresh).toMatchObject({ equipment: { PANEL: { id: panel, count: 16 }, BATTERY: null, INVERTER: { id: inverter, count: 1 } }, pvWatts: 7040, inverterCost: 950, installationCost: 1550 });
    expect(later.recorded).toMatchObject({ panels: 1760, inverter: 950, installation: 1550 });

    // A calculation that was saved before equipment could be chosen still opens, with none chosen.
    const before = JSON.parse(JSON.stringify(inputs));
    delete before.equipment;
    await db.orderPricing.update({ where: { orderId }, data: { inputs: before } });
    expect((await getOrderPricing(on(w.fin), orderId)).inputs).toEqual({ ...inputs, equipment: NO_EQUIPMENT });
  });

  it('is the model there is the most of where the list has several of a kind', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const few = await entry('PANEL', 'Aurora panel', { watts: 415 });
    const many = await entry('PANEL', 'Helio panel', { priceCents: 11_000, watts: 440 });
    const bollard = await entry('OTHER', 'Battery bollard', { priceCents: 9_000 });
    await need(orderId, few, 6);
    await need(orderId, many, 10);
    await need(orderId, bollard, 1);
    const view = await getOrderPricing(on(w.manager), orderId);
    expect(view.equipment).toEqual({ choice: { PANEL: { id: many, count: 10 }, BATTERY: null, INVERTER: null }, from: 'LIST', several: ['PANEL'] });
    // One of the two has no price, so no cost of the panels is on record, and the catalogue's price of the other stays.
    expect(view.recorded).toMatchObject({ panels: null, other: 90 });
    expect(view.fresh).toMatchObject({ pvWatts: 4400, pvCost: 0.25, batteryKwh: 0, otherCost: 90 });
  });

  it('is read from the name where the catalogue has no size, and left alone where it has nothing', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const named = await entry('PANEL', 'Helio 440 W panel', { priceCents: 11_000 });
    await need(orderId, named, 16);
    const view = await getOrderPricing(on(w.manager), orderId);
    expect(view.fresh).toMatchObject({ pvWatts: 7040, pvCost: 0.25 });
    expect(figureSources(view.fresh, view).pvWatts).toEqual({ from: 'CATALOGUE', name: 'Helio 440 W panel', sizeFromName: true });

    // No size in the catalogue or in the name, and no price: the size of the proposal and the standard price stay.
    await updateEquipment(on(w.ops), { equipmentId: named, category: 'PANEL', name: 'Helio panel', priceCents: null, isActive: true });
    const bare = await getOrderPricing(on(w.manager), orderId);
    expect(bare.fresh).toMatchObject({ equipment: { PANEL: { id: named, count: 16 } }, pvWatts: 6600, pvCost: 0.3 });
    expect(bare.recorded).toMatchObject({ panels: null });
  });

  it('comes from the reading of the accepted quote before operations have a list, and from nowhere before that', async () => {
    const panel = await entry('PANEL', 'Helio panel', { priceCents: 11_000, watts: 440 });
    const inverter = await entry('INVERTER', 'Corona inverter', { priceCents: 95_000 });
    const early = await orderAt(w, 'READY');
    expect(await getOrderPricing(on(w.manager), early.orderId)).toMatchObject({ equipment: { choice: NO_EQUIPMENT, from: null, several: [] }, recorded: null, fresh: { pvWatts: 6600, pvCost: 0.3 } });

    const { orderId } = await orderAt(w, 'PUSHED', second);
    expect((await getOrderPricing(on(w.manager), orderId)).equipment).toEqual({ choice: NO_EQUIPMENT, from: null, several: [] });
    await read(orderId, [
      { text: 'Helio panel', quantity: 14, kind: 'GOODS', catalogueId: panel },
      { text: 'Corona inverter', quantity: 1, kind: 'GOODS', catalogueId: inverter },
      { text: 'Smart meter', quantity: 1, kind: 'GOODS', catalogueId: null },
      { text: 'Backup circuit', quantity: 1, kind: 'WORK', catalogueId: null },
    ]);
    const view = await getOrderPricing(on(w.manager), orderId);
    expect(view.equipment).toEqual({ choice: { PANEL: { id: panel, count: 14 }, BATTERY: null, INVERTER: { id: inverter, count: 1 } }, from: 'QUOTE', several: [] });
    expect(view).toMatchObject({ recorded: null, saved: null, fresh: { pvWatts: 6160, pvCost: 0.25, inverterCost: 950, installationCost: 1800 } });
    expect(view.inputs).toEqual(view.fresh);
  });

  it('is chosen from the panels, batteries and inverters that can be chosen today, by the managers and finance', async () => {
    const panel = await entry('PANEL', 'Helio panel', { priceCents: 11_000, watts: 440 });
    const old = await entry('PANEL', 'Aurora panel', { watts: 415 });
    const battery = await entry('BATTERY', 'Stratus battery', { priceCents: 520_000, usableWh: 12_800 });
    await entry('OTHER', 'Battery bollard');
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await need(orderId, old, 15);
    await updateEquipment(on(w.ops), { equipmentId: old, category: 'PANEL', name: 'Aurora panel', isActive: false });
    for (const u of [w.sam, w.ops]) await expect(listPricedEquipment(on(u))).rejects.toThrow('not allowed');
    expect(await listPricedEquipment(on(w.fin))).toEqual([
      { id: panel, category: 'PANEL', name: 'Helio panel', priceCents: 11_000, watts: 440, usableWh: null, nominalWh: null },
      { id: battery, category: 'BATTERY', name: 'Stratus battery', priceCents: 520_000, watts: null, usableWh: 12_800, nominalWh: null },
    ]);
    // The job has a model that is switched off: its calculation still has it to show.
    const view = await getOrderPricing(on(w.manager), orderId);
    expect(view.catalogue.map((e) => e.name)).toEqual(['Aurora panel', 'Helio panel', 'Stratus battery']);
    expect(view.fresh).toMatchObject({ equipment: { PANEL: { id: old, count: 15 } }, pvWatts: 6225 });
  });
});

describe('the list of orders', () => {
  beforeEach(async () => {
    await updatePricingStandard(on(w.fin), STANDARD);
  });

  it('has the orders with a price, worked out with the standard figures or as saved', async () => {
    await orderAt(w, 'OPENED', { phone: '0400 111 222', email: 'none@example.com', address: '9 No Price St' });
    const a = await orderAt(w, 'QUOTED');
    w.clock.advanceMinutes(5);
    const b = await orderAt(w, 'QUOTED', second);
    const { inputs } = await getOrderPricing(on(w.manager), a.orderId);
    await saveOrderPricing(on(w.manager), a.orderId, { ...inputs, totalPrice: 15_000, batteryKwh: 10 });
    const list = await listOrderPricing(on(w.manager));
    expect(list).toMatchObject({ total: 2, page: 1, pageCount: 1 });
    expect(list.rows.map((r) => [r.orderId, r.customerName, r.savedAt, r.outcome.ok && r.outcome.result.price])).toEqual([
      [b.orderId, 'Noor Haddad', null, 9000],
      [a.orderId, 'Jane Smith', w.clock.now(), 15_000],
    ]);
    // The battery that was put in is not of the usual size, and still priced as if it were.
    expect(list.rows.map((r) => r.batteryPriceInDoubt)).toEqual([false, true]);
    expect((await listOrderPricing(on(w.manager), { q: 'haddad' })).rows.map((r) => r.orderId)).toEqual([b.orderId]);
  });

  it('shows a lost order only to whoever looks for it, and says so when figures are missing', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const reason = await db.lostReason.findFirstOrThrow();
    await markLost(on(w.sam), { orderId, reasonId: reason.id, note: '' });
    expect((await listOrderPricing(on(w.manager))).rows).toEqual([]);
    await updatePricingStandard(on(w.fin), { ...STANDARD, inverterCost: null });
    expect((await listOrderPricing(on(w.manager), { q: 'smith' })).rows).toMatchObject([{ orderId, sideState: 'LOST', outcome: { ok: false, why: 'INVALID' } }]);
  });
});
