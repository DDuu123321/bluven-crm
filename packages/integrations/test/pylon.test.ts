import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { Prisma } from '@bluven/db';
import { archiveContract, cancelOrder, getOperationsView, markLost, parseDateOnly, pushOrder, readFieldSources, setOrderNo, submitDeposit, systemCtx, unlinkPylonProject, type Ctx, type DesignPart, type PricedComponent, type PylonComponent } from '@bluven/core';
import { as, makeUser, pdf, resetDb, staged, startOver, testDb } from '../../core/test/helpers';
import { makeWorld, orderAt, type World } from '../../core/test/setup-order';
import {
  PylonApiError,
  PylonClient,
  getPylonSyncState,
  linkPylonProject,
  parseDesign,
  parseProject,
  parsePylonProjectRef,
  pollPylonEvents,
  previewPylonProject,
  processPylonEvents,
  purgePylonEvents,
  readUnreadProjects,
  reconcilePylonEvents,
  recordPylonEvent,
  refreshFromPylon,
  retryPylonEvent,
  syncPylonProject,
  signPylonPayload,
  takeInDesignEquipment,
  takeInPricedComponents,
  verifyPylonSignature,
  type PricedKind,
  type PylonApi,
  type PylonDesign,
  type PylonProject,
} from '../src';
import { customerOfProject } from '../src/pylon/whose';

const db = testDb();
let w: World;
let ctx: Ctx;
let seq = 0;

/** A stand-in for Pylon that the tests can script. */
class FakePylon implements PylonApi {
  projects = new Map<string, PylonProject>();
  designs = new Map<string, PylonDesign>();
  files = new Map<string, Buffer>();
  components = new Map<string, PylonComponent>();
  down = false;
  calls: string[] = [];
  pages: { events: unknown[]; next: string | null }[] = [];

  private check(call: string) {
    this.calls.push(call);
    if (this.down) throw new PylonApiError('Pylon answered 503 for /v1', 503, true);
  }
  async getSolarProject(id: string) {
    this.check(`project:${id}`);
    const p = this.projects.get(id);
    if (!p) throw new PylonApiError('Pylon answered 404', 404, false);
    return p;
  }
  async findProjectByReference(reference: string) {
    this.check(`find:${reference}`);
    return [...this.projects.values()].find((p) => p.referenceNumber === reference) ?? null;
  }
  async getSolarDesign(id: string) {
    this.check(`design:${id}`);
    const d = this.designs.get(id);
    if (!d) throw new PylonApiError('Pylon answered 404', 404, false);
    return d;
  }
  async getComponent(part: Pick<DesignPart, 'sku' | 'kind'>) {
    this.check(`component:${part.sku}`);
    return this.components.get(part.sku) ?? null;
  }
  prices = new Map<string, PricedComponent[]>();
  async listPrices(kind: PricedKind, next?: string | null) {
    this.check(`prices:${kind}:${next ?? 'first'}`);
    const all = this.prices.get(kind) ?? [];
    const from = Number(next ?? 0);
    return { components: all.slice(from, from + 2), next: from + 2 < all.length ? String(from + 2) : null };
  }
  async download(url: string) {
    this.check(`download:${url}`);
    const body = this.files.get(url);
    if (!body) throw new PylonApiError('Downloading the file from Pylon failed with status 403.', 403, false);
    return Readable.from([body]);
  }
  async listEvents(next?: string | null) {
    this.check(`events:${next ?? 'first'}`);
    return this.pages[next ? Number(next) : 0] ?? { events: [], next: null };
  }
}

function event(name: string, attributes: Record<string, unknown>, related: Record<string, string> = {}) {
  seq++;
  return {
    data: {
      type: 'events',
      id: `evt_${seq}`,
      attributes: { name, created_at: '2026-11-10T03:15:00Z', description: name, ...attributes },
      relationships: Object.fromEntries(Object.entries(related).map(([key, id]) => [key, { data: { type: `${key}s`, id } }])),
    },
  };
}

const project = (over: Partial<PylonProject> = {}): PylonProject => ({
  id: 'prj_1',
  referenceNumber: null,
  isAccepted: false,
  manuallySold: false,
  hasEsignature: false,
  esignaturePdfUrl: null,
  latestSignedDesignId: null,
  primaryDesignId: null,
  designIds: [],
  inAppUrl: `https://app.getpylon.com/library/${over.id ?? 'prj_1'}`,
  customerName: 'Jane Smith',
  siteAddress: '12 Sample St, Parramatta, New South Wales, 2150',
  address: { line1: '12 Sample St', line2: '', suburb: 'Parramatta', state: 'NSW', postcode: '2150' },
  site: { nmi: null, retailer: null, phases: null },
  ...over,
});
const design = (over: Partial<PylonDesign> = {}): PylonDesign => ({ id: 'des_1', projectId: 'prj_1', title: null, dcOutputKw: 6.6, storageKwh: 13.5, totalCents: 1_850_000, currency: 'AUD', depositCents: 185_000, webProposalUrl: 'https://app.getpylon.com/p/abc', pdfProposalUrl: 'https://files.getpylon.com/p/abc.pdf', ...over });
const order = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const stored = (pylonEventId: string) => db.pylonEvent.findUniqueOrThrow({ where: { pylonEventId } });
const cancelOrderAsSam = (orderId: string) => cancelOrder(as(w.sam, w.clock), { orderId, note: 'Customer changed their mind', refundStatus: 'NOT_REQUIRED' });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  ctx = systemCtx(db, 'Pylon', w.clock.now);
  seq = 0;
});

describe('webhook signature', () => {
  const secret = 'whsec_test';
  const body = JSON.stringify({ data: { id: 'evt_1' } });
  const now = new Date('2026-11-10T00:00:00Z');

  it('accepts what Pylon signs and nothing else', () => {
    const headers = signPylonPayload(secret, body, now);
    const input = { secret, rawBody: body, timestamp: headers['Pylon-Webhook-Timestamp']!, signature: headers['Pylon-Webhook-Signature']!, now };
    expect(headers['Pylon-Webhook-Signature']).toMatch(/^hs256=[0-9a-f]{64}$/);
    expect(verifyPylonSignature(input)).toEqual({ ok: true });
    expect(verifyPylonSignature({ ...input, rawBody: body + ' ' })).toEqual({ ok: false, reason: 'signature mismatch' });
    expect(verifyPylonSignature({ ...input, secret: 'other' })).toEqual({ ok: false, reason: 'signature mismatch' });
    expect(verifyPylonSignature({ ...input, signature: input.signature.replace('hs256=', '') })).toEqual({ ok: false, reason: 'signature mismatch' });
    expect(verifyPylonSignature({ ...input, signature: null })).toEqual({ ok: false, reason: 'missing signature headers' });
    expect(verifyPylonSignature({ ...input, secret: '' })).toEqual({ ok: false, reason: 'no secret configured' });
    expect(verifyPylonSignature({ ...input, timestamp: 'yesterday' })).toEqual({ ok: false, reason: 'malformed timestamp' });
  });

  it('matches a signature computed independently with openssl', () => {
    // printf '1700000000.{}' | openssl dgst -sha256 -hmac 's3cret'
    const signature = 'hs256=97926816e98fbb41ccb1673225ff29a2f35369099990e1b1561651e7bd097ebf';
    expect(verifyPylonSignature({ secret: 's3cret', timestamp: '1700000000', signature, rawBody: '{}', now: new Date(1700000000_000) })).toEqual({ ok: true });
  });

  it('tolerates the whole retry schedule but not stale deliveries', () => {
    const headers = signPylonPayload(secret, body, now);
    const base = { secret, rawBody: body, timestamp: headers['Pylon-Webhook-Timestamp']!, signature: headers['Pylon-Webhook-Signature']! };
    expect(verifyPylonSignature({ ...base, now: new Date(now.getTime() + 31 * 3_600_000) }).ok).toBe(true);
    expect(verifyPylonSignature({ ...base, now: new Date(now.getTime() + 37 * 3_600_000) })).toEqual({ ok: false, reason: 'timestamp outside the accepted window' });
  });
});

describe('storing events', () => {
  it('stores each event once', async () => {
    const e = event('solar_projects.created', { project_reference_number: 'X' }, { solar_project: 'prj_1' });
    expect(await recordPylonEvent(db, e)).toMatchObject({ name: 'solar_projects.created', duplicate: false });
    expect(await recordPylonEvent(db, e)).toMatchObject({ duplicate: true });
    // The events list returns bare event objects.
    expect(await recordPylonEvent(db, e.data)).toMatchObject({ duplicate: true });
    expect(await db.pylonEvent.count()).toBe(1);
    await expect(recordPylonEvent(db, { data: { id: 'x' } })).rejects.toMatchObject({ code: 'validation' });
    await expect(recordPylonEvent(db, 'nope')).rejects.toMatchObject({ code: 'validation' });
  });
});

