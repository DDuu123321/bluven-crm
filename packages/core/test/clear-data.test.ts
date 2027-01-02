// Starting over: what goes, what stays, who may do it, and what happens when somebody is saving
// something at that moment.
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '@bluven/db';
import { CLEARED_TABLES, ConflictError, ForbiddenError, KEPT_TABLES, LIST_TABLES, ValidationError, addPurchaseLine, audit, clearData, createEquipment, createInstaller, createPurchaseOrder, createSupplier, createWarehouse, dataClearedAt, getStorage, heldData, ingestLeads, mayClearData, newId, parseDateOnly, recordStockCount, resetConfigCache, systemCtx, userCtx, type Ctx } from '../src';
import { createDemoData } from '../src/services/demo';
import { Clock, as, lead, makeUser, resetDb, source, testDb } from './helpers';

const db = testDb();
const TODAY = new Date('2026-11-13T02:00:00Z');
const clock = new Clock();
const allow = (value: string | undefined) => {
  if (value === undefined) delete process.env.ALLOW_CLEARING_DATA;
  else process.env.ALLOW_CLEARING_DATA = value;
  resetConfigCache();
};
const tables = async () => (await db.$queryRaw<{ name: string }[]>`SELECT tablename AS "name" FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`).map((t) => t.name);
/** How many rows each table has. */
const rows = async () => Object.fromEntries(await Promise.all((await tables()).map(async (name) => [name, (await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS "n" FROM "${name}"`))[0]!.n] as const)));
const of = (all: Record<string, number>, names: readonly string[]) => Object.fromEntries(names.map((name) => [name, all[name]]));

/** The demo accounts and orders, and a row in each table they leave empty. Returns what the administrator works with. */
async function everything(): Promise<Ctx> {
  await createDemoData(db, TODAY);
  const admin = await db.user.findFirstOrThrow({ where: { roles: { has: 'ADMIN' } } });
  const order = await db.order.findFirstOrThrow({ where: { stage: 'COMPLETED' } });
  const bill = await db.document.findFirstOrThrow({ where: { orderId: order.id, type: { is: { key: 'electricity_bill' } } } });
  const ids = { customerId: order.customerId, orderId: order.id };
  const mailbox = await db.emailAccount.create({ data: { id: newId('mbx'), userId: admin.id, address: 'office@bluven.test', addresses: ['office@bluven.test'], providerAccountId: 'acc', refreshTokenEnc: 'secret', syncFrom: TODAY, cursors: { inbox: TODAY.toISOString() }, problemMessages: { m1: { attempts: 3, error: 'unreadable', subject: 'Hello' } } } });
  const mail = await db.emailMessage.create({ data: { id: newId('eml'), accountId: mailbox.id, ...ids, direction: 'IN', fromAddress: 'jane@example.com', toAddresses: [], ccAddresses: [], references: [], sentAt: TODAY } });
  await db.emailAttachment.create({ data: { id: newId('ema'), messageId: mail.id, fileName: 'roof.jpg', sizeBytes: 3, storageKey: `mail/${order.customerId}/${mail.id}/roof.jpg` } });
  await db.ignoredSender.create({ data: { address: 'news@example.com' } });
  await db.aiRun.create({ data: { id: newId('air'), kind: 'summary', orderId: order.id, model: 'some-model', status: 'OK' } });
  await db.orderSummary.create({ data: { orderId: order.id, content: {}, model: 'some-model', coversUntil: TODAY, generatedAt: TODAY } });
  await db.orderPricing.create({ data: { orderId: order.id, inputs: {}, savedAt: TODAY } });
  await db.formerOrderNo.create({ data: { orderId: order.id, orderNo: 'BLV-2026-00001', until: TODAY } });
  await db.billReading.create({ data: { id: newId('bil'), documentId: bill.id, orderId: order.id, propertyId: order.propertyId, isBill: true, model: 'some-model' } });
  await db.contract.create({ data: { id: newId('con'), orderId: order.id, documentId: bill.id, signedOn: TODAY, source: 'UPLOAD' } });
  const invoice = await db.invoice.create({ data: { id: newId('inv'), orderId: order.id, number: 'INV-2026-00001', issuedOn: TODAY, seller: {}, billToName: 'Jane Smith', billToAddress: '', description: '', payableCents: 100, gstCents: 9 } });
  await db.xeroInvoice.create({ data: { invoiceId: invoice.id, state: 'DONE', xeroInvoiceId: 'in-xero', xeroStatus: 'DRAFT' } });
  await db.xeroConnection.create({ data: { id: 'xero', tenantId: 'the-company', tenantName: 'Sunny Side Solar Pty Ltd', refreshTokenEnc: 'secret', connectedAt: TODAY } });
  await db.pylonEvent.create({ data: { id: newId('pye'), pylonEventId: 'evt_1', name: 'web_proposals.signed', payload: { project: 'prj_1' }, status: 'PENDING', attempts: 2, lastError: 'Pylon could not be reached', orderId: order.id } });
  await db.passwordReset.create({ data: { id: newId('pwl'), tokenHash: 'hash', userId: admin.id, expiresAt: TODAY } });
  await db.session.create({ data: { id: newId('ses'), tokenHash: 'hash', userId: admin.id, expiresAt: TODAY } });
  return userCtx(db, { id: admin.id, name: admin.name, email: admin.email, roles: admin.roles }, { now: clock.now });
}

beforeEach(async () => {
  await resetDb();
  clock.current = new Date('2026-11-13T03:00:00Z');
  allow('yes');
});
afterEach(() => allow(undefined));

describe('clearing the data', () => {
  it('knows of every table whether it goes or stays', async () => {
    expect([...CLEARED_TABLES, ...LIST_TABLES, ...KEPT_TABLES].sort()).toEqual((await tables()).sort());
  });

  it('is for administrators, where the server permits it, and only once they have typed the word', async () => {
    const admin = await makeUser(['ADMIN']);
    const manager = await makeUser(['MANAGER', 'SALES', 'OPS', 'FINANCE', 'SUPPORT']);
    await ingestLeads(systemCtx(db, 'Bluven website', clock.now), [lead()], { sourceId: (await source('bluven-website')).id, requireExternalId: true });
    const held = await heldData(db);
    expect(held).toMatchObject({ customers: 1, orders: 1, fromWebsite: 1 });

    for (const [value, allowed] of [[undefined, false], ['', false], ['no', false], ['0', false], ['false', false], ['yes', true], [' TRUE ', true], ['1', true], ['on', true]] as const) {
      allow(value);
      expect([value, mayClearData(admin)]).toEqual([value, allowed]);
      expect(mayClearData(manager)).toBe(false);
    }
    await expect(clearData(as(manager, clock), { word: 'clear', lists: false })).rejects.toThrow(ForbiddenError);
    await expect(clearData(systemCtx(db, 'Worker', clock.now), { word: 'clear', lists: false })).rejects.toThrow(ForbiddenError);
    allow('no');
    await expect(clearData(as(admin, clock), { word: 'clear', lists: false })).rejects.toThrow('not switched on');
    allow('yes');
    for (const word of ['', 'yes', 'clear all', '清']) await expect(clearData(as(admin, clock), { word, lists: false })).rejects.toThrow(ValidationError);
    expect(await heldData(db)).toEqual(held);
    expect(await dataClearedAt(db)).toBeNull();

    for (const word of ['Clear ', '清空']) {
      await clearData(as(admin, clock), { word, lists: false });
      expect(await heldData(db)).toMatchObject({ customers: 0, orders: 0, fromWebsite: 0 });
      expect(await dataClearedAt(db)).toEqual(clock.current);
    }
  });

  it('empties what was put in with its files, and leaves the accounts, the mailboxes, the settings, the lists and whatever else is on the disk', async () => {
    const admin = await everything();
    const before = await rows();
    // Every table had something in it, so nothing below is zero, or unchanged, by chance.
    expect(Object.entries(before).filter(([, n]) => n === 0)).toEqual([]);
    const root = getStorage().root;
    const file = async (...parts: string[]) => {
      await mkdir(path.join(root, ...parts.slice(0, -1)), { recursive: true });
      await writeFile(path.join(root, ...parts), 'x');
    };
    const files = async () => (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(root, path.join(e.parentPath, e.name))).sort();
    const { customerId } = await db.emailMessage.findFirstOrThrow();
    await file('mail', customerId!, newId('eml'), 'roof.jpg');
    await file('mail', 'unmatched', newId('eml'), 'from-a-stranger.pdf');
    // Left over from a customer who is not in the database any more.
    await file(newId('cus'), 'left-over.pdf');
    await file('.tmp', 'being-uploaded.upload');
    await file('lost+found', 'of-the-disk');
    await file('mail', 'notes.txt');
    expect((await files()).length).toBeGreaterThan(before.Document!);
    // What the makers wrote about the models in the catalogue belongs to the lists, which stay.
    const ofMakers = (await files()).filter((name) => name.startsWith('equipment/'));
    expect(ofMakers).toHaveLength(before.EquipmentFile!);

    const held = await clearData(admin, { word: 'clear', lists: false });
    expect(held).toMatchObject({ customers: 26, orders: 26, fromWebsite: 26, emails: 1, invoices: 1, inXero: 1, purchaseOrders: before.PurchaseOrder, stockEntries: before.StockMovement! + before.StockTransfer!, requests: before.ServiceRequest, lists: { suppliers: 2, equipment: 6, warehouses: 3, installers: 2 } });
    expect(held.files).toBe(before.Document! + 1);
    const after = await rows();
    expect(Object.entries(of(after, CLEARED_TABLES)).filter(([, n]) => n !== 0)).toEqual([]);
    expect(of(after, LIST_TABLES)).toEqual(of(before, LIST_TABLES));
    const untouched = KEPT_TABLES.filter((name) => name !== 'Setting' && name !== 'AuditLog');
    expect(of(after, untouched)).toEqual(of(before, untouched));
    expect(after.Setting).toBe(before.Setting! + 1);
    // The mailbox stays connected where it was. What it could not read is forgotten.
    expect(await db.emailAccount.findFirstOrThrow()).toMatchObject({ refreshTokenEnc: 'secret', cursors: { inbox: TODAY.toISOString() }, problemMessages: {} });
    // Xero stays connected too. What the CRM has made there is not its own to take away.
    expect(await db.xeroConnection.findFirstOrThrow()).toMatchObject({ refreshTokenEnc: 'secret' });
    // An event from Pylon is known by its id and says nothing any more, whatever was to be done about it.
    expect(await db.pylonEvent.findFirstOrThrow()).toMatchObject({ pylonEventId: 'evt_1', payload: {}, status: 'IGNORED', orderId: null, lastError: null, processedAt: clock.current });

    expect(await files()).toEqual(['.tmp/being-uploaded.upload', ...ofMakers, 'lost+found/of-the-disk', 'mail/notes.txt']);
    expect((await readdir(root)).filter((name) => name.startsWith('cus_'))).toEqual([]);
    expect(existsSync(path.join(root, 'mail', 'unmatched'))).toBe(true);
  });

  it('empties the lists of operations as well when that is ticked', async () => {
    const admin = as(await makeUser(['ADMIN']), clock);
    const ops = as(await makeUser(['OPS']), clock);
    const supplier = await createSupplier(ops, { name: 'Southern Supply', termsDays: 30 });
    const panel = await createEquipment(ops, { category: 'PANEL', name: 'Panel 440' });
    const store = await createWarehouse(ops, { name: 'Main warehouse' });
    await createInstaller(ops, { name: 'Ed Electric' });
    // What was ordered and what is on the shelf refer to the lists.
    const order = await createPurchaseOrder(ops, { supplierId: supplier.id, poNumber: 'PO-1', quoteNumber: 'SQ-1', orderedOn: parseDateOnly('2026-11-10'), payBy: null });
    await addPurchaseLine(ops, { purchaseOrderId: order.id, equipmentId: panel.id, quantity: 4, orderId: null });
    await recordStockCount(ops, { warehouseId: store.id, counts: [{ equipmentId: panel.id, counted: 20 }] });
    const lists = { suppliers: 1, equipment: 1, warehouses: 1, installers: 1 };
    expect(await heldData(db)).toMatchObject({ purchaseOrders: 1, stockEntries: 1, lists });
    await clearData(admin, { word: 'clear', lists: false });
    expect(await heldData(db)).toMatchObject({ purchaseOrders: 0, stockEntries: 0, lists });
    await clearData(admin, { word: 'clear', lists: true });
    expect((await heldData(db)).lists).toEqual({ suppliers: 0, equipment: 0, warehouses: 0, installers: 0 });
    expect(await db.user.count()).toBe(2);
  });

  it('takes out of the log what was about orders and customers, and the log stays closed to changes', async () => {
    const admin = await makeUser(['ADMIN'], 'Ada Admin');
    const ctx = as(admin, clock);
    const entry = (action: string, entityType: string, over: { orderId?: string; customerId?: string } = {}) => audit(db, ctx, { action, entityType, entityId: 'x', summary: action, ...over });
    await entry('user.create', 'User');
    await entry('settings.update', 'Setting');
    await entry('lead_source.update', 'LeadSource');
    await entry('supplier.create', 'Supplier');
    await entry('warehouse.create', 'Warehouse');
    await entry('order.assign', 'Order');
    await entry('report.export', 'Order');
    await entry('mail.link', 'User', { customerId: 'cus_1' });
    await entry('settings.odd', 'Setting', { orderId: 'ord_1' });
    await entry('lead.import', 'LeadSource');
    await entry('stock.count', 'Warehouse');
    await entry('pylon.retry', 'PylonEvent');

    const left = async () => (await db.auditLog.findMany({ orderBy: { id: 'asc' } })).map((e) => e.action);
    await clearData(ctx, { word: 'clear', lists: false });
    expect(await left()).toEqual(['user.create', 'settings.update', 'lead_source.update', 'supplier.create', 'warehouse.create', 'data.clear']);
    expect(await db.auditLog.findFirstOrThrow({ where: { action: 'data.clear' } })).toMatchObject({ actorId: admin.id, summary: 'Cleared all orders and customers', meta: { orders: 0, listsCleared: false } });
    await clearData(ctx, { word: 'clear', lists: true });
    expect(await left()).toEqual(['user.create', 'settings.update', 'lead_source.update', 'data.clear', 'data.clear']);

    await expect(db.auditLog.updateMany({ data: { summary: 'changed' } })).rejects.toThrow(/append-only/);
    await expect(db.auditLog.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe('TRUNCATE TABLE "AuditLog"')).rejects.toThrow(/append-only/);
  });

  it('goes on counting, and takes the same customer and the same enquiry as new ones', async () => {
    const admin = await makeUser(['ADMIN']);
    const enquiry = lead({ externalId: 'quote-1' });
    const arrive = async () => (await ingestLeads(systemCtx(db, 'Bluven website', clock.now), [enquiry], { sourceId: (await source('bluven-website')).id, requireExternalId: true })).results[0];
    expect(await arrive()).toMatchObject({ status: 'created' });
    expect(await arrive()).toMatchObject({ status: 'already_received' });
    await clearData(as(admin, clock), { word: 'clear', lists: false });
    expect(await arrive()).toMatchObject({ status: 'created' });
    expect(await db.order.findMany({ select: { orderNo: true } })).toEqual([{ orderNo: 'NSW-0002' }]);
    expect(await db.customer.count()).toBe(1);
  });

  describe('while somebody is saving something', () => {
    const other = createDb(process.env.DATABASE_URL_TEST!);
    afterEach(async () => {
      await other.$disconnect();
    });
    /** Another person's change that is not finished until `letGo` is called. `next` is what they do after that. */
    const saving = async (next: (tx: Parameters<Parameters<typeof other.$transaction>[0]>[0]) => Promise<unknown> = async () => {}) => {
      let letGo = () => {};
      let underWay = () => {};
      const gate = new Promise<void>((resolve) => (letGo = resolve));
      const begun = new Promise<void>((resolve) => (underWay = resolve));
      const done = other.$transaction(
        async (tx) => {
          await tx.customer.updateMany({ data: { lastName: 'Changed' } });
          underWay();
          await gate;
          await next(tx);
        },
        { timeout: 30_000 },
      );
      await begun;
      return { letGo, done };
    };
    const oneOrder = async () => ingestLeads(systemCtx(db, 'Bluven website', clock.now), [lead()], { sourceId: (await source('bluven-website')).id, requireExternalId: true });

    it('gives up after a while and clears nothing', async () => {
      const ctx = as(await makeUser(['ADMIN']), clock);
      await oneOrder();
      const theirs = await saving();
      await expect(clearData(ctx, { word: 'clear', lists: false }, 100)).rejects.toThrow(ConflictError);
      theirs.letGo();
      await theirs.done;
      expect(await heldData(db)).toMatchObject({ customers: 1, orders: 1 });
      expect(await dataClearedAt(db)).toBeNull();
      await clearData(ctx, { word: 'clear', lists: false }, 100);
      expect(await heldData(db)).toMatchObject({ customers: 0, orders: 0 });
    });

    it('starts again when the two wait for each other', async () => {
      const ctx = as(await makeUser(['ADMIN']), clock);
      await oneOrder();
      // They hold the customers and then want the orders, which the clearing has locked before it got to the customers.
      const theirs = await saving((tx) => tx.order.count());
      const cleared = clearData(ctx, { word: 'clear', lists: false });
      await new Promise((resolve) => setTimeout(resolve, 300));
      theirs.letGo();
      await expect(cleared).resolves.toMatchObject({ customers: 1, orders: 1 });
      await theirs.done.catch(() => {});
      expect(await heldData(db)).toMatchObject({ customers: 0, orders: 0 });
    });
  });
});
