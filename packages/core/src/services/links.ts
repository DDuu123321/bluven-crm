// The two pages that are opened without signing in, each by an address that cannot be guessed: the
// customer's page of their order, and the sheet an electrician has of one visit. Each has a reading
// function of its own that puts together what that reader may see and nothing else, and its own
// small set of things they can say. What they say is checked against the page it was said on.
// Opening a page changes nothing.
import { randomBytes } from 'node:crypto';
import type { DbOrTx, Tx } from '@bluven/db';
import { getConfig } from '../config';
import { actorId, inTx, nowOf, requireUser, type Ctx } from '../context';
import {
  EQUIPMENT_FILE_LABEL,
  PAPERS_ON_SITE,
  PAGE_TOKEN,
  SHEET_DAYS_AFTER,
  STC_PLATFORMS,
  STC_PLATFORM_LABEL,
  VISIT_KIND_LABEL,
  can,
  connectionWords,
  customerSteps,
  deliveryState,
  deliveryWords,
  formatAddress,
  formatCents,
  formatDateOnly,
  fullName,
  goodsPlace,
  handoverPack,
  isManager,
  shownToCustomer,
  shownToElectrician,
  supplyState,
  todayDateOnly,
  variationLines,
  variationStateOf,
  type CaStatus,
  type CustomerStep,
  type EquipmentFileKind,
  type NoticeKind,
  type PackPart,
  type PageKind,
  type StcPlatform,
  type VariationState,
  type VisitKind,
  type Warranties,
} from '../domain';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors';
import { newId } from '../ids';
import { audit } from './audit';
import { deviceViews, listEquipmentFiles, type DeviceView } from './devices';
import { recordAccess, type OpenedDocument } from './documents';
import { getCompanyDetails } from './invoices';
import { getOperationsSettings } from './notices';
import { balanceDueOn, certificateOnFile, expectedBalance } from './operations';
import { loadOrderState, lockOrder, requireOrderView, type OrderState } from './orders';
import { CURRENT_DOCUMENT } from './reference';
import { requestFromPage } from './requests';
import { goodsBack, goodsLeft } from './stock';
import { jobLines, jobSupplyOf, loadStockBalances } from './supply';
import { answerVariation } from './variations';
import { askForAnotherDay, lockVisit, sayDaySuits, sayFinished, takeBackFinished, tellVisitAudience } from './visits';

const newToken = (): string => randomBytes(24).toString('base64url');

/** The address of a page. */
export const pageUrl = (kind: PageKind, token: string): string => `${getConfig().appUrl.replace(/\/+$/, '')}/${kind === 'CUSTOMER' ? 'c' : 'j'}/${token}`;

/** A page in use, as the company sees it. */
export interface PageLinkView {
  url: string;
  createdAt: Date;
  /** When it was last opened. Null: not yet. */
  openedAt: Date | null;
  opens: number;
}
const LINK_SELECT = { id: true, token: true, kind: true, orderId: true, visitId: true, createdAt: true, openedAt: true, opens: true, endedAt: true } as const;
type LinkRow = { id: string; token: string; kind: string; orderId: string; visitId: string | null; createdAt: Date; openedAt: Date | null; opens: number; endedAt: Date | null };
const linkView = (l: LinkRow): PageLinkView => ({ url: pageUrl(l.kind as PageKind, l.token), createdAt: l.createdAt, openedAt: l.openedAt, opens: l.opens });

// ---------------------------------------------------------------------------
// Making one, switching it off, and making another
// ---------------------------------------------------------------------------

export interface CustomerPageState {
  /** Null: none was made, or it was switched off. */
  link: PageLinkView | null;
  /** Somebody switched it off: letters go out without it until a new one is made. */
  ended: boolean;
}

/** The customer's page of an order, for whoever may open the order. */
export async function customerPageState(db: DbOrTx, orderId: string): Promise<CustomerPageState> {
  const row = await db.shareLink.findFirst({ where: { orderId, kind: 'CUSTOMER' }, orderBy: { createdAt: 'desc' }, select: LINK_SELECT });
  return { link: row && !row.endedAt ? linkView(row) : null, ended: !!row?.endedAt };
}

/** Whether somebody gives the customer their page: the salesperson of the order, operations, after-sales and the managers. */
export const sharesWithCustomer = (ctx: Ctx): boolean => ctx.actor.kind === 'user' && (isManager(ctx.actor) || can(ctx.actor, 'orders.work') || can(ctx.actor, 'ops.handoffs') || can(ctx.actor, 'support.work'));

async function orderToShare(tx: Tx, ctx: Ctx, orderId: string): Promise<OrderState> {
  if (!sharesWithCustomer(ctx)) throw new ForbiddenError();
  await lockOrder(tx, orderId);
  const { order } = await requireOrderView(tx, ctx, orderId);
  if (!order.firstPushedAt) throw new ConflictError('The customer’s page starts once the order is with operations.');
  if (order.sideState === 'CANCELLED') throw new ConflictError('This order is cancelled.');
  return order;
}

