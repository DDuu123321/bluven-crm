// Handoff to operations: what has to be in the folder, the push, and operations accepting the
// order or, as the exception, sending it back.
import type { DbOrTx, Prisma, Tx } from '@bluven/db';
import { inTx, nowOf, type Ctx } from '../context';
import { STAGE_LABEL, can, formatAddress, formatCents, fullName, isOrderStaff, isWithOperations } from '../domain';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { newId } from '../ids';
import { addActivity } from './activity';
import { audit } from './audit';
import { confirmDepositReceived } from './deposits';
import { queueNotice } from './notices';
import { managerIds, notifyRoles, notifyUsers } from './notify';
import { lockOrder, lockOrderForStaff, lockOrderForWork, loadOrderState, opsFolderBlockReason, orderHref, syncOrderStage, touchStaffActivity, workBlockReason } from './orders';
import { applyQuoteReading } from './quotelist';
import { CURRENT_DOCUMENT } from './reference';
import { completeSystemTasks } from './timeline';

export interface ChecklistItem {
  /** Stable key: "address", "phone", "quote", "deposit", "rebate" or "doc:<type key>". */
  key: string;
  label: string;
  ok: boolean;
  /** What is there, or what is missing. */
  detail: string;
  /** Set for document items, so the page can link to the right folder. */
  typeId?: string;
}

export interface Checklist {
  items: ChecklistItem[];
  complete: boolean;
}

/**
 * Everything that has to be on file before an order can be pushed: the address, the proposal the
 * customer accepted, the proof of the deposit, whether the job comes with a rebate, and a file
 * in each folder that is marked as required (out of the box the electricity bill, the photos of
 * where the system goes and the photos of the switchboard). Which folders are required is the
 * managers' to set. A phone number is on the list only while there is none.
 */
export async function getHandoffChecklist(db: DbOrTx, orderId: string): Promise<Checklist> {
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      hasRebate: true,
      property: true,
      customer: { select: { _count: { select: { phones: true } } } },
      quotes: { orderBy: { version: 'desc' }, select: { version: true, isAccepted: true, totalCents: true, currency: true, documentId: true, webProposalUrl: true } },
      deposits: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' }, select: { status: true, amountCents: true, method: true, currency: true } },
    },
  });
  const items: ChecklistItem[] = [];

  const p = order.property;
  const addressOk = [p.addressLine1, p.suburb, p.state, p.postcode].every((s) => s.trim() !== '');
  items.push({
    key: 'address',
    label: 'Installation address',
    ok: addressOk,
    detail: addressOk ? formatAddress(p) : 'Street, suburb, state and postcode are all needed.',
  });

  // Nearly everybody has one: only a lead from the website's chat can come with an e-mail address alone.
  if (order.customer._count.phones === 0) {
    items.push({ key: 'phone', label: 'Customer’s phone number', ok: false, detail: 'None on record. Operations has to be able to call the customer.' });
  }

  const accepted = order.quotes.find((q) => q.isAccepted);
  const acceptedHasFile = !!accepted && (!!accepted.documentId || !!accepted.webProposalUrl);
  items.push({
    key: 'quote',
    label: 'Proposal the customer accepted',
    ok: acceptedHasFile,
    detail: accepted
      ? acceptedHasFile
        ? `Version ${accepted.version}${accepted.totalCents !== null ? `, ${formatCents(accepted.totalCents, accepted.currency)}` : ''}`
        : `Version ${accepted.version} has no file yet. Attach the proposal as it went to the customer.`
      : order.quotes.length > 0
        ? 'Say which version the customer accepted.'
        : 'No quote on record yet.',
  });

  const deposit = order.deposits[0];
  items.push({
    key: 'deposit',
    label: 'Proof of the deposit',
    ok: !!deposit,
    detail: deposit
      ? `${formatCents(deposit.amountCents, deposit.currency)}, ${deposit.method === 'GATEWAY' ? 'paid through Pylon' : deposit.method === 'FINANCE' ? 'finance approval on file' : 'payment proof on file'}`
      : 'Not recorded yet.',
  });

  // Operations plans the time after the installation by it: with a rebate there is an application to make.
  items.push({
    key: 'rebate',
    label: 'Rebate',
    ok: order.hasRebate !== null,
    detail: order.hasRebate === null ? 'Say whether this job comes with a rebate.' : order.hasRebate ? 'The job comes with a rebate.' : 'No rebate on this job.',
  });

  const requiredTypes = await db.documentType.findMany({
    where: { isActive: true, isRequiredForHandoff: true, isSystem: false },
    orderBy: { sortOrder: 'asc' },
  });
  if (requiredTypes.length > 0) {
    const counts = await db.document.groupBy({
      by: ['typeId'],
      where: { orderId, ...CURRENT_DOCUMENT, typeId: { in: requiredTypes.map((t) => t.id) } },
      _count: { _all: true },
    });
    const byType = new Map(counts.map((c) => [c.typeId, c._count._all]));
    for (const t of requiredTypes) {
      const n = byType.get(t.id) ?? 0;
      items.push({ key: `doc:${t.key}`, label: t.label, ok: n > 0, detail: n > 0 ? `${n} file${n === 1 ? '' : 's'}` : 'No file yet.', typeId: t.id });
    }
  }
  return { items, complete: items.every((i) => i.ok) };
}

