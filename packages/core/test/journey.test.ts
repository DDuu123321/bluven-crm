import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptHandoff,
  addJobLine,
  addOpsNote,
  askForBalance,
  assignOrders,
  confirmCustomerEmail,
  confirmFinalPayment,
  confirmInstallDate,
  createEquipment,
  createInstaller,
  createPurchaseOrder,
  createQuote,
  createSupplier,
  createTask,
  createWarehouse,
  getHandoffChecklist,
  getOperationsView,
  getOrderTimeline,
  getPurchaseOrder,
  ingestLeads,
  listNotices,
  listOpenNeeds,
  listPipelineOrders,
  logActivity,
  markDelivered,
  markJobDone,
  markPurchaseArrived,
  markQuoteSent,
  openJob,
  parseDateOnly,
  pipelineCounts,
  pushOrder,
  recordStockCount,
  requireOrderView,
  retryNotice,
  returnHandoff,
  sayBalancePaid,
  sendScheduleNotice,
  setHasRebate,
  setIntent,
  setJobEquipment,
  setRebateApplied,
  setRebateReceived,
  submitDeposit,
  systemCtx,
  todayDateOnly,
  updateOpsJob,
  updateProperty,
  uploadDocument,
  type HandoffSnapshot,
  type OpsJobInput,
} from '../src';
import { Clock, as, docType, lead, leadOrigin, makeUser, pdf, png, resetDb, source, staged, stream, testDb, type TestUser } from './helpers';

const db = testDb();
let manager: TestUser, sam: TestUser, alex: TestUser, fin: TestUser, ops: TestUser;
let orderId: string;
let clock: Clock;

const stageOf = async () => (await db.order.findUniqueOrThrow({ where: { id: orderId } })).stage;
const website = async () => (await leadOrigin('bluven_website')).id;

beforeEach(async () => {
  await resetDb();
  clock = new Clock();
  manager = await makeUser(['MANAGER'], 'Morgan Manager');
  sam = await makeUser(['SALES'], 'Sam Sales');
  alex = await makeUser(['SALES'], 'Alex Sales');
  fin = await makeUser(['FINANCE'], 'Fay Finance');
  ops = await makeUser(['OPS'], 'Olly Ops');
  const res = await ingestLeads(systemCtx(db, 'Bluven website', clock.now), [lead()], { sourceId: (await source('bluven-website')).id, requireExternalId: true });
  orderId = res.results[0]!.id!;
});

