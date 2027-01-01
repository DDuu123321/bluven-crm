// More steps that can be taken back: the check of a job's list, goods said to have left a
// warehouse, and on the sales side a quote marked as sent or as accepted. With them, what a job
// that is closed says about its goods. The steps between sales and operations are in
// steps-back.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptQuote,
  archiveContract,
  cancelOrder,
  createEquipment,
  createQuote,
  createWarehouse,
  getOperationsView,
  listOpsJobs,
  listStock,
  loadOrderState,
  markJobDone,
  markJobNotDone,
  markListChecked,
  markListNotChecked,
  markQuoteNotAccepted,
  markQuoteNotSent,
  markQuoteSent,
  markQuoteSentInTx,
  orderStatuses,
  parseDateOnly,
  recordHeldGoodsOut,
  recordStockCount,
  setJobEquipment,
  submitDeposit,
  takeBackGoodsOut,
  updateQuote,
  voidContract,
  withdrawDeposit,
} from '../src';
import { recordsTranslator } from '../src/i18n/records';
import { as, pdf, resetDb, staged, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let panel: string;
let inverter: string;
let store: string;
const second = { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' };
const ops = () => as(w.ops, w.clock);
const sam = () => as(w.sam, w.clock);
/** Lists goods on a job and leaves what comes from stock to the CRM. */
const list = (orderId: string, equipmentId: string, quantity: number) => setJobEquipment(ops(), { orderId, equipmentId, quantity, otherSupply: 0 });
const count = (warehouseId: string, counts: Record<string, number>) => recordStockCount(ops(), { warehouseId, counts: Object.entries(counts).map(([equipmentId, counted]) => ({ equipmentId, counted })), takeBackKept: false });
const stockAt = async (warehouseId: string, equipmentId: string) => {
  const row = (await listStock(ops())).find((s) => s.warehouse.id === warehouseId)?.items.find((i) => i.equipmentId === equipmentId);
  return row ? { onShelf: row.onShelf, held: row.held, free: row.free } : { onShelf: 0, held: 0, free: 0 };
};
const view = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply;
/** A line of a job as far as stock goes: [from stock, at which warehouse, still to order]. */
const taken = async (orderId: string, equipmentId: string) => {
  const l = (await view(orderId)).lines.find((x) => x.equipmentId === equipmentId)!;
  return [l.fromStock, l.stockWarehouseId, l.missing];
};
const notes = async (orderId: string, summary: string) => (await db.activity.findMany({ where: { orderId, summary }, orderBy: { createdAt: 'asc' } })).map((a) => a.body);
const goodsItem = async (orderId: string) => (await getOperationsView(ops(), orderId))!.items.find((i) => i.key === 'purchase')!;
/** The next job accepted a minute after the one before, so that the order they were accepted in is certain. */
const accepted = async (over: Record<string, unknown> = {}) => {
  w.clock.advanceMinutes(1);
  return (await orderAt(w, 'ACCEPTED', over)).orderId;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  panel = (await createEquipment(ops(), { category: 'PANEL', name: 'Helio 440 W panel', priceCents: 10_000, weightGrams: 20_000 })).id;
  inverter = (await createEquipment(ops(), { category: 'INVERTER', name: 'Corona 6 kW inverter', priceCents: 100_000, weightGrams: 15_000 })).id;
  store = (await createWarehouse(ops(), { name: 'Main warehouse' })).id;
});

describe('a list marked as checked by mistake', () => {
  it('is to be checked again for the reason it had, and what was kept for the job stays kept', async () => {
    await count(store, { [panel]: 10, [inverter]: 2 });
    const a = await accepted();
    await db.opsJob.update({ where: { orderId: a }, data: { listCheckDue: true, listCheckReason: 'DIFFERS' } });
    await list(a, panel, 4);
    // What is in stock for it is kept while the list is still to be checked.
    expect(await taken(a, panel)).toEqual([4, store, 0]);
    await markListChecked(ops(), { orderId: a });
    expect(await view(a)).toMatchObject({ checkDue: false, checked: { by: 'Olly Ops' }, state: 'ARRIVED' });

    w.clock.advanceMinutes(5);
    await markListNotChecked(ops(), { orderId: a });
    // It stands as it did before the click: to be checked, for the same reason, and not checked by anybody.
    expect(await view(a)).toMatchObject({ checkDue: true, checkReason: 'DIFFERS', checked: null, state: 'TO_CHECK' });
    // What was kept stays the job's, and what is listed meanwhile is kept for it as well.
    expect(await taken(a, panel)).toEqual([4, store, 0]);
    await list(a, inverter, 1);
    expect(await taken(a, inverter)).toEqual([1, store, 0]);
    expect((await notes(a, 'List not checked after all'))[0]).toContain('The list is to be checked against the quote again.');
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'ops.list_unchecked' } })).toMatchObject({ orderId: a, summary: 'BLV-2026-00001: the list is to be checked against the quote after all' });

    // There is nothing to take back twice, and the check can be made again.
    await expect(markListNotChecked(ops(), { orderId: a })).rejects.toMatchObject({ code: 'conflict', message: 'This list is not marked as checked.' });
    await markListChecked(ops(), { orderId: a });
    expect(await view(a)).toMatchObject({ checkDue: false, state: 'ARRIVED' });
  });

  it('says again when it was checked before that', async () => {
    const a = await accepted();
    await db.opsJob.update({ where: { orderId: a }, data: { listCheckDue: true, listCheckReason: 'WRITTEN' } });
    await list(a, panel, 4);
    await markListChecked(ops(), { orderId: a });
    const first = (await view(a)).checked!.at;
    // The order comes back and is accepted again: the list is to be checked once more, and is ticked by mistake.
    w.clock.advanceMinutes(30);
    await db.opsJob.update({ where: { orderId: a }, data: { listCheckDue: true, listCheckReason: 'ACCEPTED_AGAIN' } });
    await markListChecked(ops(), { orderId: a });
    expect((await view(a)).checked!.at.getTime()).toBeGreaterThan(first.getTime());
    await markListNotChecked(ops(), { orderId: a });
    expect(await view(a)).toMatchObject({ checkDue: true, checkReason: 'ACCEPTED_AGAIN', checked: { at: first, by: 'Olly Ops' } });
  });

  it('is for operations, for a list that was checked, while the job is being arranged', async () => {
    const a = await accepted();
    await list(a, panel, 4);
    // Never checked: there is nothing to take back.
    await expect(markListNotChecked(ops(), { orderId: a })).rejects.toMatchObject({ code: 'conflict' });
    await db.opsJob.update({ where: { orderId: a }, data: { listCheckDue: true } });
    await markListChecked(ops(), { orderId: a });
    await expect(markListNotChecked(sam(), { orderId: a })).rejects.toMatchObject({ code: 'forbidden' });
    await markJobDone(ops(), { orderId: a });
    await expect(markListNotChecked(ops(), { orderId: a })).rejects.toMatchObject({ code: 'conflict' });
    expect((await view(a)).checkDue).toBe(false);
  });
});

