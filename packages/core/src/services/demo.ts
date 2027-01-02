// Sample data for looking around on your own computer: one account per role, twenty-seven orders
// at different points, from a lead in the pool to a job that is installed, paid and closed, with a
// job at every place operations can have one, what customers asked about after the sale, the visits
// that came of it, and what customers and electricians said on the pages they are given. It goes
// through the same services the screens use, so what it leaves behind is what real work would have
// left. Never for the real system: it only fills a database that has no users and no orders yet.
import { Readable } from 'node:stream';
import sharp from 'sharp';
import type { Db, Role } from '@bluven/db';
import { getConfig } from '../config';
import { systemCtx, userCtx, type Ctx } from '../context';
import { PAGE_ACTOR, parseDateOnly, todayDateOnly, type PageKind } from '../domain';
import { newId } from '../ids';
import { assignOrders } from './assignment';
import { hashPassword } from './auth';
import { submitDeposit } from './deposits';
import { stageUpload, uploadDocument } from './documents';
import { recordFollowUp, type FollowUpPress } from './followups';
import { addFormality } from './formalities';
import { acceptHandoff, pushOrder, returnHandoff } from './handoff';
import { createInstaller } from './installers';
import { ingestLeads } from './intake';
import { customerAsksForDay, customerPageState, electricianComes, makeVisitSheet, pageOpened } from './links';
import { addOpsNote, confirmFinalPayment, confirmInstallDate, markJobDone, runOperationsReminders, sayBalancePaid, sendScheduleNotice, setRebateApplied, setRebateReceived, updateOpsJob } from './operations';
import { openJob, setIntent } from './pipeline';
import { takeInComponents } from './components';
import { addJobCost } from './costs';
import { addEquipmentFile, replaceDevice, saveSerials } from './devices';
import { addPurchaseLine, arrivalGroup, createEquipment, createPurchaseOrder, createSupplier, markListChecked, markPurchaseArrived, markPurchasePaid, setJobEquipment } from './purchasing';
import { createQuote, markQuoteSent } from './quotes';
import { BILL_DOC_TYPE, CERTIFICATE_DOC_TYPE, SOURCE_KEY, ensureReferenceData } from './reference';
import { closeRequest, createRequest, passRequest, setRequestDevice } from './requests';
import { holdOrder, markLost } from './sidestate';
import { createWarehouse, markDelivered, recordStockCount } from './stock';
import { jobSupplies } from './supply';
import { createTask, logActivity } from './timeline';
import { startTransfer } from './transfers';
import { createVariation } from './variations';
import { arrangeVisit, finishVisit, setVisitAgreed, setVisitTask } from './visits';

/** Every demo account signs in with this. It is written in the README, so it protects nothing. */
export const DEMO_PASSWORD = 'Bluven-demo-1';

export const DEMO_USERS = [
  { key: 'admin', email: 'admin@bluven.demo', name: 'Ada Admin', roles: ['ADMIN'] },
  { key: 'manager', email: 'manager@bluven.demo', name: 'Morgan Manager', roles: ['MANAGER'] },
  { key: 'sam', email: 'sam@bluven.demo', name: 'Sam Sales', roles: ['SALES'] },
  { key: 'alex', email: 'alex@bluven.demo', name: 'Alex Sales', roles: ['SALES'] },
  { key: 'finance', email: 'finance@bluven.demo', name: 'Fay Finance', roles: ['FINANCE'] },
  { key: 'ops', email: 'ops@bluven.demo', name: 'Olly Ops', roles: ['OPS'] },
  { key: 'support', email: 'support@bluven.demo', name: 'Sue Support', roles: ['SUPPORT'] },
] as const satisfies readonly { key: string; email: string; name: string; roles: Role[] }[];

