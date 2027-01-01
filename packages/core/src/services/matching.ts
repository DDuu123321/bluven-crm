// The lines of jobs' lists that wait for their catalogue entry. A line is matched when the list is
// written from the quote; one whose entry was not in the catalogue then is looked at again every
// time the catalogue gets an entry, a name changes, or a shelf is counted, and every few minutes
// besides. So nobody has to go back to a job to say what the catalogue says by now.
import type { Db } from '@bluven/db';
import { inTx, systemCtx, type Ctx } from '../context';
import { entryFor } from '../domain';
import { audit } from './audit';
import { lockJobs, noteOnJobs, times } from './joblist';
import { itemsWaitedFor, keepStockForJobs } from './stockkeep';
import { supplyStates } from './supply';

/** Lines of jobs being arranged that are goods, and that nobody and nothing has matched. */
const WAITING = { kind: 'GOODS', equipmentId: null, matchByHand: false, order: { stage: 'IN_PROGRESS', sideState: 'NONE', opsJob: { is: { supplyTracked: true } } } } as const;

/**
 * Matches the lines that wait for their catalogue entry, where the line's words are one entry (see
 * entryFor) the job does not have yet, and keeps what is free in stock for them. A line a person
 * took off its entry is left alone. Returns how many lines were matched, and how many units were
 * kept for them. Called after the step that changed the catalogue has been written. An error here is logged and not passed on: that step is
 * done, and the lines are looked at again the next time.
 */
export async function matchWaitingLines(ctx: Ctx): Promise<{ matched: number; kept: number }> {
  const nothing = { matched: 0, kept: 0 };
  try {
    const waiting = await ctx.db.jobEquipment.findMany({ where: WAITING, select: { id: true, orderId: true, text: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1000 });
    if (waiting.length === 0) return nothing;
    const catalogue = await ctx.db.equipment.findMany({ where: { isActive: true }, select: { id: true, name: true, model: true, isActive: true } });
    const found = waiting.flatMap((line) => {
      const entry = entryFor(line.text, catalogue);
      return entry ? [{ ...line, entry }] : [];
    });
    if (found.length === 0) return nothing;
    const system = systemCtx(ctx.db, 'System', ctx.now);
    const matched: string[] = [];
    for (const orderId of [...new Set(found.map((f) => f.orderId))]) {
      await inTx(ctx.db, async (tx) => {
        await lockJobs(tx, [orderId]);
        const before = await supplyStates(tx, [orderId]);
        const said: string[] = [];
        for (const f of found.filter((x) => x.orderId === orderId)) {
          // Read again now that the job is locked. The list holds each entry once.
          const line = await tx.jobEquipment.findFirst({ where: { ...WAITING, id: f.id, text: f.text }, select: { quantity: true } });
          if (!line || (await tx.jobEquipment.findUnique({ where: { orderId_equipmentId: { orderId, equipmentId: f.entry.id } }, select: { id: true } }))) continue;
          await tx.jobEquipment.update({ where: { id: f.id }, data: { equipmentId: f.entry.id } });
          said.push(`In the catalogue as ${f.entry.name}: ${times(line.quantity, f.text)}`);
          matched.push(f.entry.id);
        }
        if (said.length === 0) return;
        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { orderNo: true, customerId: true } });
        await noteOnJobs(tx, system, [{ orderId, summary: 'Matched to the catalogue', body: said.join('\n') }], before);
        await audit(tx, system, { action: 'ops.line_matched', entityType: 'OpsJob', entityId: orderId, orderId, customerId: order.customerId, summary: `${order.orderNo}: lines matched to the catalogue`, after: { matched: said } });
      });
    }
    const { units } = await keepStockForJobs(ctx, matched);
    return { matched: matched.length, kept: units };
  } catch (e) {
    console.error('[stock] the lines that wait for the catalogue were not looked at', e);
    return nothing;
  }
}

/**
 * What the background process does every few minutes: the lines that wait for the catalogue are
 * matched, and what is free in stock is kept for the jobs that wait for it. Each step that moves
 * goods does the same at once for its own items; this catches what such a step did not get to, and
 * the jobs and the stock from before the CRM did it by itself.
 */
export async function serveWaitingJobs(base: Ctx | Db): Promise<{ matched: number; kept: number }> {
  const ctx: Ctx = 'actor' in base ? base : systemCtx(base);
  const { matched, kept } = await matchWaitingLines(ctx);
  const { units } = await keepStockForJobs(ctx, await itemsWaitedFor(ctx.db));
  return { matched, kept: kept + units };
}
