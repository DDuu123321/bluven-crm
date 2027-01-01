// Puts units of an item on a warehouse's shelf behind the CRM's back, the way stock stood there
// before the CRM kept what is free for the jobs that wait: it is written straight into the
// record, so that no step of the application has looked at it yet. A test can then see that the
// background process finds it (serve-jobs.ts).
import { loadStockBalances, newId, stockKey } from '@bluven/core';
import { createDb } from '@bluven/db';
import { E2E } from '../env';

const [item, place, units] = [process.argv[2], process.argv[3], Number(process.argv[4])];
if (!item || !place || !Number.isInteger(units) || units <= 0) throw new Error('Usage: shelve-unseen.ts <item> <warehouse> <units>');

const db = createDb(E2E.databaseUrl);
const equipment = await db.equipment.findFirstOrThrow({ where: { name: item }, select: { id: true } });
const warehouse = await db.warehouse.findFirstOrThrow({ where: { name: place }, select: { id: true } });
const onShelf = (await loadStockBalances(db, { equipmentIds: [equipment.id], warehouseId: warehouse.id })).get(stockKey(equipment.id, warehouse.id))?.onShelf ?? 0;
await db.stockMovement.create({
  data: { id: newId('stk'), equipmentId: equipment.id, warehouseId: warehouse.id, reason: 'COUNT', quantity: units, counted: onShelf + units, note: 'On the shelf from before.' },
});
console.log(JSON.stringify({ onShelf: onShelf + units }));
await db.$disconnect();