type DemoUserKey = (typeof DEMO_USERS)[number]['key'];

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** A one-page PDF that says what it stands in for. */
export function samplePdf(lines: string[]): Buffer {
  const escaped = lines.map((l) => l.replace(/[\\()]/g, '\\$&'));
  const content = `BT /F1 16 Tf 72 760 Td 24 TL ${escaped.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A picture the size of a phone photo's preview: a plain two-colour gradient, different for each seed. */
export async function samplePhoto(seed: number): Promise<Buffer> {
  const width = 960;
  const height = 720;
  const raw = Buffer.alloc(width * height * 3);
  const top = [90 + ((seed * 37) % 120), 140 + ((seed * 53) % 90), 200 + ((seed * 11) % 55)];
  const bottom = [150 + ((seed * 29) % 90), 110 + ((seed * 17) % 60), 80 + ((seed * 43) % 60)];
  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) raw[i + c] = Math.round(top[c]! * (1 - t) + bottom[c]! * t);
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 80 })
    .toBuffer();
}

const stream = (content: Buffer): Readable => Readable.from([content]);

export interface DemoSummary {
  users: number;
  orders: number;
}

/**
 * Fills an empty database with the demo accounts and orders. Returns null, and changes nothing,
 * when the database already has a user or an order. `today` is the moment the newest entries
 * carry; everything else is dated back from it.
 */
export async function createDemoData(db: Db, today: Date = new Date()): Promise<DemoSummary | null> {
  if ((await db.user.count()) > 0 || (await db.order.count()) > 0) return null;
  await ensureReferenceData(db);

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const people = {} as Record<DemoUserKey, { id: string; name: string; email: string; roles: Role[] }>;
  for (const u of DEMO_USERS) {
    const person = { id: newId('usr'), name: u.name, email: u.email, roles: [...u.roles] as Role[] };
    await db.user.create({ data: { ...person, passwordHash, mustChangePassword: false } });
    people[u.key] = person;
  }

  const website = await db.leadSource.findUniqueOrThrow({ where: { key: SOURCE_KEY.bluven } });
  const typeId = async (key: string): Promise<string> => (await db.documentType.findUniqueOrThrow({ where: { key } })).id;
  const types = { bill: await typeId(BILL_DOC_TYPE), location: await typeId('install_location'), meter: await typeId('meter_box'), certificate: await typeId(CERTIFICATE_DOC_TYPE), finished: await typeId('installation_photos') };
  const lostReason = await db.lostReason.findUniqueOrThrow({ where: { key: 'competitor' } });
  const originId = async (key: string): Promise<string> => (await db.leadOrigin.findUniqueOrThrow({ where: { key } })).id;
  const origins = { website: await originId('bluven_website'), partner: await originId('partner'), referral: await originId('customer_referral'), advertising: await originId('advertising') };

  /** So many days, and hours, before `today`. */
  const ago = (days: number, hours = 0): Date => new Date(today.getTime() - days * DAY_MS - hours * HOUR_MS);
  const as = (who: DemoUserKey, when: Date): Ctx => userCtx(db, people[who], { now: () => when });
  const dateOnly = (when: Date): Date => parseDateOnly(when.toISOString().slice(0, 10))!;
  /** The day it is today where the business is. */
  const businessDay = todayDateOnly(today, getConfig().timeZone);
  type Seller = 'sam' | 'alex';

  let received = 0;
  let photos = 0;
  const enquiry = async (when: Date, lead: Record<string, unknown>): Promise<string> => {
    received++;
    const res = await ingestLeads(systemCtx(db, 'Bluven website', () => when), [{ externalId: `demo-${received}`, state: 'NSW', propertyType: 'House', ...lead }], { sourceId: website.id, requireExternalId: true });
    const item = res.results[0];
    if (!item?.ok || !item.id) throw new Error(`The demo enquiry for ${String(lead.firstName)} was not accepted: ${item?.error ?? 'no result'}`);
    return item.id;
  };
  const assign = (orderId: string, to: Seller, when: Date) => assignOrders(as('manager', when), { orderIds: [orderId], ownerId: people[to].id });
  /** Assigned by the manager and opened by the salesperson an hour later, with where the customer came from. */
  const take = async (orderId: string, who: Seller, when: Date, origin: keyof typeof origins = 'website', note = ''): Promise<void> => {
    await assign(orderId, who, when);
    await openJob(as(who, new Date(when.getTime() + HOUR_MS)), { orderId, leadOriginId: origins[origin], note });
  };
  const call = (orderId: string, who: Seller, when: Date, body: string) => logActivity(as(who, when), { orderId, type: 'CALL', body, outcome: 'connected', direction: 'outbound', occurredAt: when });
  /** What the salesperson says with one press after being in touch. */
  const followUp = (orderId: string, who: Seller, when: Date, result: FollowUpPress, note = '', nextOn: Date | null = null) => recordFollowUp(as(who, when), { orderId, result, note, nextOn });
  const quote = async (orderId: string, who: Seller, when: Date, q: { title: string; kw: number; kwh: number | null; total: number }, send = true): Promise<string> => {
    const file = await stageUpload(stream(samplePdf(['Proposal', q.title, `$${q.total}.00 including GST`, 'Terms and conditions apply.', 'Sample file from the demo data.'])), 'proposal.pdf');
    const created = await createQuote(as(who, when), { orderId, title: q.title, dcWatts: Math.round(q.kw * 1000), storageWh: q.kwh === null ? null : Math.round(q.kwh * 1000), totalCents: q.total * 100, depositCents: q.total * 10, notes: '', file });
    if (send) await markQuoteSent(as(who, new Date(when.getTime() + HOUR_MS)), { quoteId: created.id });
    return created.id;
  };
  const deposit = async (orderId: string, who: Seller, when: Date, dollars: number, customer: string, quoteId?: string): Promise<string> =>
    (await submitDeposit(as(who, when), { orderId, amountCents: dollars * 100, method: 'BANK_TRANSFER', quoteId, files: [await stageUpload(stream(samplePdf(['Bank transfer receipt', customer, `$${dollars}.00`, 'Sample file from the demo data.'])), 'transfer-receipt.pdf')] })).id;
  /** Operations file the certificate of compliance: the salesperson is told, and passes it on to the customer. */
  const certificate = async (orderId: string, when: Date): Promise<void> => {
    await uploadDocument(as('ops', when), { orderId, typeId: types.certificate, fileName: 'certificate-of-compliance.pdf', body: stream(samplePdf(['Certificate of compliance', 'Sample file from the demo data.'])) });
  };
  const siteFiles = async (orderId: string, who: Seller, when: Date): Promise<void> => {
    const ctx = as(who, when);
    await uploadDocument(ctx, { orderId, typeId: types.bill, fileName: 'electricity-bill.pdf', body: stream(samplePdf(['Electricity bill', 'Sample file from the demo data.'])) });
    await uploadDocument(ctx, { orderId, typeId: types.location, fileName: 'roof-north-side.jpg', body: stream(await samplePhoto(++photos)) });
    await uploadDocument(ctx, { orderId, typeId: types.meter, fileName: 'meter-box.jpg', body: stream(await samplePhoto(++photos)) });
  };
  const finishedPhotos = async (orderId: string, when: Date): Promise<void> => {
    for (const fileName of ['panels-north-side.jpg', 'battery-and-inverter.jpg']) await uploadDocument(as('ops', when), { orderId, typeId: types.finished, fileName, body: stream(await samplePhoto(++photos)) });
  };
  /** A whole sale up to the push: proposal, deposit, the folder, and the push with its notes. */
  const sell = async (orderId: string, who: Seller, customer: string, q: { title: string; kw: number; kwh: number | null; total: number }, days: { quoted: number; paid: number; files: number; pushed: number }, notes: string): Promise<void> => {
    await quote(orderId, who, ago(days.quoted, 3), q);
    await deposit(orderId, who, ago(days.paid, 3), q.total / 10, customer);
    await siteFiles(orderId, who, ago(days.files, 3));
    // Solar with or without a battery: these jobs come with a rebate.
    await pushOrder(as(who, ago(days.pushed, 4)), { orderId, notes, hasRebate: true });
  };

  // The electricians operations books, on their list before the first job that has them.
  const voltline = (await createInstaller(as('ops', ago(50, 4)), { name: 'Voltline Electrical', contact: '0491 575 301', licence: '318552C' })).id;
  const sunrise = (await createInstaller(as('ops', ago(50, 3)), { name: 'Sunrise Solar Installs', contact: 'jobs@sunrisesolar.example' })).id;

  // The suppliers operations orders from, and the equipment they order, on their lists as well.
  // The prices (without GST), the weights, the sizes and the years the makers answer for are made up.
  const southern = (await createSupplier(as('ops', ago(50, 2)), { name: 'Southern Cross Solar Supply', termsDays: 30, contact: 'orders@southerncross-solar.example' })).id;
  const harbour = (await createSupplier(as('ops', ago(50, 2)), { name: 'Harbour Energy Wholesale', termsDays: 14, contact: 'sales@harbour-energy.example' })).id;
  const stocked = async (category: string, name: string, priceCents: number, weightGrams: number, more: { watts?: number; usableWh?: number; warrantyYears?: number; outputWarrantyYears?: number } = {}): Promise<string> =>
    (await createEquipment(as('ops', ago(50, 1)), { category, name, priceCents, weightGrams, ...more })).id;
  const panel = await stocked('PANEL', 'Helio 440 W panel', 14_500, 22_000, { warrantyYears: 15, outputWarrantyYears: 25 });
  const inverter8 = await stocked('INVERTER', 'Corona 8 kW inverter', 118_000, 17_000, { watts: 8_000, warrantyYears: 10 });
  const hybrid10 = await stocked('INVERTER', 'Corona 10 kW hybrid inverter', 205_000, 24_000, { watts: 10_000, warrantyYears: 10 });
  const hybrid15 = await stocked('INVERTER', 'Corona 15 kW three-phase hybrid inverter', 312_000, 31_000, { watts: 15_000, warrantyYears: 10 });
  const battery = await stocked('BATTERY', 'Stratus 13.5 kWh battery', 640_000, 118_000, { usableWh: 12_800, warrantyYears: 10 });
  const bollard = await stocked('OTHER', 'Battery bollard', 9_000, 7_500);
  // The papers the makers give with them. A customer finds those of their own equipment on their page.
  const paper = async (equipmentId: string, kind: string, fileName: string, title: string): Promise<void> => {
    await addEquipmentFile(as('ops', ago(50)), { equipmentId, kind, file: await stageUpload(stream(samplePdf([title, 'Sample file from the demo data.'])), fileName) });
  };
  await paper(panel, 'WARRANTY', 'helio-warranty.pdf', 'Helio panels: warranty');
  await paper(hybrid10, 'MANUAL', 'corona-10k-manual.pdf', 'Corona 10 kW hybrid inverter: owner manual');
  await paper(hybrid10, 'WARRANTY', 'corona-warranty.pdf', 'Corona inverters: warranty');
  await paper(battery, 'MANUAL', 'stratus-manual.pdf', 'Stratus 13.5 kWh battery: owner manual');
  await paper(battery, 'WARRANTY', 'stratus-warranty.pdf', 'Stratus batteries: warranty');
  await paper(battery, 'DISPOSAL', 'stratus-end-of-life.pdf', 'Stratus batteries: where to take one at the end of its life');
  // What a design in Pylon says of three of them: who makes them, and the model number.
  await takeInComponents(systemCtx(db, 'System', () => ago(49)), [
    { sku: 'DEMO-HX440', kind: 'PANEL', name: 'Helio 440 W panel', brand: 'Helio', model: 'HX-440M' },
    { sku: 'DEMO-CH10', kind: 'INVERTER', name: 'Corona 10 kW hybrid inverter', brand: 'Corona', model: 'CH-10K-1P' },
    { sku: 'DEMO-ST135', kind: 'BATTERY', name: 'Stratus 13.5 kWh battery', brand: 'Stratus', model: 'ST-13.5' },
  ]);

  // The warehouses, each with the states whose jobs it serves, added before the first count, which is the opening stock.
  const main = (await createWarehouse(as('ops', ago(50, 1)), { name: 'Main warehouse', states: ['NSW', 'ACT'], address: 'Unit 4, 18 Depot Rd, Seven Hills NSW 2147' })).id;
  const north = (await createWarehouse(as('ops', ago(50, 1)), { name: 'North store', states: ['NSW', 'QLD'], address: '7 Sawmill St, Coffs Harbour NSW 2450' })).id;
  const perth = (await createWarehouse(as('ops', ago(50, 1)), { name: 'Perth store', states: ['WA'], address: '52 Carob Way, Welshpool WA 6106' })).id;
  await recordStockCount(as('ops', ago(50)), { warehouseId: main, counts: [{ equipmentId: panel, counted: 60 }, { equipmentId: inverter8, counted: 2 }], note: 'Opening stock' });
  await recordStockCount(as('ops', ago(50)), { warehouseId: north, counts: [{ equipmentId: bollard, counted: 4 }], note: 'Opening stock' });
  await recordStockCount(as('ops', ago(50)), { warehouseId: perth, counts: [{ equipmentId: panel, counted: 30 }, { equipmentId: hybrid10, counted: 1 }, { equipmentId: battery, counted: 1 }, { equipmentId: bollard, counted: 2 }], note: 'Opening stock' });

  /**
   * What a job needs, each line as [equipment, how many]. What is free in stock is kept for it by
   * the CRM itself. `ordered`: operations decided that all of it is bought for this job, so nothing
   * is taken from the shelf.
   */
  const needs = async (orderId: string, when: Date, lines: [string, number][], ordered = false): Promise<void> => {
    for (const [equipmentId, quantity] of lines) await setJobEquipment(as('ops', when), { orderId, equipmentId, quantity, ...(ordered ? { stockByHand: true, fromStock: 0, stockWarehouseId: null } : {}) });
  };
  /** The assistant's reading of the quote of the order's latest submission, saved as the assistant saves it. */
  const quoteRead = async (orderId: string, when: Date, items: { text: string; quantity: number; kind: 'GOODS' | 'WORK' | 'FEE'; catalogueId: string | null }[]): Promise<void> => {
    const submission = await db.handoffPackage.findFirstOrThrow({ where: { orderId }, orderBy: { version: 'desc' }, select: { id: true } });
    const accepted = await db.quote.findFirst({ where: { orderId, isAccepted: true }, select: { documentId: true } });
    await db.quoteReading.create({ data: { id: newId('qrd'), orderId, packageId: submission.id, status: 'READ', documentIds: accepted?.documentId ? [accepted.documentId] : [], items, model: 'demo data', createdAt: when } });
  };
  /**
   * An order placed with a supplier for everything the job still needs, with the day the supplier
   * named for it, if any. What it costs is what the catalogue says, unless this supplier `asked` something else for it.
   */
  const purchase = async (orderId: string, when: Date, { asked = {}, ...po }: { supplierId: string; poNumber: string; quoteNumber: string; expectedOn?: Date; asked?: Record<string, number> }): Promise<string> => {
    const lines = ((await jobSupplies(db, [orderId])).get(orderId)?.lines ?? []).filter((l) => l.kind === 'GOODS' && l.equipmentId && l.missing > 0);
    const prices = Object.fromEntries(lines.map((l) => [l.id, asked[l.equipmentId!] ?? null]));
    return (await createPurchaseOrder(as('ops', when), { ...po, orderedOn: dateOnly(when), payBy: null, needIds: lines.map((l) => l.id), prices })).id;
  };
  /**
   * Goods of a purchase order come in: all of it, or only the equipment named. What is for a job
   * comes in where `at.job` says (a warehouse, or "SITE"), what is for stock at `at.stock`.
   */
  const arrive = async (purchaseOrderId: string, when: Date, freightCents: number | null, at: { job: string; stock?: string }, only?: string[]): Promise<void> => {
    const lines = await db.purchaseOrderLine.findMany({ where: { purchaseOrderId, ...(only ? { equipmentId: { in: only } } : {}) }, select: { id: true, orderId: true } });
    const places = Object.fromEntries(lines.map((l) => [arrivalGroup(l.orderId), l.orderId ? at.job : (at.stock ?? main)]));
    await markPurchaseArrived(as('ops', when), { purchaseOrderId, lineIds: lines.map((l) => l.id), arrivedOn: dateOnly(when), freightCents, places });
  };

  /**
   * The e-mails to customers that were due by then have gone out. Nothing is sent from here: each is
   * marked as sent at its time, as the worker would have left it, so that a job reads as it would
   * after real work.
   */
  const delivered = async (by: Date): Promise<void> => {
    for (const n of await db.customerNotice.findMany({ where: { status: 'PENDING', nextAttemptAt: { lte: by } }, select: { id: true, nextAttemptAt: true } })) {
      await db.customerNotice.update({ where: { id: n.id }, data: { status: 'SENT', sentAt: n.nextAttemptAt, nextAttemptAt: null, attempts: 1 } });
    }
  };
  /** What stands in an address of a page behind its last stroke: who opens the page is known by it. */
  const tokenOf = (link: { url: string } | null): string => link!.url.split('/').pop()!;
  const customersPage = async (orderId: string): Promise<string> => tokenOf((await customerPageState(db, orderId)).link);
  const onPage = (who: PageKind, when: Date): Ctx => systemCtx(db, PAGE_ACTOR[who], () => when);
  /** The electrician of a visit gets the sheet for it, opens it and says that they will be there. */
  const sheetTaken = async (visitId: string, made: Date, taken: Date): Promise<void> => {
    const token = tokenOf(await makeVisitSheet(as('ops', made), { visitId }));
    await pageOpened(onPage('ELECTRICIAN', taken), 'ELECTRICIAN', token);
    await electricianComes(onPage('ELECTRICIAN', taken), { token });
  };
  const installationOf = async (orderId: string): Promise<string> => (await db.visit.findFirstOrThrow({ where: { orderId, kind: 'INSTALL' }, select: { id: true } })).id;
  /** One piece of what stands at a customer's, by its model. */
  const deviceOf = async (orderId: string, equipmentId: string): Promise<string> => (await db.installedDevice.findFirstOrThrow({ where: { orderId, equipmentId, state: 'IN_USE' }, select: { id: true } })).id;
  /** The serial numbers of a job, as the platform for the certificates gives them: for each model the first one and how many. */
  const numbered = async (orderId: string, when: Date, models: [string, string, number, number][]): Promise<void> => {
    const lists: Record<string, string> = {};
    for (const [equipmentId, before, first, count] of models) lists[await deviceOf(orderId, equipmentId)] = Array.from({ length: count }, (_, i) => `${before}${String(first + i).padStart(6, '0')}`).join('\n');
    await saveSerials(as('ops', when), { orderId, lists });
  };
  /**
   * A job from its enquiry to the order for its goods: sold, pushed, accepted, and everything it
   * needs bought for it from one supplier. The days count back from today. What happens to the job
   * after that is written where this is called.
   */
  const soldAndOrdered = async (p: {
    lead: { firstName: string; lastName: string } & Record<string, unknown>;
    who: Seller;
    origin?: keyof typeof origins;
    from?: string;
    heard: string;
    sale: { title: string; kw: number; kwh: number | null; total: number };
    notes: string;
    days: { in: number; quoted: number; paid: number; files: number; pushed: number; accepted: number };
    goods: [string, number][];
    po: { supplierId: string; poNumber: string; quoteNumber: string };
  }): Promise<{ id: string; po: string }> => {
    const id = await enquiry(ago(p.days.in, 2), p.lead);
    await take(id, p.who, ago(p.days.in, 1), p.origin, p.from);
    await call(id, p.who, ago(p.days.in - 1, 2), p.heard);
    await sell(id, p.who, `${p.lead.firstName} ${p.lead.lastName}`, p.sale, p.days, p.notes);
    await acceptHandoff(as('ops', ago(p.days.accepted, 3)), { orderId: id, depositReceived: true });
    await needs(id, ago(p.days.accepted, 2), p.goods, true);
    return { id, po: await purchase(id, ago(p.days.accepted, 1), p.po) };
  };

  // In the pool, nobody's yet.
  await enquiry(ago(0, 2), { firstName: 'Olivia', lastName: 'Brown', phone: '0491 570 006', email: 'olivia.brown@example.com', address: '4 Wattle Ave', suburb: 'Blacktown', postcode: '2148', components: ['Solar', 'Battery'], monthlyBill: 420, timeline: 'asap', notes: 'Bills have doubled since we got an EV.' });
  await enquiry(ago(1, 3), { firstName: 'Liam', lastName: 'Nguyen', phone: '0491 570 156', email: 'liam.nguyen@example.com', address: '27 Banksia Rd', suburb: 'Liverpool', postcode: '2170', components: ['Solar'], monthlyBill: 260, timeline: '1-3-months' });

  // Assigned this morning. The salesperson has not opened the job yet.
  const noah = await enquiry(ago(0, 6), { firstName: 'Noah', lastName: 'Williams', phone: '0491 570 157', email: 'noah.williams@example.com', address: '9 Harbour Rd', suburb: 'Manly', postcode: '2095', components: ['Battery'], batteryKwh: 13.5, bestTime: 'evening', notes: 'Already have 5 kW of solar from 2019.' });
  await assign(noah, 'sam', ago(0, 5));

  // Opened and spoken to once: today is the day to ring again. A reminder of the salesperson's own is there for tomorrow.
  const emma = await enquiry(ago(3, 4), { firstName: 'Emma', lastName: 'Wilson', phone: '0491 570 158', email: 'emma.wilson@example.com', address: '15 Jacaranda St', suburb: 'Parramatta', postcode: '2150', components: ['Solar', 'Battery'], monthlyBill: 350, timeline: '1-month' });
  await take(emma, 'sam', ago(3, 3));
  await followUp(emma, 'sam', ago(2, 2), 'TALKED', 'Talked through a 6.6 kW system with a battery. She is comparing a few installers and will talk it over with her partner.', businessDay);
  await createTask(as('sam', ago(2, 2)), { orderId: emma, title: 'Send Emma the battery brochure', dueAt: new Date(today.getTime() + DAY_MS) });

  // The customer wants a proposal: the system is being designed. Her enquiry came without a street. The design has the
  // address, as it does once its project in Pylon is linked, and it waits to be confirmed.
  const isla = await enquiry(ago(4, 2), { firstName: 'Isla', lastName: 'Roberts', phone: '0491 570 222', email: 'isla.roberts@example.com', postcode: '2121', components: ['Solar', 'Battery'], monthlyBill: 460, timeline: 'asap' });
  await db.order.update({ where: { id: isla }, data: { siteAddress: { line1: '6 Coachwood Cl', line2: '', suburb: 'Epping', state: 'NSW', postcode: '2121' } } });
  await take(isla, 'alex', ago(4, 1), 'partner', 'Sent by Northside Electrical');
  await call(isla, 'alex', ago(3, 3), 'Knows what she wants: 10 kW and a battery, installed before summer. Photos of the roof and the switchboard are coming by e-mail.');
  await setIntent(as('alex', ago(3, 2)), { orderId: isla, intent: 'DESIGN' });

  // Proposal sent ten days ago and followed up twice. He is still thinking, and the third time is today: after that it is for the salesperson to decide.
  const jack = await enquiry(ago(13, 5), { firstName: 'Jack', lastName: 'Taylor', phone: '0491 570 159', email: 'jack.taylor@example.com', address: '62 Ironbark Cres', suburb: 'Penrith', postcode: '2750', components: ['Solar', 'Battery'], monthlyBill: 510, timeline: '1-3-months' });
  await take(jack, 'sam', ago(13, 4), 'advertising');
  await call(jack, 'sam', ago(12, 3), 'Wants to compare two or three quotes before deciding. Roof faces north, single storey, tile.');
  await quote(jack, 'sam', ago(10, 6), { title: '10 kW solar with 13.5 kWh battery', kw: 10, kwh: 13.5, total: 21_900 });
  await followUp(jack, 'sam', ago(7, 2), 'NO_ANSWER');
  await followUp(jack, 'sam', ago(3, 2), 'THINKING', 'Has two other quotes. He likes ours and wants to compare the batteries first.', businessDay);

  // The proposal went out and she wants it changed: back at the design, with a second version that has not gone to her yet.
  const mia = await enquiry(ago(5, 2), { firstName: 'Mia', lastName: 'Chen', phone: '0491 570 110', email: 'mia.chen@example.com', address: '3 Lilly Pilly Ct', suburb: 'Castle Hill', postcode: '2154', components: ['Solar'], monthlyBill: 300, timeline: '1-month' });
  await take(mia, 'alex', ago(5, 1));
  await call(mia, 'alex', ago(4, 4), 'Asked for solar only for now, with room to add a battery next year.');
  await quote(mia, 'alex', ago(2, 5), { title: '8 kW solar', kw: 8, kwh: null, total: 8_400 });
  await followUp(mia, 'alex', ago(1, 3), 'CHANGES', 'She would like to see it with a 10 kWh battery as well.');
  await quote(mia, 'alex', ago(0, 4), { title: '8 kW solar with 10 kWh battery', kw: 8, kwh: 10, total: 17_200 }, false);

  // Said yes yesterday; the deposit is still to come.
  const lucas = await enquiry(ago(8, 1), { firstName: 'Lucas', lastName: 'Martin', phone: '0491 570 313', email: 'lucas.martin@example.com', address: '88 Kookaburra Dr', suburb: 'Campbelltown', postcode: '2560', components: ['Solar', 'Battery'], monthlyBill: 380 });
  await take(lucas, 'alex', ago(8, 0), 'referral', 'His neighbour, William Harris');
  await call(lucas, 'alex', ago(7, 3), 'Ready to go ahead if the install can happen within a month.');
  await quote(lucas, 'alex', ago(5, 5), { title: '6.6 kW solar with 10 kWh battery', kw: 6.6, kwh: 10, total: 15_600 });
  await followUp(lucas, 'alex', ago(1, 2), 'AGREED', 'He accepts the proposal and will transfer the deposit this week.');

  // Deposit paid this morning. The folder is not complete yet.
  const sophie = await enquiry(ago(10, 3), { firstName: 'Sophie', lastName: 'Anderson', phone: '0491 570 737', email: 'sophie.anderson@example.com', address: '21 Bottlebrush Way', suburb: 'Hornsby', postcode: '2077', components: ['Solar', 'Battery'], monthlyBill: 450 });
  await take(sophie, 'sam', ago(10, 2));
  await call(sophie, 'sam', ago(9, 1), 'Site visit booked for Thursday. Two storeys, tin roof.');
  await quote(sophie, 'sam', ago(7, 4), { title: '10 kW solar with 13.5 kWh battery', kw: 10, kwh: 13.5, total: 22_400 });
  await deposit(sophie, 'sam', ago(0, 3), 2240, 'Sophie Anderson');

  // Deposit paid and the folder complete: ready to be pushed to operations.
  const ethan = await enquiry(ago(12, 2), { firstName: 'Ethan', lastName: 'Thompson', phone: '0491 571 266', email: 'ethan.thompson@example.com', address: '5 Waratah Pl', suburb: 'Ryde', postcode: '2112', components: ['Solar'], monthlyBill: 280 });
  await take(ethan, 'sam', ago(12, 1));
  await call(ethan, 'sam', ago(11, 2), 'Solar only. Wants black panels to match the roof.');
  await quote(ethan, 'sam', ago(9, 3), { title: '6.6 kW solar', kw: 6.6, kwh: null, total: 6_900 });
  await deposit(ethan, 'sam', ago(4, 4), 690, 'Ethan Thompson');
  await siteFiles(ethan, 'sam', ago(1, 5));

  // Pushed yesterday: operations has it to accept.
  const chloe = await enquiry(ago(14, 2), { firstName: 'Chloe', lastName: 'White', phone: '0491 571 491', email: 'chloe.white@example.com', address: '40 Grevillea St', suburb: 'Sutherland', postcode: '2232', components: ['Solar', 'Battery'], monthlyBill: 400 });
  await take(chloe, 'alex', ago(14, 1), 'partner', 'Sent by Northside Electrical');
  await call(chloe, 'alex', ago(13, 3), 'Wants the battery in the garage, away from the bedrooms.');
  await sell(chloe, 'alex', 'Chloe White', { title: '8 kW solar with 13.5 kWh battery', kw: 8, kwh: 13.5, total: 19_800 }, { quoted: 11, paid: 6, files: 2, pushed: 1 }, 'Battery goes in the garage on the east wall. The customer works from home; call before coming.');
  // The assistant has read the quote: operations sees what it lists before accepting.
  await quoteRead(chloe, ago(1, 3), [
    { text: 'Helio 440W mono panel', quantity: 18, kind: 'GOODS', catalogueId: panel },
    { text: 'Corona 10kW hybrid inverter', quantity: 1, kind: 'GOODS', catalogueId: hybrid10 },
    { text: 'Stratus 13.5kWh battery', quantity: 1, kind: 'GOODS', catalogueId: battery },
    { text: 'Bollard to protect the battery in the garage', quantity: 1, kind: 'GOODS', catalogueId: bollard },
    { text: 'Backup circuit for essential loads', quantity: 1, kind: 'WORK', catalogueId: null },
  ]);

  // Installed last week. The letter that thanked the customer asked for the balance as well. It was not paid by its
  // day, so it went to the salesperson to collect. The certificate went on file the day after the job; it holds nothing up.
  const ava = await enquiry(ago(40, 2), { firstName: 'Ava', lastName: 'Mitchell', phone: '0491 573 118', email: 'ava.mitchell@example.com', address: '52 Stringybark Rd', suburb: 'Hornsby Heights', postcode: '2077', components: ['Solar'], monthlyBill: 310 });
  await take(ava, 'alex', ago(40, 1), 'advertising');
  await call(ava, 'alex', ago(39, 2), 'Straightforward single-storey job. Wants it done before the school holidays.');
  await sell(ava, 'alex', 'Ava Mitchell', { title: '8 kW solar', kw: 8, kwh: null, total: 8_900 }, { quoted: 37, paid: 33, files: 31, pushed: 30 }, 'Dog in the back yard. Park on the street.');
  await acceptHandoff(as('ops', ago(29, 2)), { orderId: ava, depositReceived: true });
  // Everything for this one was on the shelf, so the CRM kept it for the job and nothing was ordered. Marking the job done
  // took it off the shelf.
  await needs(ava, ago(28, 2), [[panel, 18], [inverter8, 1]]);
  await updateOpsJob(as('ops', ago(25, 2)), { orderId: ava, caStatus: 'NOT_REQUIRED', caReference: '', stcPlatform: 'formbay', stcReference: 'FB-204471', installerId: voltline, installDate: dateOnly(ago(9)), deliveryMode: 'PICKUP', deliveryEta: null });
  await confirmInstallDate(as('ops', ago(24, 2)), { orderId: ava, confirmed: true });
  await markJobDone(as('ops', ago(9, 1)), { orderId: ava });
  await certificate(ava, ago(8, 3));
  await numbered(ava, ago(8, 2), [[panel, 'HX4402608', 11_201, 18], [inverter8, 'CX8-26-', 30_418, 1]]);
  await setRebateApplied(as('ops', ago(7, 3)), { orderId: ava, applied: true, amountCents: 228_000, method: 'STANDARD' });
  await runOperationsReminders(systemCtx(db, 'System', () => ago(1, 2)));

  // All the way through: installed, paid, closed.
  const oliver = await enquiry(ago(60, 2), { firstName: 'Oliver', lastName: 'King', phone: '0491 574 902', email: 'oliver.king@example.com', address: '8 Scribbly Gum Pl', suburb: 'Baulkham Hills', postcode: '2153', components: ['Solar', 'Battery'], monthlyBill: 480 });
  await take(oliver, 'sam', ago(60, 1), 'partner', 'Sent by Northside Electrical');
  await call(oliver, 'sam', ago(59, 2), 'Wants backup power for the home office.');
  await sell(oliver, 'sam', 'Oliver King', { title: '10 kW solar with 13.5 kWh battery', kw: 10, kwh: 13.5, total: 22_900 }, { quoted: 56, paid: 52, files: 50, pushed: 49 }, 'Backup circuit for the study and the fridge.');
  await acceptHandoff(as('ops', ago(48, 2)), { orderId: oliver, depositReceived: true });
  // Operations decided to buy everything for this job and have it delivered to the site, with some more of the panels for
  // stock, which went to the warehouse. The electrician and the date were booked once the goods were in.
  await needs(oliver, ago(47, 3), [[panel, 23], [hybrid10, 1], [battery, 1]], true);
  const oliverPo = await purchase(oliver, ago(47, 2), { supplierId: southern, poNumber: 'PO-1041', quoteNumber: 'SQ-58120' });
  await addPurchaseLine(as('ops', ago(47, 2)), { purchaseOrderId: oliverPo, equipmentId: panel, quantity: 12, orderId: null });
  const oliverJob = { orderId: oliver, caStatus: 'APPROVED', caParty: 'Endeavour Energy', caReference: '2026-101207', stcPlatform: 'bridgeselect', stcReference: '', deliveryMode: 'DELIVERY', deliveryEta: dateOnly(ago(31)) };
  await updateOpsJob(as('ops', ago(45, 2)), { ...oliverJob, installerId: '', installDate: null });
  await arrive(oliverPo, ago(31, 3), 18_000, { job: 'SITE', stock: main });
  await updateOpsJob(as('ops', ago(31, 2)), { ...oliverJob, installerId: sunrise, installDate: dateOnly(ago(25)) });
  await confirmInstallDate(as('ops', ago(30, 2)), { orderId: oliver, confirmed: true });
  await markPurchasePaid(as('ops', ago(20, 2)), { purchaseOrderId: oliverPo, paidOn: dateOnly(ago(20, 2)) });
  await markJobDone(as('ops', ago(25, 1)), { orderId: oliver });
  await addJobCost(as('finance', ago(24, 6)), { orderId: oliver, kind: 'INSTALLATION', amountCents: 97_500, note: 'Electrician’s invoice' });
  await certificate(oliver, ago(24, 5));
  await finishedPhotos(oliver, ago(24, 5));
  await numbered(oliver, ago(24, 4), [[panel, 'HX4402607', 90_640, 23], [hybrid10, 'CH10-26-', 20_317, 1], [battery, 'ST135-26-', 7_702, 1]]);
  // The salesperson heard from the customer that the balance was paid; finance found it in the account.
  await sayBalancePaid(as('sam', ago(21, 4)), { orderId: oliver, note: 'Paid by transfer this morning.' });
  await setRebateApplied(as('ops', ago(24, 3)), { orderId: oliver, applied: true, amountCents: 285_000, method: 'NEXT_DAY' });
  await setRebateReceived(as('ops', ago(22, 3)), { orderId: oliver, received: true });
  await delivered(ago(21, 3));
  await confirmFinalPayment(as('finance', ago(21, 2)), { orderId: oliver, amountCents: 2_061_000, receivedOn: dateOnly(ago(21)), note: 'DEMO' });

  // Accepted by operations, who are arranging the installation. Written after the two jobs before it, in the order things
  // happened: what they took from the shelves, and what came in for stock with one of them, is what this one finds there.
  const william = await enquiry(ago(20, 2), { firstName: 'William', lastName: 'Harris', phone: '0491 571 804', email: 'william.harris@example.com', address: '17 Bluegum Cl', suburb: 'Kellyville', postcode: '2155', components: ['Solar', 'Battery'], monthlyBill: 520 });
  await take(william, 'sam', ago(20, 1));
  await call(william, 'sam', ago(19, 2), 'Decided quickly: a neighbour already has a Bluven system.');
  await sell(william, 'sam', 'William Harris', { title: '13 kW solar with 13.5 kWh battery', kw: 13, kwh: 13.5, total: 25_300 }, { quoted: 17, paid: 12, files: 8, pushed: 6 }, 'Three-phase supply. Access through the side gate.');
  // The assistant read the quote when it was pushed, and accepting the order wrote the job's list from it.
  await quoteRead(william, ago(6, 3), [
    { text: 'Helio 440W mono panel', quantity: 30, kind: 'GOODS', catalogueId: panel },
    { text: 'Corona 15kW 3-phase hybrid inverter', quantity: 1, kind: 'GOODS', catalogueId: hybrid15 },
    { text: 'Stratus 13.5kWh battery', quantity: 1, kind: 'GOODS', catalogueId: battery },
    { text: 'Battery bollard', quantity: 1, kind: 'GOODS', catalogueId: bollard },
    { text: 'Backup circuit for essential loads', quantity: 1, kind: 'WORK', catalogueId: null },
    { text: 'Delivery and freight', quantity: 1, kind: 'FEE', catalogueId: null },
  ]);
  await acceptHandoff(as('ops', ago(5, 2)), { orderId: william, depositReceived: true });
  // Operations went through the list. The panels and the bollard were on the shelf, so the CRM kept them for the job by
  // itself; the inverter and the battery are ordered.
  await markListChecked(as('ops', ago(5, 1)), { orderId: william });
  // The inverter has come in at the warehouse; the battery has not, so nothing is booked yet. The supplier has named a
  // day for it, four days from now.
  const williamPo = await purchase(william, ago(4, 3), { supplierId: harbour, poNumber: 'PO-1058', quoteNumber: 'HEW-77154', expectedOn: dateOnly(ago(-4)), asked: { [battery]: 655_000 } });
  await updateOpsJob(as('ops', ago(3, 2)), {
    orderId: william,
    caStatus: 'APPLIED',
    caParty: 'Endeavour Energy', caReference: '2026-118833',
    stcPlatform: 'greendeal',
    stcReference: '',
    installerId: '',
    installDate: null,
    deliveryMode: 'DELIVERY',
    deliveryEta: dateOnly(new Date(today.getTime() + 6 * DAY_MS)),
  });
  // The supplier of his electricity changes the meter: settled with somebody else, like the connection, and followed like it.
  await addFormality(as('ops', ago(3, 1)), { orderId: william, kind: 'METER', party: 'His electricity retailer', reference: 'MX-330918', state: 'APPLIED', appliedOn: dateOnly(ago(3)), note: 'Three-phase meter that counts what goes back to the grid.' });
  await arrive(williamPo, ago(1, 3), null, { job: main }, [hybrid15]);
  await addOpsNote(as('ops', ago(1, 2)), { orderId: william, body: 'Battery is on back order with the supplier: confirmed for the delivery date, check again two days before.' });

  // More jobs, so that every place operations can have a job has one. Everything most of them need was bought for them.
  const inDays = (days: number): Date => dateOnly(new Date(today.getTime() + days * DAY_MS));

  // Paid and closed, with something still open on it: the balance came in, and the certificate has not come from the
  // electrician yet. The rebate is applied for. Such a job stays on the desk of operations until both are done.
  const finn = await soldAndOrdered({
    lead: { firstName: 'Finn', lastName: 'Baker', phone: '0491 576 398', email: 'finn.baker@example.com', address: '3 Callistemon Way', suburb: 'Quakers Hill', postcode: '2763', components: ['Solar'], monthlyBill: 290 },
    who: 'sam',
    heard: 'Solar only, as much as the roof takes. Will pay the balance as soon as it is up.',
    sale: { title: '8 kW solar', kw: 8, kwh: null, total: 9_300 },
    notes: 'Tile roof, single storey. The switchboard is at the side of the garage.',
    days: { in: 45, quoted: 42, paid: 38, files: 36, pushed: 35, accepted: 34 },
    goods: [[panel, 18], [inverter8, 1]],
    po: { supplierId: southern, poNumber: 'PO-1046', quoteNumber: 'SQ-58377' },
  });
  const finnJob = { orderId: finn.id, caStatus: 'NOT_REQUIRED', caReference: '', stcPlatform: 'formbay', stcReference: 'FB-204603', deliveryMode: 'PICKUP', deliveryEta: null };
  await updateOpsJob(as('ops', ago(32, 2)), { ...finnJob, installerId: '', installDate: null });
  await arrive(finn.po, ago(24, 4), 9_500, { job: main });
  await updateOpsJob(as('ops', ago(24, 2)), { ...finnJob, installerId: sunrise, installDate: dateOnly(ago(14)) });
  await confirmInstallDate(as('ops', ago(23, 2)), { orderId: finn.id, confirmed: true });
  // The day was moved once, for the weather.
  await updateOpsJob(as('ops', ago(15, 4)), { ...finnJob, installerId: sunrise, installDate: dateOnly(ago(12)), moved: { reason: 'WEATHER', note: 'Storm warning for the whole day.' } });
  await confirmInstallDate(as('ops', ago(15, 2)), { orderId: finn.id, confirmed: true });
  await markJobDone(as('ops', ago(12, 1)), { orderId: finn.id });
  await setRebateApplied(as('ops', ago(10, 3)), { orderId: finn.id, applied: true, amountCents: 228_000, method: 'STANDARD' });
  await delivered(ago(7));
  await confirmFinalPayment(as('finance', ago(6, 2)), { orderId: finn.id, amountCents: 837_000, receivedOn: dateOnly(ago(6)), note: '' });

  // Installed the day before yesterday. The thank-you letter asked for the balance, which has its days still; the
  // certificate is to be filed and the rebate to be applied for.
  const ella = await soldAndOrdered({
    lead: { firstName: 'Ella', lastName: 'Green', phone: '0491 574 632', email: 'ella.green@example.com', address: '26 Lilli Pilli Rd', suburb: 'Cronulla', postcode: '2230', components: ['Solar', 'Battery'], monthlyBill: 470 },
    who: 'alex',
    origin: 'referral',
    from: 'Oliver King, a customer',
    heard: 'Wants the system her friend has, with the battery outside under the eaves.',
    sale: { title: '10 kW solar with 13.5 kWh battery', kw: 10, kwh: 13.5, total: 22_600 },
    notes: 'Battery outside on the south wall, under the eaves. Two dogs: ring before opening the gate.',
    days: { in: 30, quoted: 27, paid: 23, files: 21, pushed: 20, accepted: 19 },
    goods: [[panel, 23], [hybrid10, 1], [battery, 1]],
    po: { supplierId: harbour, poNumber: 'PO-1049', quoteNumber: 'HEW-76802' },
  });
  // Something turned up on the site, and the customer agreed to what it costs: the balance follows it.
  await createVariation(as('ops', ago(12, 3)), {
    orderId: ella.id,
    askedBy: 'US',
    description: 'The switchboard has no room for the battery’s breaker. A new switchboard goes in together with the battery.',
    lines: [{ kind: 'WORK', text: 'New switchboard', quantity: 1 }],
    priceCents: 78_000,
    agreed: { how: 'WRITING', note: 'She agreed by e-mail on the same day.' },
  });
  const ellaJob = { orderId: ella.id, caStatus: 'APPROVED', caParty: 'Ausgrid', caReference: '2026-554102', stcPlatform: 'greendeal', stcReference: 'GD-88104', deliveryMode: 'DELIVERY', deliveryEta: dateOnly(ago(9)) };
  await updateOpsJob(as('ops', ago(17, 2)), { ...ellaJob, installerId: '', installDate: null });
  await arrive(ella.po, ago(9, 4), 21_000, { job: 'SITE' });
  await updateOpsJob(as('ops', ago(9, 2)), { ...ellaJob, installerId: voltline, installDate: dateOnly(ago(2)) });
  await confirmInstallDate(as('ops', ago(8, 2)), { orderId: ella.id, confirmed: true });
  await markJobDone(as('ops', ago(2, 1)), { orderId: ella.id });
  // A part was missing on the day, so the electrician comes back for it.
  const back = await arrangeVisit(as('ops', ago(1, 4)), { orderId: ella.id, day: inDays(5), installerId: voltline, task: 'Fit the cover of the cable duct on the south wall. It was out of stock on the day.' });
  await setVisitAgreed(as('ops', ago(1, 3)), { visitId: back.id, agreed: true });
  await sheetTaken(back.id, ago(1, 3), ago(1, 1));

  // Booked for yesterday, and nobody has said that it is done: the first thing operations are shown today.
  const daniel = await soldAndOrdered({
    lead: { firstName: 'Daniel', lastName: 'Wright', phone: '0491 574 118', email: 'daniel.wright@example.com', address: '19 She-Oak St', suburb: 'Marsden Park', postcode: '2765', components: ['Solar'], monthlyBill: 250 },
    who: 'sam',
    heard: 'New house. Wants solar on before the first summer bill.',
    sale: { title: '6.6 kW solar', kw: 6.6, kwh: null, total: 7_200 },
    notes: 'New estate: the street is not on every map yet. Colorbond roof.',
    days: { in: 24, quoted: 21, paid: 18, files: 16, pushed: 15, accepted: 14 },
    goods: [[panel, 15], [inverter8, 1]],
    po: { supplierId: southern, poNumber: 'PO-1051', quoteNumber: 'SQ-58611' },
  });
  const danielJob = { orderId: daniel.id, caStatus: 'NOT_REQUIRED', caReference: '', stcPlatform: 'bridgeselect', stcReference: '', deliveryMode: 'PICKUP', deliveryEta: null };
  await updateOpsJob(as('ops', ago(13, 2)), { ...danielJob, installerId: '', installDate: null });
  await arrive(daniel.po, ago(7, 4), 8_000, { job: main });
  await updateOpsJob(as('ops', ago(7, 2)), { ...danielJob, installerId: sunrise, installDate: dateOnly(ago(1)) });
  await confirmInstallDate(as('ops', ago(6, 2)), { orderId: daniel.id, confirmed: true });

  // Approved, booked for three days from now, and the customer has agreed. The goods are at the warehouse and go to the
  // customer the day before.
  const charlotte = await soldAndOrdered({
    lead: { firstName: 'Charlotte', lastName: 'Young', phone: '0491 573 770', email: 'charlotte.young@example.com', address: '7 Flame Tree Pl', suburb: 'Cherrybrook', postcode: '2126', components: ['Solar', 'Battery'], monthlyBill: 430 },
    who: 'alex',
    origin: 'partner',
    from: 'Sent by Northside Electrical',
    heard: 'Wants to run on the battery in the evenings. Asked whether a second battery can be added later.',
    sale: { title: '8 kW solar with 13.5 kWh battery', kw: 8, kwh: 13.5, total: 19_400 },
    notes: 'Battery in the garage, next to the switchboard. Room is left beside it for a second one.',
    days: { in: 21, quoted: 18, paid: 15, files: 13, pushed: 12, accepted: 11 },
    goods: [[panel, 18], [hybrid10, 1], [battery, 1], [bollard, 1]],
    po: { supplierId: harbour, poNumber: 'PO-1053', quoteNumber: 'HEW-77010' },
  });
  const charlotteJob = { orderId: charlotte.id, caStatus: 'APPROVED', caParty: 'Endeavour Energy', caReference: '2026-117420', stcPlatform: 'greendeal', stcReference: 'GD-88213', deliveryMode: 'DELIVERY', deliveryEta: inDays(2) };
  await updateOpsJob(as('ops', ago(10, 2)), { ...charlotteJob, installerId: '', installDate: null });
  await arrive(charlotte.po, ago(4, 4), 19_500, { job: main });
  await addFormality(as('ops', ago(10, 1)), { orderId: charlotte.id, kind: 'METER', party: 'Her electricity retailer', reference: 'MX-330417', state: 'DONE', appliedOn: dateOnly(ago(10)), doneOn: dateOnly(ago(10)) });
  await updateOpsJob(as('ops', ago(4, 2)), { ...charlotteJob, installerId: voltline, installDate: inDays(1) });
  await updateOpsJob(as('ops', ago(3, 3)), { ...charlotteJob, installerId: voltline, installDate: inDays(3), moved: { reason: 'CUSTOMER', note: 'Her parents visit on the first day.' } });
  await confirmInstallDate(as('ops', ago(3, 2)), { orderId: charlotte.id, confirmed: true });
  const charlottesDay = await installationOf(charlotte.id);
  await setVisitTask(as('ops', ago(3, 1)), { visitId: charlottesDay, task: 'Mount the battery to the left of the switchboard, so that a second one fits beside it.' });
  await sheetTaken(charlottesDay, ago(3, 1), ago(2, 4));

  // Booked for next week. The dates e-mail has gone out, and the customer has not answered yet.
  const benjamin = await soldAndOrdered({
    lead: { firstName: 'Benjamin', lastName: 'Hall', phone: '0491 573 087', email: 'benjamin.hall@example.com', address: '33 Melaleuca Dr', suburb: 'Glenmore Park', postcode: '2745', components: ['Solar'], monthlyBill: 340 },
    who: 'sam',
    origin: 'advertising',
    heard: 'Runs the pool pump and the air conditioning all day. Wants the biggest system the roof takes.',
    sale: { title: '10 kW solar', kw: 10, kwh: null, total: 10_800 },
    notes: 'Two storeys: the electrician will want a second person. The pool equipment is on the east side.',
    days: { in: 18, quoted: 15, paid: 12, files: 11, pushed: 10, accepted: 9 },
    goods: [[panel, 23], [hybrid10, 1]],
    po: { supplierId: southern, poNumber: 'PO-1055', quoteNumber: 'SQ-58790' },
  });
  const benjaminJob = { orderId: benjamin.id, caStatus: 'APPLIED', caParty: 'Endeavour Energy', caReference: '2026-118290', stcPlatform: 'formbay', stcReference: 'FB-204918', deliveryMode: 'PICKUP', deliveryEta: null };
  await updateOpsJob(as('ops', ago(8, 2)), { ...benjaminJob, installerId: '', installDate: null });
  await arrive(benjamin.po, ago(3, 4), 11_000, { job: main });
  await updateOpsJob(as('ops', ago(2, 3)), { ...benjaminJob, installerId: sunrise, installDate: inDays(6) });
  await sendScheduleNotice(as('ops', ago(2, 2)), { orderId: benjamin.id });
  // He asked for two more panels. What they cost is on his page, and he has not answered yet.
  const benjaminPanels = await db.jobEquipment.findFirstOrThrow({ where: { orderId: benjamin.id, equipmentId: panel }, select: { id: true } });
  await createVariation(as('ops', ago(1, 3)), { orderId: benjamin.id, askedBy: 'CUSTOMER', description: 'Two more panels, on the roof of the garage.', lines: [{ lineId: benjaminPanels.id, quantity: 25 }], priceCents: 52_000 });
  await pageOpened(onPage('CUSTOMER', ago(0, 20)), 'CUSTOMER', await customersPage(benjamin.id));

  // The goods came in at the warehouse two days ago: they are to be brought to the customer, and the job can be booked. It
  // is in the list beside the schedule. Two batteries for stock came with them.
  const amelia = await soldAndOrdered({
    lead: { firstName: 'Amelia', lastName: 'Scott', phone: '0491 572 983', email: 'amelia.scott@example.com', address: '14 Tea Tree Ct', suburb: 'Dural', postcode: '2158', components: ['Solar', 'Battery'], monthlyBill: 390 },
    who: 'alex',
    heard: 'Two blackouts this year. Wants backup for the fridge and the lights.',
    sale: { title: '6.6 kW solar with 13.5 kWh battery', kw: 6.6, kwh: 13.5, total: 16_800 },
    notes: 'Long driveway: park at the top. The battery goes on the carport wall.',
    days: { in: 16, quoted: 13, paid: 10, files: 9, pushed: 8, accepted: 7 },
    goods: [[panel, 15], [hybrid10, 1], [battery, 1]],
    po: { supplierId: harbour, poNumber: 'PO-1056', quoteNumber: 'HEW-77098' },
  });
  await updateOpsJob(as('ops', ago(6, 2)), { orderId: amelia.id, caStatus: 'APPLIED', caParty: 'Endeavour Energy', caReference: '2026-118605', stcPlatform: '', stcReference: '', installerId: '', installDate: null, deliveryMode: '', deliveryEta: null });
  await addPurchaseLine(as('ops', ago(7)), { purchaseOrderId: amelia.po, equipmentId: battery, quantity: 2, orderId: null });
  await arrive(amelia.po, ago(2, 4), 17_500, { job: main, stock: main });

  // Everything was brought to the customer yesterday, and nobody is booked yet.
  const jasper = await soldAndOrdered({
    lead: { firstName: 'Jasper', lastName: 'Reed', phone: '0491 576 801', email: 'jasper.reed@example.com', address: '9 Hakea Pl', suburb: 'Menai', postcode: '2234', components: ['Solar'], monthlyBill: 300 },
    who: 'sam',
    heard: 'Away for work every other week. The goods can be left in the garage, the neighbour has the key.',
    sale: { title: '8 kW solar', kw: 8, kwh: null, total: 9_100 },
    notes: 'The neighbour at number 11 opens the garage. Tile roof, two storeys at the back.',
    days: { in: 17, quoted: 14, paid: 11, files: 10, pushed: 9, accepted: 8 },
    goods: [[panel, 18], [inverter8, 1]],
    po: { supplierId: southern, poNumber: 'PO-1054', quoteNumber: 'SQ-58744' },
  });
  await updateOpsJob(as('ops', ago(7, 2)), { orderId: jasper.id, caStatus: 'NOT_REQUIRED', caReference: '', stcPlatform: 'formbay', stcReference: '', installerId: '', installDate: null, deliveryMode: 'DELIVERY', deliveryEta: dateOnly(ago(1)) });
  await arrive(jasper.po, ago(1, 4), 9_000, { job: 'SITE' });

  // Today is the day: the goods were brought over yesterday, and the electrician is on the roof.
  const ruby = await soldAndOrdered({
    lead: { firstName: 'Ruby', lastName: 'Walsh', phone: '0491 577 426', email: 'ruby.walsh@example.com', address: '30 Kurrajong Ave', suburb: 'Engadine', postcode: '2233', components: ['Solar', 'Battery'], monthlyBill: 410 },
    who: 'alex',
    origin: 'referral',
    from: 'Ella Green, a friend',
    heard: 'Wants the same as her friend, before her mother moves in.',
    sale: { title: '10 kW solar with 13.5 kWh battery', kw: 10, kwh: 13.5, total: 22_300 },
    notes: 'Battery beside the laundry door. The power can be off from nine to three.',
    days: { in: 22, quoted: 19, paid: 16, files: 14, pushed: 13, accepted: 12 },
    goods: [[panel, 23], [hybrid10, 1], [battery, 1]],
    po: { supplierId: harbour, poNumber: 'PO-1052', quoteNumber: 'HEW-76955' },
  });
  const rubyJob = { orderId: ruby.id, caStatus: 'APPROVED', caParty: 'Ausgrid', caReference: '2026-557318', stcPlatform: 'greendeal', stcReference: 'GD-88190', deliveryMode: 'DELIVERY', deliveryEta: dateOnly(ago(1)) };
  await updateOpsJob(as('ops', ago(11, 2)), { ...rubyJob, installerId: '', installDate: null });
  await arrive(ruby.po, ago(5, 4), 20_000, { job: main });
  await updateOpsJob(as('ops', ago(5, 2)), { ...rubyJob, installerId: voltline, installDate: businessDay });
  await confirmInstallDate(as('ops', ago(4, 2)), { orderId: ruby.id, confirmed: true });
  await sheetTaken(await installationOf(ruby.id), ago(4, 1), ago(3, 5));
  await markDelivered(as('ops', ago(1, 2)), { orderId: ruby.id, deliveredOn: dateOnly(ago(1, 2)) });

  // In another state. The store there has everything but one of her two batteries: it can be brought over from the main
  // warehouse, which has some to spare, or ordered.
  const zara = await enquiry(ago(15, 2), { firstName: 'Zara', lastName: 'Collins', phone: '0491 578 957', email: 'zara.collins@example.com', address: '11 Quandong St', suburb: 'Fremantle', state: 'WA', postcode: '6160', components: ['Solar', 'Battery'], monthlyBill: 560 });
  await take(zara, 'sam', ago(15, 1));
  await call(zara, 'sam', ago(14, 2), 'Two electric cars, charged at night. Wants two batteries from the start.');
  await sell(zara, 'sam', 'Zara Collins', { title: '10 kW solar with 27 kWh battery', kw: 10, kwh: 27, total: 31_400 }, { quoted: 12, paid: 7, files: 5, pushed: 3 }, 'Both batteries in the garage. Limestone walls: bring the long anchors.');
  await quoteRead(zara, ago(3, 3), [
    { text: 'Helio 440W mono panel', quantity: 23, kind: 'GOODS', catalogueId: panel },
    { text: 'Corona 10kW hybrid inverter', quantity: 1, kind: 'GOODS', catalogueId: hybrid10 },
    { text: 'Stratus 13.5kWh battery', quantity: 2, kind: 'GOODS', catalogueId: battery },
    { text: 'Battery bollard', quantity: 2, kind: 'GOODS', catalogueId: bollard },
    { text: 'Backup circuit for essential loads', quantity: 1, kind: 'WORK', catalogueId: null },
  ]);
  await acceptHandoff(as('ops', ago(2, 2)), { orderId: zara, depositReceived: true });
  await markListChecked(as('ops', ago(1, 5)), { orderId: zara });
  await updateOpsJob(as('ops', ago(1, 4)), { orderId: zara, caStatus: 'APPLIED', caParty: 'Western Power', caReference: '2026-40417', stcPlatform: 'greendeal', stcReference: '', installerId: '', installDate: null, deliveryMode: '', deliveryEta: null });

  await addFormality(as('ops', ago(1, 3)), { orderId: zara, kind: 'METER', party: 'Her electricity retailer', state: 'TODO', note: 'Two electric cars: the meter has to count the nights apart.' });

  // Panels for the store in Perth are on the road.
  await startTransfer(as('ops', ago(1, 1)), { equipmentId: panel, quantity: 20, fromWarehouseId: main, to: perth, orderId: null, expectedOn: inDays(3), note: 'With the Monday truck.' });

  // Panels for stock are on order. The job accepted this morning has its goods from where they are: four of its panels from
  // the shelf and the others from that order, a battery from the main warehouse and a bollard from the store in the north.
  // Nobody has its inverter, which is to be ordered.
  const panelsForStock = await createPurchaseOrder(as('ops', ago(2, 1)), { supplierId: southern, poNumber: 'PO-1059', quoteNumber: 'SQ-58811', orderedOn: dateOnly(ago(2, 1)), payBy: null, expectedOn: inDays(6), shipTo: main });
  await addPurchaseLine(as('ops', ago(2, 1)), { purchaseOrderId: panelsForStock.id, equipmentId: panel, quantity: 40, orderId: null });
  const leo = await enquiry(ago(12, 4), { firstName: 'Leo', lastName: 'Morgan', phone: '0491 577 644', email: 'leo.morgan@example.com', address: '16 Turpentine Rd', suburb: 'Kellyville', postcode: '2155', components: ['Solar', 'Battery'], monthlyBill: 620 });
  await take(leo, 'alex', ago(12, 2), 'referral', 'Sophie King, a neighbour');
  await call(leo, 'alex', ago(11, 3), 'Three phases, a workshop in the garage and a pool. Wants all of it to run from the sun.');
  await sell(leo, 'alex', 'Leo Morgan', { title: '10.5 kW solar with 13.5 kWh battery, three-phase', kw: 10.56, kwh: 13.5, total: 24_900 }, { quoted: 9, paid: 6, files: 4, pushed: 1 }, 'Three phases. The battery goes on the back wall of the garage, behind a bollard.');
  await acceptHandoff(as('ops', ago(0, 4)), { orderId: leo, depositReceived: true });
  await needs(leo, ago(0, 4), [[panel, 24], [hybrid15, 1], [battery, 1], [bollard, 1]]);
  await updateOpsJob(as('ops', ago(0, 3)), { orderId: leo, caStatus: 'APPLIED', caParty: 'Endeavour Energy', caReference: '2026-119012', stcPlatform: 'formbay', stcReference: '', installerId: '', installDate: null, deliveryMode: '', deliveryEta: null });

  // Refused by operations yesterday: the order is back with the salesperson, who sorts it out and pushes it again.
  const george = await enquiry(ago(9, 2), { firstName: 'George', lastName: 'Adams', phone: '0491 575 254', email: 'george.adams@example.com', address: '21 Fern St', suburb: 'Randwick', postcode: '2031', components: ['Solar', 'Battery'], monthlyBill: 360 });
  await take(george, 'alex', ago(9, 1));
  await call(george, 'alex', ago(8, 2), 'Terrace house with a small roof. Wants the battery more than the panels.');
  await sell(george, 'alex', 'George Adams', { title: '5 kW solar with 13.5 kWh battery', kw: 5, kwh: 13.5, total: 15_200 }, { quoted: 7, paid: 5, files: 4, pushed: 2 }, 'Terrace house: access is through the lane at the back.');
  await returnHandoff(as('ops', ago(1, 3)), { orderId: george, reason: 'The photo of the meter box shows a switchboard with no room for the battery’s breaker. Has an upgrade been quoted, or can the customer send a wider photo?' });

  // Lost to a competitor after the proposal.
  const grace = await enquiry(ago(11, 5), { firstName: 'Grace', lastName: 'Lee', phone: '0491 572 549', email: 'grace.lee@example.com', address: '2 Paperbark Lane', suburb: 'Bankstown', postcode: '2200', components: ['Solar'], monthlyBill: 240 });
  await take(grace, 'alex', ago(11, 4));
  await call(grace, 'alex', ago(10, 2), 'Price is the main thing for her. Has two other quotes already.');
  await quote(grace, 'alex', ago(8, 3), { title: '6.6 kW solar', kw: 6.6, kwh: null, total: 6_700 });
  await markLost(as('alex', ago(4, 2)), { orderId: grace, reasonId: lostReason.id, note: 'Went with a cheaper quote from another installer.' });

  // On hold while the customer waits for an approval.
  const henry = await enquiry(ago(6, 3), { firstName: 'Henry', lastName: 'Clark', phone: '0491 572 665', email: 'henry.clark@example.com', address: '11/30 Fig Tree Rd', suburb: 'Chatswood', postcode: '2067', propertyType: 'Townhouse / Unit', components: ['Solar', 'Battery'], monthlyBill: 310 });
  await take(henry, 'sam', ago(6, 2));
  await call(henry, 'sam', ago(5, 3), 'Townhouse: he needs the strata committee to approve panels on the shared roof first. Meeting is in two weeks.');
  await holdOrder(as('sam', ago(5, 2)), { orderId: henry, until: dateOnly(new Date(today.getTime() + 14 * DAY_MS)), note: 'Waiting for strata approval.' });

  // After the sale: what customers called about. Two requests are answered and closed, the first of them by a visit and a
  // new inverter. One is with operations, who send the electrician, and one is to do.
  const customerOf = async (orderId: string): Promise<string> => (await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true } })).customerId;
  const inverterStopped = await createRequest(as('support', ago(18, 4)), { customerId: await customerOf(oliver), channel: 'PHONE', subject: 'Nothing from the panels since yesterday', body: 'The app shows zero, and the inverter has a red light.' });
  const stopped = await deviceOf(oliver, hybrid10);
  await setRequestDevice(as('support', ago(18, 3)), { requestId: inverterStopped.id, deviceId: stopped });
  const serviceCall = await arrangeVisit(as('support', ago(18, 3)), { orderId: oliver, requestId: inverterStopped.id, day: dateOnly(ago(16)), installerId: sunrise, task: 'Find out why the inverter does not start, and take a new one along.', deviceId: stopped });
  await setVisitAgreed(as('support', ago(18, 3)), { visitId: serviceCall.id, agreed: true });
  await finishVisit(as('support', ago(15, 4)), { visitId: serviceCall.id, doneOn: dateOnly(ago(16)), outcome: 'The inverter did not start any more. It was replaced under the maker’s warranty, and the system runs again.' });
  await replaceDevice(as('support', ago(15, 4)), { deviceId: stopped, serials: 'CH10-26-024871', on: dateOnly(ago(16)), note: 'Replaced under the maker’s warranty.' });
  await closeRequest(as('support', ago(15, 3)), { requestId: inverterStopped.id, resolution: 'The inverter was replaced. He sees the panels in the app again.' });
  const app = await createRequest(as('support', ago(12, 4)), { customerId: await customerOf(oliver), channel: 'PHONE', subject: 'The battery is missing in the app', body: 'The app shows what the panels make and nothing about the battery.' });
  await closeRequest(as('support', ago(12, 3)), { requestId: app.id, resolution: 'Added the battery to his account with the supplier. He sees it now.' });
  const rattle = await createRequest(as('support', ago(1, 5)), { customerId: await customerOf(ava), channel: 'PHONE', subject: 'A panel rattles in the wind', body: 'The one at the edge of the roof, above the back door.' });
  await passRequest(as('support', ago(1, 4)), { requestId: rattle.id, line: 'OPERATIONS', note: 'Can the electrician go back and check the clamps?' });
  // The electrician goes there in four days. The day does not suit her, and she says so on her page.
  const clamps = await arrangeVisit(as('ops', ago(1, 2)), { orderId: ava, requestId: rattle.id, day: inDays(4), installerId: voltline, task: 'Check the clamps of the panel above the back door, and tighten them.', deviceId: await deviceOf(ava, panel) });
  await customerAsksForDay(onPage('CUSTOMER', ago(0, 2)), { token: await customersPage(ava), visitId: clamps.id, day: inDays(6), note: 'I am at work that day. Two days later would suit me, in the morning.' });
  const errorShown = await createRequest(as('support', ago(0, 3)), { customerId: await customerOf(oliver), channel: 'PHONE', subject: 'The battery shows an error', body: 'A red light since this morning, and E-204 on the display. The backup circuit still works.' });
  await setRequestDevice(as('support', ago(0, 3)), { requestId: errorShown.id, deviceId: await deviceOf(oliver, battery) });
  // And somebody who is on no record. The address they name is on Oliver's.
  await createRequest(as('support', ago(0, 1)), { channel: 'PHONE', contactName: 'Harper Reid', contactPhone: '0491 575 789', subject: 'Moving the inverter', body: 'Calls about the system at 8 Scribbly Gum Pl. Wants to know whether the inverter can go into the garage.' });

  // What was queued for customers more than an hour ago has gone out.
  await delivered(ago(0, 1));

  return { users: DEMO_USERS.length, orders: received };
}