describe('processing events', () => {
  it('follows a web-proposal sale from design to deposit without anyone touching the CRM', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    pylon.designs.set('des_1', design());

    // ---- project created from the "Design in Pylon" link: linked by our order number
    await recordPylonEvent(db, event('solar_projects.created', { project_reference_number: orderNo, project_in_app_url: 'https://app.getpylon.com/projects/prj_1' }, { solar_project: 'prj_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toEqual({ processed: 1, ignored: 0, retrying: 0, failed: 0 });
    // A project in Pylon means that the design has started.
    expect(await order(orderId)).toMatchObject({ pylonProjectId: 'prj_1', pylonProjectUrl: 'https://app.getpylon.com/projects/prj_1', stage: 'DESIGN' });

    // ---- design created: a quote version appears, and nothing has gone to the customer yet
    await recordPylonEvent(db, event('solar_designs.created', { project_reference_number: orderNo }, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    let quotes = await db.quote.findMany({ where: { orderId } });
    expect(quotes).toHaveLength(1);
    expect(quotes[0]).toMatchObject({ version: 1, pylonDesignId: 'des_1', dcWatts: 6600, storageWh: 13500, totalCents: 1_850_000, depositCents: 185_000, webProposalUrl: 'https://app.getpylon.com/p/abc', sentAt: null });
    expect((await order(orderId)).stage).toBe('DESIGN');

    // ---- design updated before it is sent: same version, new figures
    pylon.designs.set('des_1', design({ totalCents: 1_790_000, depositCents: 179_000 }));
    await recordPylonEvent(db, event('solar_designs.updated', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    quotes = await db.quote.findMany({ where: { orderId } });
    expect(quotes).toHaveLength(1);
    expect(quotes[0]!.totalCents).toBe(1_790_000);

    // ---- the customer signs the web proposal
    const signedPdf = pdf('signed in pylon');
    pylon.files.set('https://files.getpylon.com/esign/1.pdf', signedPdf);
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, isAccepted: true, hasEsignature: true, esignaturePdfUrl: 'https://files.getpylon.com/esign/1.pdf', latestSignedDesignId: 'des_1' }));
    await recordPylonEvent(db, event('web_proposals.signed', { customer_name: 'Jane Smith', customer_email: 'jane@example.com' }, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    const o = await order(orderId);
    // A proposal the customer signed has been sent. The signed copy is filed; it is not a stage of its own.
    expect(o.stage).toBe('PROPOSAL_SENT');
    expect(o.signedAt!.toISOString()).toBe('2026-11-10T00:00:00.000Z'); // 03:15 UTC is 10 Nov in Sydney
    const contract = await db.contract.findFirstOrThrow({ where: { orderId }, include: { document: true } });
    expect(contract).toMatchObject({ source: 'PYLON', quoteId: quotes[0]!.id, voidedAt: null });
    expect(contract.document).toMatchObject({ mimeType: 'application/pdf', sizeBytes: signedPdf.length, source: 'PYLON' });
    const quote = await db.quote.findUniqueOrThrow({ where: { id: quotes[0]!.id } });
    expect(quote).toMatchObject({ isAccepted: true, sentVia: 'PYLON' });
    expect(await db.notification.count({ where: { userId: w.sam.id, type: 'pylon.signed' } })).toBe(1);

    // ---- the customer pays the deposit through the gateway
    await recordPylonEvent(db, event('gateway_payments.created', { purpose: 'deposit', amount: 179_000, currency: 'aud', receipt_url: 'https://pay.example/r/9' }, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect((await order(orderId)).stage).toBe('DEPOSIT_PAID');
    expect(await db.deposit.findFirstOrThrow({ where: { orderId } })).toMatchObject({ method: 'GATEWAY', amountCents: 179_000, currency: 'AUD', status: 'PENDING', receiptUrl: 'https://pay.example/r/9' });
    // The salesperson hears that the customer has paid. Finance hears when operations has confirmed the money.
    expect(await db.notification.count({ where: { userId: w.sam.id, type: 'deposit.gateway' } })).toBe(1);
    expect(await db.notification.count({ where: { userId: w.fin.id } })).toBe(0);

    // Everything Pylon did is in the timeline, attributed to Pylon.
    const actors = await db.activity.findMany({ where: { orderId, actorLabel: 'Pylon' }, select: { summary: true }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] });
    expect(actors.map((a) => a.summary)).toEqual(
      expect.arrayContaining(['Quote v1: 6.6 kW, 13.5 kWh battery, $18,500.00 received from Pylon', 'Signed contract archived (signed 10 Nov 2026, quote v1)', 'Deposit of $1,790.00 paid through the Pylon payment gateway']),
    );
    // A redelivery of any of it changes nothing.
    const before = { contracts: await db.contract.count(), deposits: await db.deposit.count(), quotes: await db.quote.count() };
    await db.pylonEvent.updateMany({ data: { status: 'PENDING', nextAttemptAt: w.clock.current } });
    await processPylonEvents(ctx, pylon);
    expect({ contracts: await db.contract.count(), deposits: await db.deposit.count(), quotes: await db.quote.count() }).toEqual(before);
  });

  it('keeps the version the customer saw when the design changes afterwards', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo }));
    pylon.designs.set('des_1', design());
    await recordPylonEvent(db, event('solar_designs.created', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    const v1 = await db.quote.findFirstOrThrow({ where: { orderId } });
    const { markQuoteSent } = await import('@bluven/core');
    await markQuoteSent(as(w.sam, w.clock), { quoteId: v1.id });

    w.clock.advanceMinutes(5);
    pylon.designs.set('des_1', design({ totalCents: 1_700_000 }));
    await recordPylonEvent(db, event('solar_designs.updated', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    const versions = await db.quote.findMany({ where: { orderId }, orderBy: { version: 'asc' } });
    expect(versions.map((q) => [q.version, q.totalCents, !!q.sentAt])).toEqual([[1, 1_850_000, true], [2, 1_700_000, false]]);
    // What the customer has is no longer the latest: the order is back at the design until the new version has gone out.
    expect((await order(orderId)).stage).toBe('DESIGN');
    await markQuoteSent(as(w.sam, w.clock), { quoteId: versions[1]!.id });
    expect((await order(orderId)).stage).toBe('PROPOSAL_SENT');
  });

  it('keeps the contract sales archived, and asks when the customer then signs another version in Pylon', async () => {
    const { orderId, quoteId } = await orderAt(w, 'QUOTED');
    await archiveContract(as(w.sam, w.clock), { orderId, quoteId: quoteId!, signedOn: parseDateOnly('2026-11-09'), files: [await staged(pdf('emailed back'), 'signed.pdf')] });
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo, isAccepted: true, esignaturePdfUrl: 'https://files.getpylon.com/esign/2.pdf' }));
    pylon.designs.set('des_1', design());
    pylon.files.set('https://files.getpylon.com/esign/2.pdf', pdf('pylon copy'));
    const e = event('web_proposals.signed', {}, { solar_project: 'prj_1', solar_design: 'des_1' });
    await recordPylonEvent(db, e, w.clock.current);
    await processPylonEvents(ctx, pylon);

    // The contract on file is untouched…
    expect(await db.contract.count({ where: { orderId } })).toBe(1);
    expect(await db.contract.findFirstOrThrow({ where: { orderId } })).toMatchObject({ source: 'UPLOAD', quoteId });
    // …the copy signed in Pylon is kept (its link dies within the hour), and sales is asked which one applies.
    expect(await db.document.findFirstOrThrow({ where: { orderId, type: { key: 'other' } } })).toMatchObject({ source: 'PYLON', note: expect.stringContaining('another version') });
    expect(await db.task.findFirstOrThrow({ where: { orderId, kind: 'PYLON_RESIGNED' } })).toMatchObject({ assigneeId: w.sam.id, status: 'OPEN' });
    expect(await db.notification.count({ where: { userId: w.sam.id, type: 'pylon.signed_other_version' } })).toBe(1);
    expect((await stored(e.data.id)).resultNote).toContain('different version');
  });

  it('does nothing when the customer signs in Pylon the very version already under contract', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo, isAccepted: true, esignaturePdfUrl: 'https://files.getpylon.com/esign/3.pdf' }));
    pylon.designs.set('des_1', design());
    pylon.files.set('https://files.getpylon.com/esign/3.pdf', pdf('signed once'));
    const sign = () => recordPylonEvent(db, event('web_proposals.signed', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await sign();
    await processPylonEvents(ctx, pylon);
    expect((await order(orderId)).stage).toBe('PROPOSAL_SENT');
    expect(await db.contract.count({ where: { orderId } })).toBe(1);
    // Pylon reports the signature a second time (a second signer, a re-send).
    await sign();
    await processPylonEvents(ctx, pylon);
    expect(await db.contract.count({ where: { orderId } })).toBe(1);
    expect(await db.task.count({ where: { orderId, kind: { in: ['PYLON_RESIGNED', 'PYLON_ACCEPTED'] } } })).toBe(0);
    expect(await db.document.count({ where: { orderId, type: { key: 'other' } } })).toBe(0);
  });

  it('marks the version as the accepted one when Pylon has no signed PDF to file', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo, isAccepted: true }));
    pylon.designs.set('des_1', design());
    await recordPylonEvent(db, event('web_proposals.signed', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect((await order(orderId)).stage).toBe('PROPOSAL_SENT'); // seen by the customer
    // No signed copy is needed for the order to move on, so there is nothing to chase: the salesperson is told, and the version is marked.
    expect(await db.contract.count({ where: { orderId } })).toBe(0);
    expect(await db.quote.findFirstOrThrow({ where: { orderId } })).toMatchObject({ isAccepted: true, sentVia: 'PYLON' });
    expect(await db.task.count({ where: { orderId, kind: 'PYLON_ACCEPTED' } })).toBe(0);
    expect(await db.notification.findFirstOrThrow({ where: { userId: w.sam.id, type: 'pylon.accepted' } })).toMatchObject({ body: expect.stringContaining('Record the deposit') });
  });

  it('leaves the order where it is when the customer signs a version the CRM had not seen', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const steps = () => db.activity.count({ where: { orderId, type: 'STAGE_CHANGE' } });
    const before = await steps();
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo, isAccepted: true }));
    pylon.designs.set('des_1', design());
    w.clock.advanceMinutes(30);
    await recordPylonEvent(db, event('web_proposals.signed', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect(await db.quote.findFirstOrThrow({ where: { orderId }, orderBy: { version: 'desc' } })).toMatchObject({ version: 2, isAccepted: true, sentVia: 'PYLON' });
    // A proposal was with the customer before and still is: the timeline shows no way back to the design.
    expect((await order(orderId)).stage).toBe('PROPOSAL_SENT');
    expect(await steps()).toBe(before);
  });

  it('records a gateway payment that arrives before the signature', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    await recordPylonEvent(db, event('gateway_payments.created', { purpose: 'deposit', amount: 90_000, currency: 'aud' }, { solar_project: 'prj_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect((await order(orderId)).stage).toBe('DEPOSIT_PAID');
    expect(await db.deposit.count({ where: { orderId, status: 'PENDING' } })).toBe(1);
    expect((await order(orderId)).pylonProjectId).toBe('prj_1'); // linked by asking Pylon for the reference
  });

  it('ignores Pylon projects that do not belong to a CRM order', async () => {
    const pylon = new FakePylon();
    pylon.projects.set('prj_9', project({ id: 'prj_9', referenceNumber: 'something-else' }));
    const a = event('solar_projects.created', { project_reference_number: 'PYL-0003' }, { solar_project: 'prj_9' });
    const b = event('solar_designs.created', {}, { solar_project: 'prj_9', solar_design: 'des_9' });
    const c = event('opportunities.created', {});
    for (const e of [a, b, c]) await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toEqual({ processed: 0, ignored: 3, retrying: 0, failed: 0 });
    expect((await stored(a.data.id)).resultNote).toBe('No CRM order has the number “PYL-0003”.');
    expect((await stored(c.data.id)).resultNote).toBe('This kind of event needs no action in the CRM.');
    expect(await db.quote.count()).toBe(0);
  });

  it('leaves orders that are closed or with operations untouched', async () => {
    const { orderId } = await orderAt(w, 'READY');
    await pushOrder(as(w.sam, w.clock), { orderId });
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo }));
    pylon.designs.set('des_1', design({ totalCents: 5 }));
    const e = event('solar_designs.updated', {}, { solar_project: 'prj_1', solar_design: 'des_1' });
    await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ ignored: 1 });
    expect((await stored(e.data.id)).resultNote).toContain('not open for changes');
    expect(await db.quote.count({ where: { orderId } })).toBe(1);
  });

  it('retries with a growing delay while Pylon is unreachable, then gives up', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo }));
    pylon.designs.set('des_1', design());
    const e = event('solar_designs.created', { project_reference_number: (await order(orderId)).orderNo }, { solar_project: 'prj_1', solar_design: 'des_1' });
    await recordPylonEvent(db, e, w.clock.current);

    pylon.down = true;
    expect(await processPylonEvents(ctx, pylon)).toEqual({ processed: 0, ignored: 0, retrying: 1, failed: 0 });
    let row = await stored(e.data.id);
    expect(row).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'Pylon answered 503 for /v1' });
    expect(row.nextAttemptAt.getTime() - w.clock.current.getTime()).toBe(60_000);
    // Not due yet.
    expect(await processPylonEvents(ctx, pylon)).toEqual({ processed: 0, ignored: 0, retrying: 0, failed: 0 });

    // Pylon comes back.
    w.clock.advanceMinutes(2);
    pylon.down = false;
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect(await stored(e.data.id)).toMatchObject({ status: 'PROCESSED', attempts: 2, lastError: null, orderId });

    // An event that never succeeds is marked failed after six attempts.
    const f = event('solar_designs.updated', { project_reference_number: (await order(orderId)).orderNo }, { solar_project: 'prj_1', solar_design: 'des_1' });
    await recordPylonEvent(db, f, w.clock.current);
    pylon.down = true;
    for (let i = 0; i < 6; i++) {
      await processPylonEvents(ctx, pylon);
      w.clock.advanceDays(1);
    }
    row = await stored(f.data.id);
    expect(row).toMatchObject({ status: 'FAILED', attempts: 6 });

    // An admin can queue it again once the cause is fixed.
    const admin = { id: w.manager.id, name: 'Ada', email: 'ada@bluven.test', roles: ['ADMIN' as const] };
    await expect(retryPylonEvent(as(w.sam), row.id)).rejects.toMatchObject({ code: 'validation' });
    await retryPylonEvent(as(admin, w.clock), row.id);
    pylon.down = false;
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
  });

  it('waits for the API token instead of failing', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const e = event('solar_designs.created', { project_reference_number: (await order(orderId)).orderNo }, { solar_project: 'prj_1', solar_design: 'des_1' });
    await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, null)).toMatchObject({ retrying: 1 });
    expect((await stored(e.data.id)).lastError).toBe('The Pylon API token is not configured.');
  });

  it('nudges sales once to record the deposit when a project is marked as sold in Pylon', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, isAccepted: true, manuallySold: true }));
    for (let i = 0; i < 2; i++) await recordPylonEvent(db, event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    const nudge = await db.task.findMany({ where: { orderId, kind: 'PYLON_ACCEPTED' } });
    expect(nudge).toEqual([expect.objectContaining({ assigneeId: w.sam.id, status: 'OPEN', title: expect.stringContaining('record the deposit') })]);
    expect(await db.notification.count({ where: { userId: w.sam.id, type: 'pylon.accepted' } })).toBe(1);
    // Recording the deposit is what it asked for.
    await submitDeposit(as(w.sam, w.clock), { orderId, amountCents: 90_000, method: 'BANK_TRANSFER', files: [await staged(pdf('proof of the deposit'), 'transfer.pdf')] });
    expect((await db.task.findUniqueOrThrow({ where: { id: nudge[0]!.id } })).status).toBe('DONE');
    // And with a deposit on record there is nothing to nudge about.
    const paid = await orderAt(w, 'DEPOSIT_PAID', { phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd' });
    const paidNo = (await order(paid.orderId)).orderNo;
    pylon.projects.set('prj_2', project({ id: 'prj_2', referenceNumber: paidNo, isAccepted: true, manuallySold: true }));
    await recordPylonEvent(db, event('solar_projects.updated', { project_reference_number: paidNo }, { solar_project: 'prj_2' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect(await db.task.count({ where: { orderId: paid.orderId, kind: 'PYLON_ACCEPTED' } })).toBe(0);
  });
});

describe('events that cannot be applied', () => {
  it('puts a signature for a lost order on the timeline and tells sales and the managers', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const reason = await db.lostReason.findFirstOrThrow({ where: { key: 'price' } });
    await markLost(as(w.sam, w.clock), { orderId, reasonId: reason.id });
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo, isAccepted: true, esignaturePdfUrl: 'https://files.getpylon.com/esign/9.pdf' }));
    pylon.designs.set('des_1', design());
    pylon.files.set('https://files.getpylon.com/esign/9.pdf', pdf('late signature'));
    const e = event('web_proposals.signed', {}, { solar_project: 'prj_1', solar_design: 'des_1' });
    await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ ignored: 1, failed: 0 });

    expect(await order(orderId)).toMatchObject({ sideState: 'LOST', stage: 'PROPOSAL_SENT' });
    expect(await db.contract.count({ where: { orderId } })).toBe(0);
    expect(await db.activity.count({ where: { orderId, summary: { contains: 'signed the proposal in Pylon' } } })).toBe(1);
    const told = await db.notification.findMany({ where: { type: 'pylon.signed_not_applied' } });
    expect(told.map((n) => n.userId).sort()).toEqual([w.sam.id, w.manager.id].sort());
    expect(told[0]!.title).toContain('marked as lost');
    expect((await stored(e.data.id)).resultNote).toContain('not applied');
  });

  it('never loses sight of money that arrives for a closed order', async () => {
    const { orderId } = await orderAt(w, 'DEPOSIT_PAID');
    await cancelOrderAsSam(orderId);
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo }));
    const e = event('gateway_payments.created', { purpose: 'deposit', amount: 185_000, currency: 'AUD' }, { solar_project: 'prj_1' });
    await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ ignored: 1 });

    expect(await db.deposit.count({ where: { orderId, method: 'GATEWAY' } })).toBe(0);
    expect(await db.activity.count({ where: { orderId, type: 'DEPOSIT', summary: { contains: '$1,850.00' } } })).toBe(1);
    const told = await db.notification.findMany({ where: { type: 'pylon.payment_not_applied' } });
    expect(told.map((n) => n.userId).sort()).toEqual([w.sam.id, w.manager.id, w.fin.id].sort());
  });

  it('notes a payment that is not a deposit without creating one', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo }));
    const e = event('gateway_payments.created', { purpose: 'balance', amount: 1_665_000, currency: 'AUD' }, { solar_project: 'prj_1' });
    await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect(await db.deposit.count({ where: { orderId } })).toBe(0);
    expect(await db.activity.count({ where: { orderId, summary: 'Pylon gateway payment of $16,650.00 (balance) received' } })).toBe(1);
    // The timeline is read by chance: finance and the salesperson are told. Operations has no part in an order that is with sales.
    const told = await db.notification.findMany({ where: { type: 'payment.gateway' } });
    expect(told.map((n) => [n.userId, n.href]).sort()).toEqual([[w.fin.id, '/finance'], [w.sam.id, `/orders/${orderId}`]].sort());
    expect(told[0]).toMatchObject({ title: 'NSW-0001: a payment of $16,650.00 arrived through Pylon', body: 'It is not marked as a deposit, so nothing was changed by it. Check what it is for.' });
  });

  it('tells whoever sees the account when the balance of an installed job is paid through Pylon', async () => {
    const { orderId, depositId } = await orderAt(w, 'INSTALLED');
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo }));
    await db.notification.deleteMany();
    // Pylon calls it a deposit, as it knows of no other kind. The order has one: nothing is changed, and nobody would know.
    await recordPylonEvent(db, event('gateway_payments.created', { purpose: 'deposit', amount: 810_000, currency: 'AUD' }, { solar_project: 'prj_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect(await db.deposit.count({ where: { orderId } })).toBe(1);
    expect((await order(orderId)).stage).toBe('INSTALLED');
    const told = await db.notification.findMany({ where: { type: 'payment.gateway' } });
    // Each once, where they confirm a final payment or read of it.
    expect(told.map((n) => [n.userId, n.href]).sort()).toEqual([[w.fin.id, `/finance?tab=final#${orderId}`], [w.ops.id, `/ops/orders/${orderId}`], [w.sam.id, `/orders/${orderId}`]].sort());
    expect(told[0]).toMatchObject({ title: 'NSW-0001: a payment of $8,100.00 arrived through Pylon', body: 'The job waits for its balance. If this is it, confirm the final payment.' });

    // Before the job is done it is a second payment beside the deposit: finance lands on the deposit there is.
    const other = await orderAt(w, 'ACCEPTED', { externalId: 'second', phone: '0400 555 666', email: 'second@example.com', address: '2 Other Rd', firstName: 'Bo', lastName: 'Lee' });
    pylon.projects.set('prj_2', project({ id: 'prj_2', referenceNumber: (await order(other.orderId)).orderNo, customerName: 'Bo Lee' }));
    await db.notification.deleteMany();
    await recordPylonEvent(db, event('gateway_payments.created', { purpose: 'deposit', amount: 50_000, currency: 'AUD' }, { solar_project: 'prj_2' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    const again = await db.notification.findMany({ where: { type: 'payment.gateway' } });
    expect(again.map((n) => [n.userId, n.href]).sort()).toEqual([[w.fin.id, `/finance/deposits/${other.depositId}`], [w.ops.id, `/ops/orders/${other.orderId}`], [w.sam.id, `/orders/${other.orderId}`]].sort());
    expect(again[0]!.body).toBe('The order has a deposit on record already, so nothing was changed by it. Check what it is for.');
    expect(depositId).toBeTruthy();
  });

  it('tells the administrators when an event is given up on', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const admin = await makeUser(['ADMIN'], 'Ada Admin');
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: (await order(orderId)).orderNo }));
    // The design the event points at does not exist in Pylon: a 404 is not worth retrying.
    const e = event('solar_designs.created', {}, { solar_project: 'prj_1', solar_design: 'des_missing' });
    await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ failed: 1 });
    const alert = await db.notification.findFirstOrThrow({ where: { type: 'pylon.event_failed' } });
    expect(alert).toMatchObject({ userId: admin.id, href: '/settings/pylon' });
    expect(alert.title).toContain('solar_designs.created');
  });
});

