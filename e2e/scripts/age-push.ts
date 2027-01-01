// Moves the moment an order was pushed to operations into the past, as if it had been waiting to
// be accepted since then. How long operations may take is counted in working days, and a test
// cannot wait for them.
import { createDb } from '@bluven/db';
import { E2E } from '../env';

const [orderId, days] = [process.argv[2], Number(process.argv[3])];
if (!orderId || !Number.isInteger(days) || days < 1) throw new Error('Usage: age-push.ts <orderId> <days ago>');

const db = createDb(E2E.databaseUrl);
const order = await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { pushedAt: true } });
if (!order.pushedAt) throw new Error('This order has not been pushed.');
const pushedAt = new Date(order.pushedAt.getTime() - days * 86_400_000);
await db.order.update({ where: { id: orderId }, data: { pushedAt } });
await db.handoffPackage.updateMany({ where: { orderId, decision: 'PENDING' }, data: { pushedAt } });
console.log(JSON.stringify({ ok: true }));
await db.$disconnect();
