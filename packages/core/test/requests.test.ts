import { beforeEach, describe, expect, it } from 'vitest';
import {
  addCustomerContact,
  addJobCost,
  addOpsNote,
  allowSender,
  announceRequestMail,
  can,
  closeRequest,
  createRequest,
  createUser,
  customerOrderGroup,
  customerViewCounts,
  deleteUser,
  dismissSender,
  getCustomerCard,
  getCustomerTimeline,
  getOrderStanding,
  getOrderTimeline,
  getRequest,
  getOrderInvoices,
  getRequestTimeline,
  getStorage,
  handlesRequest,
  isIgnoredSender,
  knowsCustomer,
  listCustomers,
  listIgnoredSenders,
  listInvoices,
  listInvoicesToMake,
  listRequests,
  listUndeliveredInvoices,
  logOnRequest,
  matchRequest,
  newId,
  notifyUsers,
  orderViewFor,
  passRequest,
  requestForMail,
  requestHref,
  requestListCounts,
  requestsOf,
  requestsToDo,
  salespersonFor,
  seesCosts,
  seesInvoiceLists,
  seesInvoices,
  seesOperations,
  seesPricing,
  seesRequest,
  setRequestOrder,
  setRequestState,
  stateAfterMessage,
  suggestCustomers,
  systemCtx,
  uploadDocument,
  deleteDocument,
  type RequestMail,
} from '../src';
import { as, docType, makeUser, pdf, resetDb, stream, testDb, type TestUser } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
let sue: TestUser;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  sue = await makeUser(['SUPPORT'], 'Sue Support');
});

/** Four customers: a job under way, one that is done, an order still with sales, and one that was lost. */
async function customers() {
  const jane = (await orderAt(w, 'ACCEPTED')).orderId;
  w.clock.advanceDays(1);
  const mia = (await orderAt(w, 'QUOTED', { firstName: 'Mia', lastName: 'Miller', phone: '0498 765 432', email: 'mia@example.com', address: '9 Example Rd', suburb: 'Newtown', postcode: '2042' })).orderId;
  w.clock.advanceDays(1);
  const tom = (await orderAt(w, 'INSTALLED', { firstName: 'Tom', lastName: 'Taylor', phone: '0455 111 222', email: 'tom@example.com', address: '3 Test Ave', suburb: 'Penrith', postcode: '2750' })).orderId;
  const customerOf = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true } })).customerId;
  return { jane, mia, tom, janeId: await customerOf(jane), miaId: await customerOf(mia), tomId: await customerOf(tom) };
}

const names = (rows: { name: string }[]): string[] => rows.map((r) => r.name);