describe('which project belongs to which order', () => {
  it('does not hand an order to a second Pylon project that turns up with its number', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    pylon.projects.set('prj_2', project({ id: 'prj_2', referenceNumber: orderNo }));
    pylon.designs.set('des_1', design());
    pylon.designs.set('des_2', design({ id: 'des_2', projectId: 'prj_2', totalCents: 1 }));

    await recordPylonEvent(db, event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect((await order(orderId)).pylonProjectId).toBe('prj_1');
    // The link shows on the timeline, so the salesperson notices a project they did not start.
    expect(await db.activity.count({ where: { orderId, summary: 'Linked to a project in Pylon' } })).toBe(1);

    // Somebody opens Pylon with this order's number on another project and designs, pays and signs there.
    const foreign = [
      event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_2' }),
      event('solar_designs.created', { project_reference_number: orderNo.toLowerCase() }, { solar_project: 'prj_2', solar_design: 'des_2' }),
      event('gateway_payments.created', { purpose: 'deposit', amount: 5_000 }, { solar_project: 'prj_2' }),
    ];
    for (const e of foreign) await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toEqual({ processed: 0, ignored: 3, retrying: 0, failed: 0 });
    expect(await order(orderId)).toMatchObject({ pylonProjectId: 'prj_1', stage: 'DESIGN' });
    expect(await db.quote.count({ where: { orderId } })).toBe(0);
    expect(await db.deposit.count({ where: { orderId } })).toBe(0);
    expect((await stored(foreign[0]!.data.id)).resultNote).toContain('linked to project prj_1');
    // The managers hear about it once, not once per event.
    expect((await db.notification.findMany({ where: { type: 'pylon.conflict' } })).map((n) => n.userId)).toEqual([w.manager.id]);

    // The project it is linked to keeps working.
    await recordPylonEvent(db, event('solar_designs.created', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect((await db.quote.findFirstOrThrow({ where: { orderId } })).totalCents).toBe(1_850_000);
  });

  it('leaves a project alone that has the number but is for somebody else, and tells the managers once', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    // The company numbered its projects in Pylon the same way before the CRM did.
    const elsewhere = { customerName: 'Rita Older', customerPhone: '0400 900 900', customerEmail: 'rita@example.com', siteAddress: '8 Early Rd, Penrith, New South Wales, 2750', address: { line1: '8 Early Rd', line2: '', suburb: 'Penrith', state: 'NSW', postcode: '2750' } };
    pylon.projects.set('prj_9', project({ id: 'prj_9', referenceNumber: orderNo, ...elsewhere }));
    pylon.designs.set('des_9', design({ id: 'des_9', projectId: 'prj_9' }));
    const foreign = [
      event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_9' }),
      event('solar_designs.created', { project_reference_number: orderNo }, { solar_project: 'prj_9', solar_design: 'des_9' }),
      event('gateway_payments.created', { purpose: 'deposit', amount: 500_000, project_reference_number: orderNo }, { solar_project: 'prj_9' }),
    ];
    for (const e of foreign) await recordPylonEvent(db, e, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toEqual({ processed: 0, ignored: 3, retrying: 0, failed: 0 });
    expect(await order(orderId)).toMatchObject({ pylonProjectId: null, stage: 'FOLLOW_UP' });
    expect([await db.quote.count({ where: { orderId } }), await db.deposit.count({ where: { orderId } })]).toEqual([0, 0]);
    expect(await stored(foreign[0]!.data.id)).toMatchObject({ orderId: null, resultNote: `Pylon project prj_9 has the reference ${orderNo}, but it is for somebody else than the order. Its events are not applied.` });
    expect((await db.notification.findMany({ where: { type: 'pylon.conflict' } })).map((n) => [n.userId, n.title, n.body])).toEqual([
      [w.manager.id, `${orderNo}: a Pylon project with this number is for somebody else`, "The project in Pylon is for Rita Older, so it was not linked to the order. If it is the order's all the same, link it on the order by hand."],
    ]);

    // The order's own project finds it as before, and after that nobody hears of the other one again.
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    await recordPylonEvent(db, event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect((await order(orderId)).pylonProjectId).toBe('prj_1');
    pylon.projects.set('prj_8', project({ id: 'prj_8', referenceNumber: orderNo, ...elsewhere }));
    await recordPylonEvent(db, event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_8' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ ignored: 1 });
    expect(await db.notification.count({ where: { type: 'pylon.conflict' } })).toBe(1);
  });

  it('links a project of another name by hand, and follows it from then on', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    // Jane's partner asked for the design, for the house next door by mistake.
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, customerName: 'Peter Parsons', address: { line1: '14 Sample St', line2: '', suburb: 'Parramatta', state: 'NSW', postcode: '2150' } }));
    pylon.designs.set('des_1', design());
    await recordPylonEvent(db, event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ ignored: 1 });
    await linkPylonProject(as(w.sam, w.clock), pylon, { orderId, ref: 'prj_1' });
    await recordPylonEvent(db, event('solar_designs.created', { project_reference_number: orderNo }, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    // What had been set aside before is applied as well.
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 2, ignored: 0 });
    expect(await db.quote.count({ where: { orderId } })).toBe(1);
  });

  it('finds the order by a number it had before, however it is typed', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    await setOrderNo(as(w.fin, w.clock), { orderId, orderNo: 'NSW-0043' });
    for (const [i, reference] of [orderNo, 'nsw 43'].entries()) {
      const id = `prj_${i + 1}`;
      const pylon = new FakePylon();
      pylon.projects.set(id, project({ id, referenceNumber: reference }));
      await recordPylonEvent(db, event('solar_projects.created', { project_reference_number: reference }, { solar_project: id }), w.clock.current);
      expect([reference, await processPylonEvents(ctx, pylon)]).toEqual([reference, expect.objectContaining({ processed: 1 })]);
      expect((await order(orderId)).pylonProjectId).toBe(id);
      await unlinkPylonProject(as(w.manager, w.clock), { orderId });
    }
  });

  it('tells whose project it is by the name, the telephone number, the e-mail address or the address', () => {
    const jane = {
      customer: { firstName: 'Jane', lastName: 'Smith', phones: [{ normalized: '+61412345678' }], emails: [{ email: 'jane@example.com' }] },
      property: { addressLine1: '12 Sample St', suburb: 'Parramatta', state: 'NSW', postcode: '2150' },
    };
    const nothing = { customerName: null, customerPhone: null, customerEmail: null, address: null };
    const other = { customerName: 'Rita Older', customerPhone: '0400 900 900', customerEmail: 'rita@example.com', address: { line1: '8 Early Rd', line2: '', suburb: 'Penrith', state: 'NSW', postcode: '2750' } };
    const whose = (over: Partial<PylonProject>) => customerOfProject(jane, { ...other, ...over });
    expect(whose({})).toBe('OTHER');
    // One that agrees is enough.
    for (const over of [{ customerName: 'SMITH, Jane' }, { customerName: 'Mr John & Mrs Jane Smith' }, { customerPhone: '+61 412 345 678' }, { customerEmail: 'Jane@Example.com' }, { address: { line1: '12 Sample Street', line2: '', suburb: 'PARRAMATTA', state: 'NSW', postcode: '2150' } }]) expect([over, whose(over)]).toEqual([over, 'SAME']);
    // The same surname alone is not the same customer.
    expect(whose({ customerName: 'Rita Smith' })).toBe('OTHER');
    expect(customerOfProject(jane, nothing)).toBe('UNKNOWN');
    expect(customerOfProject(jane, { ...nothing, customerName: 'Rita Older' })).toBe('OTHER');
    expect(customerOfProject({ customer: { firstName: '', lastName: '', phones: [], emails: [] }, property: { addressLine1: '', suburb: '', state: '', postcode: '' } }, other)).toBe('UNKNOWN');
  });

  it('lets a new project take over when the old one is gone from Pylon, or when a manager unlinks it', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    await recordPylonEvent(db, event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);

    // Deleted in Pylon and made again.
    pylon.projects.delete('prj_1');
    pylon.projects.set('prj_2', project({ id: 'prj_2', referenceNumber: orderNo }));
    await recordPylonEvent(db, event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_2' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect((await order(orderId)).pylonProjectId).toBe('prj_2');
    expect(await db.notification.count({ where: { type: 'pylon.conflict' } })).toBe(0);

    // Replaced while the old one still exists: a manager decides.
    pylon.projects.set('prj_3', project({ id: 'prj_3', referenceNumber: orderNo }));
    const claim = event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_3' });
    await recordPylonEvent(db, claim, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ ignored: 1 });
    await expect(unlinkPylonProject(as(w.sam, w.clock), { orderId })).rejects.toMatchObject({ code: 'forbidden' });
    await unlinkPylonProject(as(w.manager, w.clock), { orderId });
    expect((await order(orderId)).pylonProjectId).toBeNull();
    await retryPylonEvent(as(await makeUser(['ADMIN']), w.clock), (await stored(claim.data.id)).id);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect((await order(orderId)).pylonProjectId).toBe('prj_3');
  });

  it('catches up on events that arrived before the project could be matched to an order', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    // The reference was mistyped in Pylon at first.
    pylon.projects.set('prj_1', project({ referenceNumber: 'NSW-TYPO' }));
    pylon.designs.set('des_1', design());
    const early = event('solar_designs.created', {}, { solar_project: 'prj_1', solar_design: 'des_1' });
    await recordPylonEvent(db, early, w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ ignored: 1 });
    expect(await db.quote.count({ where: { orderId } })).toBe(0);

    // Corrected in Pylon: the project links, and the design that came earlier is applied after all.
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    await recordPylonEvent(db, event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect(await db.quote.count({ where: { orderId } })).toBe(1);
    expect((await stored(early.data.id)).status).toBe('PROCESSED');
  });

  it('does not nudge sales about a project accepted by web signature', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    // Accepted, but by e-signature: the signed proposal arrives as its own event with the PDF.
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, isAccepted: true, manuallySold: false, hasEsignature: true }));
    await recordPylonEvent(db, event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect(await db.task.count({ where: { orderId, kind: 'PYLON_ACCEPTED' } })).toBe(0);
  });
});

