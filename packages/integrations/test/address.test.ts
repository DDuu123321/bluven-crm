// The address of an order as its design in Pylon and its electricity bills have it: what is
// offered, what one press writes, and what that means for the bills.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Prisma } from '@bluven/db';
import { newId, pushOrder, readFieldSources, uploadDocument, type SiteAddress } from '@bluven/core';
import { as, docType, png, resetDb, stream, testDb } from '../../core/test/helpers';
import { makeWorld, orderAt, type World } from '../../core/test/setup-order';
import { compareBillsAgain, confirmAddress, foundAddresses } from '../src';

const db = testDb();
let w: World;
let n = 0;
const sam = () => as(w.sam, w.clock);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

/** An enquiry that came with a state and a postcode, as they do from a form that asks for no more. */
const order = async (over: Record<string, unknown> = {}) => (await orderAt(w, 'OPENED', { address: '', suburb: '', state: 'WA', postcode: '6199', ...over })).orderId;
const property = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { property: true } })).property;
const site = (over: Partial<SiteAddress> = {}): SiteAddress => ({ line1: '12 Sample Way', line2: '', suburb: 'Wattle Vale', state: 'WA', postcode: '6199', ...over });
const inPylon = (orderId: string, address: SiteAddress | Record<string, never>) => db.order.update({ where: { id: orderId }, data: { siteAddress: address as Prisma.InputJsonObject } });
/** An electricity bill on the order, as it was read. */
const bill = async (orderId: string, supplyAddress: string, over: Record<string, unknown> = {}) => {
  const document = await uploadDocument(sam(), { orderId, typeId: (await docType('electricity_bill')).id, fileName: `bill-${++n}.png`, body: stream(await png(n)) });
  const reading = await db.billReading.create({ data: { id: newId('bil'), documentId: document.id, orderId, propertyId: (await property(orderId)).id, isBill: true, retailer: 'AGL', nmi: '80012345678', supplyAddress, addressMatch: 'unknown', model: 'test', createdAt: w.clock.now(), ...over } });
  return reading.id;
};
const offers = async (orderId: string) => (await foundAddresses(sam(), orderId)).map((f) => [f.text, f.from.join('+'), f.standing, f.whole]);