describe('goods that had not left the warehouse after all', () => {
  it('brought to the customer by mistake: they are on the shelf again, held for the job', async () => {
    await count(store, { [panel]: 10 });
    const a = await accepted();
    await list(a, panel, 10);
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 6, reason: 'SENT' });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 4, held: 4, free: 0 });
    const entry = (await view(a)).goneOut[0]!;
    expect(entry).toMatchObject({ reason: 'SENT', quantity: 6, warehouse: 'Main warehouse' });

    expect(await takeBackGoodsOut(ops(), { orderId: a, movementId: entry.id })).toEqual({ warehouse: 'Main warehouse', countAgain: false });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 10, free: 0 });
    expect((await view(a)).goneOut).toEqual([]);
    expect(await taken(a, panel)).toEqual([10, store, 0]);
    expect(await notes(a, 'Goods not brought to the customer after all')).toEqual(['Back on the shelf at Main warehouse, held for the job: 6 × Helio 440 W panel']);
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'stock.sent_undone' } })).toMatchObject({ orderId: a, summary: 'BLV-2026-00001: not brought to the customer after all, back at Main warehouse: 6 × Helio 440 W panel' });
    // The entry is gone: it is not taken back twice.
    await expect(takeBackGoodsOut(ops(), { orderId: a, movementId: entry.id })).rejects.toMatchObject({ code: 'not_found', message: 'This entry is no longer there.' });
  });

  it('written off by mistake: the job needs no replacement, and what was kept for one goes to the job that waits', async () => {
    await count(store, { [panel]: 12 });
    const a = await accepted();
    await list(a, panel, 10);
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 2, reason: 'LOST', note: 'Dropped from the forklift' });
    // The two that broke are replaced by the two that were free.
    expect(await taken(a, panel)).toEqual([12, store, 0]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 10, free: 0 });
    const b = await accepted(second);
    await list(b, panel, 2);
    expect(await taken(b, panel)).toEqual([0, null, 2]);

    const entry = (await view(a)).goneOut[0]!;
    expect(entry).toMatchObject({ reason: 'LOST', quantity: 2 });
    await takeBackGoodsOut(ops(), { orderId: a, movementId: entry.id });
    // They were not lost: the first job has its ten, and the two kept to replace them are the second job's.
    expect(await taken(a, panel)).toEqual([10, store, 0]);
    expect(await taken(b, panel)).toEqual([2, store, 0]);
    expect(await stockAt(store, panel)).toEqual({ onShelf: 12, held: 12, free: 0 });
    const said = (await notes(a, 'Goods not damaged or lost after all'))[0]!.split('\n');
    expect(said.slice(0, 2)).toEqual(['Back on the shelf at Main warehouse, held for the job: 2 × Helio 440 W panel', 'No longer taken from stock to replace them: 2 × Helio 440 W panel']);
    expect(said[2]).toMatch(/^Goods: /);
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'stock.lost_undone' } })).toMatchObject({ summary: 'BLV-2026-00001: not damaged or lost after all, back at Main warehouse: 2 × Helio 440 W panel' });
  });

  it('written off by mistake while its replacement is still to order: nothing is left to order', async () => {
    await count(store, { [panel]: 10 });
    const a = await accepted();
    await list(a, panel, 10);
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 3, reason: 'LOST', note: 'Water damage' });
    // Nothing is free to replace them: three are to order.
    expect(await taken(a, panel)).toEqual([10, store, 3]);
    expect((await view(a)).state).toBe('TO_ORDER');
    await takeBackGoodsOut(ops(), { orderId: a, movementId: (await view(a)).goneOut[0]!.id });
    expect(await taken(a, panel)).toEqual([10, store, 0]);
    expect((await view(a)).state).toBe('ARRIVED');
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 10, free: 0 });
  });

  it('says to count the shelf again where it was counted in between', async () => {
    await count(store, { [panel]: 10 });
    const a = await accepted();
    await list(a, panel, 10);
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 6, reason: 'SENT' });
    // The shelf is counted with the six still on it: the count takes them for stock nobody holds.
    w.clock.advanceMinutes(5);
    await count(store, { [panel]: 10 });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 4, free: 6 });
    w.clock.advanceMinutes(5);
    expect(await takeBackGoodsOut(ops(), { orderId: a, movementId: (await view(a)).goneOut[0]!.id })).toEqual({ warehouse: 'Main warehouse', countAgain: true });
    // The count is not rewritten: the record now has the six twice, and says so.
    expect(await stockAt(store, panel)).toEqual({ onShelf: 16, held: 10, free: 6 });
    expect((await notes(a, 'Goods not brought to the customer after all'))[0]).toBe(
      'Back on the shelf at Main warehouse, held for the job: 6 × Helio 440 W panel\nMain warehouse was counted since they were said to have left: count them there again.',
    );
  });

  it('is for operations while the job is being arranged, at a warehouse that is in use', async () => {
    await count(store, { [panel]: 10 });
    const a = await accepted();
    await list(a, panel, 10);
    await recordHeldGoodsOut(ops(), { orderId: a, equipmentId: panel, warehouseId: store, quantity: 10, reason: 'SENT' });
    const entry = (await view(a)).goneOut[0]!;
    await expect(takeBackGoodsOut(sam(), { orderId: a, movementId: entry.id })).rejects.toMatchObject({ code: 'forbidden' });
    // The entry of another job is not this job's to take back.
    const b = await accepted(second);
    await expect(takeBackGoodsOut(ops(), { orderId: b, movementId: entry.id })).rejects.toMatchObject({ code: 'not_found' });
    // A warehouse that was switched off takes nothing back on its shelves.
    await db.warehouse.update({ where: { id: store }, data: { isActive: false } });
    await expect(takeBackGoodsOut(ops(), { orderId: a, movementId: entry.id })).rejects.toMatchObject({ code: 'conflict', message: 'Main warehouse is no longer in use. Switch it on again first.' });
    await db.warehouse.update({ where: { id: store }, data: { isActive: true } });
    // A job that is done has used its goods: "done" is taken back first.
    await markJobDone(ops(), { orderId: a });
    await expect(takeBackGoodsOut(ops(), { orderId: a, movementId: entry.id })).rejects.toMatchObject({ code: 'conflict' });
    expect((await view(a)).goneOut).toHaveLength(1);
    await markJobNotDone(ops(), { orderId: a });
    await takeBackGoodsOut(ops(), { orderId: a, movementId: entry.id });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 10, held: 10, free: 0 });
  });
});

