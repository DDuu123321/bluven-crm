// Following customers up, as it is recorded and read back: what is said with one press, taking it
// back, a proposal that is changed, orders that rested, the rhythm from the settings, the list of
// orders, the morning's notification and the idle rules. How the count goes is in domain.followups.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptQuote,
  addActivity,
  archiveContract,
  createQuote,
  createTask,
  deleteQuote,
  getSettings,
  holdOrder,
  inTx,
  lastFollowUp,
  listPipelineOrders,
  logActivity,
  markLost,
  markQuoteNotAccepted,
  markQuoteNotSent,
  markQuoteSent,
  moveFollowUp,
  orderStatuses,
  parseDateOnly,
  pipelineCounts,
  recordChangedProposalSent,
  recordFollowUp,
  restoreLost,
  resumeOrder,
  runFollowUpReminders,
  runHoldExpiry,
  runIdleRules,
  salesWorkbench,
  setIntent,
  submitDeposit,
  systemCtx,
  undoFollowUp,
  updateSettings,
  voidContract,
  type OrderListFilters,
} from '../src';
import { recordsTranslator } from '../src/i18n/records';
import { as, makeUser, pdf, resetDb, staged, testDb } from './helpers';
import { makeWorld, orderAt, type Upto, type World } from './setup-order';

const db = testDb();
let w: World;
let seq = 0;
const sam = () => as(w.sam, w.clock);
const system = () => systemCtx(db, 'System', w.clock.now);
/** Another customer at another address, so that no two orders are taken for the same job. */
const another = async (upto: Upto) => (await orderAt(w, upto, { firstName: `Person${++seq}`, lastName: 'Test', phone: `0400 ${String(100 + seq)} 200`, email: `person${seq}@example.com`, address: `${seq} Test St` })).orderId;
const order = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const stage = async (id: string) => (await order(id)).stage;
const statusOf = async (id: string) => (await orderStatuses(db, [id], w.clock.current)).get(id)!;
/** How the follow-ups stand, with the days written the way they are read. */
const standing = async (id: string) => {
  const f = (await statusOf(id)).followUp;
  return f && { ...f, on: f.on.toISOString().slice(0, 10), chosenOn: f.chosenOn?.toISOString().slice(0, 10) ?? null };
};
const press = (orderId: string, result: string, more: { note?: string; nextOn?: string } = {}) => recordFollowUp(sam(), { orderId, result, note: more.note, nextOn: more.nextOn ? parseDateOnly(more.nextOn) : null });
const said = async (orderId: string) => (await db.activity.findMany({ where: { orderId, type: 'FOLLOW_UP' }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] })).map((a) => a.summary);
const version = (orderId: string, title = '9.9 kW') => createQuote(sam(), { orderId, title, dcWatts: 9900, storageWh: null, totalCents: 1_200_000, depositCents: 120_000, notes: '' });

// The world begins on Tuesday 10 November 2026, at noon where the business is.
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  seq = 0;
});