describe('the after-sales role', () => {
  it('reads what operations reads, and neither costs nor prices nor orders still being sold', () => {
    const u = { id: sue.id, roles: sue.roles };
    expect([seesOperations(u), seesInvoices(u)]).toEqual([true, true]);
    expect([seesInvoiceLists(u), seesCosts(u), seesPricing(u), can(u, 'ops.handoffs'), can(u, 'orders.work'), can(u, 'finance.invoices')]).toEqual([false, false, false, false, false, false]);
    expect([can(u, 'customers.view'), can(u, 'support.work'), can(u, 'mail.connect')]).toEqual([true, true, true]);
    const order = { ownerId: w.sam.id, stage: 'QUOTED' as never, sideState: 'NONE' as const, hasDepositRecord: true, firstPushedAt: null };
    expect(orderViewFor(u, order)).toBeNull();
    expect(orderViewFor(u, { ...order, firstPushedAt: new Date() })).toBe('OPS');
  });

  it('reads the invoice of an order, and no list of everybody’s invoices', async () => {
    const { orderId } = await orderAt(w, 'INSTALLED');
    const ctx = as(sue, w.clock);
    expect(await getOrderInvoices(ctx, orderId)).not.toBeNull();
    for (const list of [listInvoices, listInvoicesToMake, listUndeliveredInvoices]) await expect(list(ctx)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('is given out by an administrator like every other role', async () => {
    const admin = await makeUser(['ADMIN']);
    const { id } = await createUser(as(admin), { email: 'new@bluven.test', name: 'New Person', roles: ['SUPPORT'], password: 'Quite-long-password-1' });
    expect((await db.user.findUniqueOrThrow({ where: { id } })).roles).toEqual(['SUPPORT']);
  });

  it('reads the timeline of a job without what the job costs', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await addOpsNote(as(w.ops, w.clock), { orderId, body: 'Gate code is 4711' });
    await addJobCost(as(w.fin, w.clock), { orderId, kind: 'INSTALLATION', amountCents: 123_456, note: 'agreed by phone' });
    const summaries = async (who: TestUser) => (await getOrderTimeline(as(who, w.clock), orderId)).map((a) => a.summary);
    expect(await summaries(w.ops)).toContain('Cost entered');
    expect(await summaries(sue)).not.toContain('Cost entered');
    expect((await getOrderTimeline(as(sue, w.clock), orderId)).some((a) => a.body === 'Gate code is 4711')).toBe(true);
  });

  it('adds files to a job also after it is closed, and removes only its own', async () => {
    const { orderId } = await orderAt(w, 'ACCEPTED');
    const other = await docType('other');
    const mine = await uploadDocument(as(sue, w.clock), { orderId, typeId: other.id, fileName: 'manual.pdf', body: stream(pdf('manual')) });
    expect((await db.document.findUniqueOrThrow({ where: { id: mine.id } })).opsSide).toBe(true);
    const theirs = await uploadDocument(as(w.ops, w.clock), { orderId, typeId: other.id, fileName: 'plan.pdf', body: stream(pdf('plan')) });
    await expect(deleteDocument(as(sue, w.clock), { documentId: theirs.id })).rejects.toThrow('You can only replace or remove files you added yourself.');
    await deleteDocument(as(sue, w.clock), { documentId: mine.id });
    await db.order.update({ where: { id: orderId }, data: { stage: 'COMPLETED' } });
    await uploadDocument(as(sue, w.clock), { orderId, typeId: other.id, fileName: 'warranty.pdf', body: stream(pdf('warranty')) });
    const unsold = await orderAt(w, 'QUOTED', { firstName: 'Mia', phone: '0498 765 432', email: 'mia@example.com' });
    await expect(uploadDocument(as(sue, w.clock), { orderId: unsold.orderId, typeId: other.id, fileName: 'x.pdf', body: stream(pdf('x')) })).rejects.toThrow('Order not found.');
  });
});

describe('the list of customers', () => {
  it('sorts orders into under way, done and still being sold', () => {
    const group = (stage: string, sideState = 'NONE') => customerOrderGroup({ stage: stage as never, sideState: sideState as never });
    expect(['NEW', 'PROPOSAL_SENT', 'DEPOSIT_PAID', 'RETURNED'].map((s) => group(s))).toEqual(['sales', 'sales', 'sales', 'sales']);
    expect(['PUSHED', 'IN_PROGRESS', 'INSTALLED'].map((s) => group(s))).toEqual(['underway', 'underway', 'underway']);
    expect([group('COMPLETED'), group('IN_PROGRESS', 'ON_HOLD'), group('IN_PROGRESS', 'CANCELLED'), group('PROPOSAL_SENT', 'LOST')]).toEqual(['done', 'underway', null, null]);
  });

  it('shows after-sales everybody who has bought, and a manager those still being sold to as well', async () => {
    const c = await customers();
    await db.order.update({ where: { id: c.tom }, data: { stage: 'COMPLETED', completedAt: w.clock.now() } });
    const view = async (who: TestUser, v: string, q?: string) => names((await listCustomers(as(who, w.clock), { view: v as never, q })).rows);
    expect((await view(sue, 'jobs')).sort()).toEqual(['Jane Smith', 'Tom Taylor']);
    expect(await view(sue, 'underway')).toEqual(['Jane Smith']);
    expect(await view(sue, 'done')).toEqual(['Tom Taylor']);
    expect(await view(sue, 'sales')).toEqual([]);
    expect(await view(sue, 'all')).toEqual(['Tom Taylor', 'Jane Smith']);
    expect(await customerViewCounts(as(sue, w.clock))).toEqual({ jobs: 2, underway: 1, done: 1, sales: 0, all: 2 });
    expect(await view(w.manager, 'sales')).toEqual(['Mia Miller']);
    expect(await view(w.manager, 'all', 'mia')).toEqual(['Mia Miller']);
    expect(await customerViewCounts(as(w.manager, w.clock))).toEqual({ jobs: 2, underway: 1, done: 1, sales: 1, all: 3 });
    // By name, telephone number as it is said, address, e-mail address and order number.
    const no = (await db.order.findUniqueOrThrow({ where: { id: c.tom } })).orderNo;
    for (const q of ['taylor', '0455 111 222', '3 Test Ave', 'tom@example.com', no]) expect([q, await view(sue, 'all', q)]).toEqual([q, ['Tom Taylor']]);
  });

  it('finds somebody who is still being sold to for after-sales by what they say to identify themselves, in full', async () => {
    const c = await customers();
    const { orderNo } = await db.order.findUniqueOrThrow({ where: { id: c.mia } });
    const lee = (await orderAt(w, 'NEW', { firstName: 'Lee', lastName: 'Landline', phone: '(02) 9123 4567', email: 'lee@example.com' })).orderId;
    const find = async (q: string, who = sue) => names((await listCustomers(as(who, w.clock), { view: 'all', q })).rows);
    for (const q of ['Mia', 'Mia Miller', 'Newtown', '2042', '9 Example Rd', '0498 765', '765 432', 'mia@', 'example.com', orderNo.slice(0, -1), 'BLV-2026']) expect([q, (await find(q)).includes('Mia Miller')]).toEqual([q, false]);
    for (const q of ['0498 765 432', '0498765432', '0498-765-432', '+61 498 765 432', '+61 (0)498 765 432', 'Mia 0498 765 432', ' Mia@Example.com ', orderNo, orderNo.toLowerCase()]) expect([q, await find(q)]).toEqual([q, ['Mia Miller']]);
    for (const q of ['(02) 9123 4567', '9123 4567', '91234567']) expect([q, await find(q)]).toEqual([q, ['Lee Landline']]);
    expect(await find('9123 456')).toEqual([]);
    // Everything that is typed has to fit, and a number opens nobody else's door.
    expect([await find('Jane 0498 765 432'), await find('mia 0412 345 678'), await find('0412 345 678')]).toEqual([[], [], ['Jane Smith']]);
    // Nobody else gets further than before by typing a number in full.
    expect([await find('0498 765 432', w.alex), await find('0498 765 432', w.ops), await find('Mia', w.sam)]).toEqual([[], [], ['Mia Miller']]);
    expect((await db.order.findUniqueOrThrow({ where: { id: lee } })).ownerId).toBeNull();
  });

  it('keeps somebody in the list of after-sales from the deposit on, and once they got in touch', async () => {
    const c = await customers();
    const all = async (who: TestUser) => names((await listCustomers(as(who, w.clock), { view: 'all' })).rows).sort();
    expect(await all(sue)).toEqual(['Jane Smith', 'Tom Taylor']);
    // The deposit is on record, and the order has not gone to operations. It stays when the order comes to nothing.
    const dora = (await orderAt(w, 'DEPOSIT_PAID', { firstName: 'Dora', lastName: 'Deposit', phone: '0477 111 222', email: 'dora@example.com' })).orderId;
    expect(await all(sue)).toEqual(['Dora Deposit', 'Jane Smith', 'Tom Taylor']);
    await db.order.update({ where: { id: dora }, data: { sideState: 'CANCELLED' } });
    expect(await all(sue)).toEqual(['Dora Deposit', 'Jane Smith', 'Tom Taylor']);
    // A request brings somebody in, and they stay after it is closed. All their orders are named, and one being sold does not open.
    const { id } = await createRequest(as(sue, w.clock), { customerId: c.miaId, channel: 'PHONE', subject: 'When will you call?' });
    expect(await all(sue)).toEqual(['Dora Deposit', 'Jane Smith', 'Mia Miller', 'Tom Taylor']);
    await closeRequest(as(sue, w.clock), { requestId: id, resolution: 'Sam rang her.' });
    const [row] = (await listCustomers(as(sue, w.clock), { view: 'sales', q: 'mia' })).rows;
    expect(row).toMatchObject({ name: 'Mia Miller', orders: [{ id: c.mia, opens: false, group: 'sales' }] });
    expect(await customerViewCounts(as(sue, w.clock))).toEqual({ jobs: 2, underway: 2, done: 0, sales: 1, all: 4 });
  });

  it('adds up what somebody with several roles may come across', async () => {
    const c = await customers();
    const all = async (who: TestUser) => names((await listCustomers(as(who, w.clock), { view: 'all' })).rows).sort();
    const both = await makeUser(['SALES', 'SUPPORT'], 'Bo Both');
    expect(await all(both)).toEqual(['Jane Smith', 'Tom Taylor']);
    await db.order.update({ where: { id: c.mia }, data: { ownerId: both.id } });
    expect(await all(both)).toEqual(['Jane Smith', 'Mia Miller', 'Tom Taylor']);
    expect(await all(sue)).toEqual(['Jane Smith', 'Tom Taylor']);
    for (const role of ['MANAGER', 'ADMIN'] as const) expect(await all(await makeUser([role, 'SUPPORT'], `Leader ${role}`))).toEqual(['Jane Smith', 'Mia Miller', 'Tom Taylor']);
  });

  it('shows everybody else only the customers whose orders are theirs to see', async () => {
    const c = await customers();
    const all = async (who: TestUser) => names((await listCustomers(as(who, w.clock), { view: 'all' })).rows).sort();
    expect(await all(w.sam)).toEqual(['Jane Smith', 'Mia Miller', 'Tom Taylor']);
    expect(await all(w.alex)).toEqual([]);
    expect(await all(w.ops)).toEqual(['Jane Smith', 'Tom Taylor']);
    expect(await all(w.manager)).toEqual(['Jane Smith', 'Mia Miller', 'Tom Taylor']);
    await expect(listCustomers(as(w.fin, w.clock), {})).rejects.toThrow('You are not allowed to do this.');
    expect([await knowsCustomer(as(w.ops), c.miaId), await knowsCustomer(as(w.ops), c.janeId), await knowsCustomer(as(sue), c.miaId), await knowsCustomer(as(sue), 'cus_none')]).toEqual([false, true, true, false]);
    await expect(getCustomerCard(as(w.alex), c.janeId)).rejects.toThrow('Customer not found.');
    await expect(getCustomerCard(as(w.ops), c.miaId)).rejects.toThrow('Customer not found.');
  });

  it('opens an order for after-sales from the day it was pushed, and only names it before', async () => {
    const c = await customers();
    const [order] = (await getCustomerCard(as(sue), c.miaId)).orders;
    expect(order).toMatchObject({ id: c.mia, opens: false, system: null, salesperson: 'Sam Sales', group: 'sales' });
    const [job] = (await getCustomerCard(as(sue), c.janeId)).orders;
    expect(job).toMatchObject({ id: c.jane, opens: true, system: { dcWatts: 6600, storageWh: null }, group: 'underway' });
    // Their history is limited the same way: what a salesperson notes on an open sale stays with sales.
    expect(await getCustomerTimeline(as(sue), c.miaId)).toEqual([]);
    expect((await getCustomerTimeline(as(w.sam), c.miaId)).length).toBeGreaterThan(0);
    expect((await getCustomerTimeline(as(sue), c.janeId)).some((a) => a.orderId === c.jane)).toBe(true);
  });

  it('says how far an order is to whoever may open it, and only its stage to anybody else', async () => {
    const c = await customers();
    const first = async (who: TestUser, customerId: string) => (await getCustomerCard(as(who, w.clock), customerId)).orders[0]!;
    // After-sales knows that Mia is being sold to, and no more. Her salesperson and a manager read how far the sale is.
    expect(await first(sue, c.miaId)).toMatchObject({ stage: 'PROPOSAL_SENT', opens: false, status: null });
    for (const who of [w.sam, w.manager]) expect((await first(who, c.miaId)).status).toMatchObject({ key: 'PROPOSAL_SENT', label: 'Proposal sent', holder: 'CUSTOMER' });
    // A job everybody may open reads the same for all of them, on the customer's page and in the list.
    const said = await Promise.all([sue, w.ops, w.sam, w.manager].map(async (who) => (await first(who, c.janeId)).status));
    expect(said[0]).toMatchObject({ key: 'LIST_TO_CHECK', label: 'List to check', holder: 'OPERATIONS' });
    for (const status of said) expect(status).toEqual(said[0]);
    const [row] = (await listCustomers(as(sue, w.clock), { view: 'all', q: 'jane' })).rows;
    expect(row!.orders[0]!.status).toEqual(said[0]);
    const [mia] = (await listCustomers(as(sue, w.clock), { view: 'sales', q: '0498 765 432' })).rows;
    expect(mia!.orders[0]).toMatchObject({ id: c.mia, status: null });
  });

  it('gives every role that may open an order the same status and milestones', async () => {
    const c = await customers();
    // Tom's job is done and the balance is open: after-sales, operations, finance, the salesperson and a manager read one thing.
    const standings = await Promise.all([sue, w.ops, w.fin, w.sam, w.manager].map((who) => getOrderStanding(as(who, w.clock), c.tom)));
    expect(standings[0]!.status).toMatchObject({ key: 'BALANCE_DUE', label: 'Installed, balance due', holder: 'CUSTOMER' });
    expect(standings[0]!.milestones.map((m) => `${m.key} ${m.state}`)).toEqual(['LEAD DONE', 'PROPOSAL DONE', 'DEPOSIT DONE', 'HANDOVER DONE', 'GOODS DONE', 'INSTALLATION DONE', 'BALANCE NEXT']);
    for (const standing of standings) expect(standing).toEqual(standings[0]);
    // Nobody reads it of an order that is not theirs to open: another salesperson, and after-sales while it is being sold.
    await expect(getOrderStanding(as(w.alex, w.clock), c.tom)).rejects.toMatchObject({ code: 'not_found' });
    await expect(getOrderStanding(as(sue, w.clock), c.mia)).rejects.toMatchObject({ code: 'not_found' });
    await expect(getOrderStanding(as(w.ops, w.clock), c.mia)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('takes a new telephone number or address from after-sales, under the rules sales has', async () => {
    const c = await customers();
    await addCustomerContact(as(sue, w.clock), { customerId: c.janeId, phone: '(02) 9123 4567', email: 'Jane.Home@example.com' });
    const card = await getCustomerCard(as(sue), c.janeId);
    expect([card.phones.map((p) => p.normalized), card.emails.map((e) => e.email)]).toEqual([
      ['+61412345678', '+61291234567'],
      ['jane@example.com', 'jane.home@example.com'],
    ]);
    // Somebody else's, a colleague's, and something that is no address: refused, and nothing half done.
    const add = (over: { phone?: string; email?: string }, who = sue) => addCustomerContact(as(who, w.clock), { customerId: c.janeId, ...over });
    await expect(add({ phone: '0400 000 111', email: 'mia@example.com' })).rejects.toMatchObject({ fieldErrors: { email: expect.stringContaining('already on file for another customer') } });
    await expect(add({ email: w.ops.email })).rejects.toMatchObject({ fieldErrors: { email: expect.stringContaining('Olly Ops’s address') } });
    await expect(add({ email: 'nonsense' })).rejects.toMatchObject({ fieldErrors: { email: expect.stringContaining('not a valid email address') } });
    await expect(add({})).rejects.toThrow('Enter a phone number or an e-mail address.');
    expect((await getCustomerCard(as(sue), c.janeId)).phones).toHaveLength(2);
    await add({ email: 'mia@example.com' }, w.manager);
    await expect(add({ phone: '0400 000 111' }, w.sam)).rejects.toThrow('You are not allowed to do this.');
  });
});

describe('a request entered by hand', () => {
  it('goes to after-sales, on the customer’s order, and is on the order’s timeline', async () => {
    const c = await customers();
    const { id, requestNo } = await createRequest(as(w.sam, w.clock), { customerId: c.janeId, channel: 'PHONE', subject: 'Inverter shows a red light', body: 'Since Monday morning.' });
    expect(requestNo).toBe('SR-2026-00001');
    expect(await getRequest(as(sue), id)).toMatchObject({ who: 'Jane Smith', line: 'SUPPORT', state: 'OPEN', order: { id: c.jane }, createdBy: 'Sam Sales', handles: true });
    expect((await db.notification.findMany({ where: { type: 'support.new' } })).map((n) => [n.userId, n.title, n.body, n.href, n.emailStatus])).toEqual([[sue.id, 'New request SR-2026-00001 from Jane Smith', 'Inverter shows a red light', `/support/${id}`, 'PENDING']]);
    // The job is with operations: its salesperson sees the request they entered, but not on the order.
    expect((await getOrderTimeline(as(w.ops), c.jane))[0]).toMatchObject({ type: 'REQUEST', summary: 'Customer called: Inverter shows a red light', body: 'Since Monday morning.', requestId: id });
    expect((await getOrderTimeline(as(w.sam), c.jane)).some((a) => a.type === 'REQUEST')).toBe(false);
    expect((await getRequestTimeline(as(w.sam), id)).map((a) => a.summary)).toEqual(['Customer called: Inverter shows a red light']);
    // About an order still being sold it is the salesperson's to know.
    await createRequest(as(sue, w.clock), { customerId: c.miaId, channel: 'EMAIL', subject: 'When will you call?' });
    expect((await getOrderTimeline(as(w.sam), c.mia))[0]).toMatchObject({ summary: 'Customer wrote: When will you call?', opsSide: false });
  });

  it('needs a customer the person knows, or after-sales to say who got in touch', async () => {
    const c = await customers();
    const make = (who: TestUser, over: Record<string, unknown>) => createRequest(as(who, w.clock), { channel: 'PHONE', subject: 'A question', ...over });
    await expect(make(w.alex, { customerId: c.janeId })).rejects.toThrow('Customer not found.');
    await expect(make(w.fin, { customerId: c.janeId })).rejects.toThrow('You are not allowed to do this.');
    await expect(make(w.ops, { contactName: 'Somebody' })).rejects.toThrow('Choose the customer first.');
    await expect(make(sue, {})).rejects.toMatchObject({ fieldErrors: { contactName: 'Say who got in touch, or choose the customer.' } });
    await expect(make(sue, { customerId: c.janeId, orderId: c.tom })).rejects.toMatchObject({ fieldErrors: { orderId: 'Choose one of this customer’s orders.' } });
    await expect(make(sue, { customerId: c.janeId, subject: ' ', channel: 'PIGEON' })).rejects.toMatchObject({ fieldErrors: { subject: 'Say in a few words what it is about.', channel: 'Choose how they got in touch.' } });
    const { id } = await make(sue, { contactName: 'Tina Taylor', contactPhone: '0455 111 222' });
    expect(await getRequest(as(sue), id)).toMatchObject({ who: 'Tina Taylor', known: false, customer: null, order: null });
    // Nobody but after-sales and the managers sees it.
    await expect(getRequest(as(w.ops), id)).rejects.toThrow('Request not found.');
    expect((await getRequest(as(w.manager), id)).handles).toBe(true);
  });
});

describe('working on a request', () => {
  const open = async (over: Record<string, unknown> = {}) => {
    const c = await customers();
    const { id } = await createRequest(as(sue, w.clock), { customerId: c.janeId, channel: 'PHONE', subject: 'No power', ...over });
    return { ...c, id };
  };

  it('records calls and notes, and tells those it is with when a colleague adds one', async () => {
    const { id } = await open();
    w.clock.advanceMinutes(10);
    await logOnRequest(as(sue, w.clock), { requestId: id, type: 'CALL', body: 'Asked for a photo of the screen', outcome: 'connected', direction: 'outbound' });
    expect((await getRequestTimeline(as(sue), id))[0]).toMatchObject({ type: 'CALL', summary: 'Outgoing call: spoke with customer', body: 'Asked for a photo of the screen' });
    expect((await getRequest(as(sue), id)).lastAt).toEqual(w.clock.now());
    expect(await db.notification.count({ where: { type: 'support.note' } })).toBe(0);
    // Operations has the job, so they read the request and can add what they know, but not work on it.
    await logOnRequest(as(w.ops, w.clock), { requestId: id, type: 'NOTE', body: 'The breaker was replaced last week' });
    expect((await db.notification.findMany({ where: { type: 'support.note' } })).map((n) => [n.userId, n.title])).toEqual([[sue.id, 'New note on SR-2026-00001 from a colleague']]);
    expect((await getRequest(as(w.ops), id)).handles).toBe(false);
    await expect(logOnRequest(as(w.ops, w.clock), { requestId: id, type: 'CALL', body: 'Called', outcome: 'connected' })).rejects.toThrow('This request is with somebody else.');
    await expect(closeRequest(as(w.ops, w.clock), { requestId: id, resolution: 'Done' })).rejects.toThrow('This request is with somebody else.');
    await expect(logOnRequest(as(w.alex, w.clock), { requestId: id, type: 'NOTE', body: 'Hello' })).rejects.toThrow('Request not found.');
  });

  it('is passed on to operations, to a salesperson, and back', async () => {
    const { id, janeId } = await open();
    const lists = async (who: TestUser) => {
      const n = await requestListCounts(as(who));
      return [n.todo, n.passed, n.waiting, n.closed];
    };
    expect([await lists(sue), await lists(w.ops), await requestsToDo(as(sue)), await requestsToDo(as(w.ops))]).toEqual([[1, 0, 0, 0], [0, 1, 0, 0], 1, 0]);
    await passRequest(as(sue, w.clock), { requestId: id, line: 'OPERATIONS', note: 'Can the electrician go out again?' });
    expect([await lists(sue), await lists(w.ops), await requestsToDo(as(sue)), await requestsToDo(as(w.ops))]).toEqual([[0, 1, 0, 0], [1, 0, 0, 0], 0, 1]);
    expect(await db.notification.findFirstOrThrow({ where: { type: 'support.passed' } })).toMatchObject({ userId: w.ops.id, title: 'Request SR-2026-00001 passed on to you', body: 'Jane Smith: No power\nCan the electrician go out again?', emailStatus: 'PENDING' });
    expect((await getRequestTimeline(as(w.ops), id))[0]).toMatchObject({ summary: 'Request passed on to operations', body: 'Can the electrician go out again?' });
    await expect(passRequest(as(sue, w.clock), { requestId: id, line: 'OPERATIONS' })).rejects.toThrow('The request is with them already.');

    // To a salesperson: the one with the customer's latest order is suggested. Another one does not see it.
    expect(await salespersonFor(db, janeId)).toBe(w.sam.id);
    await passRequest(as(w.ops, w.clock), { requestId: id, line: 'SALES', assigneeId: w.sam.id });
    expect([(await getRequest(as(w.sam), id)).handles, await requestsToDo(as(w.sam)), await requestsToDo(as(w.manager))]).toEqual([true, 1, 0]);
    await expect(getRequest(as(w.alex), id)).rejects.toThrow('Request not found.');
    await expect(passRequest(as(sue, w.clock), { requestId: id, line: 'SALES', assigneeId: w.ops.id })).rejects.toMatchObject({ fieldErrors: { assigneeId: 'Choose an active salesperson.' } });
    // Without a name the managers say who.
    await passRequest(as(w.sam, w.clock), { requestId: id, line: 'SALES' });
    expect([await requestsToDo(as(w.manager)), await requestsToDo(as(w.sam))]).toEqual([1, 0]);
    await expect(getRequest(as(w.sam), id)).rejects.toThrow('Request not found.');
    await passRequest(as(w.manager, w.clock), { requestId: id, line: 'SUPPORT', note: 'Sorted out with the customer' });
    expect([await requestsToDo(as(sue)), (await getRequest(as(sue), id)).assignee]).toEqual([1, null]);
  });

  it('waits for the customer, is closed with what was done, and can be opened again', async () => {
    const { id } = await open();
    const say = async () => (({ state, resolution, closedBy }) => ({ state, resolution, closedBy }))(await getRequest(as(sue), id));
    await setRequestState(as(sue, w.clock), { requestId: id, state: 'WAITING' });
    expect([(await say()).state, await requestsToDo(as(sue)), (await requestListCounts(as(sue))).waiting]).toEqual(['WAITING', 0, 1]);
    await setRequestState(as(sue, w.clock), { requestId: id, state: 'OPEN' });
    await expect(closeRequest(as(sue, w.clock), { requestId: id, resolution: '  ' })).rejects.toMatchObject({ fieldErrors: { resolution: 'Say what was done.' } });
    await closeRequest(as(sue, w.clock), { requestId: id, resolution: 'Breaker reset, works again' });
    expect(await say()).toEqual({ state: 'CLOSED', resolution: 'Breaker reset, works again', closedBy: 'Sue Support' });
    await expect(closeRequest(as(sue, w.clock), { requestId: id, resolution: 'x' })).rejects.toThrow('This request is closed already.');
    await expect(setRequestState(as(sue, w.clock), { requestId: id, state: 'WAITING' })).rejects.toThrow('This request is closed. Open it again first.');
    await expect(passRequest(as(sue, w.clock), { requestId: id, line: 'OPERATIONS' })).rejects.toThrow('This request is closed. Open it again first.');
    await setRequestState(as(sue, w.clock), { requestId: id, state: 'OPEN' });
    expect(await say()).toEqual({ state: 'OPEN', resolution: '', closedBy: null });
    expect((await getRequestTimeline(as(sue), id)).map((a) => a.summary)).toEqual(['Request opened again', 'Request closed', 'To do again', 'Waiting for the customer', 'Customer called: No power']);
  });

  it('tells the colleague who entered it how it ended', async () => {
    const c = await customers();
    const { id } = await createRequest(as(w.sam, w.clock), { customerId: c.janeId, channel: 'PHONE', subject: 'Panel loose' });
    await closeRequest(as(sue, w.clock), { requestId: id, resolution: 'Fixed on site' });
    expect((await db.notification.findMany({ where: { type: 'support.closed' } })).map((n) => [n.userId, n.title, n.body])).toEqual([[w.sam.id, 'Request SR-2026-00001 is closed', 'Jane Smith: Panel loose\nFixed on site']]);
  });

  it('changes the order it is about, with everything said in it', async () => {
    const { id, janeId, jane, tom } = await open();
    const second = (await orderAt(w, 'OPENED', { address: '88 Second St' })).orderId;
    expect((await db.order.findUniqueOrThrow({ where: { id: second } })).customerId).toBe(janeId);
    await setRequestOrder(as(sue, w.clock), { requestId: id, orderId: second });
    expect(await db.activity.findMany({ where: { requestId: id }, select: { orderId: true, opsSide: true } })).toEqual([{ orderId: second, opsSide: false }]);
    await expect(setRequestOrder(as(sue, w.clock), { requestId: id, orderId: tom })).rejects.toMatchObject({ fieldErrors: { orderId: 'Choose one of this customer’s orders.' } });
    await setRequestOrder(as(sue, w.clock), { requestId: id, orderId: null });
    expect(await db.activity.findMany({ where: { requestId: id }, select: { orderId: true, opsSide: true } })).toEqual([{ orderId: null, opsSide: true }]);
    await setRequestOrder(as(sue, w.clock), { requestId: id, orderId: jane });
    expect((await requestsOf(as(w.ops), { orderId: jane })).map((r) => r.id)).toEqual([id]);
  });

  it('goes with the orders of a salesperson who is deleted', async () => {
    const { id } = await open();
    await passRequest(as(sue, w.clock), { requestId: id, line: 'SALES', assigneeId: w.sam.id });
    const admin = await makeUser(['ADMIN', 'MANAGER'], 'Ada Admin');
    // Sam cannot take work any more: the managers see it until somebody else has it.
    await db.user.update({ where: { id: w.sam.id }, data: { isActive: false } });
    expect(await requestsToDo(as(w.manager))).toBe(1);
    await db.user.update({ where: { id: w.sam.id }, data: { isActive: true } });
    await deleteUser(as(admin, w.clock), { userId: w.sam.id, ordersTo: w.alex.id });
    expect((await getRequest(as(w.alex), id)).handles).toBe(true);
  });

  it('is seen to by the managers while nobody is in after-sales', async () => {
    const { id } = await open();
    expect(await requestsToDo(as(w.manager))).toBe(0);
    await db.user.update({ where: { id: sue.id }, data: { isActive: false } });
    expect(await requestsToDo(as(w.manager))).toBe(1);
    await passRequest(as(w.manager, w.clock), { requestId: id, line: 'OPERATIONS' });
    await db.notification.deleteMany({});
    await passRequest(as(w.ops, w.clock), { requestId: id, line: 'SUPPORT' });
    expect((await db.notification.findMany()).map((n) => [n.userId, n.type])).toEqual([[w.manager.id, 'support.passed']]);
  });

  it('is found by its number, by what it is about and by everything a customer is found by', async () => {
    const { id } = await open();
    await createRequest(as(sue, w.clock), { channel: 'PHONE', subject: 'Price of a battery', contactName: 'Walter Unknown', contactPhone: '0400 999 888' });
    const search = async (who: TestUser, q: string) => (await listRequests(as(who), { q })).rows.map((r) => r.who);
    for (const q of ['SR-2026-00001', 'no power', 'smith', '0412 345 678', 'jane@example.com', '12 Sample']) expect([q, await search(sue, q)]).toEqual([q, ['Jane Smith']]);
    expect([await search(sue, 'walter'), await search(sue, '0400 999'), await search(w.ops, 'walter')]).toEqual([['Walter Unknown'], ['Walter Unknown'], []]);
    expect((await listRequests(as(sue), {})).rows.map((r) => r.who)).toEqual(['Jane Smith', 'Walter Unknown']);
    await closeRequest(as(sue, w.clock), { requestId: id, resolution: 'Done' });
    expect(await search(sue, 'smith')).toEqual(['Jane Smith']);
  });
});

describe('who sees and who works on a request', () => {
  it('after-sales and the managers all, the others what is with them', () => {
    const facts = { line: 'SUPPORT' as const, assigneeId: null as string | null, createdById: null as string | null, orderPushed: false };
    const who = (u: TestUser, r: Partial<Omit<typeof facts, 'line'>> & { line?: 'SUPPORT' | 'OPERATIONS' | 'SALES' } = {}) => [seesRequest(u, { ...facts, ...r }), handlesRequest(u, { ...facts, ...r })];
    expect([who(sue), who(w.manager), who(w.ops), who(w.sam), who(w.fin)]).toEqual([[true, true], [true, true], [false, false], [false, false], [false, false]]);
    expect([who(w.ops, { orderPushed: true }), who(w.ops, { line: 'OPERATIONS' }), who(w.ops, { createdById: w.ops.id })]).toEqual([[true, false], [true, true], [true, false]]);
    expect([who(w.sam, { line: 'SALES' }), who(w.sam, { line: 'SALES', assigneeId: w.sam.id }), who(w.sam, { line: 'SUPPORT', assigneeId: w.sam.id }), who(w.sam, { orderPushed: true })]).toEqual([[false, false], [true, true], [false, false], [false, false]]);
    // Finance does not see customers' requests, not even one a person entered before they changed roles.
    expect(who(w.fin, { createdById: w.fin.id })).toEqual([false, false]);
  });
});

describe('mail to the after-sales address', () => {
  const T0 = new Date('2026-11-11T00:00:00Z');
  const minutes = (n: number): Date => new Date(T0.getTime() + n * 60_000);

  const take = (over: Partial<RequestMail>) =>
    db.$transaction(async (tx) => {
      const mail: RequestMail = { direction: 'IN', at: T0, customerId: null, orderId: null, requestId: null, name: 'Tina Taylor', address: 'tina@elsewhere.example', subject: 'Battery is beeping', ...over };
      const found = await requestForMail(tx, systemCtx(db, 'Mail', () => minutes(500)), mail);
      if (!found) return null;
      // What the mailbox reader stores with it.
      const [id, activityId] = [newId('eml'), newId('act')];
      const r = found.request;
      await tx.emailMessage.create({ data: { id, activityId, requestId: r.id, customerId: r.customerId, orderId: r.orderId, direction: mail.direction, fromAddress: mail.direction === 'IN' ? mail.address : 'support@bluven.test', toAddresses: [], ccAddresses: [], references: [], subject: mail.subject, bodyText: `${mail.subject}, says ${mail.name}`, sentAt: mail.at, unknownSender: mail.direction === 'IN' ? mail.address : null } });
      await tx.activity.create({ data: { id: activityId, requestId: r.id, customerId: r.customerId, orderId: r.orderId, type: mail.direction === 'IN' ? 'EMAIL_IN' : 'EMAIL_OUT', occurredAt: mail.at, summary: mail.subject } });
      return { id: r.id, isNew: found.isNew, state: r.state, messageId: id };
    });

  it('moves the state only forward in time, whatever order it is read in', () => {
    const r = { state: 'OPEN' as const, stateAt: minutes(10) };
    expect(stateAfterMessage(r, { direction: 'OUT', at: minutes(20) })).toEqual({ state: 'WAITING', stateAt: minutes(20) });
    expect(stateAfterMessage(r, { direction: 'OUT', at: minutes(5) })).toEqual(r);
    expect(stateAfterMessage({ state: 'WAITING', stateAt: minutes(10) }, { direction: 'IN', at: minutes(11) })).toEqual({ state: 'OPEN', stateAt: minutes(11) });
    expect(stateAfterMessage({ state: 'CLOSED', stateAt: minutes(10) }, { direction: 'IN', at: minutes(9) }).state).toBe('CLOSED');
    expect(stateAfterMessage({ state: 'CLOSED', stateAt: minutes(10) }, { direction: 'IN', at: minutes(11) }).state).toBe('OPEN');
    expect(stateAfterMessage({ state: 'CLOSED', stateAt: minutes(10) }, { direction: 'OUT', at: minutes(11) }).state).toBe('CLOSED');
  });

  it('opens a request, continues the one that is open, and opens a closed one again only from its own conversation', async () => {
    const first = (await take({}))!;
    expect(first).toMatchObject({ isNew: true, state: 'OPEN' });
    expect(await take({ at: minutes(5), subject: 'And another thing' })).toMatchObject({ id: first.id, isNew: false });
    expect(await take({ at: minutes(9), direction: 'OUT', requestId: first.id })).toMatchObject({ id: first.id, state: 'WAITING' });
    expect(await getRequest(as(sue), first.id)).toMatchObject({ who: 'Tina Taylor', subject: 'Battery is beeping', openedAt: T0, lastAt: minutes(9), channel: 'EMAIL', createdBy: null });
    // Older mail read in later only says that it began earlier.
    expect(await take({ at: minutes(-60), requestId: first.id })).toMatchObject({ state: 'WAITING' });
    expect((await getRequest(as(sue), first.id)).openedAt).toEqual(minutes(-60));

    await closeRequest(as(sue, { ...w.clock, now: () => minutes(30) } as never), { requestId: first.id, resolution: 'Done' });
    expect(await take({ at: minutes(40), requestId: first.id })).toMatchObject({ id: first.id, state: 'OPEN' });
    expect((await getRequest(as(sue), first.id)).resolution).toBe('');
    await closeRequest(as(sue, { ...w.clock, now: () => minutes(50) } as never), { requestId: first.id, resolution: 'Done' });
    expect(await take({ at: minutes(60), subject: 'Something new' })).toMatchObject({ isNew: true });
    // What we write by ourselves is nobody's request.
    expect(await take({ at: minutes(61), direction: 'OUT', address: 'other@elsewhere.example' })).toBeNull();
  });

  it('tells after-sales, in the CRM only', async () => {
    const { id } = (await take({}))!;
    await db.$transaction(async (tx) => {
      const r = (await requestForMail(tx, systemCtx(db), { direction: 'IN', at: minutes(1), customerId: null, orderId: null, requestId: id, name: 'Tina', address: 'tina@elsewhere.example', subject: 'Re: Battery' }))!;
      await announceRequestMail(tx, systemCtx(db), r.request, { isNew: r.isNew, who: 'Tina Taylor', subject: 'Re: Battery', snippet: 'Still beeping' });
    });
    expect((await db.notification.findMany()).map((n) => [n.userId, n.type, n.title, n.body, n.emailStatus])).toEqual([[sue.id, 'support.message', 'Request SR-2026-00001: email from Tina Taylor', 'Re: Battery\nStill beeping', 'NONE']]);
  });

  it('is matched to a customer, with everything in it, and the address is known from then on', async () => {
    const c = await customers();
    const { id } = (await take({}))!;
    const other = (await take({ address: 'tina@elsewhere.example', at: minutes(3) }))!;
    expect(other.id).toBe(id);
    expect(await matchRequest(as(sue, w.clock), { requestId: id, customerId: c.tomId, keepAddress: true })).toEqual({ addressProblem: null });
    expect(await getRequest(as(sue), id)).toMatchObject({ who: 'Tom Taylor', known: true, customer: { id: c.tomId }, order: { id: c.tom }, contact: { name: 'Tina Taylor', email: 'tina@elsewhere.example' } });
    expect(await db.emailMessage.findMany({ where: { requestId: id }, select: { customerId: true, orderId: true, opsSide: true, unknownSender: true } })).toEqual(Array(2).fill({ customerId: c.tomId, orderId: c.tom, opsSide: true, unknownSender: null }));
    expect((await getOrderTimeline(as(w.ops), c.tom))[0]!.summary).toBe('Request matched to Tom Taylor');
    expect((await getCustomerCard(as(sue), c.tomId)).emails.map((e) => e.email)).toEqual(['tom@example.com', 'tina@elsewhere.example']);
    await expect(matchRequest(as(sue, w.clock), { requestId: id, customerId: c.tomId, keepAddress: true })).rejects.toThrow('The request is with this customer already.');

    // The wrong customer after all: the messages move, and the address leaves the record it was put on by mistake.
    await matchRequest(as(sue, w.clock), { requestId: id, customerId: c.janeId, keepAddress: true });
    expect((await getCustomerCard(as(sue), c.tomId)).emails.map((e) => e.email)).toEqual(['tom@example.com']);
    expect((await getCustomerCard(as(sue), c.janeId)).emails.map((e) => e.email)).toContain('tina@elsewhere.example');
    expect(await db.emailMessage.count({ where: { requestId: id, customerId: c.janeId, orderId: c.jane } })).toBe(2);
    expect(await getOrderTimeline(as(w.ops), c.tom).then((t) => t.some((a) => a.requestId === id))).toBe(false);
    await expect(matchRequest(as(w.ops, w.clock), { requestId: id, customerId: c.tomId, keepAddress: false })).rejects.toThrow('You are not allowed to do this.');
  });

  it('is matched without the address when that is another customer’s, or not wanted, and then says who wrote', async () => {
    const c = await customers();
    const { id } = (await take({ address: 'mia@example.com', name: 'Mia Miller' }))!;
    const { addressProblem } = await matchRequest(as(sue, w.clock), { requestId: id, customerId: c.tomId, keepAddress: true });
    expect(addressProblem).toContain('already on file for another customer');
    expect((await getCustomerCard(as(sue), c.tomId)).emails).toHaveLength(1);
    expect((await db.emailMessage.findFirstOrThrow({ where: { requestId: id } })).unknownSender).toBe('mia@example.com');
    // An address that had been on the record before the request stays there when the match is corrected.
    await matchRequest(as(sue, w.clock), { requestId: id, customerId: c.miaId, keepAddress: true });
    expect((await db.emailMessage.findFirstOrThrow({ where: { requestId: id } })).unknownSender).toBeNull();
    await matchRequest(as(sue, w.clock), { requestId: id, customerId: c.janeId, keepAddress: false });
    expect((await getCustomerCard(as(sue), c.miaId)).emails.map((e) => e.email)).toEqual(['mia@example.com']);
  });

  it('suggests who it may be from, by what is in the message', async () => {
    const c = await customers();
    const orderNo = (await db.order.findUniqueOrThrow({ where: { id: c.jane } })).orderNo;
    const { id, messageId } = (await take({ name: 'Mia Miller', subject: `Question about ${orderNo.toLowerCase()}` }))!;
    await db.emailMessage.update({ where: { id: messageId }, data: { bodyText: 'Please call Tom on 0455 111 222.\nWe live at 3  test ave, Penrith.' } });
    expect(await suggestCustomers(as(sue), id)).toEqual([
      { id: c.janeId, name: 'Jane Smith', reasons: ['order'] },
      { id: c.tomId, name: 'Tom Taylor', reasons: ['phone', 'address'] },
      { id: c.miaId, name: 'Mia Miller', reasons: ['name'] },
    ]);
    const nobody = (await take({ name: 'Walter', address: 'w@elsewhere.example', subject: 'Hello' }))!;
    expect(await suggestCustomers(as(sue), nobody.id)).toEqual([]);
  });

  it('is thrown out when it is from no customer, with its files, and nothing more is taken in from there', async () => {
    const { id, messageId } = (await take({ name: 'Shop', address: 'news@shop.example', subject: 'Big sale' }))!;
    const temp = await getStorage().writeTemp(stream('a flyer'), 1000);
    await getStorage().commit(temp.tempPath, 'mail/unmatched/x/flyer.pdf');
    await db.emailAttachment.create({ data: { id: newId('ema'), messageId, fileName: 'flyer.pdf', sizeBytes: 7, storageKey: 'mail/unmatched/x/flyer.pdf' } });
    await expect(dismissSender(as(w.ops), { requestId: id })).rejects.toThrow('You are not allowed to do this.');
    // After-sales was told that a customer wrote, as the mailbox reader does. That is not left standing once it is clear that nobody did.
    const told = { href: requestHref(id) };
    await notifyUsers(db, systemCtx(db, 'Mail'), [sue.id, w.manager.id], { type: 'support.new', title: 'New request from Shop', body: 'Big sale', href: told.href, inAppOnly: true });
    expect(await db.notification.count({ where: told })).toBe(2);
    expect(await dismissSender(as(sue, w.clock), { requestId: id })).toEqual({ address: 'news@shop.example' });
    expect(await db.notification.count({ where: told })).toBe(0);
    expect([await db.serviceRequest.count(), await db.emailMessage.count(), await db.activity.count({ where: { summary: 'Big sale' } }), await db.emailAttachment.count()]).toEqual([0, 0, 0, 0]);
    expect(await getStorage().size('mail/unmatched/x/flyer.pdf')).toBeNull();
    expect([await isIgnoredSender(db, 'news@shop.example'), (await listIgnoredSenders(as(sue))).map((s) => s.address)]).toEqual([true, ['news@shop.example']]);
    await allowSender(as(sue, w.clock), { address: 'news@shop.example' });
    expect(await isIgnoredSender(db, 'news@shop.example')).toBe(false);

    // Never for a customer, and not for what somebody took down by hand.
    const c = await customers();
    const mine = await createRequest(as(sue, w.clock), { customerId: c.janeId, channel: 'EMAIL', subject: 'Hello' });
    await expect(dismissSender(as(sue, w.clock), { requestId: mine.id })).rejects.toThrow('This request belongs to a customer.');
    const caller = await createRequest(as(sue, w.clock), { contactName: 'Somebody', channel: 'PHONE', subject: 'Hello' });
    await expect(dismissSender(as(sue, w.clock), { requestId: caller.id })).rejects.toThrow('This request did not come with an e-mail address.');
  });

  it('keeps an order’s mail apart from the salesperson once the order is with operations', async () => {
    const c = await customers();
    const taken = (await take({ customerId: c.janeId, orderId: c.jane, address: 'jane@example.com', name: 'Jane Smith' }))!;
    expect((await requestsOf(as(sue), { customerId: c.janeId })).map((r) => r.id)).toEqual([taken.id]);
    expect(await requestsOf(as(w.sam), { customerId: c.janeId })).toEqual([]);
  });
});