describe('a job that is open again after its shelf was counted', () => {
  it('says which goods to count again, and nothing where no count came in between', async () => {
    await count(store, { [panel]: 10 });
    const a = await accepted();
    await list(a, panel, 10);
    await markJobDone(ops(), { orderId: a });
    expect(await stockAt(store, panel)).toEqual({ onShelf: 0, held: 0, free: 0 });
    // Marked done by mistake, the ten are still on the shelf, and a count finds them there.
    w.clock.advanceMinutes(5);
    await count(store, { [panel]: 10 });
    w.clock.advanceMinutes(5);
    expect(await markJobNotDone(ops(), { orderId: a })).toMatchObject({ countAgain: true });
    expect((await notes(a, 'Stock after the job was opened again'))[0]).toContain('Counted since the job was marked done, to be counted again: 10 × Helio 440 W panel at Main warehouse');

    const b = await accepted(second);
    await db.jobEquipment.deleteMany({ where: { orderId: a } });
    await count(store, { [inverter]: 1 });
    await list(b, inverter, 1);
    await markJobDone(ops(), { orderId: b });
    expect(await markJobNotDone(ops(), { orderId: b })).toMatchObject({ countAgain: false });
    expect(await notes(b, 'Stock after the job was opened again')).toEqual(['Held for the job again at Main warehouse: 1 × Corona 6 kW inverter']);
  });
});