/** What operations receives. Stored with the package so later edits do not rewrite history. */
export interface HandoffSnapshot {
  generatedAt: string;
  /** `hasRebate` is missing on packages from before the question was asked. */
  order: { id: string; orderNo: string; source: string; leadDetails: unknown; notes: string; hasRebate?: boolean | null };
  owner: { id: string; name: string; email: string } | null;
  customer: { name: string; emails: string[]; phones: string[]; notes: string };
  property: {
    address: string;
    addressLine1: string;
    addressLine2: string;
    suburb: string;
    state: string;
    postcode: string;
    propertyType: string;
    nmi: string;
    retailer: string;
    phase: string;
    roofType: string;
    storeys: string;
    notes: string;
  };
  quote: { version: number; title: string; dcWatts: number | null; storageWh: number | null; totalCents: number | null; depositCents: number | null; currency: string; documentId: string | null } | null;
  /** A signed contract, where one was filed. It is not required. */
  contract: { signedOn: string; documentId: string; source: string } | null;
  /** The deposit as sales recorded it. That the money has arrived is confirmed by operations when they accept. */
  deposit: { amountCents: number; receivedAmountCents: number | null; receivedOn: string | null; method: string; bankReference: string; confirmedBy: string | null; confirmedAt: string | null; currency: string; note?: string } | null;
  documents: { id: string; typeKey: string; typeLabel: string; fileName: string; sizeBytes: number; takenAt: string | null; uploadedAt: string; reused: boolean }[];
  checklist: ChecklistItem[];
}

