// Changes to what was sold: written down by operations, agreed to or declined by the customer, and
// what that does to the job's list, to the price everywhere it stands, and to an invoice that is out.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  agreeVariation,
  agreedPrice,
  answerVariation,
  changeVariation,
  createEquipment,
  createVariation,
  createWarehouse,
  declineVariation,
  expectedBalance,
  getOperationsView,
  getOrderInvoices,
  getOrderTimeline,
  listVariations,
  makeInvoice,
  markJobDone,
  markJobNotDone,
  markVariationSeen,
  recordStockCount,
  reopenVariation,
  setHasRebate,
  setJobEquipment,
  systemCtx,
  updateCompanyDetails,
  uploadDocument,
  withdrawVariation,
  type VariationInput,
} from '../src';
import { as, docType, makeUser, pdf, resetDb, stream, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let panel: string;
let battery: string;
let store: string;
let orderId: string;
const ops = () => as(w.ops, w.clock);
const page = () => systemCtx(db, 'The customer, on their page', w.clock.now);

/** What the list of the job says, by name. */
const list = async () => Object.fromEntries((await db.jobEquipment.findMany({ where: { orderId }, include: { equipment: true } })).map((l) => [l.equipment?.name ?? l.text, l.quantity]));
const lineOf = async (name: string) => (await db.jobEquipment.findFirstOrThrow({ where: { orderId, OR: [{ equipment: { is: { name } } }, { text: name }] } })).id;
const changes = async () => (await listVariations(ops(), orderId)).changes;
const price = () => agreedPrice(db, orderId);
const input = (over: Partial<VariationInput> = {}): VariationInput => ({ askedBy: 'CUSTOMER', description: 'Two more panels on the garage', lines: [], priceCents: 52_000, ...over });
const todo = async (key: string) => (await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === key);
const told = async (userId: string) => (await db.notification.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((n) => n.title.replace(/^NSW-\S+: /, ''));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  // The proposal comes to $9,000.00, of which $900.00 is paid.
  orderId = (await orderAt(w, 'ACCEPTED')).orderId;
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440' })).id;
  battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13' })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
  await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: panel, counted: 40 }, { equipmentId: battery, counted: 1 }] });
  await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 10, stockByHand: false, fromStock: 10, stockWarehouseId: store });
});

describe('writing a change down', () => {
  it('is for operations, says what changes in words and numbers, and changes nothing yet', async () => {
    for (const who of [w.sam, w.fin, w.manager]) await expect(createVariation(as(who, w.clock), { orderId, ...input() })).rejects.toMatchObject({ code: 'forbidden' });
    const line = await lineOf('Helio 440');
    await expect(createVariation(ops(), { orderId, askedBy: '', description: ' ', priceCents: null, lines: [{ lineId: line, quantity: null }, { text: '', quantity: null }, { text: 'Longer cable', quantity: 0 }] })).rejects.toMatchObject({
      fieldErrors: { askedBy: expect.any(String), description: expect.any(String), price: expect.any(String), [`line-${line}`]: expect.any(String), 'added-1': 'Enter how many, as a whole number from 1.' },
    });
    // No more can be taken off than the customer pays.
    await expect(createVariation(ops(), { orderId, ...input({ priceCents: -900_001 }) })).rejects.toMatchObject({ fieldErrors: { price: expect.stringContaining('$9,000.00') } });
    const made = await createVariation(ops(), { orderId, ...input({ lines: [{ lineId: line, quantity: 12 }, { equipmentId: battery, quantity: 1 }, { text: 'New switchboard', kind: 'WORK', quantity: 1 }] }) });
    expect(made).toMatchObject({ number: 1, toSee: 0 });
    expect(await changes()).toMatchObject([
      {
        number: 1,
        state: 'OPEN',
        askedBy: 'CUSTOMER',
        lines: [
          { name: 'Helio 440', from: 10, to: 12 },
          { name: 'Stratus 13', from: 0, to: 1 },
          { name: 'New switchboard', kind: 'WORK', from: 0, to: 1 },
        ],
        createdBy: 'Olly Ops',
      },
    ]);
    expect([await list(), await price()]).toEqual([{ 'Helio 440': 10 }, { quoteCents: 900_000, changesCents: 0, totalCents: 900_000 }]);
    // Operations waits for the answer, and asks after it when it takes too long.
    expect(await todo('variation')).toMatchObject({ state: 'WAITING' });
    w.clock.advanceDays(10);
    expect(await todo('variation')).toMatchObject({ state: 'NOW' });
  });

  it('can be corrected and withdrawn while the customer has not answered', async () => {
    const { id } = await createVariation(ops(), { orderId, ...input() });
    await changeVariation(ops(), { variationId: id, ...input({ description: 'Three more panels', priceCents: 78_000 }) });
    expect(await changes()).toMatchObject([{ description: 'Three more panels', priceCents: 78_000 }]);
    await withdrawVariation(ops(), { variationId: id });
    expect(await todo('variation')).toBeUndefined();
    await expect(changeVariation(ops(), { variationId: id, ...input() })).rejects.toMatchObject({ code: 'conflict', message: 'This change is withdrawn already.' });
    await expect(answerVariation(page(), { orderId, variationId: id, agreed: true, name: 'Jane Smith' })).rejects.toMatchObject({ code: 'conflict' });
    await reopenVariation(ops(), { variationId: id });
    expect(await changes()).toMatchObject([{ state: 'OPEN' }]);
    expect((await createVariation(ops(), { orderId, ...input() })).number).toBe(2);
  });
});