describe('a job that is closed', () => {
  it('no longer says what is to order: its goods are settled', async () => {
    const a = await accepted();
    await list(a, panel, 10);
    // Nothing is in stock: all ten are to order, and the job waits for them.
    expect(await view(a)).toMatchObject({ state: 'TO_ORDER', closed: null });
    expect(await goodsItem(a)).toMatchObject({ label: 'Goods', done: false });
    expect((await listOpsJobs(ops(), 'IN_PROGRESS')).find((j) => j.orderId === a)).toMatchObject({ supply: 'TO_ORDER', openItems: expect.arrayContaining(['Goods']) });

    // Installed all the same, with goods that never went through the CRM: nobody orders for it now.
    await markJobDone(ops(), { orderId: a });
    expect((await view(a)).closed).toBe('DONE');
    expect(await goodsItem(a)).toEqual({ key: 'purchase', label: 'Goods', done: true, detail: 'Settled when the job was marked done' });
    expect((await listOpsJobs(ops(), 'INSTALLED')).find((j) => j.orderId === a)!.openItems).not.toContain('Goods');
    // Open again, it waits for its goods as before.
    await markJobNotDone(ops(), { orderId: a });
    expect(await view(a)).toMatchObject({ state: 'TO_ORDER', closed: null });
    expect(await goodsItem(a)).toMatchObject({ done: false });

    // A cancelled order has let go of its goods.
    await cancelOrder(as(w.manager, w.clock), { orderId: a, note: 'The customer changed their mind', refundStatus: 'NOT_REQUIRED' });
    expect((await view(a)).closed).toBe('CANCELLED');
    expect(await goodsItem(a)).toEqual({ key: 'purchase', label: 'Goods', done: true, detail: 'Released when the order was cancelled' });
  });
});