/** Puts a new address in place of whatever the page had before: that one no longer opens. */
async function freshLink(tx: Tx, ctx: Ctx, what: { kind: PageKind; orderId: string; visitId: string | null }): Promise<LinkRow> {
  const row = await tx.shareLink.findFirst({ where: what.visitId ? { visitId: what.visitId } : { orderId: what.orderId, kind: what.kind }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  const data = { token: newToken(), createdAt: nowOf(ctx), createdById: actorId(ctx), openedAt: null, opens: 0, endedAt: null, endedById: null };
  return row ? tx.shareLink.update({ where: { id: row.id }, data, select: LINK_SELECT }) : tx.shareLink.create({ data: { id: newId('lnk'), ...what, ...data }, select: LINK_SELECT });
}

/** Gives the customer a page of their own, or a new address for it, which puts the earlier one out of use. */
export async function makeCustomerPage(ctx: Ctx, input: { orderId: string }): Promise<PageLinkView> {
  return inTx(ctx.db, async (tx) => {
    const order = await orderToShare(tx, ctx, input.orderId);
    const link = await freshLink(tx, ctx, { kind: 'CUSTOMER', orderId: order.id, visitId: null });
    await audit(tx, ctx, { action: 'page.create', entityType: 'ShareLink', entityId: link.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: new address for the customer’s page` });
    return linkView(link);
  });
}

/** The customer's page no longer opens, and letters go out without it. */
export async function endCustomerPage(ctx: Ctx, input: { orderId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const order = await orderToShare(tx, ctx, input.orderId);
    const row = await tx.shareLink.findFirst({ where: { orderId: order.id, kind: 'CUSTOMER', endedAt: null }, select: { id: true } });
    if (!row) return;
    await tx.shareLink.update({ where: { id: row.id }, data: { endedAt: nowOf(ctx), endedById: actorId(ctx) } });
    await audit(tx, ctx, { action: 'page.end', entityType: 'ShareLink', entityId: row.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: the customer’s page was switched off` });
  });
}

/**
 * What a letter to the customer says about their page. The first letter makes the page; one that
 * somebody switched off stays off, and the letter says something else in its place.
 */
export async function customerPageSentence(tx: Tx, ctx: Ctx, orderId: string, kind: NoticeKind): Promise<string> {
  const row = await tx.shareLink.findFirst({ where: { orderId, kind: 'CUSTOMER' }, orderBy: { createdAt: 'desc' }, select: LINK_SELECT });
  if (row?.endedAt) return 'If you would like to know how far your order is, just reply to this e-mail.';
  const { url } = linkView(row ?? (await freshLink(tx, ctx, { kind: 'CUSTOMER', orderId, visitId: null })));
  switch (kind) {
    case 'SCHEDULE':
      return `You can tell us whether the day suits you, or ask for another one, on your own page: ${url}`;
    case 'JOB_DONE':
      return `The papers of your system, and a way to reach us if something is not right, are on your own page: ${url}`;
    case 'INVOICE':
      return `You also find it, with the other papers of your system, on your own page: ${url}`;
    default:
      return `On your own page you can see at any time how far your order is: ${url}`;
  }
}

/** Gives the electrician of a visit a sheet of their own, or a new address for it. */
export async function makeVisitSheet(ctx: Ctx, input: { visitId: string }): Promise<PageLinkView> {
  return inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId, { install: true });
    if (v.state !== 'BOOKED') throw new ConflictError('This visit is over. Open it again first.');
    if (!v.installerId) throw new ConflictError('Choose the electrician first: the sheet is for them.');
    const link = await freshLink(tx, ctx, { kind: 'ELECTRICIAN', orderId: v.orderId, visitId: v.id });
    await audit(tx, ctx, { action: 'page.create', entityType: 'ShareLink', entityId: link.id, orderId: v.orderId, customerId: v.order.customerId, summary: `${v.order.orderNo}: new address for the electrician’s sheet of the ${VISIT_KIND_LABEL[v.kind as VisitKind].toLowerCase()}` });
    return linkView(link);
  });
}

/** The electrician's sheet no longer opens. */
export async function endVisitSheet(ctx: Ctx, input: { visitId: string }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    const v = await lockVisit(tx, ctx, input.visitId, { install: true });
    if (!v.link || v.link.endedAt) return;
    await tx.shareLink.update({ where: { id: v.link.id }, data: { endedAt: nowOf(ctx), endedById: actorId(ctx) } });
    await audit(tx, ctx, { action: 'page.end', entityType: 'ShareLink', entityId: v.link.id, orderId: v.orderId, customerId: v.order.customerId, summary: `${v.order.orderNo}: the electrician’s sheet of the ${VISIT_KIND_LABEL[v.kind as VisitKind].toLowerCase()} was switched off` });
  });
}

// ---------------------------------------------------------------------------
// Opening one
// ---------------------------------------------------------------------------

/** The page an address belongs to, as long as it is in use. */
async function linkOf(db: DbOrTx, kind: PageKind, token: string): Promise<LinkRow | null> {
  if (!PAGE_TOKEN.test(token)) return null;
  const row = await db.shareLink.findUnique({ where: { token }, select: LINK_SELECT });
  return row && row.kind === kind && !row.endedAt ? row : null;
}

