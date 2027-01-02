// The ledger of the stock. Every time goods come onto a shelf or leave it a row is written here, and
// nowhere else: what is on a shelf is what its rows add up to. A row is never changed and never
// deleted. A step that is taken back writes another row, with the opposite sign, that names the one
// it takes back.
import type { Prisma, Tx } from '@bluven/db';
import { actorId, nowOf, type Ctx } from '../context';
import type { StockReason } from '../domain';
import { newId } from '../ids';

export interface LedgerEntry {
  equipmentId: string;
  warehouseId: string;
  reason: StockReason;
  /** Units onto the shelf (positive) or off it (negative). A count that found what was on record has 0. */
  quantity: number;
  /** The job goods left for. Only for goods that left for one. */
  orderId?: string | null;
  /** For a count: what was on the shelf. */
  counted?: number;
  note?: string;
  /** The number of the paper it goes by, such as that of the purchase order. */
  document?: string;
  purchaseOrderLineId?: string | null;
  transferId?: string | null;
  /** The row this one takes back. */
  reversesId?: string | null;
  /** The day it happened, where somebody entered one. */
  happenedOn?: Date | null;
}

/** Writes rows of the ledger, all at one moment. Run with the items locked. */
export async function book(tx: Tx, ctx: Ctx, entries: readonly LedgerEntry[], at: Date = nowOf(ctx)): Promise<void> {
  for (const { counted, note = '', document = '', orderId = null, purchaseOrderLineId = null, transferId = null, reversesId = null, happenedOn = null, ...e } of entries) {
    await tx.stockMovement.create({ data: { id: newId('stk'), ...e, orderId, counted: counted ?? null, note, document, purchaseOrderLineId, transferId, reversesId, happenedOn, createdAt: at, createdById: actorId(ctx) } });
  }
}

/** The rows that stand: they take nothing back, and nothing took them back. */
export const STANDING = { reversesId: null, reversedBy: null } as const satisfies Prisma.StockMovementWhereInput;

type Booked = { id: string; equipmentId: string; warehouseId: string; reason: string; quantity: number; orderId: string | null; note: string; document: string; purchaseOrderLineId: string | null; transferId: string | null };

/**
 * Takes rows back: each gets one beside it with the opposite sign. The goods are where they were,
 * held for the job they were held for. Without a note of its own, it says what the row it takes back says.
 */
export async function takeBack(tx: Tx, ctx: Ctx, rows: readonly Booked[], note?: string): Promise<void> {
  await book(
    tx,
    ctx,
    rows.map((r) => ({ equipmentId: r.equipmentId, warehouseId: r.warehouseId, reason: r.reason as StockReason, quantity: -r.quantity, orderId: r.orderId, document: r.document, purchaseOrderLineId: r.purchaseOrderLineId, transferId: r.transferId, reversesId: r.id, note: note ?? r.note })),
  );
}

/**
 * Takes back what a line of a purchase order, or goods brought over, put onto a shelf or took off it.
 * Of a line of a purchase order that was split after it had come in, what it has come to: what it
 * brought, less what was passed to another line, or what was passed to it. The latest goes first, so
 * that no balance on the way down is one there never was.
 */
export async function takeBackOf(tx: Tx, ctx: Ctx, of: { purchaseOrderLineId: string } | { transferId: string; reason: 'MOVED_OUT' | 'MOVED_IN' }, note?: string): Promise<void> {
  const rows = await tx.stockMovement.findMany({ where: { ...STANDING, ...('reason' in of ? of : { ...of, reason: { in: ['RECEIVED', 'PASSED'] } }) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  await takeBack(tx, ctx, rows, note);
}
