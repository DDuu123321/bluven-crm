// The equipment of a design in Pylon: its components become entries of the catalogue, the version
// of the proposal keeps what its design lists, and the list of the job is written from it, also
// before anybody has read the quote. How a design and a quote are put together is in domain.design.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptHandoff,
  applyQuoteReading,
  createEquipment,
  createWarehouse,
  designPartsOf,
  getOperationsView,
  inTx,
  linkJobLine,
  lockOrderForStaff,
  markListChecked,
  markQuoteSent,
  quoteDifferences,
  recordStockCount,
  removeJobLine,
  setJobEquipment,
  systemCtx,
  takeInComponents,
  updateEquipment,
  upsertPylonQuote,
  type DesignPart,
  type PylonComponent,
  type PylonQuoteData,
} from '../src';
import { newId } from '../src/ids';
import { as, resetDb, testDb } from './helpers';
import { makeWorld, orderAt, type World } from './setup-order';

const db = testDb();
let w: World;
const ops = () => as(w.ops, w.clock);
const system = () => systemCtx(db, 'Pylon', w.clock.now);
const entries = async () => (await db.equipment.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((e) => [e.category, e.name, e.brand, e.model, e.pylonSku]);

const PANEL: PylonComponent = { sku: 'HX-440', kind: 'PANEL', name: 'Helio HX-440M 440W', brand: 'Helio', model: 'HX-440M' };
const INVERTER: PylonComponent = { sku: 'CH-10', kind: 'INVERTER', name: 'CH-10K 10 kW hybrid', brand: 'Corona', model: 'CH-10K-1P' };
const BATTERY: PylonComponent = { sku: 'ST-13', kind: 'BATTERY', name: 'Stratus Tower 13.5 kWh', brand: 'Stratus', model: 'ST-13.5' };
const parts = (panels = 15): DesignPart[] => [
  { sku: 'HX-440', kind: 'PANEL', description: 'Helio HX-440M 440W', quantity: panels },
  { sku: 'CH-10', kind: 'INVERTER', description: 'CH-10K 10 kW hybrid', quantity: 1 },
  { sku: 'ST-13', kind: 'BATTERY', description: 'Stratus Tower 13.5 kWh', quantity: 2 },
];

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('components in the catalogue', () => {
  it('are added with their maker and model, once', async () => {
    expect(await takeInComponents(system(), [PANEL, INVERTER, BATTERY])).toEqual({ added: ['Helio HX-440M 440W', 'Corona CH-10K 10 kW hybrid', 'Stratus Tower 13.5 kWh'], recognised: [] });
    expect(await entries()).toEqual([
      ['PANEL', 'Helio HX-440M 440W', 'Helio', 'HX-440M', 'HX-440'],
      ['INVERTER', 'Corona CH-10K 10 kW hybrid', 'Corona', 'CH-10K-1P', 'CH-10'],
      ['BATTERY', 'Stratus Tower 13.5 kWh', 'Stratus', 'ST-13.5', 'ST-13'],
    ]);
    // The sizes are in the names.
    expect(await db.equipment.findUniqueOrThrow({ where: { pylonSku: 'HX-440' } })).toMatchObject({ watts: 440, isActive: true });
    expect(await db.equipment.findUniqueOrThrow({ where: { pylonSku: 'ST-13' } })).toMatchObject({ nominalWh: 13_500 });
    expect(await takeInComponents(system(), [PANEL, INVERTER, BATTERY])).toEqual({ added: [], recognised: [] });
    expect(await db.equipment.count()).toBe(3);
    expect(await db.auditLog.count({ where: { action: 'equipment.create' } })).toBe(3);
  });

  it('are the entries operations has already, whatever those are called', async () => {
    const mine = (await createEquipment(ops(), { category: 'PANEL', name: 'HX-440M', priceCents: 14_500 })).id;
    const same = (await createEquipment(ops(), { category: 'OTHER', name: 'STRATUS  tower 13.5 kwh' })).id;
    expect(await takeInComponents(ops(), [PANEL, BATTERY])).toEqual({ added: [], recognised: ['HX-440M', 'STRATUS tower 13.5 kwh'] });
    // What operations wrote stays; what nobody has entered is filled in.
    expect(await db.equipment.findUniqueOrThrow({ where: { id: mine } })).toMatchObject({ name: 'HX-440M', priceCents: 14_500, brand: 'Helio', model: 'HX-440M', pylonSku: 'HX-440', watts: 440 });
    expect(await db.equipment.findUniqueOrThrow({ where: { id: same } })).toMatchObject({ category: 'OTHER', pylonSku: 'ST-13' });
  });

  it('keep what is changed by hand afterwards, also when they are switched off', async () => {
    await takeInComponents(system(), [PANEL]);
    const { id } = await db.equipment.findUniqueOrThrow({ where: { pylonSku: 'HX-440' } });
    await updateEquipment(ops(), { equipmentId: id, category: 'PANEL', name: 'Helio 440 black frame', watts: 445, isActive: false });
    expect(await takeInComponents(system(), [PANEL])).toEqual({ added: [], recognised: [] });
    expect(await db.equipment.findMany()).toMatchObject([{ name: 'Helio 440 black frame', watts: 445, isActive: false }]);
  });

  it('with a name another component has get their model as well', async () => {
    const other = { ...PANEL, sku: 'HX-440B', model: 'HX-440B' };
    await takeInComponents(system(), [PANEL]);
    expect((await takeInComponents(system(), [other])).added).toEqual(['Helio HX-440M 440W (HX-440B)']);
  });

  it('are for operations to take in, and help the jobs that wait for an entry', async () => {
    await expect(takeInComponents(as(w.sam, w.clock), [PANEL])).rejects.toMatchObject({ code: 'forbidden' });
    const { orderId } = await orderAt(w, 'ACCEPTED');
    await db.jobEquipment.create({ data: { id: newId('jeq'), orderId, kind: 'GOODS', text: 'Helio HX-440M 440W', source: 'QUOTE', quantity: 15, createdAt: w.clock.now() } });
    await takeInComponents(system(), [PANEL]);
    expect((await getOperationsView(ops(), orderId))!.supply.lines).toMatchObject([{ text: 'Helio HX-440M 440W', equipmentId: (await db.equipment.findUniqueOrThrow({ where: { pylonSku: 'HX-440' } })).id }]);
  });
});

describe('a version of the proposal', () => {
  const DESIGN: PylonQuoteData = { pylonDesignId: 'des_1', title: 'Design A', dcWatts: 6600, storageWh: 27_000, totalCents: 2_500_000, depositCents: 250_000, currency: 'AUD', webProposalUrl: null };
  const kept = async (orderId: string, version = 1) => designPartsOf((await db.quote.findFirstOrThrow({ where: { orderId, version } })).equipment)?.map((p) => [p.sku, p.quantity]) ?? null;
  const take = (orderId: string, over: Partial<PylonQuoteData>) => inTx(db, async (tx) => upsertPylonQuote(tx, system(), await lockOrderForStaff(tx, system(), orderId), { ...DESIGN, ...over }));

  it('has the equipment of its design, which stays as it was from the day the customer accepted it', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await take(orderId, {});
    expect(await kept(orderId)).toBeNull();
    await take(orderId, { equipment: parts() });
    expect(await kept(orderId)).toEqual([['HX-440', 15], ['CH-10', 1], ['ST-13', 2]]);
    // A read that says nothing about it takes nothing away.
    await take(orderId, { equipment: null });
    expect(await kept(orderId)).toHaveLength(3);

    // In front of the customer, with the same figures: it shows the design as it is.
    const { id } = await db.quote.findFirstOrThrow({ where: { orderId } });
    await markQuoteSent(as(w.sam, w.clock), { quoteId: id });
    expect((await take(orderId, { equipment: parts(16) })).outcome).toBe('unchanged');
    expect((await kept(orderId))![0]).toEqual(['HX-440', 16]);
    await db.quote.update({ where: { id }, data: { isAccepted: true } });
    await take(orderId, { equipment: parts(20) });
    expect((await kept(orderId))![0]).toEqual(['HX-440', 16]);
    // Other figures are another version, with its own.
    expect((await take(orderId, { totalCents: 2_600_000, equipment: parts(20) })).outcome).toBe('new_version');
    expect((await kept(orderId, 2))![0]).toEqual(['HX-440', 20]);
  });
});