const DAY_MS = 86_400_000;
/** Loading a page again within this time is the same visit to it. */
const SAME_VISIT_MS = 10 * 60_000;

/** Notes that somebody has a page open, for the company to see that it arrived. Said by the page itself once it runs, so that a program that only fetches the address does not count. */
export async function pageOpened(ctx: Ctx, kind: PageKind, token: string): Promise<void> {
  const link = await linkOf(ctx.db, kind, token);
  const now = nowOf(ctx);
  if (!link || (link.openedAt && now.getTime() - link.openedAt.getTime() < SAME_VISIT_MS)) return;
  await ctx.db.shareLink.update({ where: { id: link.id }, data: { openedAt: now, opens: { increment: 1 } } });
}

/** How to reach the company, at the foot of both pages. */
export interface PageCompany {
  name: string;
  phone: string;
  email: string;
}
async function companyOf(db: DbOrTx): Promise<PageCompany> {
  const c = await getCompanyDetails(db);
  return { name: c.legalName || 'Bluven', phone: c.phone, email: c.email };
}
/** The same for a page that does not open. */
export const pageCompany = companyOf;

export interface PageFile {
  id: string;
  /** What kind of paper it is. */
  label: string;
  fileName: string;
  sizeBytes: number;
  image: boolean;
}

const DOC_SELECT = { id: true, fileName: true, mimeType: true, sizeBytes: true, forCustomer: true, forElectrician: true, purgedAt: true, type: { select: { key: true, label: true, sortOrder: true } } } as const;

/** The files of an order that one of the two readers finds on their page. */
async function filesFor(db: DbOrTx, kind: PageKind, orderId: string): Promise<PageFile[]> {
  const docs = await db.document.findMany({ where: { orderId, purgedAt: null, ...CURRENT_DOCUMENT }, select: DOC_SELECT, orderBy: [{ type: { sortOrder: 'asc' } }, { createdAt: 'asc' }] });
  // An invoice that finance holds back is not handed out here either: it is shown once it has been sent.
  const invoiceSent = kind === 'CUSTOMER' && docs.some((d) => d.type.key === 'invoice') && (await db.customerNotice.count({ where: { orderId, kind: 'INVOICE', status: 'SENT' } })) > 0;
  return docs
    .filter((d) => (kind === 'CUSTOMER' ? shownToCustomer({ forCustomer: d.forCustomer, typeKey: d.type.key }) && (d.type.key !== 'invoice' || d.forCustomer === true || invoiceSent) : shownToElectrician({ forElectrician: d.forElectrician, typeKey: d.type.key })))
    .map((d) => ({ id: d.id, label: d.type.label, fileName: d.fileName, sizeBytes: d.sizeBytes, image: d.mimeType.startsWith('image/') }));
}

export interface PageDevice {
  id: string;
  name: string;
  quantity: number;
  serials: string[];
  installedOn: Date;
  warranties: Warranties;
  /** The maker's papers for it. */
  papers: { id: string; label: string; fileName: string }[];
}
const papersOf = (files: readonly { id: string; kind: EquipmentFileKind; fileName: string }[]) => files.map((f) => ({ id: f.id, label: EQUIPMENT_FILE_LABEL[f.kind], fileName: f.fileName }));
const pageDevice = (d: DeviceView): PageDevice => ({ id: d.id, name: d.name, quantity: d.quantity, serials: d.serials, installedOn: d.installedOn, warranties: d.warranties, papers: papersOf(d.files) });

export interface CustomerPage {
  orderNo: string;
  firstName: string;
  address: string;
  steps: CustomerStep[];
  /** The visits that are still to come: the installation, coming back, and service. */
  visits: { id: string; kind: VisitKind; about: string | null; day: Date; agreed: boolean; asked: { day: Date | null; note: string } | null; installer: string | null }[];
  /** Changes to what was sold: those that wait for the customer, and those they answered. */
  changes: { id: string; number: number; description: string; lines: { name: string; from: number; to: number }[]; priceCents: number; state: VariationState; settledOn: Date | null }[];
  money: {
    totalCents: number | null;
    /** What the changes agreed since make of it. */
    changesCents: number;
    depositCents: number | null;
    openCents: number | null;
    paid: boolean;
    /** The installation is done, so it is to be paid now. */
    due: boolean;
    dueOn: Date | null;
    /** Where to. Null: the company has not entered its account. */
    account: { name: string; bsb: string; number: string } | null;
  };
  files: PageFile[];
  devices: PageDevice[];
  /** What they asked on this page, latest first. */
  questions: { requestNo: string; subject: string; askedAt: Date; closed: boolean }[];
  installed: boolean;
  company: PageCompany;
}

