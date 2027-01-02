// Emptying the system to start over, for while it is being tried out. What people and the outside
// services have put in goes; what was set up stays: the accounts, the mailboxes they connected, the
// rules, the templates. It is offered only where the server's settings permit it, and only to
// administrators, who have to say so in a word. Nothing does this by itself.
import { Prisma, type DbOrTx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, inTx, nowOf, type Ctx } from '../context';
import { can, type Principal } from '../domain';
import { ConflictError, ForbiddenError, ValidationError } from '../errors';
import { getStorage, type LocalStorage } from '../storage';
import { audit } from './audit';
import { LIBRARY_KEY } from './library';
import { SOURCE_KEY } from './reference';

/**
 * What is emptied. "Order" comes first: tables are locked in this order, and whoever is working on
 * an order has locked that first too, so that the one waits for the other and not each for both.
 */
export const CLEARED_TABLES = [
  'Order', 'FormerOrderNo', 'Customer', 'CustomerEmail', 'CustomerPhone', 'Property', 'LeadReceipt',
  'Quote', 'Contract', 'Deposit', 'Document', 'BillReading',
  'Activity', 'Task', 'Notification',
  'HandoffPackage', 'QuoteReading', 'OpsJob', 'JobEquipment', 'JobCost', 'OrderPricing', 'Invoice', 'XeroInvoice', 'CustomerNotice',
  'PurchaseOrder', 'PurchaseOrderLine', 'StockMovement', 'StockTransfer',
  'EmailMessage', 'EmailAttachment', 'ServiceRequest', 'IgnoredSender',
  'Visit', 'VisitMove', 'Formality', 'InstalledDevice', 'Variation', 'ShareLink',
  'AiRun', 'OrderSummary',
] as const;

/** Lists that operations has built up for its work. They stay unless the administrator wants them gone as well. */
export const LIST_TABLES = ['Supplier', 'Equipment', 'EquipmentFile', 'Warehouse', 'Installer'] as const;

/** What stays in any case. Of the log and of Pylon's events a part goes, see below. */
export const KEPT_TABLES = [
  'User', 'Session', 'PasswordReset', 'EmailAccount', 'EmailTemplate',
  'LeadSource', 'LeadOrigin', 'LostReason', 'DocumentType', 'Setting', 'Counter',
  'PylonEvent', 'XeroConnection', 'AuditLog',
] as const;

/** What an administrator types to say that they mean it. */
export const CLEAR_WORDS = ['clear', '清空'] as const;

const CLEARED_KEY = 'dataCleared';
/** How long it waits for somebody who is saving something just now. */
const WAIT_MS = 8_000;
/** Two that wait for each other: the database stops one of them, and it may be this. */
const ATTEMPTS = 3;

/** Whether this person is offered to clear the data. */
export function mayClearData(user: Principal): boolean {
  return getConfig().allowClearingData && can(user, 'admin.settings');
}

