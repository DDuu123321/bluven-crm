// Counts one item on a warehouse's shelf through the application's own services, as operations
// do on the warehouse page. The catalogue entry and the warehouse are made first if they are not
// there, so a test that is about something else has stock to work with after one call, whichever
// files ran before it.
import { readFileSync } from 'node:fs';
import { createEquipment, createWarehouse, recordStockCount, userCtx } from '@bluven/core';
import { createDb } from '@bluven/db';
import { E2E, type E2EState } from '../env';

const [item, place, units] = [process.argv[2], process.argv[3], Number(process.argv[4])];
if (!item || !place || !Number.isInteger(units) || units < 0) throw new Error('Usage: count-shelf.ts <item> <warehouse> <units>');

const db = createDb(E2E.databaseUrl);
const state = JSON.parse(readFileSync(E2E.stateFile, 'utf8')) as E2EState;
const u = await db.user.findUniqueOrThrow({ where: { email: state.users.ops.email } });
const ops = userCtx(db, { id: u.id, name: u.name, email: u.email, roles: u.roles });

const equipmentId = (await db.equipment.findFirst({ where: { name: item }, select: { id: true } }))?.id ?? (await createEquipment(ops, { category: 'INVERTER', name: item, priceCents: 90_000, weightGrams: 15_000 })).id;
const warehouseId = (await db.warehouse.findFirst({ where: { name: place }, select: { id: true } }))?.id ?? (await createWarehouse(ops, { name: place })).id;
await recordStockCount(ops, { warehouseId, counts: [{ equipmentId, counted: units }], takeBackKept: false });
console.log(JSON.stringify({ counted: units }));
await db.$disconnect();