/** The customer's page. Null: the address does not belong to a page that is in use. */
export async function readCustomerPage(ctx: Ctx, token: string): Promise<CustomerPage | null> {
  const { db } = ctx;
  const link = await linkOf(db, 'CUSTOMER', token);
  if (!link) return null;
  const order = await db.order.findUnique({
    where: { id: link.orderId },
    select: {
      id: true,
      orderNo: true,
      sideState: true,
      depositAt: true,
      jobDoneAt: true,
      completedAt: true,
      propertyId: true,
      customer: { select: { firstName: true } },
      property: true,
      opsJob: true,
      quotes: { where: { isAccepted: true }, take: 1, select: { totalCents: true } },
      visits: { where: { state: 'BOOKED', day: { not: null } }, orderBy: { day: 'asc' }, select: { id: true, kind: true, day: true, agreedAt: true, wishBy: true, wishDay: true, wishNote: true, installer: { select: { name: true } }, device: { select: { name: true } } } },
      variations: { where: { state: { not: 'WITHDRAWN' } }, orderBy: { number: 'desc' }, select: { id: true, number: true, description: true, lines: true, priceCents: true, state: true, settledAt: true } },
      requests: { where: { channel: 'PAGE' }, orderBy: { openedAt: 'desc' }, take: 5, select: { requestNo: true, subject: true, openedAt: true, state: true } },
    },
  });
  if (!order || order.sideState === 'CANCELLED') return null;
  const timeZone = getConfig().timeZone;
  const today = todayDateOnly(nowOf(ctx), timeZone);
  const job = order.opsJob;
  const installed = !!order.jobDoneAt;
  const settings = await getOperationsSettings(db);
  const lines = (await jobLines(db, [order.id])).get(order.id) ?? [];
  const supply = job && (job.supplyTracked || lines.length > 0) ? jobSupplyOf(lines, job.listCheckDue) : null;
  const delivery = deliveryState({ supply, deliveryMode: job?.deliveryMode ?? null, deliveryEta: job?.deliveryEta ?? null, deliveredOn: job?.deliveredOn ?? null });
  const expected = await expectedBalance(db, order.id);
  const paid = !!order.completedAt || !!job?.finalReceivedOn || job?.balanceAskedCents === 0;
  const openCents = paid ? 0 : ((installed ? job?.balanceAskedCents : null) ?? expected.balanceCents);
  const dueOn = balanceDueOn(order.jobDoneAt, settings, timeZone);
  const company = await getCompanyDetails(db);
  const install = order.visits.find((v) => v.kind === 'INSTALL');
  const quoteCents = order.quotes[0]?.totalCents ?? null;
  return {
    orderNo: order.orderNo,
    firstName: order.customer.firstName,
    address: formatAddress(order.property),
    steps: customerSteps({
      depositOn: order.depositAt ? todayDateOnly(order.depositAt, timeZone) : null,
      connection: { state: (job?.caStatus ?? 'TODO') as CaStatus, network: job?.caParty ?? '', appliedOn: job?.caAppliedAt ? todayDateOnly(job.caAppliedAt, timeZone) : null, approvedOn: job?.caApprovedOn ?? null },
      equipment: { state: delivery, eta: job?.deliveryEta ?? null, on: job?.deliveredOn ?? null, pickedUp: job?.deliveryMode === 'PICKUP', ready: !!supply && supplyState(supply) === 'ARRIVED' },
      day: { on: job?.installDate ?? null, agreed: !!job?.installDateConfirmedAt, otherAsked: install?.wishBy === 'CUSTOMER' },
      installedOn: installed ? (job?.installDate ?? todayDateOnly(order.jobDoneAt!, timeZone)) : null,
      switchedOn: installed ? (job?.commissionedOn ?? null) : null,
      certificate: await certificateOnFile(db, order.id),
      balance: { openCents, dueOn, paid },
    }),
    visits: order.visits.map((v) => ({ id: v.id, kind: v.kind as VisitKind, about: v.device?.name ?? null, day: v.day!, agreed: !!v.agreedAt, asked: v.wishBy === 'CUSTOMER' ? { day: v.wishDay, note: v.wishNote } : null, installer: v.installer?.name ?? null })),
    changes: order.variations.map((v) => ({ id: v.id, number: v.number, description: v.description, lines: variationLines(v.lines).map((l) => ({ name: l.name, from: l.from, to: l.to })), priceCents: v.priceCents, state: variationStateOf(v.state), settledOn: v.settledAt ? todayDateOnly(v.settledAt, timeZone) : null })),
    money: {
      totalCents: expected.totalCents,
      changesCents: expected.totalCents !== null && quoteCents !== null ? expected.totalCents - quoteCents : 0,
      depositCents: expected.depositCents,
      openCents,
      paid,
      due: installed && !paid,
      dueOn: installed && !paid ? dueOn : null,
      account: installed && !paid && company.bsb && company.accountNumber ? { name: company.accountName || company.legalName, bsb: company.bsb, number: company.accountNumber } : null,
    },
    files: await filesFor(db, 'CUSTOMER', order.id),
    devices: (await deviceViews(db, { propertyId: order.propertyId, state: 'IN_USE' }, today)).map(pageDevice),
    questions: order.requests.map((r) => ({ requestNo: r.requestNo, subject: r.subject, askedAt: r.openedAt, closed: r.state === 'CLOSED' })),
    installed,
    company: { name: company.legalName || 'Bluven', phone: company.phone, email: company.email },
  };
}

