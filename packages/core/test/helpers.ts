import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { createDb, loadRootEnv, type Db, type Role } from '@bluven/db';
import { LocalStorage, clearData, ensureReferenceData, hashPassword, newId, resetConfigCache, setStorage, stageUpload, userCtx, type Ctx, type StagedFile } from '../src';

loadRootEnv();

let db: Db | undefined;

export function testDb(): Db {
  if (!db) {
    const url = process.env.DATABASE_URL_TEST;
    if (!url) throw new Error('DATABASE_URL_TEST is not set');
    db = createDb(url);
  }
  return db;
}

/** Empties every table, restores the reference data and points storage at a fresh temp directory. */
export async function resetDb(): Promise<Db> {
  const d = testDb();
  const tables = await d.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  // The audit log refuses to be emptied; a test database is the one place where that is switched off.
  await d.$executeRawUnsafe('ALTER TABLE "AuditLog" DISABLE TRIGGER audit_log_no_truncate');
  try {
    await d.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  } finally {
    await d.$executeRawUnsafe('ALTER TABLE "AuditLog" ENABLE TRIGGER audit_log_no_truncate');
  }
  await ensureReferenceData(d);
  setStorage(new LocalStorage(mkdtempSync(path.join(tmpdir(), 'bluven-test-'))));
  return d;
}

/** A clock tests can move. */
export class Clock {
  constructor(public current: Date = new Date('2026-11-10T01:00:00Z')) {}
  now = (): Date => this.current;
  advanceDays(days: number): void {
    this.current = new Date(this.current.getTime() + days * 86_400_000);
  }
  advanceMinutes(minutes: number): void {
    this.current = new Date(this.current.getTime() + minutes * 60_000);
  }
}

let userSeq = 0;
// Hashing is deliberately slow: reuse one hash for every test user.
let sharedHash: Promise<string> | undefined;

export interface TestUser {
  id: string;
  name: string;
  email: string;
  roles: Role[];
}

export async function makeUser(roles: Role[], name?: string): Promise<TestUser> {
  userSeq++;
  sharedHash ??= hashPassword('Test-password-1');
  const user = {
    id: newId('usr'),
    name: name ?? `${roles[0]!.charAt(0)}${roles[0]!.slice(1).toLowerCase()} ${userSeq}`,
    email: `user${userSeq}@bluven.test`,
    roles,
  };
  await testDb().user.create({ data: { ...user, passwordHash: await sharedHash, mustChangePassword: false } });
  return user;
}

export function as(user: TestUser, clock?: Clock): Ctx {
  return userCtx(testDb(), user, { now: clock?.now, ip: '203.0.113.7', userAgent: 'vitest' });
}

/** Clears the data, as an administrator does where the server permits it. */
export async function startOver(clock: Clock): Promise<void> {
  process.env.ALLOW_CLEARING_DATA = 'yes';
  resetConfigCache();
  try {
    await clearData(as(await makeUser(['ADMIN']), clock), { word: 'clear', lists: false });
  } finally {
    delete process.env.ALLOW_CLEARING_DATA;
    resetConfigCache();
  }
}

export function stream(content: string | Buffer): Readable {
  return Readable.from([typeof content === 'string' ? Buffer.from(content) : content]);
}

/** A small valid PDF-looking file with unique content. */
export function pdf(label: string): Buffer {
  return Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);
}

export async function png(seed: number): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 30, channels: 3, background: { r: seed % 255, g: (seed * 7) % 255, b: (seed * 13) % 255 } } })
    .png()
    .toBuffer();
}

/** A picture of this many pixels, filled with noise that does not compress away. */
export async function picture(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 31 + seed * 17 + ((i * i) % 251)) % 256;
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

/** A picture big enough to be a photograph rather than a logo. */
export const photo = (seed: number): Promise<Buffer> => picture(300, 300, seed);

export function staged(content: Buffer, fileName: string): Promise<StagedFile> {
  return stageUpload(stream(content), fileName);
}

export async function docType(key: string) {
  return testDb().documentType.findUniqueOrThrow({ where: { key } });
}

/** One of the lead sources a salesperson chooses from when opening a job. */
export async function leadOrigin(key: string) {
  return testDb().leadOrigin.findUniqueOrThrow({ where: { key } });
}

export async function source(key: string) {
  return testDb().leadSource.findUniqueOrThrow({ where: { key } });
}

/** A lead payload with sensible defaults. */
export function lead(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    externalId: `ext-${Math.random().toString(36).slice(2, 10)}`,
    firstName: 'Jane',
    lastName: 'Smith',
    phone: '0412 345 678',
    email: 'jane@example.com',
    address: '12 Sample St',
    suburb: 'Parramatta',
    state: 'NSW',
    postcode: '2150',
    propertyType: 'House',
    components: ['Solar', 'Battery'],
    monthlyBill: 350,
    ...over,
  };
}

/**
 * Puts what a job needs on its list as taken from stock, so that nothing holds up booking its
 * electrician and its date. The units are counted onto a shelf first. Written straight to the
 * tables, to leave the job's timeline alone.
 */
export async function goodsFromStock(orderId: string): Promise<void> {
  const d = testDb();
  const equipment = (await d.equipment.findFirst({ where: { name: 'Shelf panel 400 W' } })) ?? (await d.equipment.create({ data: { id: newId('eqp'), category: 'PANEL', name: 'Shelf panel 400 W' } }));
  const warehouse = (await d.warehouse.findFirst({ where: { name: 'Test shelf' } })) ?? (await d.warehouse.create({ data: { id: newId('whs'), name: 'Test shelf' } }));
  if ((await d.jobEquipment.count({ where: { orderId, equipmentId: equipment.id } })) > 0) return;
  await d.stockMovement.create({ data: { id: newId('stk'), equipmentId: equipment.id, warehouseId: warehouse.id, reason: 'COUNT', quantity: 12, counted: 12 } });
  await d.jobEquipment.create({ data: { id: newId('jeq'), orderId, equipmentId: equipment.id, quantity: 12, fromStock: 12, stockWarehouseId: warehouse.id, kept: { create: { id: newId('jst'), warehouseId: warehouse.id, quantity: 12 } } } });
}
