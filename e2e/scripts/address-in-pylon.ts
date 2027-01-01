// Puts the address of a site on an order the way the CRM keeps it once it has read the project in
// Pylon: beside the property, for a person to confirm. There is no Pylon to read in these tests;
// how it is read is in the unit tests (pylon.test.ts, address.test.ts).
import { createDb } from '@bluven/db';
import { E2E } from '../env';

const [orderId, line1, suburb, state, postcode] = process.argv.slice(2);
if (!orderId || !line1 || !suburb || !state || !postcode) throw new Error('Usage: address-in-pylon.ts <orderId> <street> <suburb> <state> <postcode>');

const db = createDb(E2E.databaseUrl);
await db.order.update({ where: { id: orderId }, data: { siteAddress: { line1, line2: '', suburb, state, postcode } } });
console.log(JSON.stringify({ ok: true }));
await db.$disconnect();