export interface VisitSheet {
  orderNo: string;
  kind: VisitKind;
  installer: string;
  day: Date | null;
  /** The visit is over, or was called off: nothing can be said on the sheet any more. */
  over: 'DONE' | 'CANCELLED' | null;
  /** The electrician said that they come on the day. */
  taken: boolean;
  asked: { day: Date | null; note: string } | null;
  said: { on: Date | null; comeBack: boolean; note: string } | null;
  /** The customer has agreed to the day. */
  customerAgreed: boolean;
  customer: { name: string; phone: string };
  address: string;
  mapUrl: string;
  site: { label: string; value: string }[];
  siteNotes: string;
  /** What is to be done, or what they should know. */
  note: string;
  /** What goes in, for the installation. */
  goods: { name: string; quantity: number; where: string }[];
  work: string[];
  /** How the goods get there, in words. Null: not about goods. */
  delivery: string | null;
  /** Goods the electrician fetches, by warehouse. Null: they do not. */
  fetch: { from: { warehouse: string; address: string; items: { name: string; quantity: number }[] }[]; ready: boolean; doneOn: Date | null; /** They said so here, and can take it back. */ canUndo: boolean } | null;
  connection: { ok: boolean; text: string } | null;
  platform: { name: string; number: string } | null;
  /** The piece it is about, and everything else that stands there. */
  about: PageDevice | null;
  devices: PageDevice[];
  /** The makers' papers for what goes in, as far as they help on site. */
  papers: { id: string; label: string; fileName: string; name: string }[];
  files: PageFile[];
  today: Date;
  company: PageCompany;
}

