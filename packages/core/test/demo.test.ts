import { beforeEach, describe, expect, it } from 'vitest';
import { getOperationsView, loadStockBalances, orderStatuses, suggestCustomers, supplyStates, userCtx, verifyPassword } from '../src';
import { DEMO_PASSWORD, DEMO_USERS, createDemoData, samplePdf } from '../src/services/demo';
import { makeUser, resetDb } from './helpers';

describe('demo data', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('fills an empty database with an account per role and orders at every point, from the pool to a closed job', async () => {
    const db = await resetDb();
    const today = new Date('2026-11-13T02:00:00Z');
    const summary = await createDemoData(db, today);
    expect(summary).toEqual({ users: DEMO_USERS.length, orders: 23 });

    const users = await db.user.findMany();
    expect(users.map((u) => u.email).sort()).toEqual(DEMO_USERS.map((u) => u.email).sort());
    expect(await verifyPassword(DEMO_PASSWORD, users[0]!.passwordHash)).toBe(true);
    expect(users.every((u) => !u.mustChangePassword)).toBe(true);

    const orders = await db.order.findMany({ select: { stage: true, sideState: true, ownerId: true, openedAt: true, leadOriginId: true } });
    const at = (stage: string, sideState = 'NONE') => orders.filter((o) => o.stage === stage && o.sideState === sideState).length;
    expect(orders.filter((o) => o.ownerId === null)).toHaveLength(2);
    // Two in the pool and one that is assigned and waiting to be opened.
    expect(at('NEW')).toBe(3);
    expect(at('FOLLOW_UP')).toBe(1);
    expect(at('DESIGN')).toBe(2);
    expect(at('PROPOSAL_SENT')).toBe(2);
    expect(at('DEPOSIT_PAID')).toBe(2);
    expect(at('PUSHED')).toBe(1);
    expect(at('RETURNED')).toBe(1);
    expect(at('IN_PROGRESS')).toBe(5);
    expect(at('INSTALLED')).toBe(2);
    expect(at('COMPLETED')).toBe(2);
    expect(at('PROPOSAL_SENT', 'LOST')).toBe(1);
    expect(at('FOLLOW_UP', 'ON_HOLD')).toBe(1);
    // Every job that was opened says where its customer came from.
    expect(orders.filter((o) => o.openedAt)).toHaveLength(20);
    expect(orders.every((o) => !o.openedAt === !o.leadOriginId)).toBe(true);

    // Following up is shown from several sides: to be rung again today, two versions in the making, the third time today, and a yes that waits for the deposit.
    const sales = await db.order.findMany({ where: { stage: { in: ['FOLLOW_UP', 'DESIGN', 'PROPOSAL_SENT'] }, sideState: 'NONE' }, orderBy: { orderNo: 'asc' }, select: { id: true, customer: { select: { lastName: true } } } });
    const standing = await orderStatuses(db, sales.map((o) => o.id), today);
    expect(sales.map((o) => [o.customer.lastName, standing.get(o.id)!.detail, standing.get(o.id)!.holder])).toEqual([
      ['Wilson', 'Contacted once', 'SALES'],
      ['Roberts', '', 'SALES'],
      ['Taylor', 'Still thinking · followed up 2 times', 'SALES'],
      ['Chen', 'Version 2 is not sent yet', 'SALES'],
      ['Martin', 'Said yes, waiting for the deposit', 'CUSTOMER'],
    ]);

    // What operations works with is there: the record of each accepted job, and the e-mails queued for its customer.
    expect(await db.opsJob.count()).toBe(9);
    // The e-mails that were due have gone out, as the worker would have left them: none waits, and none was held back.
    expect((await db.customerNotice.groupBy({ by: ['kind', 'status'], _count: { _all: true }, orderBy: { kind: 'asc' } })).map((g) => [g.kind, g.status, g._count._all])).toEqual([
      ['JOB_DONE', 'SENT', 4],
      ['SCHEDULE', 'SENT', 1],
      ['WELCOME', 'SENT', 9],
    ]);
    expect(await db.deposit.count({ where: { status: 'CONFIRMED' } })).toBe(9);
    expect(await db.deposit.count({ where: { status: 'PENDING' } })).toBe(4);
    // The balance follows the rule: asked for with the thank-you, and with the salesperson once its day has passed.
    const installed = await db.order.findFirstOrThrow({ where: { stage: 'INSTALLED', customer: { lastName: 'Mitchell' } }, select: { opsJob: { select: { balanceChaseAskedAt: true } } } });
    expect(installed.opsJob?.balanceChaseAskedAt).not.toBeNull();
    expect(await db.document.count({ where: { type: { key: 'compliance_certificate' } } })).toBe(2);
    expect(await db.task.count({ where: { kind: 'BALANCE', status: 'OPEN' } })).toBe(1);

    // Ordering and arrival: the lists to choose from, the equipment of each job, and what was ordered for it.
    expect(await db.supplier.count()).toBe(2);
    expect(await db.equipment.count()).toBe(6);
    expect(await db.equipment.count({ where: { priceCents: null } })).toBe(0);
    expect(await db.purchaseOrder.count()).toBe(8);
    expect(await db.purchaseOrder.count({ where: { paidOn: { not: null } } })).toBe(1);
    const jobs = await db.opsJob.findMany({ select: { orderId: true, supplyTracked: true, installerId: true, installDate: true, order: { select: { stage: true, customer: { select: { lastName: true } } } } } });
    expect(jobs.every((j) => j.supplyTracked)).toBe(true);
    const states = await supplyStates(db, jobs.map((j) => j.orderId));
    const jobOf = (lastName: string) => jobs.find((j) => j.order.customer.lastName === lastName)!;
    // One job being arranged waits for its battery, so nobody is booked yet; every other job has everything.
    const arranging = jobOf('Harris');
    expect(states.get(arranging.orderId)).toBe('ORDERED');
    expect(arranging.installerId).toBeNull();
    expect(arranging.installDate).toBeNull();
    expect(jobs.filter((j) => j !== arranging).map((j) => states.get(j.orderId))).toEqual(Array(8).fill('ARRIVED'));
    // Some of what was ordered went to stock rather than to a job.
    expect(await db.purchaseOrderLine.count({ where: { orderId: null } })).toBe(1);
    // The goods of two jobs were delivered to the site. The panels for stock, one job's inverter and everything for five
    // other jobs came in at the main warehouse, and one battery is still to come.
    expect((await db.purchaseOrderLine.groupBy({ by: ['arrivedPlace'], _count: { _all: true }, orderBy: { arrivedPlace: 'asc' } })).map((g) => [g.arrivedPlace, g._count._all])).toEqual([
      ['SITE', 6],
      ['WAREHOUSE', 15],
      [null, 1],
    ]);

    // A job at every place operations can have one: what its list of things to do says, in the order it says it.
    const ops = userCtx(db, users.find((u) => u.roles.includes('OPS'))!, { now: () => today });
    const todo = async (lastName: string) => (await getOperationsView(ops, jobOf(lastName).orderId))!.todo.map((i) => `${i.state} ${i.key}`);
    // Waiting for a battery.
    expect(await todo('Harris')).toEqual(['WAITING purchase', 'WAITING ca', 'WAITING installer']);
    // The goods are here: it can be booked.
    expect(await todo('Scott')).toEqual(['NOW stc', 'NOW delivery', 'NOW installer', 'NOW installDate', 'WAITING ca']);
    // Booked, and the customer has been asked by e-mail.
    expect(await todo('Hall')).toEqual(['WAITING ca', 'WAITING confirmDate']);
    // Booked, agreed, nothing open.
    expect(await todo('Young')).toEqual([]);
    // Its day was yesterday.
    expect(await todo('Wright')).toEqual(['URGENT jobDone']);
    // Installed two days ago: the rebate is due today, the certificate is to be filed, and the customer has the balance's days still.
    expect(await todo('Green')).toEqual(['URGENT rebate', 'NOW certificate', 'WAITING balance']);
    // Installed, and the balance is with the salesperson.
    expect(await todo('Mitchell')).toEqual(['WAITING rebate', 'WAITING balance']);
    // Closed with its certificate still to come, and closed with nothing open.
    expect(await todo('Baker')).toEqual(['NOW certificate', 'WAITING rebate']);
    expect(await todo('King')).toEqual([]);
    // And one that operations refused is back with its salesperson.
    expect(await db.task.count({ where: { kind: 'RETURNED', status: 'OPEN', order: { stage: 'RETURNED', customer: { lastName: 'Adams' } } } })).toBe(1);

    // The quote of the order waiting to be accepted has been read, and so had the quote the job being arranged has its list from:
    // goods, the work and the fee. Its thirty panels and its bollard were on the shelf, and the CRM kept them for it by itself.
    expect(await db.quoteReading.count()).toBe(2);
    const list = await db.jobEquipment.findMany({ where: { orderId: arranging.orderId }, select: { kind: true, source: true, fromStock: true, stockByHand: true } });
    expect(list.map((l) => l.kind).sort()).toEqual(['FEE', 'GOODS', 'GOODS', 'GOODS', 'GOODS', 'WORK']);
    expect(list.every((l) => l.source === 'QUOTE')).toBe(true);
    expect(list.map((l) => l.fromStock).sort((a, b) => a - b)).toEqual([0, 0, 0, 0, 1, 30]);
    expect(list.every((l) => !l.stockByHand)).toBe(true);
    expect(await db.activity.count({ where: { orderId: arranging.orderId, summary: 'Stock kept for the job' } })).toBe(1);
    const arrangingJob = await db.opsJob.findUniqueOrThrow({ where: { orderId: arranging.orderId }, select: { listCheckDue: true, listCheckedAt: true } });
    expect(arrangingJob).toMatchObject({ listCheckDue: false, listCheckedAt: expect.any(Date) });

    // Two warehouses with their opening stock. What two jobs had from the main warehouse was used when they were done. The
    // panels and the bollard kept for the job that waits for its battery, the inverter that came in for it, and everything
    // that came in for the four jobs that are not installed yet, are held for them: four panels and one inverter are free.
    const warehouses = new Map((await db.warehouse.findMany({ select: { id: true, name: true } })).map((w) => [w.id, w.name]));
    const items = new Map((await db.equipment.findMany({ select: { id: true, name: true } })).map((e) => [e.id, e.name]));
    const stock = [...(await loadStockBalances(db)).values()]
      .map((b) => [warehouses.get(b.warehouseId), items.get(b.equipmentId), b.onShelf, b.held, b.free])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
    expect(stock).toEqual([
      ['Main warehouse', 'Battery bollard', 1, 1, 0],
      ['Main warehouse', 'Corona 10 kW hybrid inverter', 3, 3, 0],
      ['Main warehouse', 'Corona 15 kW three-phase hybrid inverter', 1, 1, 0],
      ['Main warehouse', 'Corona 8 kW inverter', 2, 1, 1],
      ['Main warehouse', 'Helio 440 W panel', 105, 101, 4],
      ['Main warehouse', 'Stratus 13.5 kWh battery', 2, 2, 0],
      ['North store', 'Battery bollard', 4, 1, 3],
    ]);
    // The opening counts, and what two jobs had from the warehouse when they were done: panels and an inverter each.
    expect((await db.stockMovement.groupBy({ by: ['reason'], _count: { _all: true }, orderBy: { reason: 'asc' } })).map((g) => [g.reason, g._count._all])).toEqual([
      ['COUNT', 3],
      ['USED', 4],
    ]);

    // The job that is closed with nothing open has its prices fixed and the electrician's invoice on record.
    const closed = jobOf('King').orderId;
    expect(await db.jobCost.count()).toBe(1);
    expect(await db.jobEquipment.count({ where: { orderId: closed, unitPriceCents: null } })).toBe(0);

    // Customers got in touch after the sale: to do, with operations, answered, and one caller nobody knows, whose address is on an order.
    const requests = await db.serviceRequest.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, line: true, state: true, customerId: true, orderId: true } });
    expect(requests.map((r) => [r.line, r.state, r.customerId !== null, r.orderId !== null])).toEqual([
      ['SUPPORT', 'CLOSED', true, true],
      ['OPERATIONS', 'OPEN', true, true],
      ['SUPPORT', 'OPEN', true, true],
      ['SUPPORT', 'OPEN', false, false],
    ]);
    const support = users.find((u) => u.roles.includes('SUPPORT'))!;
    expect(await suggestCustomers(userCtx(db, support), requests[3]!.id)).toMatchObject([{ name: 'Oliver King', reasons: ['address'] }]);

    // Dated back from the day it runs, so the lists and the report have something to show.
    const oldest = await db.order.findFirstOrThrow({ orderBy: { leadCreatedAt: 'asc' }, select: { leadCreatedAt: true } });
    expect(oldest.leadCreatedAt.toISOString()).toBe('2026-09-14T00:00:00.000Z');
    expect(await db.document.count({ where: { deletedAt: null } })).toBeGreaterThanOrEqual(30);
  });

  it('leaves a database alone that already has a user', async () => {
    const db = await resetDb();
    await makeUser(['ADMIN']);
    expect(await createDemoData(db)).toBeNull();
    expect(await db.order.count()).toBe(0);
    expect(await db.user.count()).toBe(1);
  });

  it('writes sample files a PDF reader accepts', () => {
    const file = samplePdf(['Signed contract', 'A (sample) file']).toString('latin1');
    expect(file.startsWith('%PDF-1.4\n')).toBe(true);
    expect(file).toContain('(A \\(sample\\) file) Tj');
    // The table at the end must point at where each object really starts.
    const xrefAt = Number(/startxref\n(\d+)\n%%EOF/.exec(file)![1]);
    expect(file.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const offsets = [...file.slice(xrefAt).matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    for (const [i, offset] of offsets.entries()) expect(file.slice(offset, offset + 7)).toBe(`${i + 1} 0 obj`);
  });
});