async function buildSnapshot(tx: Tx, orderId: string, notes: string, now: Date): Promise<HandoffSnapshot> {
  const o = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      owner: { select: { id: true, name: true, email: true } },
      source: { select: { name: true } },
      customer: { include: { emails: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }, phones: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } } },
      property: true,
      quotes: { where: { isAccepted: true }, take: 1 },
      contracts: { where: { voidedAt: null }, take: 1 },
      deposits: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' }, take: 1, include: { decidedBy: { select: { name: true } } } },
      documents: { where: CURRENT_DOCUMENT, include: { type: true }, orderBy: [{ type: { sortOrder: 'asc' } }, { createdAt: 'asc' }] },
    },
  });
  const q = o.quotes[0];
  const c = o.contracts[0];
  const d = o.deposits[0];
  const p = o.property;
  return {
    generatedAt: now.toISOString(),
    order: { id: o.id, orderNo: o.orderNo, source: o.source.name, leadDetails: o.leadDetails, notes, hasRebate: o.hasRebate },
    owner: o.owner,
    customer: { name: fullName(o.customer), emails: o.customer.emails.map((e) => e.email), phones: o.customer.phones.map((ph) => ph.raw), notes: o.customer.notes },
    property: {
      address: formatAddress(p),
      addressLine1: p.addressLine1,
      addressLine2: p.addressLine2,
      suburb: p.suburb,
      state: p.state,
      postcode: p.postcode,
      propertyType: p.propertyType,
      nmi: p.nmi,
      retailer: p.retailer,
      phase: p.phase,
      roofType: p.roofType,
      storeys: p.storeys,
      notes: p.notes,
    },
    quote: q ? { version: q.version, title: q.title, dcWatts: q.dcWatts, storageWh: q.storageWh, totalCents: q.totalCents, depositCents: q.depositCents, currency: q.currency, documentId: q.documentId } : null,
    contract: c ? { signedOn: c.signedOn.toISOString().slice(0, 10), documentId: c.documentId, source: c.source } : null,
    deposit: d
      ? {
          amountCents: d.amountCents,
          receivedAmountCents: d.receivedAmountCents,
          receivedOn: d.receivedOn ? d.receivedOn.toISOString().slice(0, 10) : null,
          method: d.method,
          bankReference: d.bankReference,
          confirmedBy: d.decidedBy?.name ?? null,
          confirmedAt: d.decidedAt?.toISOString() ?? null,
          currency: d.currency,
          note: d.note,
        }
      : null,
    documents: o.documents.map((doc) => ({
      id: doc.id,
      typeKey: doc.type.key,
      typeLabel: doc.type.label,
      fileName: doc.fileName,
      sizeBytes: doc.sizeBytes,
      takenAt: doc.takenAt?.toISOString() ?? null,
      uploadedAt: doc.createdAt.toISOString(),
      reused: doc.source === 'REUSED',
    })),
    checklist: (await getHandoffChecklist(tx, orderId)).items,
  };
}

const rebateWords = (hasRebate: boolean): string => (hasRebate ? 'the job comes with a rebate' : 'no rebate on this job');

/** Records whether the job comes with a rebate, inside the caller's transaction. Says nothing when it was already so. */
async function writeHasRebate(tx: Tx, ctx: Ctx, order: { id: string; orderNo: string; customerId: string }, hasRebate: boolean): Promise<void> {
  const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { hasRebate: true } });
  if (current.hasRebate === hasRebate) return;
  await tx.order.update({ where: { id: order.id }, data: { hasRebate } });
  // The first answer is part of filling in the hand-over. A changed one is news for whoever read the old one.
  if (current.hasRebate !== null) {
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: `Rebate changed: ${rebateWords(hasRebate)}` });
  }
  await audit(tx, ctx, {
    action: 'order.has_rebate',
    entityType: 'Order',
    entityId: order.id,
    orderId: order.id,
    customerId: order.customerId,
    summary: `${order.orderNo}: ${rebateWords(hasRebate)}`,
    before: { hasRebate: current.hasRebate },
    after: { hasRebate },
  });
}

/**
 * Saves what sales wants operations to know before the push: the notes, and whether the job
 * comes with a rebate. Both travel with the next push. Leaving `hasRebate` out keeps it as it is.
 */