/** The sheet of a visit, for the electrician. No price, cost or balance is on it. Null: the address does not belong to a sheet that is in use. */
export async function readVisitSheet(ctx: Ctx, token: string): Promise<VisitSheet | null> {
  const { db } = ctx;
  const link = await linkOf(db, 'ELECTRICIAN', token);
  if (!link?.visitId) return null;
  const v = await db.visit.findUnique({
    where: { id: link.visitId },
    include: {
      installer: { select: { name: true } },
      order: {
        select: {
          id: true,
          orderNo: true,
          sideState: true,
          propertyId: true,
          customer: { select: { firstName: true, lastName: true, phones: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1, select: { raw: true } } } },
          property: true,
          opsJob: true,
        },
      },
    },
  });
  if (!v || v.order.sideState === 'CANCELLED') return null;
  const now = nowOf(ctx);
  if (v.closedAt && now.getTime() - v.closedAt.getTime() > SHEET_DAYS_AFTER * DAY_MS) return null;
  const { order } = v;
  const job = order.opsJob;
  const p = order.property;
  const kind = v.kind as VisitKind;
  const today = todayDateOnly(now, getConfig().timeZone);
  const install = kind === 'INSTALL';
  const lines = install ? ((await jobLines(db, [order.id])).get(order.id) ?? []) : [];
  const goods = lines.filter((l) => l.kind === 'GOODS');
  const supply = job && install && (job.supplyTracked || lines.length > 0) ? jobSupplyOf(lines, job.listCheckDue) : null;
  const pickup = job?.deliveryMode === 'PICKUP';
  const facts = { supply, deliveryMode: job?.deliveryMode ?? null, deliveryEta: job?.deliveryEta ?? null, deliveredOn: job?.deliveredOn ?? null };
  const delivery = deliveryState(facts);
  const warehouses = install && pickup ? await db.warehouse.findMany({ select: { id: true, name: true, address: true } }) : [];
  const ids = goods.flatMap((l) => l.equipmentId ?? []);
  const held = install && pickup && ids.length > 0 ? [...(await loadStockBalances(db, { equipmentIds: ids })).values()].filter((b) => (b.heldBy.get(order.id) ?? 0) > 0) : [];
  const from = warehouses
    .map((w) => ({ warehouse: w.name, address: w.address, items: held.filter((b) => b.warehouseId === w.id).map((b) => ({ name: goods.find((l) => l.equipmentId === b.equipmentId)?.name ?? '', quantity: b.heldBy.get(order.id)! })) }))
    .filter((w) => w.items.length > 0);
  const onSite = <F extends { kind: EquipmentFileKind }>(files: readonly F[]): F[] => files.filter((f) => PAPERS_ON_SITE.includes(f.kind));
  const devices = (await deviceViews(db, { propertyId: order.propertyId, state: 'IN_USE' }, today)).map((d) => pageDevice({ ...d, files: onSite(d.files) }));
  const papers = ids.length > 0 ? [...(await listEquipmentFiles(db))].filter(([id]) => ids.includes(id)).flatMap(([id, files]) => papersOf(onSite(files)).map((f) => ({ ...f, name: goods.find((l) => l.equipmentId === id)?.name ?? '' }))) : [];
  const platform = (STC_PLATFORMS as readonly string[]).includes(job?.stcPlatform ?? '') ? STC_PLATFORM_LABEL[job!.stcPlatform as StcPlatform] : null;
  const address = formatAddress(p);
  const site: { label: string; value: string }[] = [
    { label: 'Kind of building', value: p.propertyType },
    { label: 'Storeys', value: p.storeys },
    { label: 'Roof', value: p.roofType },
    { label: 'Phases', value: p.phase },
    { label: 'NMI', value: p.nmi },
  ].filter((s) => s.value.trim() !== '');
  /** Where the units of a line are, as far as the electrician has to know. */
  const where = (l: (typeof goods)[number]): string => {
    if (l.otherSupply >= l.quantity) return 'Not from us';
    if (pickup && job?.deliveredOn) return 'You have it';
    if (l.onSite >= l.quantity - l.otherSupply) return 'At the house';
    if (l.missing > 0 || l.awaited > 0) return 'On its way to us';
    return pickup ? 'You fetch it' : 'With us';
  };
  return {
    orderNo: order.orderNo,
    kind,
    installer: v.installer?.name ?? '',
    day: v.day,
    over: v.state === 'DONE' ? 'DONE' : v.state === 'CANCELLED' ? 'CANCELLED' : null,
    taken: !!v.takenAt,
    asked: v.wishBy === 'ELECTRICIAN' ? { day: v.wishDay, note: v.wishNote } : null,
    said: v.saidDoneAt ? { on: v.saidDoneOn, comeBack: v.saidComeBack, note: v.saidNote } : null,
    customerAgreed: !!v.agreedAt,
    customer: { name: fullName(order.customer), phone: order.customer.phones[0]?.raw ?? '' },
    address,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`,
    site,
    siteNotes: p.notes,
    note: v.task,
    goods: goods.map((l) => ({ name: l.name, quantity: l.quantity, where: where(l) })),
    work: lines.filter((l) => l.kind === 'WORK').map((l) => (l.quantity > 1 ? `${l.quantity} × ${l.name}` : l.name)),
    delivery: install ? deliveryWords(delivery, facts) : null,
    fetch: install && pickup ? { from, ready: !!supply && supplyState(supply) === 'ARRIVED' && goodsPlace(supply) === 'WAREHOUSE', doneOn: job?.deliveredOn ?? null, canUndo: !!job?.deliveredOn && !job.deliveredById && v.state === 'BOOKED' } : null,
    connection: install && job ? connectionWords({ state: job.caStatus as CaStatus, network: job.caParty, reference: job.caReference, approvedOn: job.caApprovedOn }) : null,
    platform: install && platform ? { name: platform, number: job!.stcReference } : null,
    about: devices.find((d) => d.id === v.deviceId) ?? null,
    devices: install ? [] : devices.filter((d) => d.id !== v.deviceId),
    papers,
    files: await filesFor(db, 'ELECTRICIAN', order.id),
    today,
    company: await companyOf(db),
  };
}

/** Opens one of the order's files from a page: only what that page lists. */
export async function openPageFile(ctx: Ctx, input: { kind: PageKind; token: string; documentId: string; purpose: 'view' | 'download' | 'thumbnail' | 'head' }): Promise<OpenedDocument> {
  const page = await pageInUse(ctx, input.kind, input.token);
  if (!(await filesFor(ctx.db, input.kind, page.orderId)).some((f) => f.id === input.documentId)) throw new NotFoundError('File not found.');
  const doc = await ctx.db.document.findUniqueOrThrow({ where: { id: input.documentId }, include: { type: { select: { label: true } } } });
  return recordAccess(ctx, doc, page, input.purpose);
}

/** Opens one of the makers' papers from a page: of what stands at the address, or is to be put in. */
export async function openPagePaper(ctx: Ctx, input: { kind: PageKind; token: string; fileId: string }): Promise<{ storageKey: string; fileName: string; mimeType: string }> {
  const page = await pageInUse(ctx, input.kind, input.token);
  const file = await ctx.db.equipmentFile.findUnique({ where: { id: input.fileId } });
  const theirs =
    file &&
    ((await ctx.db.installedDevice.count({ where: { propertyId: page.propertyId, equipmentId: file.equipmentId, state: 'IN_USE' } })) > 0 ||
      (input.kind === 'ELECTRICIAN' && (await ctx.db.jobEquipment.count({ where: { orderId: page.orderId, equipmentId: file.equipmentId } })) > 0));
  if (!file || !theirs) throw new NotFoundError('File not found.');
  return file;
}

// ---------------------------------------------------------------------------
// What is said on a page
// ---------------------------------------------------------------------------

const GONE = 'This page is no longer in use. Please call us.';

/** The order behind a page that can still be opened. */
async function pageInUse(ctx: Ctx, kind: PageKind, token: string): Promise<{ orderId: string; orderNo: string; customerId: string; propertyId: string; visitId: string | null }> {
  const link = await linkOf(ctx.db, kind, token);
  const order = link && (await loadOrderState(ctx.db, link.orderId));
  if (!link || !order || order.sideState === 'CANCELLED') throw new NotFoundError(GONE);
  if (link.visitId) {
    const visit = await ctx.db.visit.findUnique({ where: { id: link.visitId }, select: { closedAt: true } });
    if (!visit || (visit.closedAt && nowOf(ctx).getTime() - visit.closedAt.getTime() > SHEET_DAYS_AFTER * DAY_MS)) throw new NotFoundError(GONE);
  }
  return { orderId: order.id, orderNo: order.orderNo, customerId: order.customerId, propertyId: order.propertyId, visitId: link.visitId };
}

/** A visit named on the customer's page: one of that order. */
async function customersVisit(ctx: Ctx, token: string, visitId: string): Promise<string> {
  const { orderId } = await pageInUse(ctx, 'CUSTOMER', token);
  if (!(await ctx.db.visit.count({ where: { id: visitId, orderId } }))) throw new NotFoundError(GONE);
  return visitId;
}

export async function customerDaySuits(ctx: Ctx, input: { token: string; visitId: string }): Promise<void> {
  await sayDaySuits(ctx, { visitId: await customersVisit(ctx, input.token, input.visitId), by: 'CUSTOMER' });
}
export async function customerAsksForDay(ctx: Ctx, input: { token: string; visitId: string; day: Date | null; note: string }): Promise<void> {
  await askForAnotherDay(ctx, { visitId: await customersVisit(ctx, input.token, input.visitId), by: 'CUSTOMER', day: input.day, note: input.note });
}
export async function customerAnswersChange(ctx: Ctx, input: { token: string; variationId: string; agreed: boolean; name: string; note?: string }): Promise<void> {
  const { orderId } = await pageInUse(ctx, 'CUSTOMER', input.token);
  await answerVariation(ctx, { orderId, variationId: input.variationId, agreed: input.agreed, name: input.name, note: input.note });
}
export async function customerAsks(ctx: Ctx, input: { token: string; text: string; phone?: string; deviceId?: string | null }): Promise<{ requestNo: string }> {
  const { orderId } = await pageInUse(ctx, 'CUSTOMER', input.token);
  return requestFromPage(ctx, { orderId, text: input.text, phone: input.phone, deviceId: input.deviceId });
}

/** The visit of an electrician's sheet. */
async function sheetsVisit(ctx: Ctx, token: string): Promise<string> {
  const { visitId } = await pageInUse(ctx, 'ELECTRICIAN', token);
  if (!visitId) throw new NotFoundError(GONE);
  return visitId;
}

export async function electricianComes(ctx: Ctx, input: { token: string }): Promise<void> {
  await sayDaySuits(ctx, { visitId: await sheetsVisit(ctx, input.token), by: 'ELECTRICIAN' });
}
export async function electricianAsksForDay(ctx: Ctx, input: { token: string; day: Date | null; note: string }): Promise<void> {
  await askForAnotherDay(ctx, { visitId: await sheetsVisit(ctx, input.token), by: 'ELECTRICIAN', day: input.day, note: input.note });
}
export async function electricianFinished(ctx: Ctx, input: { token: string; on: Date | null; comeBack: boolean; note: string }): Promise<void> {
  await sayFinished(ctx, { visitId: await sheetsVisit(ctx, input.token), on: input.on, comeBack: input.comeBack, note: input.note });
}
export async function electricianNotFinished(ctx: Ctx, input: { token: string }): Promise<void> {
  await takeBackFinished(ctx, { visitId: await sheetsVisit(ctx, input.token) });
}

/** The electrician has the goods from our warehouse, or has not got them after all. Only where they are the one who fetches them. */
export async function electricianHasGoods(ctx: Ctx, input: { token: string; has: boolean }): Promise<void> {
  const visitId = await sheetsVisit(ctx, input.token);
  await inTx(ctx.db, async (tx) => {
    const found = await tx.visit.findUniqueOrThrow({ where: { id: visitId }, select: { orderId: true } });
    await lockOrder(tx, found.orderId);
    const order = await loadOrderState(tx, found.orderId);
    const visit = await tx.visit.findUniqueOrThrow({ where: { id: visitId }, select: { kind: true, state: true, orderId: true, requestId: true, request: { select: { line: true, assigneeId: true } } } });
    const job = await tx.opsJob.findUnique({ where: { orderId: found.orderId }, select: { deliveryMode: true, deliveredOn: true, deliveredById: true } });
    if (!order || order.sideState !== 'NONE' || order.stage !== 'IN_PROGRESS' || visit.kind !== 'INSTALL' || visit.state !== 'BOOKED' || job?.deliveryMode !== 'PICKUP') throw new ConflictError('The goods of this job are not yours to fetch any more. Please call us.');
    if (input.has) await goodsLeft(tx, ctx, order, { on: todayDateOnly(nowOf(ctx), getConfig().timeZone), pickedUp: true });
    else {
      // What somebody in the company entered is for them to take back.
      if (!job.deliveredOn) return;
      if (job.deliveredById) throw new ConflictError('We entered this ourselves. Please call us if it is not right.');
      await goodsBack(tx, ctx, order);
    }
    await tellVisitAudience(tx, ctx, visit, { type: input.has ? 'visit.goods' : 'visit.goods_undone', title: input.has ? `${order.orderNo}: the electrician has the equipment` : `${order.orderNo}: the electrician does not have the equipment after all`, inAppOnly: true });
  });
}

// ---------------------------------------------------------------------------
// The company's side: which files are shown, and what the customer should have in hand
// ---------------------------------------------------------------------------

/** Whether somebody decides which files the customer and the electrician find on their pages. */
export const decidesWhatIsShown = (ctx: Ctx): boolean => ctx.actor.kind === 'user' && (isManager(ctx.actor) || can(ctx.actor, 'ops.handoffs') || can(ctx.actor, 'support.work'));

/** Shows a file on one of the two pages, or takes it off. */
export async function setFileShown(ctx: Ctx, input: { documentId: string; to: PageKind; shown: boolean }): Promise<void> {
  if (!decidesWhatIsShown(ctx)) throw new ForbiddenError();
  await inTx(ctx.db, async (tx) => {
    const doc = await tx.document.findFirst({ where: { id: input.documentId, purgedAt: null, ...CURRENT_DOCUMENT }, select: { ...DOC_SELECT, orderId: true } });
    if (!doc) throw new NotFoundError('Document not found.');
    const { order } = await requireOrderView(tx, ctx, doc.orderId);
    const customer = input.to === 'CUSTOMER';
    const was = customer ? shownToCustomer({ forCustomer: doc.forCustomer, typeKey: doc.type.key }) : shownToElectrician({ forElectrician: doc.forElectrician, typeKey: doc.type.key });
    if (was === input.shown) return;
    await tx.document.update({ where: { id: doc.id }, data: customer ? { forCustomer: input.shown } : { forElectrician: input.shown } });
    await audit(tx, ctx, { action: 'document.shown', entityType: 'Document', entityId: doc.id, orderId: order.id, customerId: order.customerId, summary: `${order.orderNo}: ${doc.type.label} “${doc.fileName}” ${input.shown ? (customer ? 'is shown to the customer' : 'is shown to the electrician') : customer ? 'is no longer shown to the customer' : 'is no longer shown to the electrician'}`, before: { to: input.to, shown: was }, after: { to: input.to, shown: input.shown } });
  });
}

export interface PackView {
  parts: { part: PackPart; there: boolean; lacking: readonly string[] }[];
  /** How many of them are there. */
  there: number;
}

/** What of the papers a customer should have in hand is there, for a job that is done. Null before that. */
export async function packOf(ctx: Ctx, orderId: string): Promise<PackView | null> {
  requireUser(ctx);
  const { order } = await requireOrderView(ctx.db, ctx, orderId);
  const done = await ctx.db.order.findUniqueOrThrow({ where: { id: order.id }, select: { jobDoneAt: true } });
  if (!done.jobDoneAt) return null;
  const devices = await deviceViews(ctx.db, { propertyId: order.propertyId, state: 'IN_USE' }, todayDateOnly(nowOf(ctx), getConfig().timeZone));
  const files = await ctx.db.document.findMany({ where: { orderId: order.id, purgedAt: null, ...CURRENT_DOCUMENT }, select: DOC_SELECT });
  const shown = (key: string): boolean => files.some((d) => d.type.key === key && shownToCustomer({ forCustomer: d.forCustomer, typeKey: key }));
  const without = (kind: EquipmentFileKind): string[] => [...new Set(devices.filter((d) => d.equipmentId && !d.files.some((f) => f.kind === kind)).map((d) => d.name))];
  const parts = handoverPack({
    installed: true,
    certificate: shown('compliance_certificate'),
    serials: devices.length > 0 && devices.every((d) => d.serials.length >= d.quantity),
    without: { manual: without('MANUAL'), warranty: without('WARRANTY'), disposal: without('DISPOSAL') },
    photos: shown('installation_photos'),
    invoice: shown('invoice'),
  });
  return { parts, there: parts.filter((p) => p.there).length };
}

/** What the company writes when it sends a page by hand, ready to copy. */
export const customerPageMessage = (firstName: string, url: string): string => `Hi ${firstName || 'there'}, on this page you can see how far your Bluven order is, tell us whether a day suits you, and find your papers: ${url}`;
export const visitSheetMessage = (v: { installer: string | null; kind: VisitKind; day: Date | null; address: string }, url: string): string =>
  `Hi ${v.installer?.split(' ')[0] || 'there'}, ${v.kind === 'INSTALL' ? 'the installation' : 'the visit'}${v.day ? ` on ${formatDateOnly(v.day)}` : ''} at ${v.address}: everything you need, and a button to tell us whether the day suits you, is on this page: ${url}`;

/** A difference in price as a page shows it to the customer: "+$1,200.00". */
export const pricePlusMinus = (cents: number): string => (cents === 0 ? 'No difference in price' : `${cents > 0 ? '+' : '−'}${formatCents(Math.abs(cents))}`);