describe('following a customer up', () => {
  it('counts the follow-ups, names the next day, and asks for a decision after the third without an answer', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    expect(await statusOf(orderId)).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'CUSTOMER', detail: 'Just sent, waiting for an answer' });
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-12', due: false, tries: 0 });

    w.clock.advanceDays(2); // Thursday
    expect(await statusOf(orderId)).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'SALES', detail: 'No answer for 2 days' });
    await press(orderId, 'NO_ANSWER');
    // Friday, Monday, Tuesday: the third working day.
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-17', due: false, tries: 1, left: 2 });
    await expect(press(orderId, 'GO_ON')).rejects.toMatchObject({ code: 'conflict', message: 'There is nothing to decide on this order now.' });

    w.clock.advanceDays(5);
    await press(orderId, 'NO_ANSWER', { note: 'The voicemail is full.' });
    w.clock.advanceDays(3);
    await press(orderId, 'NO_ANSWER');
    expect(await standing(orderId)).toMatchObject({ next: 'DECIDE', on: '2026-11-25', due: false, tries: 3, left: 0 });
    w.clock.advanceDays(5);
    expect(await statusOf(orderId)).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'SALES', detail: 'No answer for 15 days · followed up 3 times' });

    await press(orderId, 'GO_ON');
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', due: true, tries: 3, left: 3 });
    expect(await said(orderId)).toEqual(['Followed up: no answer', 'Followed up: no answer', 'Followed up: no answer', 'Decided to go on following up']);
    expect((await db.activity.findFirstOrThrow({ where: { orderId, type: 'FOLLOW_UP', body: { not: '' } } })).body).toBe('The voicemail is full.');
  });

  it('is work on the order, and the first contact with the customer when there was none', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    expect(await order(orderId)).toMatchObject({ firstContactedAt: null });
    w.clock.advanceDays(1);
    await press(orderId, 'NO_ANSWER');
    expect(await order(orderId)).toMatchObject({ stage: 'FOLLOW_UP', firstContactedAt: w.clock.current, lastStaffActivityAt: w.clock.current });
    expect(await statusOf(orderId)).toMatchObject({ holder: 'CUSTOMER', detail: 'Contacted once · no answer yet' });
    expect((await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'order.follow_up' } })).summary).toBe('BLV-2026-00001: followed up: no answer');
  });

  it('takes the day that was agreed with the customer, from tomorrow until the managers would be told', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    for (const day of ['2026-11-09', '2026-11-10']) await expect(press(orderId, 'TALKED', { nextOn: day })).rejects.toMatchObject({ fieldErrors: { nextOn: 'Choose a date after today.' } });
    await expect(press(orderId, 'TALKED', { nextOn: '2026-11-18' })).rejects.toMatchObject({ fieldErrors: { nextOn: 'Choose a day within the next 7 days. What is to rest for longer is put on hold.' } });
    expect(await said(orderId)).toEqual([]);

    await press(orderId, 'TALKED', { nextOn: '2026-11-17' });
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-17', chosenOn: '2026-11-17', due: false, tries: 0, times: 1 });
    expect(await said(orderId)).toEqual(['Followed up: spoke with the customer · next contact on 17 Nov 2026']);

    // Another day, without having been in touch: planning, which is no work on the order.
    w.clock.advanceDays(1);
    await moveFollowUp(sam(), { orderId, nextOn: parseDateOnly('2026-11-13') });
    expect(await standing(orderId)).toMatchObject({ on: '2026-11-13', chosenOn: '2026-11-13', times: 1 });
    expect((await order(orderId)).lastStaffActivityAt).not.toEqual(w.clock.current);
    await expect(moveFollowUp(sam(), { orderId, nextOn: null })).rejects.toMatchObject({ fieldErrors: { nextOn: 'Choose the day.' } });
    await expect(moveFollowUp(sam(), { orderId, nextOn: parseDateOnly('2026-11-30') })).rejects.toMatchObject({ code: 'validation' });
  });

  it('is for whoever works on the order, at the step it is for', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    await expect(press(orderId, 'TALKED')).rejects.toMatchObject({ code: 'conflict', message: 'The order has moved on since this page was opened. Reload the page.' });
    for (const made of ['MOVED', 'AGAIN', 'MAYBE']) await expect(press(orderId, made)).rejects.toMatchObject({ code: 'validation', message: 'Choose how it went.' });
    await expect(press(orderId, 'NO_ANSWER', { note: 'x'.repeat(2001) })).rejects.toMatchObject({ fieldErrors: { note: 'Use at most 2,000 characters.' } });
    await expect(recordFollowUp(as(w.alex, w.clock), { orderId, result: 'NO_ANSWER' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(recordFollowUp(as(w.ops, w.clock), { orderId, result: 'NO_ANSWER' })).rejects.toMatchObject({ code: expect.stringMatching(/not_found|forbidden/) as unknown });
    await recordFollowUp(as(w.manager, w.clock), { orderId, result: 'NO_ANSWER' });
    expect(await said(orderId)).toHaveLength(1);

    const fresh = await another('ASSIGNED');
    await expect(press(fresh, 'NO_ANSWER')).rejects.toMatchObject({ code: 'conflict' });
    const paid = await another('DEPOSIT_PAID');
    await expect(press(paid, 'NO_ANSWER')).rejects.toMatchObject({ code: 'conflict' });
    await expect(moveFollowUp(sam(), { orderId: paid, nextOn: parseDateOnly('2026-11-12') })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('goes by the calls and letters on the timeline as well', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(1); // Wednesday
    await logActivity(sam(), { orderId, type: 'CALL', body: 'Voicemail.', direction: 'outbound', outcome: 'no_answer' });
    expect(await standing(orderId)).toMatchObject({ tries: 1, on: '2026-11-16' });
    // Said with a press as well, on the same day: it was one call.
    await press(orderId, 'NO_ANSWER');
    expect(await standing(orderId)).toMatchObject({ tries: 1, on: '2026-11-16' });

    const { customerId } = await order(orderId);
    const letter = (payload: Record<string, unknown>) => inTx(db, (tx) => addActivity(tx, systemCtx(db, 'Jane Smith', w.clock.now), { customerId, orderId, type: 'EMAIL_IN', summary: 'Email from Jane Smith: Re: Proposal', payload }));
    w.clock.advanceDays(1);
    await letter({ automatic: true });
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', tries: 1 });
    await letter({});
    expect(await statusOf(orderId)).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'SALES', detail: 'The customer wrote on 12 Nov 2026, not answered yet' });
    expect(await standing(orderId)).toMatchObject({ next: 'ANSWER', on: '2026-11-12', due: true, tries: 0 });
    // A letter that needs no answer is settled by putting the next contact on a day.
    await moveFollowUp(sam(), { orderId, nextOn: parseDateOnly('2026-11-18') });
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-18', due: false, tries: 0 });
  });
});

