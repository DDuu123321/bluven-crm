// What a page of an order leads to elsewhere, and that each reader gets only what is theirs to open.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createEquipment,
  createPurchaseOrder,
  createRequest,
  createSupplier,
  getOrderRelated,
  getPurchaseOrder,
  closeRequest,
  listOpenNeeds,
  markPurchaseArrived,
  parseDateOnly,
  setJobEquipment,
} from '../src';
import { as, makeUser, resetDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

let w: World;
let sue: TestUser;
const ops = () => as(w.ops, w.clock);
const day = (s: string) => parseDateOnly(s)!;
const related = (who: TestUser, orderId: string) => getOrderRelated(as(who, w.clock), orderId);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  sue = await makeUser(['SUPPORT'], 'Sue Support');
});

describe('what belongs to an order and is kept elsewhere', () => {
  it('is nothing for a lead, and the salesperson has the one page of it', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    expect(await related(w.sam, orderId)).toEqual({ purchaseOrders: [], requests: [], devices: 0, customer: { id: expect.any(String), otherOrders: 0 }, pages: ['SALES'] });
    // Nobody else has the order yet.
    for (const who of [w.alex, w.ops, w.fin, sue]) await expect(related(who, orderId)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('has the purchase orders of a job for operations only, with whether anything has still to come', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const supplierId = (await createSupplier(ops(), { name: 'Southern Supply', termsDays: 30 })).id;
    const panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel' })).id;
    const battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13.5 kWh battery' })).id;
    const order = async (equipmentId: string, poNumber: string, orderedOn: string) => {
      await setJobEquipment(ops(), { orderId, equipmentId, quantity: 1, stockByHand: true, fromStock: 0, stockWarehouseId: null });
      const needIds = (await listOpenNeeds(ops())).filter((n) => n.orderId === orderId && !n.blocked).map((n) => n.needId);
      return (await createPurchaseOrder(ops(), { supplierId, poNumber, quoteNumber: 'SQ', orderedOn: day(orderedOn), payBy: null, needIds })).id;
    };
    expect((await related(w.ops, orderId)).purchaseOrders).toEqual([]);
    const first = await order(panel, 'PO-1', '2026-11-09');
    const second = await order(battery, 'PO-2', '2026-11-10');
    // The latest first.
    expect((await related(w.ops, orderId)).purchaseOrders).toEqual([
      { id: second, poNumber: 'PO-2', awaited: true },
      { id: first, poNumber: 'PO-1', awaited: true },
    ]);
    const lineIds = (await getPurchaseOrder(ops(), first)).lines.map((l) => l.id);
    await markPurchaseArrived(ops(), { purchaseOrderId: first, lineIds, arrivedOn: day('2026-11-10'), freightCents: null, places: { [orderId]: 'SITE' } });
    expect((await related(w.ops, orderId)).purchaseOrders).toEqual([
      { id: second, poNumber: 'PO-2', awaited: true },
      { id: first, poNumber: 'PO-1', awaited: false },
    ]);
    // Whom the goods are ordered from is not for sales, and nobody but operations opens a purchase order.
    for (const who of [w.sam, w.manager, w.fin, sue]) expect((await related(who, orderId)).purchaseOrders).toEqual([]);
  });

  it('has what the customer asked about the order, for whoever may open it', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const other = await orderAt(w, 'ACCEPTED', { externalId: 'second', phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' });
    const customerId = (await related(w.manager, orderId)).customer!.id;
    const asked = await createRequest(as(sue, w.clock), { customerId, orderId, channel: 'PHONE', subject: 'When is the installation?' });
    w.clock.advanceDays(1);
    const later = await createRequest(as(sue, w.clock), { customerId, orderId, channel: 'EMAIL', subject: 'A question about the battery' });
    // One about another order of another customer is not this order's.
    await createRequest(as(sue, w.clock), { customerId: (await related(w.manager, other.orderId)).customer!.id, orderId: other.orderId, channel: 'PHONE', subject: 'Something else' });
    const both = [
      { id: later.id, requestNo: later.requestNo, open: true },
      { id: asked.id, requestNo: asked.requestNo, open: true },
    ];
    for (const who of [sue, w.manager, w.ops]) expect((await related(who, orderId)).requests).toEqual(both);
    // The salesperson reads the ones that were passed on to them, finance none.
    expect((await related(w.sam, orderId)).requests).toEqual([]);
    expect((await related(w.fin, orderId)).requests).toEqual([]);
    await closeRequest(as(sue, w.clock), { requestId: asked.id, resolution: 'Told them the date.' });
    expect((await related(sue, orderId)).requests).toEqual([both[0], { ...both[1], open: false }]);
  });

  it('counts the other orders of the customer that the reader would find on the customer’s page', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    // The same customer comes back for a battery: a second order, still with sales.
    const again = await orderAt(w, 'OPENED', { externalId: 'again' });
    expect((await related(w.sam, orderId)).customer).toMatchObject({ otherOrders: 1 });
    expect((await related(w.sam, again.orderId)).customer).toMatchObject({ otherOrders: 1 });
    expect((await related(w.manager, orderId)).customer).toMatchObject({ otherOrders: 1 });
    // After-sales knows all orders of a customer. Operations know the ones that were pushed.
    expect((await related(sue, orderId)).customer).toMatchObject({ otherOrders: 1 });
    expect((await related(w.ops, orderId)).customer).toMatchObject({ otherOrders: 0 });
    // The customers are not finance's to read.
    expect((await related(w.fin, orderId)).customer).toBeNull();
  });

  it('names the pages of the order each reader may open', async () => {
    const pushed = await orderAt(w, 'PUSHED');
    const accepted = await orderAt(w, 'ACCEPTED', { externalId: 'second', phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' });
    const pages = async (who: TestUser, orderId: string) => (await related(who, orderId)).pages;
    // Pushed and not accepted: operations have their page, and there is no invoice or cost yet.
    expect(await pages(w.sam, pushed.orderId)).toEqual(['SALES']);
    expect(await pages(w.manager, pushed.orderId)).toEqual(['SALES']);
    expect(await pages(w.ops, pushed.orderId)).toEqual(['OPS']);
    expect(await pages(w.fin, pushed.orderId)).toEqual([]);
    expect(await pages(sue, pushed.orderId)).toEqual([]);
    // Accepted: finance and the managers have the page with the invoice and the cost.
    expect(await pages(w.sam, accepted.orderId)).toEqual(['SALES']);
    expect(await pages(w.manager, accepted.orderId)).toEqual(['SALES', 'FINANCE']);
    expect(await pages(w.ops, accepted.orderId)).toEqual(['OPS']);
    expect(await pages(w.fin, accepted.orderId)).toEqual(['FINANCE']);
    // Somebody who does several kinds of work has a page for each.
    const all = await makeUser(['SALES', 'MANAGER', 'FINANCE', 'OPS', 'ADMIN'], 'Olive Owner');
    expect(await pages(all, accepted.orderId)).toEqual(['SALES', 'OPS', 'FINANCE']);
    expect(await pages(all, pushed.orderId)).toEqual(['SALES', 'OPS']);
  });
});
