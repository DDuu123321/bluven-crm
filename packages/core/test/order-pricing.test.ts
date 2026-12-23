// The pricing calculator on the orders: who works with it, the standard figures, what the
// calculation of an order begins with, saving one, the costs on record and the list of orders.
// Every figure in here is made up.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addJobCost,
  createEquipment,
  getOrderPricing,
  getOrderTimeline,
  getPricingStandard,
  listOrderPricing,
  markLost,
  pricingStandardFrom,
  saveOrderPricing,
  setHasRebate,
  setJobEquipment,
  updatePricingStandard,
  parseDateOnly,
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