describe('a quote marked as sent by mistake', () => {
  const stageOf = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { stage: true, quotedAt: true } }));

  it('has not gone to the customer: the order is no longer "Proposal sent", and the version can be changed again', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    expect(await stageOf(orderId)).toMatchObject({ stage: 'PROPOSAL_SENT', quotedAt: expect.any(Date) });
    await markQuoteNotSent(sam(), { quoteId: quoteId! });
    expect(await db.quote.findUniqueOrThrow({ where: { id: quoteId! } })).toMatchObject({ sentAt: null, sentVia: null });
    const back = await stageOf(orderId);
    expect(back.quotedAt).toBeNull();
    expect(back.stage).not.toBe('PROPOSAL_SENT');
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: { endsWith: 'marked as not sent after all' } } })).toMatchObject({ type: 'QUOTE' });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'quote.unsent' } })).toMatchObject({ orderId, summary: 'BLV-2026-00001: quote v1 marked as not sent after all' });
    // Not twice.
    await expect(markQuoteNotSent(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: 'This version is not marked as sent.' });
    // It is a draft again: its figures can be corrected, and it can go out.
    await updateQuote(sam(), { quoteId: quoteId!, title: '6.6 kW', dcWatts: 6600, storageWh: null, totalCents: 880_000, depositCents: 88_000, notes: '' });
    await markQuoteSent(sam(), { quoteId: quoteId! });
    expect((await stageOf(orderId)).stage).toBe('PROPOSAL_SENT');
  });

  it('stays sent where it did go out, and while a later step stands on it', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    // What went out in an e-mail from the CRM, or what Pylon reports, is a fact.
    await db.quote.update({ where: { id: quoteId! }, data: { sentVia: 'EMAIL' } });
    await expect(markQuoteNotSent(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('in an e-mail from the CRM') });
    await db.quote.update({ where: { id: quoteId! }, data: { sentVia: 'PYLON' } });
    await expect(markQuoteNotSent(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Pylon reports') });
    await db.quote.update({ where: { id: quoteId! }, data: { sentVia: 'MANUAL' } });
    // The customer's acceptance stands on it: that is taken back first.
    await acceptQuote(sam(), { quoteId: quoteId! });
    await expect(markQuoteNotSent(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('the one the customer accepted') });
    await markQuoteNotAccepted(sam(), { quoteId: quoteId! });
    // So does a signed copy of this version.
    const contract = await archiveContract(sam(), { orderId, quoteId: quoteId!, signedOn: parseDateOnly('2026-11-09'), files: [await staged(pdf('signed'), 'signed.pdf')] });
    await expect(markQuoteNotSent(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('signed copy') });
    await voidContract(sam(), { contractId: contract.id, reason: 'Wrong file' });
    // Another salesperson has no hand in it.
    await expect(markQuoteNotSent(as(w.alex, w.clock), { quoteId: quoteId! })).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|not_found/) });
    await markQuoteNotSent(sam(), { quoteId: quoteId! });
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).quotedAt).toBeNull();
  });
});

describe('a quote marked as accepted by mistake', () => {
  it('is not the accepted one any more, unless a deposit or a signed copy says which version it was', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    await acceptQuote(sam(), { quoteId: quoteId! });
    await markQuoteNotAccepted(sam(), { quoteId: quoteId! });
    expect((await db.quote.findUniqueOrThrow({ where: { id: quoteId! } })).isAccepted).toBe(false);
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: { endsWith: 'marked as not accepted after all' } } })).toMatchObject({ type: 'QUOTE' });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'quote.unaccept' } })).toMatchObject({ orderId, summary: 'BLV-2026-00001: quote v1 marked as not accepted after all' });
    await expect(markQuoteNotAccepted(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: 'This version is not marked as the one the customer accepted.' });

    // The deposit on record is for the version the customer accepted: it is withdrawn first.
    const deposit = await submitDeposit(sam(), { orderId, amountCents: 90_000, method: 'BANK_TRANSFER', files: [await staged(pdf('proof'), 'transfer.pdf')] });
    expect((await db.quote.findUniqueOrThrow({ where: { id: quoteId! } })).isAccepted).toBe(true);
    await expect(markQuoteNotAccepted(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('A deposit is on record') });
    await withdrawDeposit(sam(), { depositId: deposit.id });
    // And so is a signed copy.
    const contract = await archiveContract(sam(), { orderId, quoteId: quoteId!, signedOn: parseDateOnly('2026-11-09'), files: [await staged(pdf('signed'), 'signed.pdf')] });
    await expect(markQuoteNotAccepted(sam(), { quoteId: quoteId! })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('signed copy') });
    await voidContract(sam(), { contractId: contract.id, reason: 'Wrong file' });
    await acceptQuote(sam(), { quoteId: quoteId! });
    await markQuoteNotAccepted(sam(), { quoteId: quoteId! });
    expect((await db.quote.findUniqueOrThrow({ where: { id: quoteId! } })).isAccepted).toBe(false);
  });
});