describe('taking back what was said', () => {
  it('puts the count, the next day and the first contact back, one entry at a time', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    w.clock.advanceDays(1);
    expect(await lastFollowUp(db, orderId)).toBeNull();
    const first = await press(orderId, 'NO_ANSWER', { note: 'Wrong order.' });
    w.clock.advanceMinutes(5);
    const second = await press(orderId, 'TALKED', { nextOn: '2026-11-16' });
    expect(await lastFollowUp(db, orderId)).toEqual({ id: second.id, summary: 'Followed up: spoke with the customer · next contact on 16 Nov 2026', note: '', at: w.clock.current, by: 'Sam Sales' });
    await expect(undoFollowUp(sam(), { orderId, entryId: first.id })).rejects.toMatchObject({ code: 'conflict', message: 'Only what was said last can be taken back. Reload the page.' });
    await expect(undoFollowUp(as(w.alex, w.clock), { orderId, entryId: second.id })).rejects.toMatchObject({ code: 'not_found' });

    await undoFollowUp(sam(), { orderId, entryId: second.id });
    expect(await standing(orderId)).toMatchObject({ times: 1, tries: 1, chosenOn: null, on: '2026-11-16' });
    expect(await lastFollowUp(db, orderId)).toMatchObject({ id: first.id, note: 'Wrong order.' });
    await undoFollowUp(sam(), { orderId, entryId: first.id });
    expect(await standing(orderId)).toMatchObject({ times: 0, on: '2026-11-10', due: true });
    expect((await order(orderId)).firstContactedAt).toBeNull();
    expect(await lastFollowUp(db, orderId)).toBeNull();
    await expect(undoFollowUp(sam(), { orderId, entryId: first.id })).rejects.toMatchObject({ code: 'conflict' });

    // The timeline keeps both, and says so.
    const lines = await said(orderId);
    expect(lines).toEqual(['Followed up: no answer · taken back', 'Followed up: spoke with the customer · next contact on 16 Nov 2026 · taken back']);
    expect(lines.map((line) => recordsTranslator('zh').retell(line))).toEqual(['跟进：没联系上 · 已撤回', '跟进：联系上了 · 下次联系 2026年11月16日 · 已撤回']);
  });
});