export async function updateHandoffNotes(ctx: Ctx, input: { orderId: string; notes: string; hasRebate?: boolean }): Promise<void> {
  const notes = input.notes.trim().slice(0, 5000);
  await inTx(ctx.db, async (tx) => {
    const order = await lockOrderForWork(tx, ctx, input.orderId);
    if (input.hasRebate !== undefined) await writeHasRebate(tx, ctx, order, input.hasRebate);
    const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { handoffNotes: true } });
    if (current.handoffNotes === notes) return;
    await tx.order.update({ where: { id: order.id }, data: { handoffNotes: notes } });
    await audit(tx, ctx, {
      action: 'order.handoff_notes',
      entityType: 'Order',
      entityId: order.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: updated notes for operations`,
      before: { handoffNotes: current.handoffNotes },
      after: { handoffNotes: notes },
    });
  });
}

/**
 * Corrects whether the job comes with a rebate: the salesperson or a manager while the order is
 * theirs to work on, operations while it is with them. What follows the installation goes by
 * it. Once a rebate is marked as applied for, that has to be taken back first.
 */
export async function setHasRebate(ctx: Ctx, input: { orderId: string; hasRebate: boolean }): Promise<void> {
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await loadOrderState(tx, input.orderId);
    if (!order) throw new NotFoundError('Order not found.');
    if (ctx.actor.kind === 'user') {
      const staff = isOrderStaff(ctx.actor, order);
      const ops = can(ctx.actor, 'ops.handoffs') && !!order.firstPushedAt;
      if (!staff && !ops) throw new NotFoundError('Order not found.');
      const staffReason = staff ? workBlockReason(order) : null;
      const opsReason = ops ? opsFolderBlockReason(order) : null;
      if (!(staff && !staffReason) && !(ops && !opsReason)) throw new ConflictError((staff ? staffReason : opsReason)!);
    }
    if (!input.hasRebate && (await tx.opsJob.findFirst({ where: { orderId: order.id, rebateAppliedAt: { not: null } }, select: { orderId: true } }))) {
      throw new ConflictError('The rebate for this job is marked as applied for. Take that back first.');
    }
    await writeHasRebate(tx, ctx, order, input.hasRebate);
  });
}

/**
 * Sends the order to operations. Requires the deposit to be on record and the folder to be
 * complete. Whether the job comes with a rebate can be said with the push itself.
 */
export async function pushOrder(ctx: Ctx, input: { orderId: string; notes?: string; hasRebate?: boolean }): Promise<{ version: number }> {
  return inTx(ctx.db, async (tx) => {
    const order = await lockOrderForStaff(tx, ctx, input.orderId);
    if (order.sideState === 'ON_HOLD') throw new ConflictError('Take the order off hold before pushing it to operations.');
    if (order.sideState !== 'NONE') throw new ConflictError(`This order is ${order.sideState === 'LOST' ? 'marked as lost' : 'cancelled'}.`);
    if (order.stage === 'PUSHED') throw new ConflictError('This order is already with operations.');
    if (isWithOperations(order.stage)) throw new ConflictError('Operations has already accepted this order.');
    if (input.hasRebate !== undefined) await writeHasRebate(tx, ctx, order, input.hasRebate);
    const checklist = await getHandoffChecklist(tx, order.id);
    if (!checklist.complete) {
      const open = checklist.items.filter((i) => !i.ok);
      // The one thing that is answered in the form that pushes: the message belongs on its field.
      if (open.length === 1 && open[0]!.key === 'rebate') throw new ValidationError('Say whether this job comes with a rebate.', { hasRebate: 'Choose one. Operations plans what follows the installation by it.' });
      throw new ValidationError(`Not ready to push yet. Still missing: ${open.map((i) => i.label).join(', ')}.`);
    }
    if (order.stage !== 'DEPOSIT_PAID' && order.stage !== 'RETURNED') {
      throw new ConflictError(`An order in stage “${STAGE_LABEL[order.stage]}” cannot be pushed.`);
    }

    const now = nowOf(ctx);
    const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { handoffNotes: true } });
    const notes = input.notes === undefined ? current.handoffNotes : input.notes.trim().slice(0, 5000);
    const last = await tx.handoffPackage.findFirst({ where: { orderId: order.id }, orderBy: { version: 'desc' }, select: { version: true } });
    const version = (last?.version ?? 0) + 1;
    const snapshot = await buildSnapshot(tx, order.id, notes, now);
    const id = newId('hof');
    await tx.handoffPackage.create({
      data: {
        id,
        orderId: order.id,
        version,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        notes,
        pushedById: ctx.actor.kind === 'user' ? ctx.actor.id : null,
        pushedAt: now,
      },
    });
    await tx.order.update({
      where: { id: order.id },
      data: { handoffNotes: notes, pushedAt: now, firstPushedAt: order.firstPushedAt ?? now },
    });
    const summary = version === 1 ? 'Pushed to operations' : `Pushed to operations again (submission ${version})`;
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, body: notes, payload: { handoffId: id, version } });
    await touchStaffActivity(tx, ctx, order);
    // Pushing again is what the task from operations' refusal or return asked for.
    await completeSystemTasks(tx, ctx, order.id, ['RETURNED']);
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'handoff.push',
      entityType: 'HandoffPackage',
      entityId: id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`,
      after: { version, notes, hasRebate: snapshot.order.hasRebate ?? null, documents: snapshot.documents.length },
    });
    await notifyRoles(tx, ctx, ['OPS'], {
      type: 'handoff.pushed',
      title: version === 1 ? `New order ready: ${order.orderNo}` : `${order.orderNo} has been resubmitted`,
      body: `${snapshot.customer.name}, ${snapshot.property.address}`,
      href: `/ops/orders/${order.id}`,
      orderId: order.id,
    });
    return { version };
  });
}