/** When the data was last cleared. What was sent or happened before belongs to nothing that is still here. */
export async function dataClearedAt(db: DbOrTx): Promise<Date | null> {
  const value = (await db.setting.findUnique({ where: { key: CLEARED_KEY } }))?.value as { at?: unknown } | null | undefined;
  const at = typeof value?.at === 'string' ? new Date(value.at) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

/** How much there is of what would go. */
export interface HeldData {
  customers: number;
  orders: number;
  /** Those of the orders that came from the website by themselves. */
  fromWebsite: number;
  emails: number;
  purchaseOrders: number;
  stockEntries: number;
  invoices: number;
  /** Those of the invoices that are in Xero as well. They stay there. */
  inXero: number;
  requests: number;
  files: number;
  lists: { suppliers: number; equipment: number; warehouses: number; installers: number };
}

export async function heldData(db: DbOrTx): Promise<HeldData> {
  const [row] = await db.$queryRaw<[Omit<HeldData, 'lists'> & HeldData['lists']]>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "Customer")::int AS "customers",
      (SELECT COUNT(*) FROM "Order")::int AS "orders",
      (SELECT COUNT(*) FROM "Order" o JOIN "LeadSource" s ON s."id" = o."sourceId" WHERE s."key" = ${SOURCE_KEY.bluven})::int AS "fromWebsite",
      (SELECT COUNT(*) FROM "EmailMessage")::int AS "emails",
      (SELECT COUNT(*) FROM "PurchaseOrder")::int AS "purchaseOrders",
      ((SELECT COUNT(*) FROM "StockMovement") + (SELECT COUNT(*) FROM "StockTransfer"))::int AS "stockEntries",
      (SELECT COUNT(*) FROM "Invoice")::int AS "invoices",
      (SELECT COUNT(*) FROM "XeroInvoice" WHERE "xeroInvoiceId" IS NOT NULL AND "xeroStatus" NOT IN ('VOIDED', 'DELETED'))::int AS "inXero",
      (SELECT COUNT(*) FROM "ServiceRequest")::int AS "requests",
      ((SELECT COUNT(*) FROM "Document" WHERE "purgedAt" IS NULL) + (SELECT COUNT(*) FROM "EmailAttachment" WHERE "storageKey" IS NOT NULL))::int AS "files",
      (SELECT COUNT(*) FROM "Supplier")::int AS "suppliers",
      (SELECT COUNT(*) FROM "Equipment" WHERE "inUse")::int AS "equipment",
      (SELECT COUNT(*) FROM "Warehouse")::int AS "warehouses",
      (SELECT COUNT(*) FROM "Installer")::int AS "installers"`);
  const { suppliers, equipment, warehouses, installers, ...held } = row;
  return { ...held, lists: { suppliers, equipment, warehouses, installers } };
}

/** The folders that hold the files of customers and of their e-mails, and those of messages from people who are no customer. */
async function foldersOfFiles(storage: LocalStorage, lists: boolean): Promise<string[]> {
  const named = (names: string[], prefix: string) => names.filter((name) => new RegExp(`^${prefix}_[0-9A-Z]{26}$`).test(name));
  return [
    ...named(await storage.folders(), 'cus'),
    ...named(await storage.folders('mail'), 'cus').map((name) => `mail/${name}`),
    ...named(await storage.folders('mail/unmatched'), 'eml').map((name) => `mail/unmatched/${name}`),
    // The makers' papers belong to the catalogue, and go when it does.
    ...(lists ? named(await storage.folders('equipment'), 'eqp').map((name) => `equipment/${name}`) : []),
  ];
}

/** Whether the database gave up because somebody else was busy with the same tables. */
function wasInUse(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return e.code === 'P2034' || e.code === 'P2028' || /\b(55P03|40P01)\b/.test(`${e.message} ${JSON.stringify(e.meta ?? {})}`);
}

export interface ClearDataInput {
  /** What the administrator typed to confirm. */
  word: string;
  /** Also the lists of suppliers, equipment, warehouses and electricians. */
  lists: boolean;
}

/**
 * Empties the system and returns what was in it. It is all or nothing: what cannot be had at once,
 * because somebody is saving something, is asked for again later by the person.
 *
 * What stays keeps its history: the numbers go on, since projects in Pylon still carry the old
 * ones, and the website is asked for what is new since the last time. Two kinds of rows are kept
 * with nothing in them. Pylon lists its events for thirty days, and those on record are how the
 * CRM knows that it has dealt with them. And mail is read from this moment on (see dataClearedAt),
 * or an address that is entered again would bring back what was written to it before.
 */
export async function clearData(ctx: Ctx, input: ClearDataInput, waitMs: number = WAIT_MS): Promise<HeldData> {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'admin.settings')) throw new ForbiddenError();
  if (!getConfig().allowClearingData) throw new ForbiddenError('Clearing the data is not switched on for this server.');
  if (!(CLEAR_WORDS as readonly string[]).includes(input.word.trim().toLowerCase())) {
    throw new ValidationError('Nothing was cleared.', { word: 'Type the word exactly as it is shown.' });
  }

  const storage = getStorage();
  // Looked up beforehand: what is filed from here on belongs to whatever comes in next.
  const folders = await foldersOfFiles(storage, input.lists);
  const held = await emptied(ctx, input.lists, waitMs);

  // Nothing leads to these files any more, so one that cannot be removed takes up room and no more than that.
  for (const folder of folders) {
    await storage.removeFolder(folder).catch((e: unknown) => console.error(`[clear-data] the files in ${folder} could not be removed`, e instanceof Error ? e.message : e));
  }
  return held;
}

async function emptied(ctx: Ctx, lists: boolean, waitMs: number): Promise<HeldData> {
  const tables: string[] = [...CLEARED_TABLES, ...(lists ? LIST_TABLES : [])];
  for (let attempt = 1; ; attempt++) {
    try {
      return await inTx(ctx.db, async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT set_config('lock_timeout', ${`${waitMs}ms`}, true)`);
        const held = await heldData(tx);
        // Without CASCADE, so that a table that was added later and is in none of the lists above
        // makes this fail instead of being emptied along with the others.
        await tx.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((name) => `"${name}"`).join(', ')}`);
        const at = nowOf(ctx);

        await tx.pylonEvent.updateMany({ data: { payload: {}, orderId: null, status: 'IGNORED', processedAt: at, lastError: null, resultNote: 'From before the data was cleared.' } });
        await tx.emailAccount.updateMany({ data: { problemMessages: {} } });
        // Without a catalogue the official lists have not been read: the background process does it again.
        if (lists) await tx.setting.deleteMany({ where: { key: LIBRARY_KEY } });

        // The log cannot be changed by anybody, and the database sees to that. What it says about
        // orders and customers goes with them; what it says about accounts and settings stays.
        await tx.$executeRawUnsafe('ALTER TABLE "AuditLog" DISABLE TRIGGER audit_log_no_update_delete');
        await tx.$executeRaw(Prisma.sql`
          DELETE FROM "AuditLog"
          WHERE "orderId" IS NOT NULL OR "customerId" IS NOT NULL OR "entityType" IN (${Prisma.join([...tables, 'PylonEvent'])})
             OR "action" LIKE 'lead.%' OR "action" LIKE 'stock.%'`);
        await tx.$executeRawUnsafe('ALTER TABLE "AuditLog" ENABLE TRIGGER audit_log_no_update_delete');

        const value = { at: at.toISOString() };
        await tx.setting.upsert({ where: { key: CLEARED_KEY }, create: { key: CLEARED_KEY, value, updatedById: actorId(ctx) }, update: { value, updatedById: actorId(ctx) } });
        await audit(tx, ctx, {
          action: 'data.clear',
          entityType: 'Setting',
          entityId: CLEARED_KEY,
          summary: lists ? 'Cleared all orders and customers, and the lists of suppliers, equipment, warehouses and electricians' : 'Cleared all orders and customers',
          meta: { ...held, listsCleared: lists },
        });
        return held;
      });
    } catch (e) {
      if (!wasInUse(e)) throw e;
      if (attempt >= ATTEMPTS) throw new ConflictError('Somebody is saving something just now, so nothing was cleared. Please try again in a minute.');
    }
  }
}