describe('a version that was accepted although nobody had marked it as sent', () => {
  const draft = (orderId: string, title: string) => createQuote(sam(), { orderId, title, dcWatts: 6600, storageWh: null, totalCents: 900_000, depositCents: 90_000, notes: '' });
  const quote = (id: string) => db.quote.findUniqueOrThrow({ where: { id } });
  const order = (id: string) => db.order.findUniqueOrThrow({ where: { id } });

  it('counts as sent from then on, and is a draft again when the acceptance is taken back', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const v1 = await draft(orderId, '6.6 kW');
    await acceptQuote(sam(), { quoteId: v1.id });
    // The customer has what they accept. How it reached them nobody said.
    expect(await quote(v1.id)).toMatchObject({ isAccepted: true, sentAt: w.clock.now(), sentVia: null });
    expect(await order(orderId)).toMatchObject({ stage: 'PROPOSAL_SENT', quotedAt: w.clock.now() });
    expect((await orderStatuses(db, [orderId], w.clock.now())).get(orderId)).toMatchObject({ key: 'DEPOSIT_DUE' });
    // One press, one line on the timeline.
    expect((await db.activity.findMany({ where: { orderId, type: 'QUOTE' }, orderBy: { createdAt: 'asc' } })).map((a) => a.summary)).toEqual([expect.stringMatching(/^Quote v1/), expect.stringMatching(/marked as the version the customer accepted$/)]);
    await expect(markQuoteNotSent(sam(), { quoteId: v1.id })).rejects.toMatchObject({ code: 'conflict' });

    await markQuoteNotAccepted(sam(), { quoteId: v1.id });
    expect(await quote(v1.id)).toMatchObject({ isAccepted: false, acceptedAt: null, sentAt: null, sentVia: null });
    expect(await order(orderId)).toMatchObject({ stage: 'DESIGN', quotedAt: null });
  });

  it('is a draft again when another version is the accepted one after all, and the order stays quoted by the first that went out', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    const { quotedAt } = await order(orderId);
    w.clock.advanceMinutes(1);
    const v2 = await draft(orderId, '8.8 kW');
    await acceptQuote(sam(), { quoteId: v2.id });
    expect(await order(orderId)).toMatchObject({ stage: 'PROPOSAL_SENT', quotedAt });
    await acceptQuote(sam(), { quoteId: quoteId! });
    expect(await quote(v2.id)).toMatchObject({ isAccepted: false, sentAt: null });
    // The first one was sent by a person's word, and stays that.
    await markQuoteNotAccepted(sam(), { quoteId: quoteId! });
    expect(await quote(quoteId!)).toMatchObject({ isAccepted: false, sentAt: quotedAt, sentVia: 'MANUAL' });
    expect(await order(orderId)).toMatchObject({ quotedAt });
  });

  it('stays sent once it did go out, and when the customer signed it', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const v1 = await draft(orderId, '6.6 kW');
    await acceptQuote(sam(), { quoteId: v1.id });
    const at = w.clock.now();
    w.clock.advanceMinutes(1);
    await db.$transaction(async (tx) => markQuoteSentInTx(tx, sam(), (await loadOrderState(tx, orderId))!, v1.id, { via: 'PYLON' }));
    expect(await quote(v1.id)).toMatchObject({ sentAt: at, sentVia: 'PYLON' });
    await markQuoteNotAccepted(sam(), { quoteId: v1.id });
    expect(await quote(v1.id)).toMatchObject({ isAccepted: false, sentAt: at, sentVia: 'PYLON' });
    expect(await order(orderId)).toMatchObject({ stage: 'PROPOSAL_SENT', quotedAt: at });
  });
});