describe('reading a whole project', () => {
  it('brings in every design made before the project could be matched, and the site details Pylon knows', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    // Two options were designed long ago, before anyone typed the CRM order number into Pylon.
    pylon.designs.set('des_a', design({ id: 'des_a', title: 'Option A', totalCents: 900_000, storageKwh: null }));
    pylon.designs.set('des_b', design({ id: 'des_b', title: 'Option B with battery' }));
    pylon.designs.set('des_empty', design({ id: 'des_empty', totalCents: null, dcOutputKw: null, storageKwh: null }));
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, designIds: ['des_a', 'des_b', 'des_empty', 'des_gone'], site: { nmi: '4103 1234 567', retailer: 'AGL', phases: 'three' } }));

    await recordPylonEvent(db, event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });

    const quotes = await db.quote.findMany({ where: { orderId }, orderBy: { version: 'asc' } });
    expect(quotes.map((q) => [q.pylonDesignId, q.title, q.totalCents])).toEqual([
      ['des_a', '6.6 kW solar · Option A', 900_000],
      ['des_b', '6.6 kW solar with 13.5 kWh battery · Option B with battery', 1_850_000],
    ]);
    const o = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { property: true } });
    expect(o.pylonSyncedAt).not.toBeNull();
    expect(o.property).toMatchObject({ nmi: '41031234567', retailer: 'AGL', phase: 'Three phase' });
    expect(await db.auditLog.count({ where: { orderId, action: 'property.update', summary: { contains: 'filled in from Pylon' } } })).toBe(1);

    // Reading again changes nothing, and what a person has entered is never overwritten.
    await db.property.update({ where: { id: o.propertyId }, data: { retailer: 'Origin' } });
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, designIds: ['des_a', 'des_b'], site: { nmi: '99999999999', retailer: 'Red Energy', phases: 'one' } }));
    expect(await syncPylonProject(ctx, pylon, orderId)).toEqual({ designs: 2, quotesChanged: 0, signature: null, filled: [] });
    expect(await db.quote.count({ where: { orderId } })).toBe(2);
    expect((await db.property.findUniqueOrThrow({ where: { id: o.propertyId } })).retailer).toBe('Origin');
  });

  it('keeps the address of the site to be confirmed, and fills in what Pylon knows of the house', async () => {
    const { orderId } = await orderAt(w, 'OPENED', { address: '', suburb: '', propertyType: '' });
    const pylon = new FakePylon();
    const site = { nmi: null, retailer: 'AGL', phases: 'two' as const, roofType: 'Flat concrete', storeys: 'Double', commercial: true };
    pylon.projects.set('prj_1', project({ site }));
    await linkPylonProject(as(w.sam, w.clock), pylon, { orderId, ref: 'prj_1' });
    const read = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { property: true } });
    expect(read.siteAddress).toEqual({ line1: '12 Sample St', line2: '', suburb: 'Parramatta', state: 'NSW', postcode: '2150' });
    // The address is not written on the property: a person looks at it first. The rest is, and says where it is from.
    expect(read.property).toMatchObject({ addressLine1: '', retailer: 'AGL', phase: 'Two phase', roofType: 'Flat concrete', storeys: 'Double', propertyType: 'Commercial' });
    expect(Object.values(readFieldSources(read.property.fieldSources)).map((s) => s.source)).toEqual(['pylon', 'pylon', 'pylon', 'pylon', 'pylon']);
    // A project without an address was looked at all the same.
    pylon.projects.set('prj_1', project({ address: null, siteAddress: null, site }));
    await refreshFromPylon(as(w.sam, w.clock), pylon, { orderId });
    expect((await order(orderId)).siteAddress).toEqual({});
    // With another project, or none, what the old one said is forgotten.
    await unlinkPylonProject(as(w.manager, w.clock), { orderId });
    expect((await order(orderId)).siteAddress).toBeNull();
  });

  it('reads the projects that were linked before the CRM took the address and the equipment from them, a few at a time', async () => {
    const pylon = new FakePylon();
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const { orderId } = await orderAt(w, 'OPENED', { externalId: `old-${i}`, email: `old${i}@example.com`, phone: `0411 222 ${300 + i}`, address: `${i} Old Rd` });
      pylon.projects.set(`prj_${i}`, project({ id: `prj_${i}`, designIds: [`des_${i}`] }));
      pylon.designs.set(`des_${i}`, design({ id: `des_${i}`, projectId: `prj_${i}` }));
      await db.order.update({ where: { id: orderId }, data: { pylonProjectId: `prj_${i}`, pylonSyncedAt: w.clock.now(), updatedAt: new Date(w.clock.now().getTime() + i * 1000) } });
      ids.push(orderId);
    }
    // A closed one is left alone.
    const reason = await db.lostReason.findFirstOrThrow({ where: { key: 'invalid_contact' } });
    await markLost(as(w.sam, w.clock), { orderId: ids[0]!, reasonId: reason.id, note: '' });
    const waiting = () => db.order.count({ where: { siteAddress: { equals: Prisma.DbNull } } });
    pylon.down = true;
    expect(await readUnreadProjects(ctx, pylon)).toEqual({ read: 0 });
    expect(await waiting()).toBe(5);
    pylon.down = false;
    // One of them is gone from Pylon: it is not asked for again.
    pylon.projects.delete('prj_5');
    expect(await readUnreadProjects(ctx, pylon)).toEqual({ read: 2 });
    expect(await readUnreadProjects(ctx, pylon)).toEqual({ read: 1 });
    expect(await readUnreadProjects(ctx, pylon)).toEqual({ read: 0 });
    expect(await waiting()).toBe(1);
    expect(await db.quote.count()).toBe(3);
  });

  it('tries the full read again when Pylon could not be reached the first time', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.designs.set('des_a', design({ id: 'des_a' }));
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, designIds: ['des_a'] }));
    const e = event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_1' });
    await recordPylonEvent(db, e, w.clock.current);
    pylon.down = true;
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ retrying: 1 });
    // Whose project it is cannot be asked, so nothing is linked yet.
    expect(await order(orderId)).toMatchObject({ pylonProjectId: null, pylonSyncedAt: null });
    pylon.down = false;
    w.clock.advanceMinutes(2);
    const readDesign = pylon.getSolarDesign.bind(pylon);
    pylon.getSolarDesign = async () => {
      throw new PylonApiError('Pylon answered 503 for /v1', 503, true);
    };
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ retrying: 1 });
    // The link is known, the read is still owed.
    expect(await order(orderId)).toMatchObject({ pylonProjectId: 'prj_1', pylonSyncedAt: null });
    pylon.getSolarDesign = readDesign;
    w.clock.advanceMinutes(10);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect(await db.quote.count({ where: { orderId } })).toBe(1);
    expect((await order(orderId)).pylonSyncedAt).not.toBeNull();
  });

  it('archives a signature it finds on the project when the "signed" event never came', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    const url = 'https://app.getpylon.com/files/signed.pdf';
    pylon.files.set(url, pdf('signed proposal'));
    pylon.designs.set('des_1', design());
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo, designIds: ['des_1'], isAccepted: true, manuallySold: true, hasEsignature: true, esignaturePdfUrl: url, latestSignedDesignId: 'des_1', primaryDesignId: 'des_1' }));

    await recordPylonEvent(db, event('solar_projects.updated', { project_reference_number: orderNo }, { solar_project: 'prj_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect((await order(orderId)).stage).toBe('PROPOSAL_SENT');
    const contract = await db.contract.findFirstOrThrow({ where: { orderId, voidedAt: null } });
    expect(contract.source).toBe('PYLON');
    // Signed on the web, so there is nothing to nag sales about.
    expect(await db.task.count({ where: { orderId, kind: 'PYLON_ACCEPTED' } })).toBe(0);

    // The real event arriving afterwards, or another read, does not archive it twice.
    await recordPylonEvent(db, event('web_proposals.signed', {}, { solar_project: 'prj_1', solar_design: 'des_1' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    await syncPylonProject(ctx, pylon, orderId);
    expect(await db.contract.count({ where: { orderId } })).toBe(1);
    expect(await db.document.count({ where: { orderId, type: { key: 'signed_contract' } } })).toBe(1);
  });

  it('does not ask Pylon about projects whose events already say they carry no reference', async () => {
    const pylon = new FakePylon();
    pylon.projects.set('prj_9', project({ id: 'prj_9' }));
    // What a busy account sends all day: designs of projects that have nothing to do with the CRM.
    for (let i = 0; i < 5; i++) await recordPylonEvent(db, event('solar_designs.updated', { project_reference_number: '' }, { solar_project: 'prj_9', solar_design: 'des_9' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toEqual({ processed: 0, ignored: 5, retrying: 0, failed: 0 });
    expect(pylon.calls).toEqual([]);
    // An event that does not say (a signature) still has to ask.
    await recordPylonEvent(db, event('web_proposals.signed', {}, { solar_project: 'prj_9' }), w.clock.current);
    await processPylonEvents(ctx, pylon);
    expect(pylon.calls).toEqual(['project:prj_9']);
  });
});

describe('linking an existing Pylon project by hand', () => {
  const link = 'https://app.getpylon.com/library/prj_1/view/des_1';

  it('shows which project it is, then links it and reads it in full', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const pylon = new FakePylon();
    pylon.designs.set('des_1', design({ title: 'Option A' }));
    pylon.projects.set('prj_1', project({ designIds: ['des_1'], site: { nmi: '41031234567', retailer: null, phases: 'one' } }));
    const sam = as(w.sam, w.clock);

    expect(await previewPylonProject(sam, pylon, { orderId, ref: link })).toEqual({
      projectId: 'prj_1',
      url: 'https://app.getpylon.com/library/prj_1',
      customerName: 'Jane Smith',
      siteAddress: '12 Sample St, Parramatta, New South Wales, 2150',
      designs: 1,
      signed: false,
      reference: null,
    });
    expect((await order(orderId)).pylonProjectId).toBeNull(); // looking changes nothing

    expect(await linkPylonProject(sam, pylon, { orderId, ref: link })).toEqual({ designs: 1, quotesChanged: 1, signature: null, filled: ['nmi', 'phase'] });
    expect(await order(orderId)).toMatchObject({ pylonProjectId: 'prj_1', pylonProjectUrl: 'https://app.getpylon.com/library/prj_1' });
    expect(await db.quote.count({ where: { orderId, pylonDesignId: 'des_1' } })).toBe(1);
    expect(await db.auditLog.count({ where: { orderId, action: 'order.pylon_link', actorId: w.sam.id } })).toBe(1);
    expect(await db.activity.count({ where: { orderId, summary: 'Linked to a project in Pylon' } })).toBe(1);

    // From now on the project's events find the order without any reference number.
    pylon.designs.set('des_2', design({ id: 'des_2', totalCents: 2_000_000 }));
    await recordPylonEvent(db, event('solar_designs.created', { project_reference_number: '' }, { solar_project: 'prj_1', solar_design: 'des_2' }), w.clock.current);
    expect(await processPylonEvents(ctx, pylon)).toMatchObject({ processed: 1 });
    expect(await db.quote.count({ where: { orderId } })).toBe(2);

    // Linking the same project again is a re-read; asking for a fresh read works the same way.
    expect(await linkPylonProject(sam, pylon, { orderId, ref: 'prj_1' })).toMatchObject({ quotesChanged: 0 });
    expect(await refreshFromPylon(sam, pylon, { orderId })).toMatchObject({ designs: 1, quotesChanged: 0 });
    expect(await db.auditLog.count({ where: { orderId, action: 'order.pylon_link' } })).toBe(1);
  });

  it('keeps one project to one order and respects who may work on the order', async () => {
    const first = await orderAt(w, 'OPENED');
    const second = await orderAt(w, 'OPENED', { externalId: 'second', email: 'someone.else@example.com', phone: '0411 222 333', address: '9 Other Rd' });
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project());
    pylon.projects.set('prj_2', project({ id: 'prj_2' }));
    const sam = as(w.sam, w.clock);
    await linkPylonProject(sam, pylon, { orderId: first.orderId, ref: 'prj_1' });
    const firstNo = (await order(first.orderId)).orderNo;

    // The project is taken: a salesperson is not told by which order, a manager is.
    await expect(linkPylonProject(sam, pylon, { orderId: second.orderId, ref: 'prj_1' })).rejects.toMatchObject({ code: 'conflict', message: 'That Pylon project is already linked to another order. Please ask your manager.' });
    await expect(previewPylonProject(as(w.manager, w.clock), pylon, { orderId: second.orderId, ref: 'prj_1' })).rejects.toMatchObject({ code: 'conflict', message: `That Pylon project is already linked to order ${firstNo}. Unlink it there first.` });
    // The order is taken: changing its project is a manager's decision (unlink first).
    await expect(linkPylonProject(sam, pylon, { orderId: first.orderId, ref: 'prj_2' })).rejects.toMatchObject({ code: 'conflict' });
    await unlinkPylonProject(as(w.manager, w.clock), { orderId: first.orderId });
    await linkPylonProject(sam, pylon, { orderId: first.orderId, ref: 'prj_2' });
    expect((await order(first.orderId)).pylonProjectId).toBe('prj_2');

    // Not a project, not in Pylon, not your order, no token.
    await expect(linkPylonProject(sam, pylon, { orderId: second.orderId, ref: 'https://example.com/library/prj_1' })).rejects.toMatchObject({ code: 'validation' });
    await expect(linkPylonProject(sam, pylon, { orderId: second.orderId, ref: 'nosuchprj' })).rejects.toMatchObject({ code: 'validation', message: 'Pylon has no project with that address.' });
    await expect(previewPylonProject(as(w.alex, w.clock), pylon, { orderId: second.orderId, ref: 'prj_1' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(linkPylonProject(sam, null, { orderId: second.orderId, ref: 'prj_1' })).rejects.toBeInstanceOf(PylonApiError);
    expect((await order(second.orderId)).pylonProjectId).toBeNull();
  });
});

describe('the equipment of the designs', () => {
  const parts = (panels = 15): DesignPart[] => [
    { sku: 'HX-440', kind: 'PANEL', description: 'Helio HX-440M 440W', quantity: panels },
    { sku: 'CH-10', kind: 'INVERTER', description: 'CH-10K 10 kW hybrid', quantity: 1 },
  ];
  const figures = { dcOutputKw: 6.6, storageKwh: null, totalCents: 900_000, depositCents: 90_000 };
  const entries = async () => (await db.equipment.findMany({ orderBy: { name: 'asc' } })).map((e) => [e.category, e.name, e.brand, e.model]);

  it('comes into the catalogue with the maker and the model, once', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const pylon = new FakePylon();
    pylon.components.set('HX-440', { sku: 'HX-440', kind: 'PANEL', name: 'HX-440M 440W', brand: 'Helio', model: 'HX-440M' });
    pylon.designs.set('des_1', design({ equipment: parts() }));
    pylon.projects.set('prj_1', project({ designIds: ['des_1'] }));
    await linkPylonProject(as(w.sam, w.clock), pylon, { orderId, ref: 'prj_1' });
    expect((await db.quote.findFirstOrThrow({ where: { orderId } })).equipment).toEqual(parts());

    // While Pylon cannot be reached, nothing is taken in under a name it may not have.
    pylon.down = true;
    expect(await takeInDesignEquipment(ctx, pylon)).toEqual({ added: [], recognised: [] });
    pylon.down = false;
    // What Pylon has no page for is called what the design calls it.
    expect(await takeInDesignEquipment(ctx, pylon)).toEqual({ added: ['Helio HX-440M 440W', 'CH-10K 10 kW hybrid'], recognised: [] });
    expect(await entries()).toEqual([['INVERTER', 'CH-10K 10 kW hybrid', '', ''], ['PANEL', 'Helio HX-440M 440W', 'Helio', 'HX-440M']]);
    // Once it is there, Pylon is not asked about it again.
    pylon.calls = [];
    expect(await takeInDesignEquipment(ctx, pylon)).toEqual({ added: [], recognised: [] });
    expect(pylon.calls).toEqual([]);
  });

  it('works without access to Pylon as well, from what is stored', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    await db.quote.updateMany({ where: { orderId }, data: { equipment: parts() as unknown as Prisma.InputJsonArray } });
    expect((await takeInDesignEquipment(ctx, null)).added).toEqual(['Helio HX-440M 440W', 'CH-10K 10 kW hybrid']);
  });

  it('reaches an order that operations have already: its list is written from it, and its quote stays as it was', async () => {
    const { orderId, quoteId } = await orderAt(w, 'ACCEPTED');
    await db.quote.update({ where: { id: quoteId! }, data: { pylonDesignId: 'des_1' } });
    await db.order.update({ where: { id: orderId }, data: { pylonProjectId: 'prj_1' } });
    const pylon = new FakePylon();
    pylon.designs.set('des_1', design({ ...figures, equipment: parts() }));
    pylon.projects.set('prj_1', project({ designIds: ['des_1'] }));
    await readUnreadProjects(ctx, pylon);
    await takeInDesignEquipment(ctx, pylon);
    const lines = async () => (await getOperationsView(as(w.ops, w.clock), orderId))!.supply.lines.map((l) => [l.name, l.quantity, !!l.equipmentId]);
    expect(await lines()).toEqual([['Helio HX-440M 440W', 15, true], ['CH-10K 10 kW hybrid', 1, true]]);

    // The design is changed afterwards: what the customer accepted stays, and so does the list.
    pylon.designs.set('des_1', design({ ...figures, totalCents: 950_000, equipment: parts(20) }));
    await syncPylonProject(ctx, pylon, orderId);
    expect(await db.quote.findMany({ where: { orderId } })).toMatchObject([{ totalCents: 900_000, equipment: parts() }]);
    expect((await lines())[0]).toEqual(['Helio HX-440M 440W', 15, true]);
  });
});

describe('reading the event list every minute', () => {
  it('keeps a record of whether Pylon can be reached and tells the administrators once when it cannot', async () => {
    const admin = await makeUser(['ADMIN'], 'Ada Admin');
    const pylon = new FakePylon();
    const fresh = event('solar_projects.created', { created_at: new Date(w.clock.current.getTime() - 60_000).toISOString() });
    pylon.pages = [{ events: [fresh.data], next: null }];
    expect(await pollPylonEvents(ctx, pylon)).toEqual({ added: 1, pages: 1, error: null });
    expect(await getPylonSyncState(db)).toMatchObject({ lastOkAt: w.clock.current.toISOString(), lastEventAt: w.clock.current.toISOString(), lastError: null, consecutiveFailures: 0 });

    pylon.down = true;
    for (let i = 0; i < 7; i++) {
      w.clock.advanceMinutes(1);
      expect((await pollPylonEvents(ctx, pylon)).error).toContain('503');
    }
    expect(await getPylonSyncState(db)).toMatchObject({ consecutiveFailures: 7, alerted: true, lastError: expect.stringContaining('503') });
    expect(await db.notification.count({ where: { userId: admin.id, type: 'pylon.unreachable' } })).toBe(1);

    pylon.down = false;
    w.clock.advanceMinutes(1);
    expect(await pollPylonEvents(ctx, pylon)).toEqual({ added: 0, pages: 1, error: null });
    expect(await getPylonSyncState(db)).toMatchObject({ consecutiveFailures: 0, alerted: false, lastError: null });
  });

  it('stops at what it already has, a page or two in', async () => {
    const pylon = new FakePylon();
    const at = (minutesAgo: number) => ({ created_at: new Date(w.clock.current.getTime() - minutesAgo * 60_000).toISOString() });
    const known = [event('solar_designs.updated', at(40)), event('solar_designs.updated', at(50))];
    const older = [event('solar_designs.updated', at(600))];
    pylon.pages = [
      { events: [...known.map((e) => e.data)], next: '1' },
      { events: older.map((e) => e.data), next: '2' },
      { events: [event('never.read', at(9000)).data], next: null },
    ];
    // The first read ever goes a day back, and on while it keeps finding events it does not have.
    expect(await pollPylonEvents(ctx, pylon)).toMatchObject({ added: 4, pages: 3 });
    // A minute later two new events sit on top of the list; the second page is not asked for.
    w.clock.advanceMinutes(1);
    const fresh = [event('solar_projects.updated', at(0)), event('solar_designs.created', at(0))];
    pylon.pages[0] = { events: [...fresh.map((e) => e.data), ...known.map((e) => e.data)], next: '1' };
    pylon.calls = [];
    expect(await pollPylonEvents(ctx, pylon)).toMatchObject({ added: 2, pages: 2 });
    w.clock.advanceMinutes(30);
    pylon.calls = [];
    expect(await pollPylonEvents(ctx, pylon)).toMatchObject({ added: 0, pages: 1 });
    expect(pylon.calls).toEqual(['events:first']);
  });

  it('knows the events from before the data was cleared, and does nothing about them any more', async () => {
    const { orderId } = await orderAt(w, 'QUOTED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    const paid = event('gateway_payments.created', { purpose: 'deposit', amount: 90_000, currency: 'aud', created_at: new Date(w.clock.current.getTime() - 60_000).toISOString() }, { solar_project: 'prj_1' });
    pylon.pages = [{ events: [paid.data], next: null }];
    expect(await pollPylonEvents(ctx, pylon)).toMatchObject({ added: 1 });
    await processPylonEvents(ctx, pylon);
    expect(await db.deposit.count({ where: { orderId } })).toBe(1);
    await startOver(w.clock);

    // Pylon goes on listing it for a month.
    w.clock.advanceMinutes(1);
    expect(await pollPylonEvents(ctx, pylon)).toMatchObject({ added: 0 });
    expect(await reconcilePylonEvents(ctx, pylon)).toMatchObject({ added: 0 });
    // The next order has a number of its own. Not even when the old project is used for it again
    // does the money paid in the trial count, and asking for the event again changes nothing.
    const next = await orderAt(w, 'QUOTED');
    expect((await order(next.orderId)).orderNo).not.toBe(orderNo);
    await linkPylonProject(as(w.sam, w.clock), pylon, { orderId: next.orderId, ref: 'https://app.getpylon.com/library/prj_1' });
    await processPylonEvents(ctx, pylon);
    await retryPylonEvent(as(await makeUser(['ADMIN']), w.clock), (await stored(paid.data.id)).id);
    await processPylonEvents(ctx, pylon);
    expect(await stored(paid.data.id)).toMatchObject({ status: 'IGNORED', orderId: null });
    expect(await db.deposit.count()).toBe(0);
    expect((await order(next.orderId)).stage).toBe('PROPOSAL_SENT');
  });

  it('clears out old events that never concerned an order', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    const orderNo = (await order(orderId)).orderNo;
    const pylon = new FakePylon();
    pylon.projects.set('prj_1', project({ referenceNumber: orderNo }));
    const ours = event('solar_projects.created', { project_reference_number: orderNo }, { solar_project: 'prj_1' });
    const noise = event('solar_designs.updated', { project_reference_number: '' }, { solar_project: 'prj_9', solar_design: 'des_9' });
    for (const e of [ours, noise]) await recordPylonEvent(db, e, w.clock.current);
    await processPylonEvents(ctx, pylon);
    w.clock.advanceDays(20);
    const recentNoise = event('solar_designs.updated', { project_reference_number: '' }, { solar_project: 'prj_9', solar_design: 'des_9' });
    await recordPylonEvent(db, recentNoise, w.clock.current);
    await processPylonEvents(ctx, pylon);
    w.clock.advanceDays(20);
    expect(await purgePylonEvents(ctx)).toEqual({ removed: 1 });
    expect((await db.pylonEvent.findMany({ orderBy: { receivedAt: 'asc' } })).map((e) => e.pylonEventId)).toEqual([ours.data.id, recentNoise.data.id]);
  });
});

describe('the components the company has a price for', () => {
  const priced = (sku: string, kind: PricedKind, costCents: number | null): PricedComponent => ({ sku, kind, name: `Helio ${sku}`, brand: 'Helio', model: sku, costCents });

  it('come into the catalogue with what they cost, all pages of every kind', async () => {
    const api = new FakePylon();
    api.prices.set('PANEL', [priced('HX-430', 'PANEL', 10_000), priced('HX-440', 'PANEL', 11_000), priced('HX-450', 'PANEL', null)]);
    api.prices.set('BATTERY', [priced('BT-10', 'BATTERY', 500_000)]);
    expect(await takeInPricedComponents(ctx, api)).toEqual({ added: 4, recognised: 0, prices: 3, error: null });
    expect(api.calls.filter((c) => c.startsWith('prices:'))).toEqual(['prices:PANEL:first', 'prices:PANEL:2', 'prices:INVERTER:first', 'prices:BATTERY:first']);
    expect(await db.equipment.findFirstOrThrow({ where: { pylonSku: 'BT-10' } })).toMatchObject({ category: 'BATTERY', priceCents: 500_000, inUse: true });
    // The next day they are known by their number there, and nothing is new.
    expect(await takeInPricedComponents(ctx, api)).toEqual({ added: 0, recognised: 0, prices: 0, error: null });
    expect(await db.equipment.count()).toBe(4);
  });

  it('are left alone when Pylon does not let their prices be read, and the reason is told', async () => {
    const api = new FakePylon();
    api.listPrices = async (kind) => {
      if (kind === 'PANEL') return { components: [priced('HX-430', 'PANEL', 10_000)], next: null };
      throw new PylonApiError('Pylon answered 403 for /v1/component_prices', 403, false);
    };
    expect(await takeInPricedComponents(ctx, api)).toEqual({ added: 1, recognised: 0, prices: 1, error: 'Pylon answered 403 for /v1/component_prices' });
  });
});

describe('reconciliation', () => {
  it('stores events whose webhook never arrived, looking back a few days past what it already knows', async () => {
    const pylon = new FakePylon();
    const ago = (hours: number) => ({ created_at: new Date(w.clock.current.getTime() - hours * 3_600_000).toISOString() });
    const [a, b] = [event('solar_projects.created', ago(1)), event('solar_projects.updated', ago(2))];
    const [c, d] = [event('opportunities.created', ago(5)), event('solar_projects.deleted', ago(6))];
    const missed = event('solar_designs.updated', ago(40)); // lost while later deliveries arrived fine
    const [old1, old2] = [event('solar_projects.updated', ago(100)), event('solar_projects.updated', ago(120))];
    for (const known of [c, d, old1, old2]) await recordPylonEvent(db, known, w.clock.current); // delivered by webhook
    pylon.pages = [
      { events: [a.data, b.data, { nonsense: true }], next: '1' },
      { events: [c.data, d.data], next: '2' }, // nothing new here, but recent: keep looking
      { events: [missed.data], next: '3' },
      { events: [old1.data, old2.data], next: '4' }, // nothing new and older than the look-back: stop
      { events: [event('never.read', ago(200)).data], next: null },
    ];
    expect(await reconcilePylonEvents(ctx, pylon)).toEqual({ added: 3, pages: 4 });
    expect(await db.pylonEvent.count()).toBe(7);
    expect(await db.pylonEvent.count({ where: { name: 'never.read' } })).toBe(0);
  });
});

describe('API client', () => {
  it('reads projects and designs from JSON:API documents', () => {
    expect(
      parseProject({
        type: 'solar_projects',
        id: 'rukSigcyTR',
        attributes: { reference_number: 'NSW-0001', acceptance: { is_accepted: true, manually_sold: false, latest_esignature: true, latest_esignature_pdf_url: 'https://x/y.pdf' } },
        relationships: { primary_design: { data: null }, latest_signed_design: { data: { type: 'solar_designs', id: 'des_7' } }, designs: { data: [] } },
      }),
    ).toEqual({
      id: 'rukSigcyTR',
      referenceNumber: 'NSW-0001',
      isAccepted: true,
      manuallySold: false,
      hasEsignature: true,
      esignaturePdfUrl: 'https://x/y.pdf',
      latestSignedDesignId: 'des_7',
      primaryDesignId: null,
      designIds: [],
      inAppUrl: 'https://app.getpylon.com/library/rukSigcyTR',
      customerName: null,
      customerPhone: null,
      customerEmail: null,
      siteAddress: null,
      address: null,
      site: { nmi: null, retailer: null, phases: null, roofType: null, storeys: null, commercial: false },
    });
    expect(
      parseDesign({
        type: 'solar_designs',
        id: 'des_7',
        attributes: {
          summary: { dc_output_kw: 6.49, storage_kwh: 13.5, web_proposal_url: 'https://w', pdf_proposal_url: 'https://p' },
          pricing: { total: 760000, total_includes_tax: true, currency: 'aud' },
          proposal_quote: { deposit_amount_formatted: '$1,760.00', currency: 'aud' },
        },
        relationships: { project: { data: { type: 'solar_projects', id: 'rukSigcyTR' } } },
      }),
    ).toEqual({ id: 'des_7', projectId: 'rukSigcyTR', title: null, dcOutputKw: 6.49, storageKwh: 13.5, totalCents: 760000, currency: 'AUD', depositCents: 176000, webProposalUrl: 'https://w', pdfProposalUrl: 'https://p', equipment: null });
    // Missing pieces are null, not exceptions.
    expect(parseDesign({ id: 'd', attributes: {} })).toMatchObject({ dcOutputKw: null, totalCents: null, depositCents: null, projectId: null });
    expect(() => parseProject({ attributes: {} })).toThrow(PylonApiError);
  });

  it('reads documents shaped like the ones the live API returns', () => {
    const p = parseProject({
      type: 'solar_projects',
      id: 'aB3dE5fG7h',
      attributes: {
        reference_number: '',
        site_location: [151.0, -33.8],
        site_country_code: 'AU',
        site_address: { line1: '12 Sample St', line2: null, city: 'Parramatta', state: 'New South Wales', zip: '2150', country: 'Australia' },
        customer_details: { name: 'Jane Smith', phone: '0412345678', email: 'jane.smith@example.com' },
        site_details: { roof_type: '', number_of_storeys: null, power_phases: 'three', building_classification: null, nmi: '41031234567', meter_number: '', energy_retailer: 'AGL', energy_distributor: 'Ausgrid', dnsp_preapproval_number: '', mpan: '' },
        acceptance: { is_accepted: true, manually_sold: true, latest_esignature: true, latest_esignature_pdf_url: 'https://app.getpylon.com/a/b/c/d/e/signed.pdf?signature=x' },
        job_sheet_url: null,
        is_committed: true,
        is_archived: false,
        is_example: false,
        created_at: '2026-11-11T16:39:22+00:00',
        updated_at: '2026-11-11T16:40:00+00:00',
      },
      relationships: {
        owner: { data: { type: 'users', id: 'u1' }, links: { related: 'https://api.getpylon.com/v1/users/u1' } },
        designs: { data: [{ type: 'solar_designs', id: 'des_a' }, { type: 'solar_designs', id: 'des_b' }], links: { related: 'https://api.getpylon.com/v1/solar_designs' } },
        primary_design: { data: { type: 'solar_designs', id: 'des_b' } },
        latest_signed_design: { data: { type: 'solar_designs', id: 'des_b' } },
        opportunities: { data: [] },
      },
      links: { self: 'https://api.getpylon.com/v1/solar_projects/aB3dE5fG7h' },
    });
    expect(p).toMatchObject({
      referenceNumber: null, // an empty reference is "none"
      isAccepted: true,
      manuallySold: true,
      hasEsignature: true,
      latestSignedDesignId: 'des_b',
      primaryDesignId: 'des_b',
      designIds: ['des_a', 'des_b'],
      customerName: 'Jane Smith',
      customerPhone: '0412345678',
      customerEmail: 'jane.smith@example.com',
      siteAddress: '12 Sample St, Parramatta, New South Wales, 2150',
      // The state is written in full there.
      address: { line1: '12 Sample St', line2: '', suburb: 'Parramatta', state: 'NSW', postcode: '2150' },
      site: { nmi: '41031234567', retailer: 'AGL', phases: 'three', roofType: null, storeys: null, commercial: false },
    });
    expect(parseProject({ id: 'prj_2', attributes: { site_address: { line1: '12 Sample Way', city: 'Wattle Vale', state: 'Western Australia', zip: 6199 }, site_details: { roof_type: 'flat_concrete', number_of_storeys: 2, power_phases: 'two', building_classification: 'commercial' } } })).toMatchObject({
      address: { line1: '12 Sample Way', suburb: 'Wattle Vale', state: 'WA', postcode: '6199' },
      site: { phases: 'two', roofType: 'Flat concrete', storeys: 'Double', commercial: true },
    });
    const d = parseDesign({
      type: 'solar_designs',
      id: 'des_b',
      attributes: {
        title: 'Option B with battery',
        summary: { dc_output_kw: 13, storage_kwh: 26.6, description: '13 kW solar system', web_proposal_url: 'https://app.getpylon.com/p/x', pdf_proposal_url: 'https://app.getpylon.com/p/x/pdf', latest_snapshot_url: '' },
        pricing: { total: 1234567, total_includes_tax: true, currency: 'aud' },
        proposal_quote: { currency: 'aud', total_price_formatted: '$12,345.67', deposit_amount_formatted: '$500.00', financed_amount_formatted: null },
      },
      relationships: {},
    });
    expect(d).toMatchObject({ title: 'Option B with battery', dcOutputKw: 13, storageKwh: 26.6, totalCents: 1234567, currency: 'AUD', depositCents: 50000, projectId: null });
  });

  it('reads the equipment of a design from its lists, and from the lines of its price where a kind has no list', () => {
    const attributes = {
      module_types: [{ sku: 'HX-440', description: 'Helio HX-440M 440W', quantity: 10 }, { sku: 'HX-440', description: 'Helio HX-440M 440W', quantity: 5 }],
      inverter_types: [{ sku: 'CH-10', description: 'CH-10K 10 kW hybrid', quantity: 1 }],
      solar_mounting_system_types: [{ sku: 'RAIL', description: 'Rail', quantity: 30 }],
      line_items: [
        { component_type: 'solar_module', component_id: 'HX-440', description: 'Panels', quantity: 15 },
        { component_type: 'solar_battery', component_id: 'ST-13', description: 'Stratus Tower 13.5 kWh', quantity: 2 },
        { component_type: 'labour', component_id: 'L1', description: 'Labour', quantity: 1 },
        { component_type: null, component_id: null, description: 'Freight', quantity: 1 },
      ],
    };
    // A component in two lines is one, a kind with a list is not counted again from the price, and rails and labour are no equipment.
    expect(parseDesign({ id: 'd', attributes }).equipment).toEqual([
      { sku: 'HX-440', kind: 'PANEL', description: 'Helio HX-440M 440W', quantity: 15 },
      { sku: 'CH-10', kind: 'INVERTER', description: 'CH-10K 10 kW hybrid', quantity: 1 },
      { sku: 'ST-13', kind: 'BATTERY', description: 'Stratus Tower 13.5 kWh', quantity: 2 },
    ]);
    // Lists that are there and empty say that there is none; lists that are missing say nothing.
    expect(parseDesign({ id: 'd', attributes: { module_types: [], inverter_types: [] } }).equipment).toEqual([]);
    expect(parseDesign({ id: 'd', attributes: { title: 'x' } }).equipment).toBeNull();
  });

  it('asks for less when Pylon does not know a field, and remembers it', async () => {
    const fields: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const asked = new URL(String(url)).searchParams.get('fields[solar_designs]') ?? '';
      fields.push(asked);
      if (asked.includes('storage_types')) return new Response('unknown field', { status: 400 });
      if (asked.includes('module_types')) return new Response('unknown field', { status: 422 });
      return Response.json({ data: { id: 'des_1', attributes: { title: 'Option A', line_items: [{ component_type: 'solar_module', component_id: 'HX-440', description: 'Panel', quantity: 15 }] } } });
    }) as typeof fetch;
    const client = new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: 'tok', fetchImpl });
    expect(await client.getSolarDesign('des_1')).toMatchObject({ title: 'Option A', equipment: [{ sku: 'HX-440', quantity: 15 }] });
    expect(fields).toHaveLength(3);
    await client.getSolarDesign('des_1');
    expect(fields.slice(3)).toEqual(['title,summary,pricing,proposal_quote,project,line_items']);

    // A design that is gone, or a Pylon that is down, is no reason to ask for less.
    const calls: string[] = [];
    const gone = new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: 'tok', fetchImpl: (async (url: string | URL | Request) => (calls.push(String(url)), new Response('no', { status: 404 }))) as typeof fetch });
    await expect(gone.getSolarDesign('des_9')).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(1);
  });

  it('reads what a component is called, who makes it and its model', async () => {
    const seen: string[] = [];
    let status = 200;
    const fetchImpl = (async (url: string | URL | Request) => {
      seen.push(new URL(String(url)).pathname);
      if (status !== 200) return new Response('no', { status });
      if (String(url).includes('solar_batteries')) return Response.json({ data: { id: 'b', attributes: { name: 'Tower 13.5 kWh', manufacturer: 'Stratus', identity: { model_number: 'ST-13.5' } } } });
      return Response.json({ data: { id: 'm', attributes: { name: 'HX-440M 440W', identity: { brand: 'Helio', series: 'HX', model_number: 'HX-440M', sku_identifier: 'x' } } } });
    }) as typeof fetch;
    const client = new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: 'tok', fetchImpl });
    expect(await client.getComponent({ sku: 'HX/440', kind: 'PANEL' })).toEqual({ sku: 'HX/440', kind: 'PANEL', name: 'HX-440M 440W', brand: 'Helio', model: 'HX-440M' });
    expect(await client.getComponent({ sku: 'ST-13', kind: 'BATTERY' })).toEqual({ sku: 'ST-13', kind: 'BATTERY', name: 'Tower 13.5 kWh', brand: 'Stratus', model: 'ST-13.5' });
    expect(seen).toEqual(['/v1/solar_modules/HX%2F440', '/v1/solar_batteries/ST-13']);
    // Other kinds have no page there, and a page that is missing is not an error.
    expect(await client.getComponent({ sku: 'EV', kind: 'OTHER' })).toBeNull();
    expect(seen).toHaveLength(2);
    status = 404;
    expect(await client.getComponent({ sku: 'CH-10', kind: 'INVERTER' })).toBeNull();
    status = 503;
    await expect(client.getComponent({ sku: 'CH-10', kind: 'INVERTER' })).rejects.toMatchObject({ retryable: true });
  });

  it('reads what the company pays for its components, page by page, with what each of them is', async () => {
    const seen: string[] = [];
    const component = (id: string, name: string, model: string) => ({ type: 'solar_modules', id, attributes: { name, identity: { brand: 'Helio', model_number: model } } });
    const price = (id: string, cost: unknown) => ({ type: 'component_prices', id: `price-${id}`, attributes: { cost_excl_tax: cost }, relationships: { component: { data: { type: 'solar_modules', id } } } });
    const fetchImpl = (async (url: string | URL | Request) => {
      seen.push(decodeURIComponent(String(url)));
      if (String(url).includes('page=2')) return Response.json({ data: [price('HX-445', 11_500.4), price('GONE', 9_000)], included: [component('HX-445', 'HX-445M', 'HX-445M')], links: { next: null } });
      return Response.json({ data: [price('HX-440', 11_000), price('HX-430', null)], included: [component('HX-440', 'HX-440M', 'HX-440M'), component('HX-430', 'HX-430M', 'HX-430M')], links: { next: 'https://api.getpylon.com/v1/component_prices?page=2' } });
    }) as typeof fetch;
    const client = new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: 'tok', fetchImpl });
    const first = await client.listPrices('PANEL');
    expect(first.components).toEqual([
      { sku: 'HX-440', kind: 'PANEL', name: 'HX-440M', brand: 'Helio', model: 'HX-440M', costCents: 11_000 },
      { sku: 'HX-430', kind: 'PANEL', name: 'HX-430M', brand: 'Helio', model: 'HX-430M', costCents: null },
    ]);
    // A price without its component says nothing about what it is for.
    expect(await client.listPrices('PANEL', first.next)).toEqual({ components: [expect.objectContaining({ sku: 'HX-445', costCents: 11_500 })], next: null });
    expect(seen).toEqual(['https://api.getpylon.com/v1/component_prices?filter[component.type]=solar_modules&include=component', 'https://api.getpylon.com/v1/component_prices?page=2']);
  });

  it('reads a project out of what a person pastes', () => {
    expect(parsePylonProjectRef('https://app.getpylon.com/library/aB3dE5fG7h')).toBe('aB3dE5fG7h');
    expect(parsePylonProjectRef(' https://app.getpylon.com/library/aB3dE5fG7h/view/Zz9yX8wV7u?tab=1 ')).toBe('aB3dE5fG7h');
    expect(parsePylonProjectRef('aB3dE5fG7h')).toBe('aB3dE5fG7h');
    for (const bad of ['', 'not a link', 'https://evil.example/library/aB3dE5fG7h', 'http://app.getpylon.com/library/aB3dE5fG7h', 'https://app.getpylon.com/settings/api', 'https://app.getpylon.com/library/', '../../etc/passwd']) {
      expect(parsePylonProjectRef(bad), bad).toBeNull();
    }
  });

  it('follows a download link to its storage host, but not into our own network', async () => {
    const visited: string[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      visited.push(String(url));
      expect(init?.redirect).toBe('manual');
      if (String(url) === 'https://app.getpylon.com/files/1') return new Response(null, { status: 302, headers: { location: 'https://storage.example/bucket/1.pdf?sig=abc' } });
      if (String(url) === 'https://app.getpylon.com/files/2') return new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data/' } });
      if (String(url) === 'https://app.getpylon.com/files/loop') return new Response(null, { status: 302, headers: { location: '/files/loop' } });
      return new Response('%PDF-1.4 signed', { status: 200 });
    }) as typeof fetch;
    const client = new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: 'tok', fetchImpl, resolve: async () => ['203.0.113.10'] });

    const chunks: Buffer[] = [];
    for await (const chunk of await client.download('https://app.getpylon.com/files/1')) chunks.push(Buffer.from(chunk as Uint8Array));
    expect(Buffer.concat(chunks).toString()).toBe('%PDF-1.4 signed');
    expect(visited).toEqual(['https://app.getpylon.com/files/1', 'https://storage.example/bucket/1.pdf?sig=abc']);

    visited.length = 0;
    await expect(client.download('https://app.getpylon.com/files/2')).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('not a public address') });
    expect(visited).toEqual(['https://app.getpylon.com/files/2']); // the redirect target was never fetched
    await expect(client.download('https://app.getpylon.com/files/loop')).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('too many times') });
  });

  it('never repeats the token in what it says, not even when a request is refused for it', async () => {
    // A token copied onto two lines cannot go into a header. It is turned away before anything is sent.
    let calls = 0;
    const counting = (async () => {
      calls++;
      return Response.json({});
    }) as typeof fetch;
    const split = new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: 'first-half-of-the-token\nsecond-half-of-the-token', fetchImpl: counting });
    await expect(split.getSolarProject('prj_1')).rejects.toMatchObject({ retryable: true, message: 'PYLON_API_TOKEN has a line break in the middle. Copy the token again so that it is on one line.' });
    expect(calls).toBe(0);

    // Any other error that quotes the token loses it.
    const quoting = (async () => {
      throw new TypeError('a request with "Bearer token-for-tests" was refused');
    }) as typeof fetch;
    const client = new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: 'token-for-tests', fetchImpl: quoting });
    await expect(client.getSolarProject('prj_1')).rejects.toMatchObject({ retryable: true, message: 'Could not reach Pylon: a request with "Bearer [removed]" was refused' });
  });

  it('sends the token only to the configured host and classifies failures', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    let status = 200;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') });
      if (status !== 200) return new Response('nope', { status });
      return Response.json({ data: { id: 'prj_1', attributes: { reference_number: 'R' } }, links: { next: 'https://evil.example/v1/events?page=2' } });
    }) as typeof fetch;
    // Host names of download links resolve to a public address unless the test says otherwise.
    const resolve = async (host: string) => (host === 'inside.example' ? ['10.0.0.5'] : ['203.0.113.10']);
    const client = new PylonClient({ apiBase: 'https://api.getpylon.com/', apiToken: 'tok', fetchImpl, resolve });

    expect((await client.getSolarProject('a b')).referenceNumber).toBe('R');
    expect(seen[0]).toEqual({ url: 'https://api.getpylon.com/v1/solar_projects/a%20b', auth: 'Bearer tok' });
    await client.getSolarDesign('d1');
    expect(seen[1]!.url).toBe('https://api.getpylon.com/v1/solar_designs/d1?fields[solar_designs]=title,summary,pricing,proposal_quote,project,module_types,inverter_types,storage_types,ev_charger_types,heat_pump_types,air_con_types,line_items');

    // A "next" link pointing somewhere else never receives the token.
    const page = await client.listEvents();
    // The list is asked for newest first; left to itself Pylon starts with the oldest event.
    expect(seen.at(-1)!.url).toBe('https://api.getpylon.com/v1/events?sort=-created_at');
    await expect(client.listEvents(page.next)).rejects.toMatchObject({ retryable: false });
    expect(seen.every((s) => s.url.startsWith('https://api.getpylon.com/'))).toBe(true);

    // Downloads use the pre-signed link without credentials, and only over HTTPS.
    await client.download('https://files.example/signed.pdf');
    expect(seen.at(-1)).toEqual({ url: 'https://files.example/signed.pdf', auth: null });
    await expect(client.download('http://files.example/signed.pdf')).rejects.toMatchObject({ retryable: false });

    // A link into our own network is refused before anything is fetched, whichever way it is written.
    const before = seen.length;
    for (const inside of ['https://127.0.0.1/admin', 'https://169.254.169.254/latest/meta-data/', 'https://[::1]/x', 'https://10.1.2.3/x', 'https://inside.example/secret.pdf', 'https://user:pw@files.example/x.pdf']) {
      await expect(client.download(inside), inside).rejects.toMatchObject({ retryable: false });
    }
    expect(seen.length).toBe(before);

    status = 503;
    await expect(client.getSolarProject('x')).rejects.toMatchObject({ status: 503, retryable: true });
    status = 404;
    await expect(client.getSolarProject('x')).rejects.toMatchObject({ status: 404, retryable: false });
    status = 401;
    await expect(client.getSolarProject('x')).rejects.toMatchObject({ status: 401, retryable: true });
    await expect(new PylonClient({ apiBase: 'https://api.getpylon.com', apiToken: '', fetchImpl }).getSolarProject('x')).rejects.toMatchObject({ message: 'The Pylon API token is not configured.', retryable: true });
  });
});