describe('a proposal the customer wants changed', () => {
  it('brings the order back to the design, and out of it when the next version has gone to them', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(2);
    const wish = await press(orderId, 'CHANGES', { note: 'Panels on the north side only.' });
    expect(await stage(orderId)).toBe('DESIGN');
    expect(await statusOf(orderId)).toMatchObject({ key: 'DESIGN', holder: 'SALES', detail: 'The customer wants changes: version 2', design: { version: 2, again: true, onRecord: false } });
    // It was the wrong order: back to where it was, with the follow-up that was due.
    await undoFollowUp(sam(), { orderId, entryId: wish.id });
    expect(await stage(orderId)).toBe('PROPOSAL_SENT');
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-12', due: true, tries: 0 });

    // Changed without another size or price: Pylon reports no new version, so a press records it.
    await press(orderId, 'CHANGES');
    const sent = await recordChangedProposalSent(sam(), { orderId });
    expect(sent.version).toBe(2);
    expect(await db.quote.findUniqueOrThrow({ where: { id: sent.id } })).toMatchObject({ title: '6.6 kW', dcWatts: 6600, totalCents: 900_000, depositCents: 90_000, sentVia: 'MANUAL', sentAt: w.clock.current, changesWantedAt: null });
    expect(await stage(orderId)).toBe('PROPOSAL_SENT');
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-16', due: false, tries: 0, times: 0 });
    // The wish was met with that version: there is nothing to take back any more, and nothing to send.
    expect(await lastFollowUp(db, orderId)).toBeNull();
    await expect(recordChangedProposalSent(sam(), { orderId })).rejects.toMatchObject({ code: 'conflict' });

    // It had not gone out after all: still to be sent, and it is on record now.
    await markQuoteNotSent(sam(), { quoteId: sent.id });
    expect(await stage(orderId)).toBe('DESIGN');
    await expect(recordChangedProposalSent(sam(), { orderId })).rejects.toMatchObject({ message: 'Version 2 is on record and has not gone to the customer yet. Mark that one as sent.' });
    await markQuoteSent(sam(), { quoteId: sent.id });
    expect(await stage(orderId)).toBe('PROPOSAL_SENT');
    expect((await db.activity.findMany({ where: { orderId, type: 'STAGE_CHANGE' }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] })).map((a) => a.summary.replace('Stage changed from ', '')).slice(2)).toEqual([
      // It went out for the first time, and then once for each of the steps above.
      'Design to Proposal sent',
      'Proposal sent to Design',
      'Design to Proposal sent',
      'Proposal sent to Design',
      'Design to Proposal sent',
      'Proposal sent to Design',
      'Design to Proposal sent',
    ]);
  });

  it('is being worked on again as soon as a newer version is on record', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(1);
    const second = await version(orderId);
    expect(await stage(orderId)).toBe('DESIGN');
    expect(await statusOf(orderId)).toMatchObject({ detail: 'Version 2 is not sent yet', design: { version: 2, onRecord: true } });
    await deleteQuote(sam(), { quoteId: second.id });
    expect(await stage(orderId)).toBe('PROPOSAL_SENT');

    const third = await version(orderId, '13.2 kW');
    expect(await stage(orderId)).toBe('DESIGN');
    // The customer takes the first one after all: nothing is left to design.
    await acceptQuote(sam(), { quoteId: quoteId! });
    expect(await stage(orderId)).toBe('PROPOSAL_SENT');
    expect(await statusOf(orderId)).toMatchObject({ key: 'DEPOSIT_DUE', label: 'Accepted, deposit due', detail: 'Said yes on 11 Nov 2026' });
    await markQuoteNotAccepted(sam(), { quoteId: quoteId! });
    expect(await stage(orderId)).toBe('DESIGN');
    await markQuoteSent(sam(), { quoteId: third.id });
    expect(await stage(orderId)).toBe('PROPOSAL_SENT');
  });

  it('is accepted whatever was said before, also when they had wanted it changed', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(1);
    await press(orderId, 'THINKING');
    w.clock.advanceDays(1);
    await press(orderId, 'CHANGES');
    expect(await stage(orderId)).toBe('DESIGN');
    w.clock.advanceDays(1); // Friday
    await acceptQuote(sam(), { quoteId: quoteId! });
    expect(await stage(orderId)).toBe('PROPOSAL_SENT');
    expect(await statusOf(orderId)).toMatchObject({ key: 'DEPOSIT_DUE', holder: 'CUSTOMER', detail: 'Said yes on 13 Nov 2026' });
    // Three working days from Friday, when they said yes.
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-18', accepted: true, tries: 0 });
  });

  it('can be said yes to, which leaves the deposit to ask about', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(1);
    await press(orderId, 'AGREED');
    expect(await statusOf(orderId)).toMatchObject({ key: 'DEPOSIT_DUE', holder: 'CUSTOMER', detail: 'Said yes on 11 Nov 2026' });
    w.clock.advanceDays(5); // Monday, the third working day
    expect((await salesWorkbench(sam())).todo[0]!.actions).toEqual([{ key: 'followUp', urgent: false, title: 'Ask about the deposit', detail: 'Said yes on 11 Nov 2026' }]);
  });

  it('is not put back to the time before it', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    await press(orderId, 'CHANGES');
    await expect(setIntent(sam(), { orderId, intent: 'FOLLOW_UP' })).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('the signed copy', () => {
  const file = async (orderId: string, quoteId: string, name = 'signed.pdf') => archiveContract(sam(), { orderId, quoteId, signedOn: parseDateOnly('2026-11-10'), files: [await staged(pdf(`${name} ${orderId}`), name)], replaceExisting: true });
  const letter = async (orderId: string) => {
    const { customerId } = await order(orderId);
    await inTx(db, (tx) => addActivity(tx, systemCtx(db, 'Jane Smith', w.clock.now), { customerId, orderId, type: 'EMAIL_IN', summary: 'Email from Jane Smith: Re: Proposal', payload: {} }));
  };

  it('on file is the yes of the customer: it settles the letter it came with, and leaves the deposit to wait for', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(1);
    await letter(orderId);
    expect(await statusOf(orderId)).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'SALES', detail: 'The customer wrote on 11 Nov 2026, not answered yet' });
    w.clock.advanceMinutes(30);
    await file(orderId, quoteId!);
    expect(await statusOf(orderId)).toMatchObject({ key: 'DEPOSIT_DUE', label: 'Accepted, deposit due', holder: 'CUSTOMER', detail: 'Said yes on 11 Nov 2026' });
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-11-16', due: false, accepted: true, tries: 0 });
    expect((await salesWorkbench(sam())).todo).toEqual([]);

    // The deposit with the picture of its transfer: now it waits for the salesperson, to be pushed.
    await submitDeposit(sam(), { orderId, amountCents: 90_000, method: 'BANK_TRANSFER', files: [await staged(pdf('proof'), 'transfer.pdf')] });
    expect(await statusOf(orderId)).toMatchObject({ key: 'TO_HAND_OVER', label: 'Deposit paid, to push', holder: 'SALES' });
  });

  it('settles a letter also where the customer had said yes before it', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(1);
    await press(orderId, 'AGREED');
    w.clock.advanceDays(1);
    await letter(orderId);
    expect(await statusOf(orderId)).toMatchObject({ key: 'DEPOSIT_DUE', holder: 'SALES' });
    w.clock.advanceMinutes(30);
    await file(orderId, quoteId!);
    expect(await statusOf(orderId)).toMatchObject({ key: 'DEPOSIT_DUE', holder: 'CUSTOMER', detail: 'Said yes on 12 Nov 2026' });
  });

  it('taken off again leaves the order where it was: with the proposal in front of the customer', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(1);
    await file(orderId, quoteId!, 'of-somebody-else.pdf');
    const contract = await db.contract.findFirstOrThrow({ where: { orderId } });
    await voidContract(sam(), { contractId: contract.id, reason: 'Wrong file' });
    expect(await statusOf(orderId)).toMatchObject({ key: 'PROPOSAL_SENT' });
    expect(await db.quote.findFirstOrThrow({ where: { orderId } })).toMatchObject({ isAccepted: false, acceptedAt: null });
  });
});