describe('the list of a job', () => {
  const lines = async (orderId: string) => (await getOperationsView(ops(), orderId))!.supply.lines.map((l) => [l.kind, l.name, l.quantity, !!l.equipmentId]);
  const withDesign = async (upto: 'PUSHED' | 'ACCEPTED', quantity = 15) => {
    const { orderId, quoteId } = await orderAt(w, 'PUSHED');
    await db.quote.update({ where: { id: quoteId! }, data: { equipment: parts(quantity) as never } });
    if (upto === 'ACCEPTED') await acceptHandoff(ops(), { orderId, depositReceived: true });
    return orderId;
  };
  const read = async (orderId: string, items: { text: string; quantity: number; kind: string; catalogueId: string | null }[], notes = '') => {
    const submission = await db.handoffPackage.findFirstOrThrow({ where: { orderId }, orderBy: { version: 'desc' } });
    await db.quoteReading.create({ data: { id: newId('qrd'), orderId, packageId: submission.id, status: 'READ', documentIds: [], items, notes, model: 'test' } });
    await inTx(db, (tx) => applyQuoteReading(tx, system(), orderId, { before: null }));
  };
  const note = async (orderId: string, summary: string) => (await db.activity.findFirst({ where: { orderId, summary }, orderBy: { createdAt: 'desc' } }))?.body;

  it('is written from the design when nobody has read the quote, and what is in stock is kept for it', async () => {
    await takeInComponents(system(), [PANEL, INVERTER]);
    const main = (await createWarehouse(ops(), { name: 'Main warehouse', states: ['NSW'] })).id;
    await recordStockCount(ops(), { warehouseId: main, counts: [{ equipmentId: (await db.equipment.findUniqueOrThrow({ where: { pylonSku: 'HX-440' } })).id, counted: 20 }] });
    const orderId = await withDesign('ACCEPTED');
    expect(await lines(orderId)).toEqual([
      ['GOODS', 'Helio HX-440M 440W', 15, true],
      ['GOODS', 'Corona CH-10K 10 kW hybrid', 1, true],
      ['GOODS', 'Stratus Tower 13.5 kWh', 2, false],
    ]);
    const view = (await getOperationsView(ops(), orderId))!;
    expect(view.supply).toMatchObject({ checkDue: true, state: 'TO_CHECK' });
    expect(view.supply.lines[0]).toMatchObject({ fromStock: 15, stockWarehouse: 'Main warehouse' });
    expect(await note(orderId, 'The list was written from the quote')).toContain('15 × Helio HX-440M 440W');
    // The battery comes into the catalogue: its line finds it.
    await takeInComponents(system(), [BATTERY]);
    expect((await lines(orderId))[2]).toEqual(['GOODS', 'Stratus Tower 13.5 kWh', 2, true]);
    expect((await quoteDifferences(db, orderId)).differences).toEqual([]);
  });

  it('gets the work and the fees when the quote is read later, and not what somebody took off it', async () => {
    await takeInComponents(system(), [PANEL, INVERTER, BATTERY]);
    const orderId = await withDesign('ACCEPTED');
    const inverter = (await getOperationsView(ops(), orderId))!.supply.lines.find((l) => l.name.startsWith('Corona'))!;
    await removeJobLine(ops(), { orderId, lineId: inverter.id });
    w.clock.advanceMinutes(5);
    await read(
      orderId,
      [
        { text: 'Helio solar panels, black', quantity: 14, kind: 'GOODS', catalogueId: null },
        { text: 'Hybrid inverter', quantity: 1, kind: 'GOODS', catalogueId: null },
        { text: 'Backup circuit', quantity: 1, kind: 'WORK', catalogueId: null },
        { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null },
      ],
      'Two storeys.',
    );
    // The design's numbers hold: fifteen panels, whatever was read.
    expect(await lines(orderId)).toEqual([
      ['GOODS', 'Helio HX-440M 440W', 15, true],
      ['GOODS', 'Stratus Tower 13.5 kWh', 2, true],
      ['WORK', 'Backup circuit', 1, false],
      ['FEE', 'Freight', 1, false],
    ]);
    const body = await note(orderId, 'The rest of the quote was put on the list');
    expect(body).toContain('1 × Backup circuit\n1 × Freight');
    expect(body).toContain('Two storeys.');
    expect(body).not.toContain('inverter');
  });

  it('that was checked already is not written on: the page says what the quote has besides', async () => {
    await takeInComponents(system(), [PANEL, INVERTER, BATTERY]);
    const orderId = await withDesign('ACCEPTED');
    await markListChecked(ops(), { orderId });
    await read(orderId, [{ text: 'Backup circuit', quantity: 1, kind: 'WORK', catalogueId: null }]);
    expect(await lines(orderId)).toHaveLength(3);
    expect((await getOperationsView(ops(), orderId))!.supply.checkDue).toBe(true);
    expect(await note(orderId, 'The quote reads differently from the list')).toContain('Backup circuit');
  });

  it('follows what is on it already, and says where the design differs', async () => {
    await takeInComponents(system(), [PANEL, INVERTER, BATTERY]);
    const panel = (await db.equipment.findUniqueOrThrow({ where: { pylonSku: 'HX-440' } })).id;
    const orderId = await withDesign('ACCEPTED');
    await setJobEquipment(ops(), { orderId, equipmentId: panel, quantity: 12 });
    const { differences, reading } = await quoteDifferences(db, orderId);
    expect(reading).toMatchObject({ status: 'READ', readAt: null, design: [{ sku: 'HX-440' }, { sku: 'CH-10' }, { sku: 'ST-13' }] });
    expect(differences).toMatchObject([{ type: 'SET' }]);
  });

  it('matches a line by hand where the catalogue calls it something else', async () => {
    const mine = (await createEquipment(ops(), { category: 'BATTERY', name: 'Big battery' })).id;
    const orderId = await withDesign('ACCEPTED');
    const line = (await getOperationsView(ops(), orderId))!.supply.lines.find((l) => l.name.startsWith('Stratus'))!;
    expect(line.equipmentId).toBeNull();
    await linkJobLine(ops(), { orderId, lineId: line.id, equipmentId: mine });
    expect(await lines(orderId)).toContainEqual(['GOODS', 'Big battery', 2, true]);
  });
});