describe('what the CRM writes about these steps', () => {
  it('reads in Chinese', () => {
    const { retell } = recordsTranslator('zh');
    expect(retell('Back on the shelf at Main warehouse, held for the job: 6 × Helio 440 W panel\nMain warehouse was counted since they were said to have left: count them there again.')).toBe(
      '回到 Main warehouse 的货架，留给工单：6 × Helio 440 W panel\nMain warehouse 在这批货记为出库之后盘点过：请在那里重新盘点。',
    );
    expect(retell('No longer taken from stock to replace them: 2 × Helio 440 W panel')).toBe('不再从库存里取来补的：2 × Helio 440 W panel');
    expect(retell('BLV-2026-00001: not sent to the site after all, back at Main warehouse: 6 × Helio 440 W panel')).toBe('BLV-2026-00001：其实没送去现场，回到 Main warehouse：6 × Helio 440 W panel');
    expect(retell('BLV-2026-00001: not brought to the customer after all, back at Main warehouse: 6 × Helio 440 W panel')).toBe('BLV-2026-00001：其实没送到客户家，回到 Main warehouse：6 × Helio 440 W panel');
    expect(retell('BLV-2026-00001: not damaged or lost after all, back at Main warehouse: 2 × Helio 440 W panel')).toBe('BLV-2026-00001：其实没有损坏或丢失，回到 Main warehouse：2 × Helio 440 W panel');
    // The messages the page says, built from whole sentences, with a warehouse named in Chinese.
    expect(retell('They are held for the job at 悉尼仓 again. Count them there again: the warehouse was counted since they were said to have left.')).toBe('这批货重新在悉尼仓留给工单。请在那里重新盘点：这批货记为出库之后，仓库盘点过。');
    expect(retell('The job is open again. The customer has already received the thank-you e-mail that asks for the balance: let them know. A warehouse was counted while its goods were booked as used: the timeline says what to count again.')).toBe(
      '工单重新打开了。客户已经收到请付尾款的感谢信：请告知客户。这张工单的货记为已用期间，有仓库盘点过：要重新盘点哪些，时间线上写着。',
    );
    expect(retell('Counted since the job was marked done, to be counted again: 10 × Helio 440 W panel at Main warehouse')).toBe('安装完成之后盘点过，要重新盘点：10 × Helio 440 W panel（Main warehouse）');
    expect(retell('The list is to be checked against the quote again.\nGoods: Still missing')).toBe('清单要重新对照报价单核对。\n货：还缺货');
    expect(retell('BLV-2026-00001: the list is to be checked against the quote after all')).toBe('BLV-2026-00001：清单要重新对照报价单核对');
    expect(retell('Settled when the job was marked done')).toBe('安装完成时已结清');
    expect(retell('Released when the order was cancelled')).toBe('订单取消时已放回');
    expect(retell('BLV-2026-00001: quote v2 marked as not sent after all')).toBe('BLV-2026-00001：报价第 2 版其实没发');
    // On the timeline the version comes with its figures, in the audit log by its number alone.
    expect(retell('Quote v2: 6.6 kW, $9,000.00 marked as not sent after all')).toBe('其实没发：报价第 2 版：6.6 kW, $9,000.00');
    expect(retell('Quote v2: 6.6 kW, $9,000.00 marked as not accepted after all')).toBe('客户其实没接受：报价第 2 版：6.6 kW, $9,000.00');
    expect(retell('BLV-2026-00001: quote v2 marked as not accepted after all')).toBe('BLV-2026-00001：报价第 2 版客户其实没接受');
    expect(retell('Main warehouse is no longer in use. Switch it on again first.')).toBe('Main warehouse 已停用。请先重新启用。');
  });
});