describe('an order that rested', () => {
  it('is followed up from the beginning when it comes back, unless it rested for less than a day', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    w.clock.advanceDays(2);
    await press(orderId, 'NO_ANSWER');
    await holdOrder(sam(), { orderId, until: parseDateOnly('2026-12-01') });
    expect(await statusOf(orderId)).toMatchObject({ key: 'ON_HOLD', followUp: null });
    await expect(press(orderId, 'NO_ANSWER')).rejects.toMatchObject({ code: 'conflict', message: 'Take the order off hold first.' });
    await expect(moveFollowUp(sam(), { orderId, nextOn: parseDateOnly('2026-11-13') })).rejects.toMatchObject({ code: 'conflict' });
    // Pressed by mistake: the count goes on.
    await resumeOrder(sam(), { orderId });
    expect(await standing(orderId)).toMatchObject({ tries: 1, on: '2026-11-17', againSince: null });

    await holdOrder(sam(), { orderId, until: parseDateOnly('2026-12-01') });
    w.clock.advanceDays(19);
    expect(await runHoldExpiry(system())).toEqual({ resumed: 1 });
    expect(await statusOf(orderId)).toMatchObject({ key: 'PROPOSAL_SENT', holder: 'SALES', detail: 'Active again since 1 Dec 2026' });
    expect(await standing(orderId)).toMatchObject({ next: 'CONTACT', on: '2026-12-01', due: true, tries: 0 });
    // The follow-up says it. A task that says the same is not made, and it is not for anybody to take back.
    expect(await db.task.count({ where: { orderId } })).toBe(0);
    expect(await lastFollowUp(db, orderId)).toBeNull();
    expect((await said(orderId)).at(-1)).toBe('Hold ended: the follow-up date has arrived');
  });

  it('is followed up again when it had been given up', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const reason = await db.lostReason.findFirstOrThrow();
    await markLost(sam(), { orderId, reasonId: reason.id });
    w.clock.advanceDays(3);
    await restoreLost(sam(), { orderId });
    expect(await statusOf(orderId)).toMatchObject({ key: 'FOLLOW_UP', holder: 'SALES', detail: 'Active again since 13 Nov 2026' });
  });

  it('has a task of its own where the customer is not followed up', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await setIntent(sam(), { orderId, intent: 'DESIGN' });
    await holdOrder(sam(), { orderId, until: parseDateOnly('2026-11-16') });
    w.clock.advanceDays(6);
    await runHoldExpiry(system());
    expect(await db.task.findMany({ where: { orderId }, select: { kind: true, status: true } })).toEqual([{ kind: 'HOLD_ENDED', status: 'OPEN' }]);
    expect(await said(orderId)).toEqual([]);
  });
});

