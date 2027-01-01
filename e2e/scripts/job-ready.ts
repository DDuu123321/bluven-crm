// Takes a new enquiry all the way to a job that waits for its day, through the application's own
// services: the enquiry arrives and is given to Alex, the order is sold and pushed (push-order.ts),
// operations accept it, and what the job needs is counted onto a shelf of its own and listed on
// the job, where the CRM keeps it. A test about the schedule gets there with one call. Without a
// warehouse and items it stops at the acceptance: nothing is listed on the job then.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { SOURCE_KEY, acceptHandoff, assignOrders, createEquipment, createWarehouse, ingestLeads, orderStatuses, recordStockCount, setJobEquipment, systemCtx, userCtx } from '@bluven/core';
import { createDb } from '@bluven/db';
import { E2E, type E2EState } from '../env';

const [leadJson, place, ...items] = process.argv.slice(2);
if (!leadJson || (place && items.length === 0)) throw new Error('Usage: job-ready.ts <lead as JSON> [<warehouse> <item> [<item> …]]');

const db = createDb(E2E.databaseUrl);
const state = JSON.parse(readFileSync(E2E.stateFile, 'utf8')) as E2EState;
const person = async (who: keyof E2EState['users']) => {
  const u = await db.user.findUniqueOrThrow({ where: { email: state.users[who].email } });
  return { id: u.id, name: u.name, email: u.email, roles: u.roles };
};
const [manager, alex, operations] = [await person('manager'), await person('alex'), await person('ops')];

const website = await db.leadSource.findUniqueOrThrow({ where: { key: SOURCE_KEY.bluven } });
const received = (await ingestLeads(systemCtx(db, 'Bluven website'), [JSON.parse(leadJson)], { sourceId: website.id, requireExternalId: true })).results[0];
if (!received?.ok || !received.id) throw new Error(`The enquiry was not accepted: ${received?.error ?? 'no result'}`);
const orderId = received.id;
await assignOrders(userCtx(db, manager), { orderIds: [orderId], ownerId: alex.id });
await db.$disconnect();

// Sold and pushed the way every other test gets there.
execFileSync('pnpm', ['exec', 'tsx', 'scripts/push-order.ts', orderId, 'alex'], { env: process.env, stdio: 'pipe' });

const again = createDb(E2E.databaseUrl);
const ops = userCtx(again, operations);
await acceptHandoff(ops, { orderId, depositReceived: true });
// One of each item, on a shelf of the test's own, so that what other files left in stock does not matter.
// An item is a battery when its name says so, and a panel otherwise.
const warehouseId = place ? ((await again.warehouse.findFirst({ where: { name: place }, select: { id: true } }))?.id ?? (await createWarehouse(ops, { name: place })).id) : '';
for (const item of items) {
  const category = /battery/i.test(item) ? 'BATTERY' : 'PANEL';
  const equipmentId = (await again.equipment.findFirst({ where: { name: item }, select: { id: true } }))?.id ?? (await createEquipment(ops, { category, name: item, priceCents: 14_000, weightGrams: 20_000 })).id;
  const kept = await again.jobEquipment.aggregate({ where: { equipmentId, stockWarehouseId: warehouseId }, _sum: { fromStock: true } });
  await recordStockCount(ops, { warehouseId, counts: [{ equipmentId, counted: (kept._sum.fromStock ?? 0) + 1 }], takeBackKept: false });
  await setJobEquipment(ops, { orderId, equipmentId, quantity: 1 });
}
const status = (await orderStatuses(again, [orderId], new Date())).get(orderId)!.key;
const order = await again.order.findUniqueOrThrow({ where: { id: orderId }, select: { orderNo: true } });
console.log(JSON.stringify({ orderId, orderNo: order.orderNo, status }));
await again.$disconnect();
