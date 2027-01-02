// Gives an order the kind of number that orders had before they began with their state, so that a
// test can look at what finance does with those. In the CRM no order gets such a number any more.
import { createDb } from '@bluven/db';
import { E2E } from '../env';

const [orderId, orderNo] = process.argv.slice(2);
if (!orderId || !orderNo) throw new Error('Usage: old-number.ts <orderId> <number>');

const db = createDb(E2E.databaseUrl);
await db.order.update({ where: { id: orderId }, data: { orderNo, orderNoByHand: false } });
await db.formerOrderNo.deleteMany({ where: { orderId } });
console.log(JSON.stringify({ ok: true }));
await db.$disconnect();
