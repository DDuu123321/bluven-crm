// The two pages that open without signing in: who makes them, when they stop opening, what each
// reader finds on theirs and what they do not, and what they can say there.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addEquipmentFile,
  addJobCost,
  cancelOrder,
  createInstaller,
  createPurchaseOrder,
  createSupplier,
  createVariation,
  createWarehouse,
  customerAnswersChange,
  customerAsks,
  customerAsksForDay,
  customerDaySuits,
  customerPageSentence,
  customerPageState,
  electricianAsksForDay,
  electricianComes,
  electricianFinished,
  electricianHasGoods,
  electricianNotFinished,
  endCustomerPage,
  endVisitSheet,
  getOperationsView,
  getOrderDocuments,
  inTx,
  listOpenNeeds,
  listRequests,
  listVisits,
  logActivity,
  makeCustomerPage,
  makeVisitSheet,
  markJobDone,
  openPageFile,
  openPagePaper,
  packOf,
  pageOpened,
  parseDateOnly,
  readCustomerPage,
  readVisitSheet,
  recordStockCount,
  setFileShown,
  setJobEquipment,
  createEquipment,
  listVariations,
  systemCtx,
  updateCompanyDetails,
  updateOpsJob,
  updateWarehouse,
  uploadDocument,
} from '../src';
import { as, docType, goodsFromStock, makeUser, pdf, png, resetDb, staged, stream, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let joe: string;
let orderId: string;
const day = (s: string) => parseDateOnly(s)!;
const ops = () => as(w.ops, w.clock);
const sam = () => as(w.sam, w.clock);
const customer = () => systemCtx(db, 'The customer, on their page', w.clock.now);
const electrician = () => systemCtx(db, 'The electrician, on their page', w.clock.now);
const second = { firstName: 'Mia', lastName: 'Miller', phone: '0498 765 432', email: 'mia@example.com', address: '9 Other Rd' };
const tokenIn = (url: string): string => url.split('/').at(-1)!;
const customersPage = async (of = orderId) => tokenIn((await makeCustomerPage(ops(), { orderId: of })).url);
const page = async (token: string) => (await readCustomerPage(customer(), token))!;
const sheet = async (token: string) => (await readVisitSheet(electrician(), token))!;
const book = (installDate: string, over: Record<string, unknown> = {}) => updateOpsJob(ops(), { orderId, installDate: day(installDate), installerId: joe, ...over });
const visitId = async (of = orderId) => (await listVisits(ops(), { orderId: of }))[0]!.id;
const told = async (userId: string) => (await db.notification.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((n) => n.title.replace(/^BLV-\S+: /, ''));
const upload = async (type: string, fileName: string, body = pdf(fileName)) => uploadDocument(ops(), { orderId, typeId: (await docType(type)).id, fileName, body: stream(body) });
/** A file the services would not take from anybody by hand, such as an invoice. */
const fileOf = async (type: string, fileName: string) => {
  const { id } = await upload('other', fileName);
  await db.document.update({ where: { id }, data: { typeId: (await docType(type)).id } });
};
const company = async (admin: TestUser) => updateCompanyDetails(as(admin, w.clock), { legalName: 'Sample Solar Pty Ltd', abn: '51 824 753 556', address: '1 Sample Rd, Sydney NSW 2000', email: 'accounts@example.com', phone: '1300 000 000', accountName: 'Sample Solar', bsb: '062-000', accountNumber: '12345678', footer: '' });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  joe = (await createInstaller(ops(), { name: 'Joe Volt' })).id;
  orderId = (await orderAt(w, 'ACCEPTED')).orderId;
});