describe('an address that was found', () => {
  it('in Pylon is offered while the property has none, and is the property’s with one press', async () => {
    const orderId = await order();
    expect(await offers(orderId)).toEqual([]);
    await inPylon(orderId, site());
    const text = '12 Sample Way, Wattle Vale WA 6199';
    expect(await offers(orderId)).toEqual([[text, 'pylon', 'FILLS', true]]);
    // Nothing is written before somebody has looked at it.
    expect(await property(orderId)).toMatchObject({ addressLine1: '', suburb: '', state: 'WA', postcode: '6199' });
    await confirmAddress(sam(), { orderId, text });
    expect(await property(orderId)).toMatchObject({ addressLine1: '12 Sample Way', suburb: 'Wattle Vale', state: 'WA', postcode: '6199' });
    expect(await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'property.update' }, orderBy: { id: 'desc' } })).toMatchObject({ actorId: w.sam.id, summary: expect.stringContaining('address confirmed as it is in Pylon') });
    expect(await offers(orderId)).toEqual([]);
    // Pressed once more on a page that is no longer up to date.
    await expect(confirmAddress(sam(), { orderId, text })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('on a bill is offered as well, and the bill then fills in the meter number', async () => {
    const orderId = await order();
    const id = await bill(orderId, '12 SAMPLE WAY WATTLE VALE WA 6199');
    expect(await offers(orderId)).toEqual([['12 Sample Way, Wattle Vale WA 6199', 'bill', 'FILLS', true]]);
    await confirmAddress(sam(), { orderId, text: '12 Sample Way, Wattle Vale WA 6199' });
    // With the address, the bill is for this house beyond doubt: what it says is taken over.
    expect(await db.billReading.findUniqueOrThrow({ where: { id } })).toMatchObject({ addressMatch: 'yes', filled: ['nmi', 'retailer'] });
    const p = await property(orderId);
    expect(p).toMatchObject({ addressLine1: '12 Sample Way', nmi: '80012345678', retailer: 'AGL' });
    expect(Object.values(readFieldSources(p.fieldSources)).map((s) => s.source)).toEqual(['bill', 'bill']);
  });

  it('in both is one offer, whole when either of them is', async () => {
    const orderId = await order();
    await inPylon(orderId, site({ suburb: '' }));
    expect(await offers(orderId)).toEqual([['12 Sample Way, WA 6199', 'pylon', 'FILLS', false]]);
    await bill(orderId, '12 Sample Way, Wattle Vale WA 6199');
    expect(await offers(orderId)).toEqual([['12 Sample Way, Wattle Vale WA 6199', 'pylon+bill', 'FILLS', true]]);
    await confirmAddress(sam(), { orderId, text: '12 Sample Way, Wattle Vale WA 6199' });
    expect(await db.auditLog.count({ where: { orderId, summary: { contains: 'Pylon and the electricity bill' } } })).toBe(1);
  });

  it('with a part missing is to be completed by a person', async () => {
    const orderId = await order({ state: '', postcode: '' });
    await bill(orderId, '12 Sample Way Wattle Vale 6199');
    const [found] = await foundAddresses(sam(), orderId);
    expect(found).toMatchObject({ whole: false, address: { line1: '12 Sample Way', suburb: 'Wattle Vale', state: '', postcode: '6199' } });
    await expect(confirmAddress(sam(), { orderId, text: found!.text })).rejects.toMatchObject({ code: 'validation' });
    expect((await property(orderId)).addressLine1).toBe('');
  });

  it('that is another house than the property’s is said so for Pylon, and not offered from a bill', async () => {
    const orderId = await order({ address: '3 Other Rd', suburb: 'Banksia Hill' });
    await bill(orderId, '12 Sample Way, Wattle Vale WA 6199');
    expect(await offers(orderId)).toEqual([]);
    await inPylon(orderId, site());
    expect((await offers(orderId)).map((o) => o.slice(1))).toEqual([['pylon+bill', 'DIFFERS', true]]);
    // The same house, written another way, is nothing to confirm.
    await db.property.update({ where: { id: (await property(orderId)).id }, data: { addressLine1: '12 Sample Way', suburb: 'Wattle Vale' } });
    await inPylon(orderId, site({ line1: '12 sample way' }));
    expect(await offers(orderId)).toEqual([]);
  });

  it('is for whoever may change the order', async () => {
    const orderId = await order();
    await inPylon(orderId, site());
    await expect(confirmAddress(as(w.alex, w.clock), { orderId, text: '12 Sample Way, Wattle Vale WA 6199' })).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|not_found/) });
    await confirmAddress(as(w.manager, w.clock), { orderId, text: '12 Sample Way, Wattle Vale WA 6199' });
    expect((await property(orderId)).addressLine1).toBe('12 Sample Way');
    // Once operations have the order, it is theirs to change.
    const pushed = (await orderAt(w, 'READY', { externalId: 'second', email: 'second@example.com', phone: '0411 222 333' })).orderId;
    await inPylon(pushed, site());
    expect(await foundAddresses(sam(), pushed)).toHaveLength(1);
    await pushOrder(sam(), { orderId: pushed });
    await expect(confirmAddress(sam(), { orderId: pushed, text: '12 Sample Way, Wattle Vale WA 6199' })).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|conflict/) });
  });

  it('in Pylon makes a bill for it count, before anybody has confirmed it', async () => {
    const orderId = await order();
    const id = await bill(orderId, '12 SAMPLE WAY WATTLE VALE WA 6199');
    await compareBillsAgain(sam(), orderId);
    expect(await db.billReading.findUniqueOrThrow({ where: { id } })).toMatchObject({ addressMatch: 'unknown', filled: [] });
    await inPylon(orderId, site());
    await compareBillsAgain(sam(), orderId);
    expect(await db.billReading.findUniqueOrThrow({ where: { id } })).toMatchObject({ addressMatch: 'yes', filled: ['nmi', 'retailer'] });
    expect(await property(orderId)).toMatchObject({ addressLine1: '', nmi: '80012345678' });
    // What a person has entered since is not written over by the same bill.
    await db.property.update({ where: { id: (await property(orderId)).id }, data: { nmi: '80099999999' } });
    await compareBillsAgain(sam(), orderId);
    expect((await property(orderId)).nmi).toBe('80099999999');
  });
});