describe('a change the customer agrees to', () => {
  it('goes onto the list and into the price, and is undone when it turns out otherwise', async () => {
    const { id } = await createVariation(ops(), { orderId, ...input({ lines: [{ lineId: await lineOf('Helio 440'), quantity: 12 }, { equipmentId: battery, quantity: 1 }, { text: 'New switchboard', kind: 'WORK', quantity: 1 }] }) });
    await expect(answerVariation(page(), { orderId, variationId: id, agreed: true, name: 'J' })).rejects.toMatchObject({ fieldErrors: { name: 'Type your name to agree.' } });
    await answerVariation(page(), { orderId, variationId: id, agreed: true, name: '  Jane   Smith ' });
    expect(await changes()).toMatchObject([{ state: 'AGREED', agreedHow: 'PAGE', agreedName: 'Jane Smith', settledBy: null, toSee: [] }]);
    expect(await list()).toEqual({ 'Helio 440': 12, 'Stratus 13': 1, 'New switchboard': 1 });
    // What is free is kept for the job at once, as for any other line.
    expect(await db.jobEquipment.findMany({ where: { orderId, equipmentId: { not: null } }, select: { quantity: true, fromStock: true }, orderBy: { quantity: 'desc' } })).toEqual([{ quantity: 12, fromStock: 12 }, { quantity: 1, fromStock: 1 }]);
    expect(await price()).toEqual({ quoteCents: 900_000, changesCents: 52_000, totalCents: 952_000 });
    expect(await expectedBalance(db, orderId)).toEqual({ totalCents: 952_000, depositCents: 90_000, balanceCents: 862_000 });
    // The salesperson, the managers and operations hear of it.
    for (const who of [w.sam, w.manager, w.ops]) expect(await told(who.id)).toContain('the customer agreed to change 1');
    // The salesperson reads it on the order; what they said is on its timeline.
    expect((await listVariations(as(w.sam, w.clock), orderId)).price.totalCents).toBe(952_000);
    expect((await getOrderTimeline(as(w.sam, w.clock), orderId)).map((e) => e.summary)).toContain('The customer agreed to change 1');
    await expect(listVariations(as(w.alex, w.clock), orderId)).rejects.toMatchObject({ code: 'not_found' });

    expect(await reopenVariation(ops(), { variationId: id })).toEqual({ kept: 0 });
    expect([await list(), (await price()).totalCents]).toEqual([{ 'Helio 440': 10 }, 900_000]);
    expect(await changes()).toMatchObject([{ state: 'OPEN', agreedHow: null, agreedName: '' }]);
  });

  it('can be noted by operations, with what there is to show for it', async () => {
    const { id } = await createVariation(ops(), { orderId, ...input() });
    await expect(agreeVariation(ops(), { variationId: id, how: '' })).rejects.toMatchObject({ fieldErrors: { how: expect.any(String) } });
    await expect(agreeVariation(ops(), { variationId: id, how: 'SPOKEN', note: '' })).rejects.toMatchObject({ fieldErrors: { note: 'Say who agreed, when, and to whom.' } });
    await expect(agreeVariation(ops(), { variationId: id, how: 'WRITING', documentId: 'doc_nothing' })).rejects.toMatchObject({ fieldErrors: { documentId: expect.any(String) } });
    const letter = await uploadDocument(ops(), { orderId, typeId: (await docType('other')).id, fileName: 'yes.pdf', body: stream(pdf('yes')) });
    await agreeVariation(ops(), { variationId: id, how: 'WRITING', documentId: letter.id });
    expect(await changes()).toMatchObject([{ agreedHow: 'WRITING', document: { fileName: 'yes.pdf' }, settledBy: 'Olly Ops' }]);
    // One that is agreed already when it is written down counts at once.
    await createVariation(ops(), { orderId, ...input({ priceCents: -20_000, description: 'No optimisers' }), agreed: { how: 'SPOKEN', note: 'Jane, on the phone with Olly.' } });
    expect(await price()).toEqual({ quoteCents: 900_000, changesCents: 32_000, totalCents: 932_000 });
  });

  it('names what the list could not follow, until somebody has seen to it', async () => {
    const line = await lineOf('Helio 440');
    const { id } = await createVariation(ops(), { orderId, ...input({ lines: [{ lineId: line, quantity: 12 }] }) });
    // In the meantime the list was changed by hand.
    await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 11, stockByHand: false, fromStock: 11, stockWarehouseId: store });
    expect(await agreeVariation(ops(), { variationId: id, how: 'SPOKEN', note: 'Jane, on the phone.' })).toEqual({ toSee: 1 });
    expect(await list()).toEqual({ 'Helio 440': 11 });
    expect(await changes()).toMatchObject([{ toSee: [{ name: 'Helio 440', from: 10, to: 12, why: 'The list says 11 now, not 10.' }] }]);
    expect(await todo('variation')).toMatchObject({ state: 'URGENT' });
    await markVariationSeen(ops(), { variationId: id });
    expect(await todo('variation')).toBeUndefined();
    expect((await changes())[0]!.toSee).toEqual([]);
    // Its price counts all the same.
    expect((await price()).totalCents).toBe(952_000);
  });

  it('keeps on the list, when it is taken back, what has been changed by hand since', async () => {
    const { id } = await createVariation(ops(), { orderId, ...input({ lines: [{ lineId: await lineOf('Helio 440'), quantity: 12 }] }), agreed: { how: 'SPOKEN', note: 'Jane, on the phone.' } });
    await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 14, stockByHand: false, fromStock: 14, stockWarehouseId: store });
    expect(await reopenVariation(ops(), { variationId: id })).toEqual({ kept: 1 });
    expect(await list()).toEqual({ 'Helio 440': 14 });
  });

  it('is declined by the customer or by operations for them', async () => {
    const first = (await createVariation(ops(), { orderId, ...input() })).id;
    const second = (await createVariation(ops(), { orderId, ...input({ description: 'A bigger inverter' }) })).id;
    await answerVariation(page(), { orderId, variationId: first, agreed: false, name: '', note: 'Too much for us.' });
    await declineVariation(ops(), { variationId: second });
    expect((await changes()).map((v) => [v.number, v.state, v.agreedNote])).toEqual([[2, 'DECLINED', ''], [1, 'DECLINED', 'Too much for us.']]);
    expect((await price()).changesCents).toBe(0);
    expect(await told(w.ops.id)).toContain('the customer declined change 1');
  });
});