describe('the address of a page', () => {
  it('is given by those who talk to the customer, and a new one puts the former out of use', async () => {
    const early = (await orderAt(w, 'READY', second)).orderId;
    await expect(makeCustomerPage(sam(), { orderId: early })).rejects.toMatchObject({ code: 'conflict' });
    await expect(makeCustomerPage(as(w.fin, w.clock), { orderId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(makeCustomerPage(as(w.alex, w.clock), { orderId })).rejects.toMatchObject({ code: 'not_found' });
    const { url } = await makeCustomerPage(sam(), { orderId });
    expect(url).toMatch(/\/c\/[A-Za-z0-9_-]{32}$/);
    expect(await page(tokenIn(url))).toMatchObject({ firstName: 'Jane' });
    const fresh = (await makeCustomerPage(ops(), { orderId })).url;
    expect(fresh).not.toBe(url);
    expect([await readCustomerPage(customer(), tokenIn(url)), (await customerPageState(db, orderId)).link?.url]).toEqual([null, fresh]);
    await endCustomerPage(ops(), { orderId });
    expect([await readCustomerPage(customer(), tokenIn(fresh)), await customerPageState(db, orderId)]).toEqual([null, { link: null, ended: true }]);
    // Nonsense, an unknown address and one of the other kind open nothing.
    for (const t of ['', 'x', 'a'.repeat(32), `${tokenIn(fresh)}'`]) expect(await readCustomerPage(customer(), t)).toBeNull();
    await book('2026-11-20').catch(() => undefined);
    await goodsFromStock(orderId);
    await book('2026-11-20');
    const s = tokenIn((await makeVisitSheet(ops(), { visitId: await visitId() })).url);
    expect([await readCustomerPage(customer(), s), (await sheet(s)).installer]).toEqual([null, 'Joe Volt']);
  });

  it('no longer opens once the order is cancelled, and nothing can be said on it', async () => {
    const token = await customersPage();
    await cancelOrder(as(w.manager, w.clock), { orderId, note: 'They moved away.', refundStatus: 'REFUNDED' });
    expect(await readCustomerPage(customer(), token)).toBeNull();
    await expect(customerAsks(customer(), { token, text: 'Hello?' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('comes with the first letter, and stays out of letters once it was switched off', async () => {
    const sentence = (kind: 'WELCOME' | 'SCHEDULE') => inTx(db, (tx) => customerPageSentence(tx, customer(), orderId, kind));
    const first = await sentence('WELCOME');
    const { link } = await customerPageState(db, orderId);
    expect(first).toBe(`On your own page you can see at any time how far your order is: ${link!.url}`);
    expect(await sentence('SCHEDULE')).toContain(link!.url);
    await endCustomerPage(ops(), { orderId });
    expect(await sentence('SCHEDULE')).toBe('If you would like to know how far your order is, just reply to this e-mail.');
  });

  it('notes when the page was opened, once for a while', async () => {
    const token = await customersPage();
    const opened = async () => { const { link } = await customerPageState(db, orderId); return [link!.opens, link!.openedAt]; };
    await readCustomerPage(customer(), token);
    expect(await opened()).toEqual([0, null]);
    await pageOpened(customer(), 'CUSTOMER', token);
    w.clock.advanceMinutes(3);
    await pageOpened(customer(), 'CUSTOMER', token);
    expect((await opened())[0]).toBe(1);
    w.clock.advanceMinutes(20);
    await pageOpened(customer(), 'CUSTOMER', token);
    await pageOpened(customer(), 'ELECTRICIAN', token);
    expect(await opened()).toEqual([2, w.clock.now()]);
  });
});

describe('what the customer reads', () => {
  it('is how far their order is, the day, what it comes to and their papers, and nothing of what is between us', async () => {
    await company(await makeUser(['ADMIN']));
    const supplier = (await createSupplier(ops(), { name: 'Secret Supply', termsDays: 30 })).id;
    const store = (await createWarehouse(ops(), { name: 'Hidden store' })).id;
    const battery = (await createEquipment(ops(), { category: 'BATTERY', name: 'Stratus 13', priceCents: 612_345 })).id;
    await setJobEquipment(ops(), { orderId, equipmentId: battery, quantity: 1, stockByHand: false, fromStock: 0, stockWarehouseId: null });
    await createPurchaseOrder(ops(), { supplierId: supplier, poNumber: 'PO-7777', quoteNumber: 'SQ-8888', orderedOn: day('2026-11-10'), payBy: null, needIds: (await listOpenNeeds(ops())).map((n) => n.needId) });
    await recordStockCount(ops(), { warehouseId: store, counts: [{ equipmentId: battery, counted: 1 }] });
    await addJobCost(as(w.fin, w.clock), { orderId, kind: 'OTHER', amountCents: 4_321, note: 'Between us' });
    await logActivity(sam(), { orderId, type: 'NOTE', body: 'A difficult customer' });
    await updateOpsJob(ops(), { orderId, caStatus: 'APPLIED', caParty: 'Endeavour Energy', caReference: 'EE-55' });
    const token = await customersPage();
    const p = await page(token);
    expect(p).toMatchObject({ orderNo: expect.stringMatching(/^BLV-/), firstName: 'Jane', address: '12 Sample St, Parramatta NSW 2150', installed: false, devices: [], visits: [], changes: [], questions: [] });
    expect(p.money).toEqual({ totalCents: 900_000, changesCents: 0, depositCents: 90_000, openCents: 810_000, paid: false, due: false, dueOn: null, account: null });
    expect(p.company).toEqual({ name: 'Sample Solar Pty Ltd', phone: '1300 000 000', email: 'accounts@example.com' });
    expect(p.steps.find((s) => s.state === 'NOW')).toBeDefined();
    for (const ours of ['Secret Supply', 'PO-7777', 'SQ-8888', 'Hidden store', '612345', '6,123.45', '4321', 'Between us', 'difficult', 'Sam Sales', 'Olly Ops']) expect(JSON.stringify(p)).not.toContain(ours);

    await markJobDone(ops(), { orderId });
    const after = await page(token);
    expect(after.money).toMatchObject({ openCents: 810_000, due: true, dueOn: expect.any(Date), account: { name: 'Sample Solar', bsb: '062000', number: '12345678' } });
    expect(after.devices).toMatchObject([{ name: 'Stratus 13', quantity: 1, warranties: { work: { years: 5 } } }]);
    // What came back to them: nothing is open once it is paid.
    await db.opsJob.update({ where: { orderId }, data: { finalReceivedOn: day('2026-11-10'), finalAmountCents: 810_000 } });
    expect((await page(token)).money).toMatchObject({ openCents: 0, paid: true, due: false, account: null });
  });

  it('are the files meant for them: the contract and the certificate by themselves, an invoice once it has gone out, and what somebody added', async () => {
    await upload('compliance_certificate', 'certificate.pdf');
    await fileOf('invoice', 'invoice.pdf');
    await fileOf('signed_contract', 'contract.pdf');
    const photo = await upload('installation_photos', 'roof.png', await png(7));
    const token = await customersPage();
    const names = async () => (await page(token)).files.map((f) => f.fileName).sort();
    expect(await names()).toEqual(['certificate.pdf', 'contract.pdf']);
    await db.customerNotice.create({ data: { id: 'ntc_1', orderId, kind: 'INVOICE', status: 'SENT', subject: 'Your invoice', body: 'Here it is.', createdAt: w.clock.now() } });
    expect(await names()).toContain('invoice.pdf');
    await expect(setFileShown(sam(), { documentId: photo.id, to: 'CUSTOMER', shown: true })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(openPageFile(customer(), { kind: 'CUSTOMER', token, documentId: photo.id, purpose: 'view' })).rejects.toMatchObject({ code: 'not_found' });
    await setFileShown(ops(), { documentId: photo.id, to: 'CUSTOMER', shown: true });
    expect(await openPageFile(customer(), { kind: 'CUSTOMER', token, documentId: photo.id, purpose: 'download' })).toMatchObject({ fileName: 'roof.png' });
    expect(await db.auditLog.findFirstOrThrow({ where: { entityId: photo.id, action: 'document.download' } })).toMatchObject({ actorId: null, actorLabel: 'The customer, on their page' });
    const contract = (await getOrderDocuments(ops(), orderId)).documents.find((d) => d.type.key === 'signed_contract')!;
    await setFileShown(ops(), { documentId: contract.id, to: 'CUSTOMER', shown: false });
    expect(await names()).toEqual(['certificate.pdf', 'invoice.pdf', 'roof.png']);
  });

  it('tells the company what is still missing of what they should have in hand', async () => {
    expect(await packOf(ops(), orderId)).toBeNull();
    await goodsFromStock(orderId);
    await markJobDone(ops(), { orderId });
    const pack = async () => Object.fromEntries((await packOf(ops(), orderId))!.parts.map((p) => [p.part, p.there]));
    const before = await pack();
    expect(Object.values(before)).toContain(false);
    await upload('compliance_certificate', 'certificate.pdf');
    const now = await pack();
    expect(Object.entries(now).filter(([k, there]) => there !== before[k]).map(([k]) => k)).toHaveLength(1);
  });
});

describe('what the customer says on their page', () => {
  it('is whether the day suits, and another one they would like', async () => {
    await goodsFromStock(orderId);
    await book('2026-11-20');
    const token = await customersPage();
    const [v] = (await page(token)).visits;
    expect(v).toMatchObject({ kind: 'INSTALL', day: day('2026-11-20'), agreed: false, asked: null, installer: 'Joe Volt' });
    await customerDaySuits(customer(), { token, visitId: v!.id });
    expect((await page(token)).visits[0]).toMatchObject({ agreed: true });
    expect((await getOperationsView(ops(), orderId))!.installDateConfirmedAt).toBeInstanceOf(Date);
    await customerAsksForDay(customer(), { token, visitId: v!.id, day: day('2026-11-24'), note: 'We are away.' });
    expect((await page(token)).visits[0]).toMatchObject({ agreed: false, asked: { day: day('2026-11-24'), note: 'We are away.' } });
    expect((await getOperationsView(ops(), orderId))!.todo.find((i) => i.key === 'otherDay')).toMatchObject({ state: 'URGENT' });
    // A visit of somebody else's order is none of theirs.
    const other = (await orderAt(w, 'ACCEPTED', second)).orderId;
    const theirs = await customersPage(other);
    await expect(customerDaySuits(customer(), { token: theirs, visitId: v!.id })).rejects.toMatchObject({ code: 'not_found' });
    await expect(customerAsksForDay(customer(), { token: theirs, visitId: v!.id, day: null, note: 'x' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('is their answer to a change', async () => {
    const { id } = await createVariation(ops(), { orderId, askedBy: 'US', description: 'A new switchboard', lines: [], priceCents: 78_000 });
    const token = await customersPage();
    expect((await page(token)).changes).toMatchObject([{ number: 1, description: 'A new switchboard', priceCents: 78_000, state: 'OPEN' }]);
    const theirs = await customersPage((await orderAt(w, 'ACCEPTED', second)).orderId);
    await expect(customerAnswersChange(customer(), { token: theirs, variationId: id, agreed: true, name: 'Mia Miller' })).rejects.toMatchObject({ code: 'not_found' });
    await customerAnswersChange(customer(), { token, variationId: id, agreed: true, name: 'Jane Smith' });
    expect(await page(token)).toMatchObject({ changes: [{ state: 'AGREED' }], money: { totalCents: 978_000, changesCents: 78_000, openCents: 888_000 } });
    expect((await listVariations(ops(), orderId)).changes[0]).toMatchObject({ agreedHow: 'PAGE', agreedName: 'Jane Smith' });
  });

  it('is a question: for operations while the job runs, for after-sales once it is installed', async () => {
    const sue = await makeUser(['SUPPORT'], 'Sue Support');
    const support = () => as(sue, w.clock);
    const token = await customersPage();
    await expect(customerAsks(customer(), { token, text: ' ' })).rejects.toMatchObject({ fieldErrors: { text: expect.any(String) } });
    const first = await customerAsks(customer(), { token, text: 'When does the battery come?', phone: '0400 111 222' });
    const request = await db.serviceRequest.findFirstOrThrow({ where: { requestNo: first.requestNo } });
    expect(request).toMatchObject({ orderId, channel: 'PAGE', line: 'OPERATIONS', state: 'OPEN', subject: 'When does the battery come?' });
    expect((await page(token)).questions).toMatchObject([{ requestNo: first.requestNo, closed: false }]);
    expect(await told(w.ops.id)).toContain(`New request ${first.requestNo} from Jane Smith`);
    // The number they can be reached at stands beside what they wrote, not in it.
    expect(await db.activity.findFirstOrThrow({ where: { requestId: request.id } })).toMatchObject({ body: 'When does the battery come?', payload: { phone: '0400 111 222' } });
    await goodsFromStock(orderId);
    await markJobDone(ops(), { orderId });
    const [panels] = (await page(token)).devices;
    const late = await customerAsks(customer(), { token, text: 'One panel rattles.', deviceId: panels!.id });
    expect(await db.serviceRequest.findFirstOrThrow({ where: { requestNo: late.requestNo } })).toMatchObject({ line: 'SUPPORT', deviceId: panels!.id });
    expect((await listRequests(support(), { list: 'todo' })).rows.map((r) => r.requestNo)).toContain(late.requestNo);
    await expect(customerAsks(customer(), { token, text: 'And that?', deviceId: 'dev_other' })).rejects.toMatchObject({ fieldErrors: { deviceId: expect.any(String) } });
    for (let i = 0; i < 8; i++) await customerAsks(customer(), { token, text: `Question ${i}` });
    await expect(customerAsks(customer(), { token, text: 'One too many' })).rejects.toMatchObject({ code: 'conflict' });
    w.clock.advanceMinutes(24 * 60 + 1);
    await customerAsks(customer(), { token, text: 'The next day' });
  });
});

describe('the sheet of an electrician', () => {
  it('has what they need on site and no price, and is for the one who was booked', async () => {
    await company(await makeUser(['ADMIN']));
    await goodsFromStock(orderId);
    await expect(makeVisitSheet(ops(), { visitId: 'vis_nothing' })).rejects.toMatchObject({ code: 'not_found' });
    await updateOpsJob(ops(), { orderId, installDate: day('2026-11-20') });
    await expect(makeVisitSheet(ops(), { visitId: await visitId() })).rejects.toMatchObject({ code: 'conflict' });
    await book('2026-11-20', { caStatus: 'APPROVED', caParty: 'Endeavour Energy', caReference: 'EE-55', stcPlatform: 'formbay', stcReference: 'FB-1' });
    const token = tokenIn((await makeVisitSheet(ops(), { visitId: await visitId() })).url);
    const s = await sheet(token);
    expect(s).toMatchObject({
      kind: 'INSTALL',
      installer: 'Joe Volt',
      day: day('2026-11-20'),
      over: null,
      customer: { name: 'Jane Smith', phone: '0412 345 678' },
      address: '12 Sample St, Parramatta NSW 2150',
      goods: [{ name: 'Shelf panel 400 W', quantity: 12, where: 'With us' }],
      connection: { ok: true },
      platform: { number: 'FB-1' },
      fetch: null,
    });
    for (const ours of ['900000', '9,000', '810000', 'jane@example.com', 'Sam Sales']) expect(JSON.stringify(s)).not.toContain(ours);
    // Another electrician has a sheet of their own.
    const ann = (await createInstaller(ops(), { name: 'Ann Ampere' })).id;
    await updateOpsJob(ops(), { orderId, installerId: ann });
    expect(await readVisitSheet(electrician(), token)).toBeNull();
    const next = tokenIn((await makeVisitSheet(ops(), { visitId: await visitId() })).url);
    expect(await sheet(next)).toMatchObject({ installer: 'Ann Ampere', taken: false });
    await endVisitSheet(ops(), { visitId: await visitId() });
    expect(await readVisitSheet(electrician(), next)).toBeNull();
  });

  it('takes what they say about the day and the work, and how it is taken back', async () => {
    await goodsFromStock(orderId);
    await book('2026-11-20');
    const token = tokenIn((await makeVisitSheet(ops(), { visitId: await visitId() })).url);
    await electricianComes(electrician(), { token });
    expect(await sheet(token)).toMatchObject({ taken: true });
    await electricianAsksForDay(electrician(), { token, day: day('2026-11-23'), note: 'Another job runs over.' });
    expect(await sheet(token)).toMatchObject({ taken: false, asked: { day: day('2026-11-23'), note: 'Another job runs over.' } });
    await electricianComes(electrician(), { token });
    w.clock.current = new Date('2026-11-20T05:00:00Z');
    await electricianFinished(electrician(), { token, on: day('2026-11-20'), comeBack: false, note: 'All on.' });
    expect(await sheet(token)).toMatchObject({ said: { on: day('2026-11-20'), comeBack: false, note: 'All on.' } });
    // It is for operations to say that the job is done.
    expect((await getOperationsView(ops(), orderId))!.jobDoneAt).toBeNull();
    await electricianNotFinished(electrician(), { token });
    expect(await sheet(token)).toMatchObject({ said: null });
    await electricianFinished(electrician(), { token, on: day('2026-11-20'), comeBack: false, note: '' });
    await markJobDone(ops(), { orderId });
    expect(await sheet(token)).toMatchObject({ over: 'DONE' });
    await expect(electricianNotFinished(electrician(), { token })).rejects.toMatchObject({ code: 'conflict' });
    // It can be read for two weeks, and then it is gone.
    w.clock.advanceDays(14);
    expect(await readVisitSheet(electrician(), token)).not.toBeNull();
    w.clock.advanceDays(1);
    expect(await readVisitSheet(electrician(), token)).toBeNull();
    await expect(electricianComes(electrician(), { token })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('says what to fetch and where, when they pick the goods up', async () => {
    await goodsFromStock(orderId);
    const { warehouseId } = (await db.jobEquipment.findFirstOrThrow({ where: { orderId }, select: { stockWarehouseId: true } }).then((l) => ({ warehouseId: l.stockWarehouseId! })));
    await updateWarehouse(ops(), { warehouseId, name: 'Test shelf', isActive: true, address: '1 Depot Rd, Sampleton NSW 2000' });
    await book('2026-11-20', { deliveryMode: 'PICKUP' });
    const token = tokenIn((await makeVisitSheet(ops(), { visitId: await visitId() })).url);
    expect((await sheet(token)).fetch).toEqual({ from: [{ warehouse: 'Test shelf', address: '1 Depot Rd, Sampleton NSW 2000', items: [{ name: 'Shelf panel 400 W', quantity: 12 }] }], ready: true, doneOn: null, canUndo: false });
    await electricianHasGoods(electrician(), { token, has: true });
    expect((await sheet(token)).fetch).toMatchObject({ doneOn: day('2026-11-10'), canUndo: true });
    expect((await sheet(token)).goods[0]!.where).toBe('You have it');
    expect(await told(w.ops.id)).toContain('the electrician has the equipment');
    await electricianHasGoods(electrician(), { token, has: false });
    expect((await sheet(token)).fetch).toMatchObject({ doneOn: null, ready: true });
  });

  it('has the photos of the site and the makers’ instructions, and none of the customer’s other papers', async () => {
    await goodsFromStock(orderId);
    const equipmentId = (await db.jobEquipment.findFirstOrThrow({ where: { orderId } })).equipmentId!;
    for (const [kind, name] of [['MANUAL', 'manual.pdf'], ['WARRANTY', 'warranty.pdf'], ['DATASHEET', 'sheet.pdf']] as const) await addEquipmentFile(ops(), { equipmentId, kind, file: await staged(pdf(name), name) });
    await book('2026-11-20');
    await fileOf('signed_contract', 'contract.pdf');
    const token = tokenIn((await makeVisitSheet(ops(), { visitId: await visitId() })).url);
    const s = await sheet(token);
    const shown = s.files.map((f) => f.label);
    expect(shown.length).toBeGreaterThan(0);
    const all = (await getOrderDocuments(ops(), orderId)).documents.map((d) => [d.type.key, d.type.label]);
    for (const [, label] of all.filter(([key]) => ['signed_contract', 'deposit_proof', 'electricity_bill', 'quote'].includes(key!))) expect(shown).not.toContain(label);
    expect(s.papers.map((p) => p.fileName)).toEqual(['manual.pdf', 'sheet.pdf']);
    expect(await openPagePaper(electrician(), { kind: 'ELECTRICIAN', token, fileId: s.papers[0]!.id })).toMatchObject({ fileName: 'manual.pdf' });
    const contract = (await getOrderDocuments(ops(), orderId)).documents.find((d) => d.type.key === 'signed_contract')!;
    await expect(openPageFile(electrician(), { kind: 'ELECTRICIAN', token, documentId: contract.id, purpose: 'view' })).rejects.toMatchObject({ code: 'not_found' });
    // The customer finds the papers once it stands at their house.
    const theirs = await customersPage();
    await expect(openPagePaper(customer(), { kind: 'CUSTOMER', token: theirs, fileId: s.papers[0]!.id })).rejects.toMatchObject({ code: 'not_found' });
    await markJobDone(ops(), { orderId });
    expect((await page(theirs)).devices[0]!.papers.map((f) => f.fileName)).toEqual(['manual.pdf', 'warranty.pdf', 'sheet.pdf']);
    expect(await openPagePaper(customer(), { kind: 'CUSTOMER', token: theirs, fileId: s.papers[0]!.id })).toMatchObject({ fileName: 'manual.pdf' });
  });
});