describe('the rhythm', () => {
  it('is what an administrator sets, within the days after which the managers hear of an idle order', async () => {
    const admin = await makeUser(['ADMIN']);
    const rest = { idle: { remindOwnerDays: 5, remindManagerDays: 8, returnToPoolDays: 10 }, defaultDepositPercent: 10 };
    expect((await getSettings(db)).followUp).toEqual({ firstDays: 2, everyDays: 3, decideAfter: 3 });
    await expect(updateSettings(as(admin), { ...rest, followUp: { firstDays: 0, everyDays: 6, decideAfter: 21 } })).rejects.toMatchObject({
      fieldErrors: {
        followUpFirstDays: 'Enter a whole number of working days, at least 1.',
        followUpEveryDays: 'With weekends this can take 10 days. It has to be less than the 8 days after which the manager is reminded.',
        followUpDecideAfter: 'Enter a whole number between 1 and 20.',
      },
    });
    await updateSettings(as(admin), { ...rest, followUp: { firstDays: 1, everyDays: 2, decideAfter: 1 } });
    // What is not sent along stays as it is.
    await updateSettings(as(admin), rest);
    expect((await getSettings(db)).followUp).toEqual({ firstDays: 1, everyDays: 2, decideAfter: 1 });

    const { orderId } = await orderAt(w, 'QUOTED');
    expect(await standing(orderId)).toMatchObject({ on: '2026-11-11', left: 1 });
    w.clock.advanceDays(1);
    await press(orderId, 'NO_ANSWER');
    expect(await standing(orderId)).toMatchObject({ next: 'DECIDE', on: '2026-11-13' });
  });
});