function requireOps(ctx: Ctx) {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor, 'ops.handoffs')) throw new ForbiddenError('Only operations can accept or refuse an order.');
  return ctx.actor;
}

/**
 * Operations takes the order on, and in doing so confirms that the deposit has arrived: they
 * are the ones who can see the account. The first time an order is accepted the customer gets
 * the welcome e-mail and the record operations works in is made; finance is told about the
 * deposit. This is where the sale is made.
 */
export async function acceptHandoff(ctx: Ctx, input: { orderId: string; depositReceived: boolean }): Promise<void> {
  const actor = requireOps(ctx);
  if (!input.depositReceived) {
    throw new ValidationError('Confirm that the deposit has arrived before you accept. If it has not, the order waits here until it has.', {
      depositReceived: 'Check the account first.',
    });
  }
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await loadOrderState(tx, input.orderId);
    if (!order || !order.firstPushedAt) throw new NotFoundError('Order not found.');
    if (order.sideState !== 'NONE') throw new ConflictError(`This order is ${order.sideState === 'CANCELLED' ? 'cancelled' : 'not active'}.`);
    const pkg = await tx.handoffPackage.findFirst({ where: { orderId: order.id, decision: 'PENDING' } });
    if (!pkg) throw new ConflictError('This order is not waiting for a decision from operations.');
    const now = nowOf(ctx);
    await tx.handoffPackage.update({ where: { id: pkg.id }, data: { decision: 'ACCEPTED', decidedById: actor.id, decidedAt: now, acceptedAt: now } });
    await tx.order.update({ where: { id: order.id }, data: { handedOverAt: now } });
    const first = !(await tx.opsJob.findUnique({ where: { orderId: order.id }, select: { orderId: true } }));
    if (first) await tx.opsJob.create({ data: { orderId: order.id, createdAt: now, updatedById: actor.id } });
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary: 'Accepted by operations', payload: { handoffId: pkg.id } });
    await confirmDepositReceived(tx, ctx, order);
    await completeSystemTasks(tx, ctx, order.id, ['RETURNED']);
    await syncOrderStage(tx, ctx, order.id);
    // What the customer bought, as the quote was read: an empty list is written from it, a list that reads differently is to be checked.
    // A job accepted again after it went back to sales forgets what its list was last checked against, and a list it has is
    // checked against the new submission's quote, whatever it reads.
    await applyQuoteReading(tx, ctx, order.id, first ? {} : { acceptedAgain: pkg.version });
    await audit(tx, ctx, {
      action: 'handoff.accept',
      entityType: 'HandoffPackage',
      entityId: pkg.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: accepted by operations`,
      before: { decision: 'PENDING' },
      after: { decision: 'ACCEPTED' },
    });
    await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], {
      type: 'handoff.accepted',
      title: `${order.orderNo} was accepted by operations`,
      body: 'The deposit is confirmed. Operations arrange the installation with the customer from here.',
      href: orderHref(order.id),
      orderId: order.id,
    });
    // Once per order: a customer whose order came back and was accepted again has been welcomed.
    if (first) {
      await queueNotice(tx, ctx, order.id, 'WELCOME');
      // The first thing to do with a new job, and the one with the longest wait. Shown in the CRM
      // only, and to the person who accepted as well: it is their reminder as much as anyone's.
      await notifyRoles(tx, ctx, ['OPS'], {
        type: 'ops.ca_due',
        title: `${order.orderNo}: apply for the connection approval`,
        body: 'The order is accepted. Apply to the network, or mark on the job that this one does not need it.',
        href: `/ops/orders/${order.id}#job`,
        orderId: order.id,
        inAppOnly: true,
        includeActor: true,
      });
    }
  });
}

