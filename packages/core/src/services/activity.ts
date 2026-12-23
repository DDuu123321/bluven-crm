import type { ActivityType, DbOrTx, Prisma } from '@bluven/db';
import { actorId, actorLabel, nowOf, type Ctx } from '../context';
import { newId } from '../ids';

export interface ActivityInput {
  /** Null only together with a request whose customer is not known yet. */
  customerId: string | null;
  orderId?: string | null;
  /** The customer's request it was done for or said about. */
  requestId?: string | null;
  type: ActivityType;
  /** One line shown in the timeline. */
  summary: string;
  /** Longer free text, e.g. the note itself. */
  body?: string;
  payload?: unknown;
  /** When it happened. Defaults to now. */
  occurredAt?: Date;
  /** Operations' side of the order: the salesperson does not read it. */
  opsSide?: boolean;
}

/** Adds one entry to the customer timeline. */
export async function addActivity(db: DbOrTx, ctx: Ctx, a: ActivityInput): Promise<string> {
  const id = newId('act');
  const now = nowOf(ctx);
  await db.activity.create({
    data: {
      id,
      customerId: a.customerId,
      orderId: a.orderId ?? null,
      requestId: a.requestId ?? null,
      type: a.type,
      occurredAt: a.occurredAt ?? now,
      actorId: actorId(ctx),
      actorLabel: ctx.actor.kind === 'user' ? '' : actorLabel(ctx),
      summary: a.summary.slice(0, 500),
      body: a.body ?? '',
      payload: (a.payload === undefined ? {} : JSON.parse(JSON.stringify(a.payload))) as Prisma.InputJsonValue,
      opsSide: a.opsSide ?? false,
      createdAt: now,
    },
  });
  return id;
}