describe('a change after the installation', () => {
  it('is about the price only, and moves what the customer was asked to pay', async () => {
    await markJobDone(ops(), { orderId });
    const asked = async () => (await db.opsJob.findUniqueOrThrow({ where: { orderId } })).balanceAskedCents;
    expect(await asked()).toBe(810_000);
    await expect(createVariation(ops(), { orderId, ...input({ lines: [{ lineId: await lineOf('Helio 440'), quantity: 12 }] }) })).rejects.toMatchObject({ fieldErrors: { lines: expect.any(String) } });
    const { id } = await createVariation(ops(), { orderId, ...input({ priceCents: -50_000, description: 'Something for the delay' }), agreed: { how: 'SPOKEN', note: 'Agreed on the phone.' } });
    expect(await asked()).toBe(760_000);
    await reopenVariation(ops(), { variationId: id });
    expect(await asked()).toBe(810_000);
  });

  it('that was agreed to only then leaves the list as it is, and says so', async () => {
    const { id } = await createVariation(ops(), { orderId, ...input({ lines: [{ lineId: await lineOf('Helio 440'), quantity: 12 }] }) });
    await markJobDone(ops(), { orderId });
    expect(await agreeVariation(ops(), { variationId: id, how: 'SPOKEN', note: 'Jane, on the phone.' })).toEqual({ toSee: 1 });
    expect((await changes())[0]!.toSee).toMatchObject([{ why: 'The installation was done when the customer agreed.' }]);
    await markJobNotDone(ops(), { orderId });
    expect(await list()).toEqual({ 'Helio 440': 10 });
  });

  it('points out an invoice that is for another amount by now', async () => {
    await updateCompanyDetails(as(await makeUser(['ADMIN']), w.clock), { legalName: 'Sample Solar Pty Ltd', abn: '51 824 753 556', address: '1 Sample Rd, Sydney NSW 2000', email: 'accounts@example.com', phone: '', accountName: 'Sample Solar', bsb: '062-000', accountNumber: '12345678', footer: '' });
    await setHasRebate(ops(), { orderId, hasRebate: false });
    await markJobDone(ops(), { orderId });
    const fin = as(w.fin, w.clock);
    await makeInvoice(fin, { orderId, issuedOn: null, billToName: 'Jane Smith', billToAddress: '12 Sample St', description: 'Solar', payableCents: 900_000, rebateCents: 0 });
    const invoice = async () => (await getOrderInvoices(fin, orderId))!.live!;
    expect(await invoice()).toMatchObject({ payableCents: 900_000, agreedCents: null });
    const { id } = await createVariation(ops(), { orderId, ...input(), agreed: { how: 'SPOKEN', note: 'Jane, on the phone.' } });
    expect(await invoice()).toMatchObject({ payableCents: 900_000, agreedCents: 952_000 });
    expect(await told(w.fin.id)).toEqual(expect.arrayContaining([expect.stringContaining('invoice')]));
    await reopenVariation(ops(), { variationId: id });
    expect(await invoice()).toMatchObject({ agreedCents: null });
  });
});