/**
 * The order goes back to sales with a reason. Before it is accepted this is operations' other
 * answer to a push: they refuse it, and sales sorts it out and pushes again, or cancels. After it
 * is accepted, and until the installation is done, it is for the cases operations cannot settle
 * themselves: the customer cannot be reached, or something needs the salesperson. A file that is
 * missing is asked for by operations directly.
 */
export async function returnHandoff(ctx: Ctx, input: { orderId: string; reason: string; missing?: string[] }): Promise<void> {
  const actor = requireOps(ctx);
  const reason = input.reason.trim().slice(0, 2000);
  await inTx(ctx.db, async (tx) => {
    await lockOrder(tx, input.orderId);
    const order = await loadOrderState(tx, input.orderId);
    if (!order || !order.firstPushedAt) throw new NotFoundError('Order not found.');
    if (order.sideState !== 'NONE') throw new ConflictError(`This order is ${order.sideState === 'CANCELLED' ? 'cancelled' : 'not active'}.`);
    const pkg = await tx.handoffPackage.findFirst({ where: { orderId: order.id }, orderBy: { version: 'desc' } });
    const accepted = pkg?.decision === 'ACCEPTED';
    if (!reason) throw new ValidationError(accepted ? 'Say why sales is needed.' : 'Say why the order is refused.', { reason: 'Give a reason.' });
    if (accepted && order.stage !== 'IN_PROGRESS') throw new ConflictError('The installation is done. This order can no longer go back to sales.');
    if (!pkg || (pkg.decision !== 'PENDING' && !accepted)) throw new ConflictError('This order is not with operations.');
    const now = nowOf(ctx);
    const known = new Set((pkg.snapshot as unknown as HandoffSnapshot).checklist?.map((i) => i.key) ?? []);
    const missing = [...new Set(input.missing ?? [])].filter((k) => known.has(k));
    await tx.handoffPackage.update({
      where: { id: pkg.id },
      data: { decision: 'RETURNED', decidedById: actor.id, decidedAt: now, returnReason: reason, returnMissing: missing },
    });
    // The ball is back with sales: the idle clock starts now.
    await tx.order.update({
      where: { id: order.id },
      data: { returnedAt: now, returnCount: { increment: 1 }, lastStaffActivityAt: now, idleLevel: 0 },
    });
    await tx.task.create({
      data: {
        id: newId('tsk'),
        orderId: order.id,
        assigneeId: order.ownerId,
        title: `${accepted ? 'Returned' : 'Refused'} by operations: sort it out and push again`,
        notes: reason,
        dueAt: now,
        kind: 'RETURNED',
        remindedAt: now,
        createdAt: now,
      },
    });
    const summary = accepted ? 'Returned by operations after they had accepted it' : 'Refused by operations';
    await addActivity(tx, ctx, { customerId: order.customerId, orderId: order.id, type: 'HANDOFF', summary, body: reason, payload: { handoffId: pkg.id, missing } });
    await syncOrderStage(tx, ctx, order.id);
    await audit(tx, ctx, {
      action: 'handoff.return',
      entityType: 'HandoffPackage',
      entityId: pkg.id,
      orderId: order.id,
      customerId: order.customerId,
      summary: `${order.orderNo}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`,
      before: { decision: pkg.decision },
      after: { decision: 'RETURNED', reason, missing },
    });
    await notifyUsers(tx, ctx, [order.ownerId, ...(await managerIds(tx))], {
      type: 'handoff.returned',
      title: `${order.orderNo} was ${accepted ? 'returned' : 'refused'} by operations`,
      body: reason,
      href: orderHref(order.id),
      orderId: order.id,
    });
  });
}