describe('the list of orders', () => {
  it('has the three steps together, and the orders that are to be followed up today', async () => {
    const opened = await another('OPENED');
    const quoted = await another('QUOTED');
    const design = await another('OPENED');
    await setIntent(sam(), { orderId: design, intent: 'DESIGN' });
    await another('DEPOSIT_PAID');
    await another('ASSIGNED');
    const listed = async (filters: OrderListFilters) => (await listPipelineOrders(sam(), filters)).rows.map((o) => o.id).sort();
    expect(await listed({ stage: 'FOLLOWING_UP' })).toEqual([opened, quoted, design].sort());
    expect(await listed({ stage: 'DESIGN' })).toEqual([design]);
    expect(await listed({ due: true })).toEqual([opened]);
    expect(await pipelineCounts(sam())).toMatchObject({ due: 1, stages: { NEW: 1, FOLLOW_UP: 1, DESIGN: 1, PROPOSAL_SENT: 1, DEPOSIT_PAID: 1, PUSHED: 0 } });

    // A reminder whose day has come counts as well, at the design too.
    await createTask(sam(), { orderId: design, title: 'Ask for the roof plan', dueAt: w.clock.current });
    expect(await listed({ due: true })).toEqual([opened, design].sort());
    w.clock.advanceDays(2);
    await press(opened, 'NO_ANSWER');
    expect(await listed({ due: true })).toEqual([quoted, design].sort());
    expect(await listed({ due: true, stage: 'PROPOSAL_SENT' })).toEqual([quoted]);
    expect((await pipelineCounts(sam())).due).toBe(2);
    expect(await pipelineCounts(as(w.alex, w.clock))).toMatchObject({ due: 0 });
    expect((await pipelineCounts(as(w.manager, w.clock), w.sam.id)).due).toBe(2);
  });

  it('agrees with the workbench on what waits and what is to do', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const waiting = (await salesWorkbench(sam())).waiting.find((r) => r.orderId === orderId)!;
    expect(waiting.next).toEqual({ title: 'Follow-up 1', kind: 'FOLLOW_UP', dueOn: parseDateOnly('2026-11-12') });
    w.clock.advanceDays(3);
    const bench = await salesWorkbench(sam());
    expect(bench.waiting).toEqual([]);
    expect(bench.todo.map((r) => r.actions)).toEqual([[{ key: 'followUp', urgent: true, title: 'Follow-up 1', detail: 'No answer for 3 days · was due 12 Nov 2026' }]]);
  });
});

describe('the notification in the morning', () => {
  it('tells everybody once, on working days, how many of their customers are to be followed up', async () => {
    const first = await another('OPENED');
    const second = await another('QUOTED');
    const told = () => db.notification.findMany({ where: { type: 'followup.due' }, orderBy: { createdAt: 'asc' }, select: { userId: true, title: true, body: true, href: true } });
    const run = async (at: string) => {
      w.clock.current = new Date(at);
      return (await runFollowUpReminders(system())).reminded;
    };
    expect(await run('2026-11-10T20:30:00Z')).toBe(0); // Wednesday, half past seven
    expect(await run('2026-11-10T21:05:00Z')).toBe(1);
    expect(await told()).toEqual([{ userId: w.sam.id, title: '1 order to follow up today', body: (await order(first)).orderNo, href: '/orders?due=1' }]);
    expect(await run('2026-11-10T21:15:00Z')).toBe(0);
    expect(await run('2026-11-11T21:05:00Z')).toBe(1); // Thursday: the proposal is due as well
    expect((await told())[1]).toMatchObject({ title: '2 orders to follow up today', body: [(await order(first)).orderNo, (await order(second)).orderNo].join(', ') });
    // What comes up later in the day is on the workbench, and is not announced in the evening.
    expect(await run('2026-11-13T00:30:00Z')).toBe(0); // Friday, half past eleven
    expect(await run('2026-11-13T21:05:00Z')).toBe(0); // Saturday
    expect(await run('2026-11-15T21:05:00Z')).toBe(1); // Monday
  });
});

describe('the idle rules', () => {
  const idle = () => runIdleRules(system());

  it('let an order rest until the day of the next contact, and say nothing twice', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await press(orderId, 'TALKED', { nextOn: '2026-11-17' });
    w.clock.advanceDays(5.1);
    expect(await idle()).toEqual({ ownerReminders: 0, managerReminders: 0, returnedToPool: 0 });
    w.clock.advanceDays(2); // Tuesday 17: the contact is due, and nobody has done anything for a week
    expect(await idle()).toEqual({ ownerReminders: 1, managerReminders: 0, returnedToPool: 0 });
    expect(await db.task.count({ where: { orderId } })).toBe(0);
    w.clock.advanceDays(1);
    expect(await idle()).toEqual({ ownerReminders: 0, managerReminders: 1, returnedToPool: 0 });
  });

  it('still make a task where the customer is not followed up', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await setIntent(sam(), { orderId, intent: 'DESIGN' });
    w.clock.advanceDays(5.1);
    expect((await idle()).ownerReminders).toBe(1);
    expect(await db.task.count({ where: { orderId, kind: 'IDLE' } })).toBe(1);
  });
});