describe('the journey from a lead to a closed job', () => {
  it('walks every stage, with the right people seeing and doing the right things', async () => {
    // ---- pool: only managers can see it
    expect(await stageOf()).toBe('NEW');
    await expect(requireOrderView(db, as(sam), orderId)).rejects.toMatchObject({ code: 'not_found' });
    await expect(requireOrderView(db, as(ops), orderId)).rejects.toMatchObject({ code: 'not_found' });
    await expect(requireOrderView(db, as(fin), orderId)).rejects.toMatchObject({ code: 'not_found' });
    expect((await requireOrderView(db, as(manager), orderId)).view).toBe('FULL');
    // Nobody opens a job that belongs to nobody.
    await expect(openJob(as(manager, clock), { orderId, leadOriginId: await website() })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Assign') });

    // ---- assignment
    await expect(assignOrders(as(sam), { orderIds: [orderId], ownerId: sam.id })).rejects.toMatchObject({ code: 'forbidden' });
    await assignOrders(as(manager, clock), { orderIds: [orderId], ownerId: sam.id });
    expect((await requireOrderView(db, as(sam), orderId)).view).toBe('FULL');
    await expect(requireOrderView(db, as(alex), orderId)).rejects.toMatchObject({ code: 'not_found' });
    await expect(logActivity(as(alex, clock), { orderId, type: 'NOTE', body: 'sneaky' })).rejects.toMatchObject({ code: 'not_found' });

    // ---- until the job is opened it is only a lead: nothing is worked on
    expect(await stageOf()).toBe('NEW');
    await expect(logActivity(as(sam, clock), { orderId, type: 'CALL', body: 'Rang.', outcome: 'connected' })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Open the job') });
    await expect(uploadDocument(as(sam, clock), { orderId, typeId: (await docType('other')).id, fileName: 'early.pdf', body: stream(pdf('early')) })).rejects.toMatchObject({ code: 'conflict' });
    await expect(createQuote(as(sam, clock), { orderId, title: 'x', dcWatts: 1, storageWh: null, totalCents: 1, depositCents: null, notes: '' })).rejects.toMatchObject({ code: 'conflict' });

    // ---- opening the job: that they came through the website is known. Sam finds that a partner had sent them, and says so.
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { leadOrigin: true } })).toMatchObject({ openedAt: null, leadOrigin: { key: 'bluven_website' } });
    await expect(openJob(as(alex, clock), { orderId, leadOriginId: await website() })).rejects.toMatchObject({ code: 'not_found' });
    clock.advanceMinutes(30);
    await openJob(as(sam, clock), { orderId, leadOriginId: (await leadOrigin('partner')).id, note: 'Alpha Solar' });
    expect(await stageOf()).toBe('FOLLOW_UP');
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { leadOrigin: true } })).toMatchObject({ openedById: sam.id, leadOrigin: { key: 'partner' }, leadOriginNote: 'Alpha Solar' });
    await expect(openJob(as(sam, clock), { orderId, leadOriginId: await website() })).rejects.toMatchObject({ code: 'conflict', message: 'This job is already open.' });

    // ---- following up: a note is not contact; a call is
    await logActivity(as(sam, clock), { orderId, type: 'NOTE', body: 'Will call after lunch.' });
    clock.advanceMinutes(90);
    await logActivity(as(sam, clock), { orderId, type: 'CALL', body: 'Discussed a 6.6 kW system with battery.', outcome: 'connected' });
    expect(await stageOf()).toBe('FOLLOW_UP');
    const afterCall = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(afterCall.firstContactedAt!.getTime() - afterCall.assignedAt!.getTime()).toBe(120 * 60_000);
    await createTask(as(sam, clock), { orderId, title: 'Send proposal', dueAt: new Date(clock.current.getTime() + 86_400_000) });

    // ---- the customer wants a proposal: design. It can be taken back for as long as nothing has gone out.
    await setIntent(as(sam, clock), { orderId, intent: 'DESIGN' });
    expect(await stageOf()).toBe('DESIGN');
    await setIntent(as(sam, clock), { orderId, intent: 'FOLLOW_UP' });
    expect(await stageOf()).toBe('FOLLOW_UP');
    await expect(setIntent(as(sam, clock), { orderId, intent: 'MAYBE' })).rejects.toMatchObject({ code: 'validation' });

    // ---- a quote version says by itself that the design has started; sending it is the proposal
    const quote = await createQuote(as(sam, clock), {
      orderId,
      title: '6.6 kW + 13.5 kWh',
      dcWatts: 6600,
      storageWh: 13500,
      totalCents: 1_850_000,
      depositCents: 185_000,
      notes: '',
      file: await staged(pdf('quote v1'), 'Quote Jane Smith.pdf'),
    });
    expect(quote.version).toBe(1);
    expect(await stageOf()).toBe('DESIGN');
    await markQuoteSent(as(sam, clock), { quoteId: quote.id });
    expect(await stageOf()).toBe('PROPOSAL_SENT');
    await expect(setIntent(as(sam, clock), { orderId, intent: 'FOLLOW_UP' })).rejects.toMatchObject({ code: 'conflict' });

    // ---- pushing without the deposit is refused, and says what is missing
    await expect(pushOrder(as(sam, clock), { orderId })).rejects.toMatchObject({
      code: 'validation',
      message: 'Not ready to push yet. Still missing: Proposal the customer accepted, Proof of the deposit, Rebate, Electricity bill, Installation location photos, Meter box / switchboard photos.',
    });

    // ---- the deposit: sales files the proof, no contract is asked for, nobody has to confirm anything yet
    const deposit = await submitDeposit(as(sam, clock), { orderId, amountCents: 185_000, method: 'BANK_TRANSFER', files: [await staged(await png(2), 'transfer.png')] });
    expect(await stageOf()).toBe('DEPOSIT_PAID');
    expect((await db.quote.findUniqueOrThrow({ where: { id: quote.id } })).isAccepted).toBe(true);
    expect((await db.deposit.findUniqueOrThrow({ where: { id: deposit.id } })).status).toBe('PENDING');
    expect((await requireOrderView(db, as(fin), orderId)).view).toBe('FINANCE');
    // Finance hears about a deposit when it has arrived, not when sales says so.
    expect(await db.notification.count({ where: { userId: fin.id } })).toBe(0);

    // ---- the folder
    let checklist = await getHandoffChecklist(db, orderId);
    expect(checklist.items.map((i) => [i.key, i.ok])).toEqual([
      ['address', true],
      ['quote', true],
      ['deposit', true],
      ['rebate', false],
      ['doc:electricity_bill', false],
      ['doc:install_location', false],
      ['doc:meter_box', false],
    ]);
    // Operations rings the customer. Only somebody who came with an e-mail address alone can be without a number.
    const { customerId } = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    const numbers = await db.customerPhone.findMany({ where: { customerId } });
    await db.customerPhone.deleteMany({ where: { customerId } });
    expect((await getHandoffChecklist(db, orderId)).items.slice(0, 3).map((i) => [i.key, i.ok])).toEqual([['address', true], ['phone', false], ['quote', true]]);
    await expect(pushOrder(as(sam, clock), { orderId })).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('Still missing: Customer’s phone number, ') });
    await db.customerPhone.createMany({ data: numbers });
    for (const [key, name, n] of [['electricity_bill', 'bill.pdf', 0], ['install_location', 'garage-wall.png', 3], ['meter_box', 'meter-box.png', 4]] as const) {
      const file = name.endsWith('.pdf') ? pdf(key) : await png(n);
      await uploadDocument(as(sam, clock), { orderId, typeId: (await docType(key)).id, fileName: name, body: stream(file) });
    }
    // Everything is on file. What is left is to say whether the job comes with a rebate, and the push can carry that.
    checklist = await getHandoffChecklist(db, orderId);
    expect(checklist.items.filter((i) => !i.ok).map((i) => i.key)).toEqual(['rebate']);
    // The one answer that is given in the form that pushes: the message sits on its field.
    await expect(pushOrder(as(sam, clock), { orderId })).rejects.toMatchObject({ code: 'validation', message: 'Say whether this job comes with a rebate.', fieldErrors: { hasRebate: expect.stringContaining('Choose one.') } });

    // ---- operations sees nothing until the push
    await expect(requireOrderView(db, as(ops), orderId)).rejects.toMatchObject({ code: 'not_found' });
    await expect(pushOrder(as(alex, clock), { orderId, hasRebate: true })).rejects.toMatchObject({ code: 'not_found' });
    await expect(setHasRebate(as(ops, clock), { orderId, hasRebate: true })).rejects.toMatchObject({ code: 'not_found' });
    const pushed = await pushOrder(as(sam, clock), { orderId, notes: 'Customer prefers mornings. Dog in the yard.', hasRebate: true });
    expect(pushed.version).toBe(1);
    expect((await getHandoffChecklist(db, orderId)).complete).toBe(true);
    const sent = (await db.handoffPackage.findFirstOrThrow({ where: { orderId } })).snapshot as unknown as HandoffSnapshot;
    expect(sent.order.hasRebate).toBe(true);
    expect(sent.checklist.find((i) => i.key === 'rebate')).toMatchObject({ ok: true, detail: 'The job comes with a rebate.' });
    expect(await stageOf()).toBe('PUSHED');
    expect((await requireOrderView(db, as(ops), orderId)).view).toBe('OPS');
    expect(await db.notification.count({ where: { userId: ops.id, type: 'handoff.pushed' } })).toBe(1);

    const pkg = await db.handoffPackage.findFirstOrThrow({ where: { orderId } });
    const snap = pkg.snapshot as unknown as HandoffSnapshot;
    expect(snap.customer).toMatchObject({ name: 'Jane Smith', phones: ['0412 345 678'], emails: ['jane@example.com'] });
    expect(snap.property.address).toBe('12 Sample St, Parramatta NSW 2150');
    expect(snap.quote).toMatchObject({ version: 1, dcWatts: 6600, storageWh: 13500, totalCents: 1_850_000 });
    // As sales recorded it. Whether the money is there is for operations to say.
    expect(snap.deposit).toMatchObject({ amountCents: 185_000, method: 'BANK_TRANSFER', receivedAmountCents: null, confirmedBy: null });
    expect(snap.contract).toBeNull();
    expect(snap.documents.map((d) => d.typeKey).sort()).toEqual(['deposit_proof', 'electricity_bill', 'install_location', 'meter_box', 'quote']);
    expect(snap.order.notes).toBe('Customer prefers mornings. Dog in the yard.');

    // ---- while operations has it, sales cannot change it
    await expect(uploadDocument(as(sam, clock), { orderId, typeId: (await docType('other')).id, fileName: 'late.pdf', body: stream(pdf('late')) })).rejects.toMatchObject({ code: 'conflict' });
    await expect(pushOrder(as(sam, clock), { orderId })).rejects.toMatchObject({ code: 'conflict' });
    await logActivity(as(sam, clock), { orderId, type: 'NOTE', body: 'Notes are still fine.' });

    // ---- only operations decides, and accepting means the deposit has been seen in the account
    await expect(acceptHandoff(as(sam, clock), { orderId, depositReceived: true })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(acceptHandoff(as(ops, clock), { orderId, depositReceived: false })).rejects.toMatchObject({ fieldErrors: { depositReceived: expect.any(String) } });
    await expect(returnHandoff(as(ops, clock), { orderId, reason: '  ' })).rejects.toMatchObject({ code: 'validation' });
    // Nothing operations does later is possible before they accept.
    await expect(markJobDone(as(ops, clock), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'Accept the order first.' });

    // ---- operations' other answer: refused, with the reason, and back with sales
    clock.advanceDays(1);
    await returnHandoff(as(ops, clock), { orderId, reason: 'The customer does not answer and the number may be wrong. Please get hold of them.', missing: ['doc:meter_box', 'not-a-real-key'] });
    expect(await stageOf()).toBe('RETURNED');
    const returned = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(returned.returnCount).toBe(1);
    expect((await db.handoffPackage.findFirstOrThrow({ where: { orderId, version: 1 } })).returnMissing).toEqual(['doc:meter_box']);
    const fixTask = await db.task.findFirstOrThrow({ where: { orderId, kind: 'RETURNED' } });
    expect(fixTask).toMatchObject({ assigneeId: sam.id, status: 'OPEN', title: 'Refused by operations: sort it out and push again', notes: expect.stringContaining('does not answer') });
    expect((await db.handoffPackage.findFirstOrThrow({ where: { orderId, version: 1 } })).acceptedAt).toBeNull();
    expect(await db.notification.count({ where: { type: 'handoff.returned', userId: { in: [sam.id, manager.id] } } })).toBe(2);
    await expect(acceptHandoff(as(ops, clock), { orderId, depositReceived: true })).rejects.toMatchObject({ code: 'conflict' });

    // ---- sales sorts it out and pushes again
    await uploadDocument(as(sam, clock), { orderId, typeId: (await docType('meter_box')).id, fileName: 'meter-box-clear.png', body: stream(await png(9)) });
    const again = await pushOrder(as(sam, clock), { orderId });
    expect(again.version).toBe(2);
    expect(await stageOf()).toBe('PUSHED');
    // The task that asked for this closes itself instead of sitting in the list, overdue.
    expect(await db.task.findUniqueOrThrow({ where: { id: fixTask.id } })).toMatchObject({ status: 'DONE', completedById: sam.id });

    // ---- accepted: the deposit is confirmed, finance is told, the customer is welcomed
    // (An address that reached a customer's record with a later website enquiry is on it unconfirmed. This one is made so.)
    await db.customerEmail.updateMany({ where: { email: 'jane@example.com' }, data: { unconfirmed: true } });
    await acceptHandoff(as(ops, clock), { orderId, depositReceived: true });
    expect(await stageOf()).toBe('IN_PROGRESS');
    const accepted = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { opsJob: true } });
    expect(accepted.handedOverAt).not.toBeNull();
    expect(accepted.returnCount).toBe(1);
    expect(accepted.opsJob).toMatchObject({ caStatus: 'TODO', purchaseStatus: 'UNDECIDED', installDate: null, installerId: null });
    // The first thing to do with a new job: the person who accepted is reminded too, in the CRM only.
    expect(await db.notification.findFirstOrThrow({ where: { userId: ops.id, type: 'ops.ca_due' } })).toMatchObject({ title: expect.stringContaining('apply for the connection approval'), emailStatus: 'NONE', href: `/ops/orders/${orderId}#job` });
    expect(await db.notification.count({ where: { type: 'ops.ca_due' } })).toBe(1);
    expect(await db.deposit.findUniqueOrThrow({ where: { id: deposit.id } })).toMatchObject({ status: 'CONFIRMED', decidedById: ops.id, receivedAmountCents: 185_000 });
    expect(await db.notification.count({ where: { type: 'handoff.accepted', userId: { in: [sam.id, manager.id] } } })).toBe(2);
    expect(await db.notification.findFirstOrThrow({ where: { userId: fin.id } })).toMatchObject({ type: 'deposit.received', title: expect.stringContaining('$1,850.00') });

    // Nobody has said that the address is the customer's: the welcome is written, and held back with the reason.
    let notices = await listNotices(db, orderId);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: 'WELCOME', status: 'SKIPPED', subject: expect.stringMatching(/^Welcome to Bluven: your order NSW-/), note: expect.stringContaining('jane@example.com') });
    expect(notices[0]!.body).toContain('Hi Jane,');
    expect(notices[0]!.body).toContain('12 Sample St, Parramatta NSW 2150');
    // Operations may confirm it on an order of theirs, and send the e-mail after all.
    const address = await db.customerEmail.findFirstOrThrow({ where: { email: 'jane@example.com' } });
    await expect(confirmCustomerEmail(as(fin, clock), { orderId, emailId: address.id })).rejects.toMatchObject({ code: 'forbidden' });
    await confirmCustomerEmail(as(ops, clock), { orderId, emailId: address.id });
    await expect(retryNotice(as(sam, clock), { noticeId: notices[0]!.id })).rejects.toMatchObject({ code: 'forbidden' });
    await db.emailAccount.create({ data: { id: 'mbx_ops', userId: ops.id, address: 'olly@bluven.example', addresses: ['olly@bluven.example'], displayName: '', providerAccountId: 'acc', refreshTokenEnc: 'x', syncFrom: clock.current } });
    await retryNotice(as(ops, clock), { noticeId: notices[0]!.id });
    expect((await listNotices(db, orderId))[0]).toMatchObject({ status: 'PENDING', toAddress: 'jane@example.com', note: '' });

    // ---- the sales side is closed: read-only, but notes remain possible
    await expect(updateProperty(as(sam, clock), { orderId, addressLine1: '1 Other St', addressLine2: '', suburb: 'X', state: 'NSW', postcode: '2000', propertyType: '', nmi: '', retailer: '', phase: '', roofType: '', storeys: '', notes: '' })).rejects.toMatchObject({ code: 'conflict' });
    await logActivity(as(sam, clock), { orderId, type: 'CALL', body: 'Customer asked about the install date; referred to ops.', outcome: 'connected', direction: 'inbound' });

    // ---- operations arranges the job, in whatever order things fall into place
    const job: OpsJobInput = { orderId, caStatus: 'APPLIED', caReference: 'AUSGRID-7781', stcPlatform: '', stcReference: '', installerId: '', installDate: null, deliveryMode: '', deliveryEta: null };
    await expect(updateOpsJob(as(sam, clock), job)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updateOpsJob(as(manager, clock), job)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updateOpsJob(as(ops, clock), { ...job, caStatus: 'MAYBE' })).rejects.toMatchObject({ fieldErrors: { caStatus: expect.any(String) } });
    await updateOpsJob(as(ops, clock), job);
    // The managers read all of it and change none of it. The salesperson and finance have no part in it.
    expect(await getOperationsView(as(sam, clock), orderId)).toBeNull();
    const view = (await getOperationsView(as(manager, clock), orderId))!;
    expect(view.items.map((i) => [i.key, i.done])).toEqual([['ca', false], ['stc', false], ['installer', false], ['installDate', false], ['delivery', false], ['purchase', false]]);
    expect(view.items[0]!.detail).toBe('Applied for (AUSGRID-7781)');
    expect(await getOperationsView(as(fin, clock), orderId)).toBeNull();

    // The dates e-mail says the day and how the equipment arrives, so it waits for both.
    await expect(sendScheduleNotice(as(ops, clock), { orderId })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('installation date and the delivery') });
    // The electrician comes from the list operations keeps; one who is not on it yet is added on the spot.
    await expect(createInstaller(as(sam, clock), { name: 'Joe Volt' })).rejects.toMatchObject({ code: 'forbidden' });
    const joe = await createInstaller(as(ops, clock), { name: 'Joe Volt' });
    await expect(updateOpsJob(as(ops, clock), { ...job, installerId: 'ins_nobody' })).rejects.toMatchObject({ fieldErrors: { installerId: expect.any(String) } });
    const booked: OpsJobInput = { ...job, caStatus: 'APPROVED', stcPlatform: 'greendeal', installerId: joe.id, installDate: parseDateOnly('2026-12-12'), deliveryMode: 'DELIVERY', deliveryEta: parseDateOnly('2026-12-10') };

    // ---- goods first: nothing is booked for a job whose equipment is not all here
    const notHere = { fieldErrors: { installerId: expect.stringContaining('not all here yet'), installDate: expect.stringContaining('not all here yet') } };
    await expect(updateOpsJob(as(ops, clock), booked)).rejects.toMatchObject(notHere);
    // Operations lists what the customer bought: the panels have to be ordered, the inverter is on the shelf of the
    // warehouse, counted there when the stock was first taken.
    const supplier = await createSupplier(as(ops, clock), { name: 'Southern Supply', termsDays: 30 });
    const panels = await createEquipment(as(ops, clock), { category: 'PANEL', name: 'Helio 440 W panel' });
    const inverter = await createEquipment(as(ops, clock), { category: 'INVERTER', name: 'Corona 6 kW inverter' });
    const warehouse = await createWarehouse(as(ops, clock), { name: 'Main warehouse' });
    await recordStockCount(as(ops, clock), { warehouseId: warehouse.id, counts: [{ equipmentId: inverter.id, counted: 3 }], note: 'Opening stock' });
    await expect(setJobEquipment(as(sam, clock), { orderId, equipmentId: panels.id, quantity: 15, fromStock: 0 })).rejects.toMatchObject({ code: 'forbidden' });
    await setJobEquipment(as(ops, clock), { orderId, equipmentId: panels.id, quantity: 15, fromStock: 0 });
    await setJobEquipment(as(ops, clock), { orderId, equipmentId: inverter.id, quantity: 1, stockByHand: true, fromStock: 1, stockWarehouseId: warehouse.id });
    // Work on site is on the list too, with nothing to order for it.
    await addJobLine(as(ops, clock), { orderId, kind: 'WORK', text: 'Backup circuit for the fridge', quantity: 1 });
    expect((await getOperationsView(as(ops, clock), orderId))!).toMatchObject({ waitsForGoods: true, supply: { state: 'TO_ORDER' } });
    const toOrder = await listOpenNeeds(as(ops, clock));
    expect(toOrder).toMatchObject([{ orderId, equipment: 'Helio 440 W panel', missing: 15 }]);
    // The order goes in once it is placed. The day the supplier is to be paid follows from the supplier's days.
    const today = todayDateOnly(clock.now());
    const po = await createPurchaseOrder(as(ops, clock), { supplierId: supplier.id, poNumber: 'PO-2001', quoteNumber: 'SQ-881', orderedOn: today, payBy: null, needIds: toOrder.map((n) => n.needId) });
    let purchase = await getPurchaseOrder(as(ops, clock), po.id);
    expect(purchase).toMatchObject({ supplier: 'Southern Supply', payBy: new Date(today.getTime() + 30 * 86_400_000), payment: 'OPEN', lines: [{ equipment: 'Helio 440 W panel', quantity: 15, arrivedOn: null, job: { orderId } }] });
    expect((await getOperationsView(as(ops, clock), orderId))!.supply.state).toBe('ORDERED');
    expect(await listOpenNeeds(as(ops, clock))).toEqual([]);
    // Ordered is not here: still nothing to book.
    await expect(updateOpsJob(as(ops, clock), booked)).rejects.toMatchObject(notHere);
    // The supplier delivered the panels to the site.
    await markPurchaseArrived(as(ops, clock), { purchaseOrderId: po.id, lineIds: purchase.lines.map((l) => l.id), arrivedOn: today, freightCents: 12_000, places: { [orderId]: 'SITE' } });
    purchase = await getPurchaseOrder(as(ops, clock), po.id);
    expect(purchase).toMatchObject({ freightCents: 12_000, lines: [{ arrivedOn: today, arrivedPlace: 'SITE' }] });
    expect((await getOperationsView(as(ops, clock), orderId))!).toMatchObject({ waitsForGoods: false, supply: { state: 'ARRIVED' } });
    // Operations is told that the job can be booked now, in the CRM only. The salesperson is told nothing of any of it.
    expect(await db.notification.findFirstOrThrow({ where: { userId: ops.id, type: 'ops.goods_arrived' } })).toMatchObject({ title: expect.stringContaining('the goods are here'), emailStatus: 'NONE', href: `/ops/orders/${orderId}#job` });
    expect((await getOrderTimeline(as(sam, clock), orderId)).map((a) => a.summary)).not.toEqual(expect.arrayContaining(['Equipment ordered']));
    expect((await getOrderTimeline(as(manager, clock), orderId)).map((a) => a.summary)).toEqual(expect.arrayContaining(['Equipment ordered', 'Goods arrived']));

    await updateOpsJob(as(ops, clock), booked);
    // The date is booked. It is settled when the customer has agreed to it.
    let arranged = (await getOperationsView(as(ops, clock), orderId))!;
    // The inverter is still at the warehouse: it is to be brought to the customer on its day.
    expect(arranged.items.filter((i) => !i.done).map((i) => [i.key, i.detail])).toEqual([['installDate', '12 Dec 2026, not confirmed with the customer yet'], ['delivery', 'To be delivered on 10 Dec 2026']]);
    expect(arranged.datesSettled).toBe(true);
    await expect(confirmInstallDate(as(sam, clock), { orderId, confirmed: true })).rejects.toMatchObject({ code: 'forbidden' });
    await confirmInstallDate(as(ops, clock), { orderId, confirmed: true });
    arranged = (await getOperationsView(as(ops, clock), orderId))!;
    expect(arranged.items.filter((i) => !i.done).map((i) => i.key)).toEqual(['delivery']);
    expect(arranged.items.find((i) => i.key === 'installer')!.detail).toBe('Joe Volt');
    // The date is between operations and the customer: the salesperson is not told, and does not find it on the timeline.
    expect(await db.notification.count({ where: { userId: sam.id, type: 'ops.install_date' } })).toBe(0);
    expect((await getOrderTimeline(as(sam, clock), orderId)).map((a) => a.summary)).not.toContain('Operations updated the job');
    expect((await getOrderTimeline(as(manager, clock), orderId)).map((a) => a.summary)).toContain('Operations updated the job');
    // Saving the same again changes nothing and says nothing.
    const entries = await db.activity.count({ where: { orderId } });
    await updateOpsJob(as(ops, clock), booked);
    expect(await db.activity.count({ where: { orderId } })).toBe(entries);

    expect(await sendScheduleNotice(as(ops, clock), { orderId })).toBe('queued');
    notices = await listNotices(db, orderId);
    expect(notices[0]).toMatchObject({ kind: 'SCHEDULE', status: 'PENDING', subject: 'Your Bluven installation is booked for 12 Dec 2026', payload: { installDate: '2026-12-12', deliveryMode: 'DELIVERY', deliveryEta: '2026-12-10' } });
    expect(notices[0]!.body).toContain('Your equipment is expected to arrive on 10 Dec 2026.');
    expect(notices[0]!.body).toContain('The work will be carried out by Joe Volt.');
    expect((await getOperationsView(as(ops, clock), orderId))!.scheduleUpToDate).toBe(true);
    await expect(sendScheduleNotice(as(ops, clock), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'The dates e-mail is already waiting to be sent.' });
    // A date that moves makes the e-mail out of date, for operations to send again.
    await updateOpsJob(as(ops, clock), { ...booked, installDate: parseDateOnly('2026-12-15') });
    arranged = (await getOperationsView(as(ops, clock), orderId))!;
    expect(arranged.scheduleUpToDate).toBe(false);
    // And the customer has not agreed to the new one yet.
    expect(arranged.items.find((i) => i.key === 'installDate')).toMatchObject({ done: false, detail: '15 Dec 2026, not confirmed with the customer yet' });
    await confirmInstallDate(as(ops, clock), { orderId, confirmed: true });
    await addOpsNote(as(ops, clock), { orderId, body: 'Installer asked for the side gate to be unlocked.' });
    await expect(addOpsNote(as(sam, clock), { orderId, body: 'x' })).rejects.toMatchObject({ code: 'forbidden' });

    // ---- job done: the customer is thanked and asked for the balance
    await expect(confirmFinalPayment(as(ops, clock), { orderId, amountCents: 1_665_000 })).rejects.toMatchObject({ code: 'conflict' });
    await expect(markJobDone(as(sam, clock), { orderId })).rejects.toMatchObject({ code: 'forbidden' });
    clock.advanceDays(30);
    // The inverter was brought over the day it was to be: with that nothing is left to arrange.
    await markDelivered(as(ops, clock), { orderId, deliveredOn: parseDateOnly('2026-12-10') });
    expect((await getOperationsView(as(ops, clock), orderId))!.items.every((i) => i.done)).toBe(true);
    await markJobDone(as(ops, clock), { orderId });
    expect(await stageOf()).toBe('INSTALLED');
    notices = await listNotices(db, orderId);
    expect(notices[0]).toMatchObject({ kind: 'JOB_DONE', status: 'PENDING', subject: 'Your Bluven installation is complete' });
    // One letter thanks the customer and asks for the balance: what the proposal says less the deposit, by a day.
    expect(notices[0]!.body).toContain('Thank you for choosing Bluven');
    expect(notices[0]!.body).toMatch(/The remaining balance of \$16,650\.00 is now due\. Please pay it by \d+ \w+ \d{4}\./);
    // The invoice follows the payment, and the certificate of compliance follows when it is issued: it holds nothing up.
    expect(notices[0]!.body).toContain('Your tax invoice follows as soon as the payment has arrived, and the certificate of compliance as soon as it is issued.');
    // The managers are told, and so is the salesperson: the customer may ring them about it.
    expect(await db.notification.count({ where: { type: 'ops.job_done', userId: manager.id } })).toBe(1);
    expect(await db.notification.count({ where: { type: 'ops.job_done', userId: sam.id } })).toBe(1);
    await expect(markJobDone(as(ops, clock), { orderId })).rejects.toMatchObject({ code: 'conflict', message: 'The job is already marked as done.' });
    // An installed job does not go back to sales.
    await expect(returnHandoff(as(ops, clock), { orderId, reason: 'too late' })).rejects.toMatchObject({ code: 'conflict' });

    // ---- the rebate, and the balance that has not come in
    await expect(setRebateReceived(as(ops, clock), { orderId, received: true })).rejects.toMatchObject({ code: 'conflict', message: 'Mark the rebate as applied for first.' });
    await expect(setRebateApplied(as(ops, clock), { orderId, applied: true, amountCents: -5, method: 'SOMEDAY' })).rejects.toMatchObject({ fieldErrors: { amount: expect.any(String), method: expect.any(String) } });
    await setRebateApplied(as(ops, clock), { orderId, applied: true });
    expect((await getOperationsView(as(ops, clock), orderId))!.rebate).toMatchObject({ applies: true, amountCents: null, method: null, receivedAt: null });
    expect((await getOperationsView(as(ops, clock), orderId))!.rebate.appliedAt).not.toBeNull();
    // What was applied for, and how, can be noted then or later.
    await setRebateApplied(as(ops, clock), { orderId, applied: true, amountCents: 228_000, method: 'NEXT_DAY' });
    expect(await db.activity.findFirstOrThrow({ where: { orderId, summary: 'Rebate details updated' } })).toMatchObject({ body: 'Amount: $2,280.00\nApplied for: Next day' });
    // With an application on record the job cannot be turned into one without a rebate.
    await expect(setHasRebate(as(ops, clock), { orderId, hasRebate: false })).rejects.toMatchObject({ code: 'conflict' });
    await expect(setRebateReceived(as(sam, clock), { orderId, received: true })).rejects.toMatchObject({ code: 'forbidden' });
    await setRebateReceived(as(ops, clock), { orderId, received: true });
    expect((await getOperationsView(as(manager, clock), orderId))!.rebate).toMatchObject({ amountCents: 228_000, method: 'NEXT_DAY' });
    expect((await getOperationsView(as(manager, clock), orderId))!.rebate.receivedAt).not.toBeNull();
    // ---- the certificate and the balance run side by side: neither waits for the other
    await expect(askForBalance(as(sam, clock), { orderId })).rejects.toMatchObject({ code: 'forbidden' });
    // The balance goes to the salesperson to collect without the certificate being there.
    await askForBalance(as(ops, clock), { orderId, note: 'The customer asked to deal with Sam.' });
    const chase = await db.task.findFirstOrThrow({ where: { orderId, kind: 'BALANCE' } });
    expect(chase).toMatchObject({ assigneeId: sam.id, status: 'OPEN', title: 'Ask the customer for the balance' });
    expect(await db.notification.count({ where: { userId: sam.id, type: 'ops.balance_chase' } })).toBe(1);
    // Asked again while the task is open, the salesperson is told again and keeps the one task.
    await askForBalance(as(ops, clock), { orderId });
    expect(await db.task.count({ where: { orderId, kind: 'BALANCE' } })).toBe(1);
    expect(await db.notification.count({ where: { userId: sam.id, type: 'ops.balance_chase' } })).toBe(2);
    // It is among the orders the salesperson works on, not only in their notifications.
    expect((await listPipelineOrders(as(sam, clock), {})).rows.map((o) => o.id)).toContain(orderId);
    expect((await pipelineCounts(as(sam, clock))).stages.INSTALLED).toBe(1);
    await uploadDocument(as(ops, clock), { orderId, typeId: (await docType('compliance_certificate')).id, fileName: 'certificate-of-compliance.pdf', body: stream(pdf('certificate')) });
    expect(await db.notification.count({ where: { userId: sam.id, type: 'ops.certificate' } })).toBe(1);
    // The customer tells the salesperson that they have paid: operations and finance are asked to look, and the order leaves the salesperson's list.
    await sayBalancePaid(as(sam, clock), { orderId, note: 'Paid yesterday.' });
    expect(await db.task.findUniqueOrThrow({ where: { id: chase.id } })).toMatchObject({ status: 'DONE' });
    expect(await db.notification.count({ where: { type: 'ops.balance_said_paid', userId: { in: [fin.id, ops.id] } } })).toBe(2);
    expect((await listPipelineOrders(as(sam, clock), {})).rows.map((o) => o.id)).not.toContain(orderId);
    expect((await listPipelineOrders(as(sam, clock), { view: 'operations' })).rows.map((o) => o.id)).toContain(orderId);

    // ---- the final payment: operations or finance says that it is in, and the job is closed
    await expect(confirmFinalPayment(as(sam, clock), { orderId, amountCents: 1_665_000 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(confirmFinalPayment(as(fin, clock), { orderId, amountCents: 1_665_000, receivedOn: parseDateOnly('2027-06-01') })).rejects.toMatchObject({ fieldErrors: { receivedOn: expect.any(String) } });
    await confirmFinalPayment(as(fin, clock), { orderId, amountCents: 1_665_000, note: 'NAB 998877' });
    expect(await stageOf()).toBe('COMPLETED');
    const closed = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { opsJob: true } });
    expect(closed).toMatchObject({ completedById: fin.id, opsJob: { finalAmountCents: 1_665_000, finalNote: 'NAB 998877' } });
    expect(await db.notification.count({ where: { type: 'payment.final', userId: { in: [sam.id, manager.id] } } })).toBe(2);
    // Finance did it, so finance is not told about it.
    expect(await db.notification.count({ where: { type: 'payment.final', userId: fin.id } })).toBe(0);
    await expect(confirmFinalPayment(as(ops, clock), { orderId, amountCents: 1_665_000 })).rejects.toMatchObject({ code: 'conflict', message: 'This job is closed.' });
    await expect(updateOpsJob(as(ops, clock), booked)).rejects.toMatchObject({ code: 'conflict' });

    // ---- the timeline tells the story in order
    const stages = (await db.activity.findMany({ where: { orderId, type: 'STAGE_CHANGE' }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] })).map((a) => a.summary.replace('Stage changed from ', ''));
    expect(stages).toEqual([
      'New to Qualifying',
      'Qualifying to Design',
      'Design to Qualifying',
      'Qualifying to Design',
      'Design to Proposal sent',
      'Proposal sent to Deposit paid',
      'Deposit paid to Pushed to Ops',
      'Pushed to Ops to Returned by Ops',
      'Returned by Ops to Pushed to Ops',
      'Pushed to Ops to With operations',
      'With operations to Installed, balance due',
      'Installed, balance due to Completed',
    ]);

    // ---- and every step left an audit record with its actor
    const actions = (await db.auditLog.findMany({ where: { orderId }, orderBy: { at: 'asc' } })).map((a) => a.action);
    for (const expected of ['order.create', 'order.assign', 'order.open', 'order.intent', 'activity.log', 'task.create', 'quote.create', 'quote.sent', 'quote.accept', 'deposit.submit', 'document.upload', 'handoff.push', 'handoff.return', 'handoff.accept', 'deposit.confirm', 'order.has_rebate', 'ops.update', 'ops.install_date_confirm', 'notice.queue', 'ops.job_done', 'ops.rebate', 'ops.rebate_received', 'ops.balance_chase', 'ops.final_payment', 'order.stage']) {
      expect(actions, expected).toContain(expected);
    }
    const confirm = await db.auditLog.findFirstOrThrow({ where: { orderId, action: 'deposit.confirm' } });
    expect(confirm).toMatchObject({ actorId: ops.id, actorLabel: 'Olly Ops', ip: '203.0.113.7' });
    expect(confirm.after).toMatchObject({ status: 'CONFIRMED', receivedAmountCents: 185_000 });
  });

  it('refuses to push with an incomplete address even when everything else is there', async () => {
    await assignOrders(as(manager, clock), { orderIds: [orderId], ownerId: sam.id });
    await openJob(as(sam, clock), { orderId, leadOriginId: await website() });
    await updateProperty(as(sam, clock), { orderId, addressLine1: '12 Sample St', addressLine2: '', suburb: '', state: 'NSW', postcode: '2150', propertyType: 'House', nmi: '', retailer: '', phase: '', roofType: '', storeys: '', notes: '' });
    const checklist = await getHandoffChecklist(db, orderId);
    expect(checklist.items[0]).toMatchObject({ key: 'address', ok: false });
    await expect(pushOrder(as(sam, clock), { orderId })).rejects.toMatchObject({ message: expect.stringContaining('Installation address') });
  });

  it('lets a manager do what the owning salesperson can, opening the job included', async () => {
    await assignOrders(as(manager, clock), { orderIds: [orderId], ownerId: sam.id });
    await openJob(as(manager, clock), { orderId, leadOriginId: await website() });
    await logActivity(as(manager, clock), { orderId, type: 'MESSAGE', body: 'Texted the customer while Sam was out.' });
    expect(await stageOf()).toBe('FOLLOW_UP');
    // Opened on Sam's behalf: the job is his, and the record says who clicked.
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({ ownerId: sam.id, openedById: manager.id });
  });

  it('validates what is logged', async () => {
    await assignOrders(as(manager, clock), { orderIds: [orderId], ownerId: sam.id });
    await openJob(as(sam, clock), { orderId, leadOriginId: await website() });
    await expect(logActivity(as(sam, clock), { orderId, type: 'CALL', body: 'x' })).rejects.toMatchObject({ fieldErrors: { outcome: expect.any(String) } });
    await expect(logActivity(as(sam, clock), { orderId, type: 'NOTE', body: '   ' })).rejects.toMatchObject({ fieldErrors: { body: expect.any(String) } });
    await expect(logActivity(as(sam, clock), { orderId, type: 'EMAIL_IN', body: 'x' })).rejects.toMatchObject({ fieldErrors: { type: expect.any(String) } });
    await expect(logActivity(as(sam, clock), { orderId, type: 'NOTE', body: 'x', occurredAt: new Date(clock.current.getTime() + 3_600_000) })).rejects.toMatchObject({ fieldErrors: { occurredAt: expect.any(String) } });
  });
});
