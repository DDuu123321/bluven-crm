// Gives an order a proposal that has not gone to the customer yet, through the application's own
// services: the job is opened if it is not, and a version is recorded with its file. Proposals
// come in from Pylon; a test that is about what a salesperson does with one gets it with one call.
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { createQuote, openJob, stageUpload, userCtx } from '@bluven/core';
import { createDb } from '@bluven/db';
import { E2E, type E2EState } from '../env';

const orderId = process.argv[2];
const who = process.argv[3] ?? 'sam';
if (!orderId || (who !== 'sam' && who !== 'alex')) throw new Error('Usage: draft-quote.ts <orderId> [sam|alex]');
const pdf = (label: string): Buffer => Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);

const db = createDb(E2E.databaseUrl);
const state = JSON.parse(readFileSync(E2E.stateFile, 'utf8')) as E2EState;
const u = await db.user.findUniqueOrThrow({ where: { email: state.users[who].email } });
const sales = userCtx(db, { id: u.id, name: u.name, email: u.email, roles: u.roles });

if (!(await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { openedAt: true } })).openedAt) {
  const origin = await db.leadOrigin.findFirstOrThrow({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
  await openJob(sales, { orderId, leadOriginId: origin.id });
}
const quote = await createQuote(sales, { orderId, title: '6.6 kW', dcWatts: 6600, storageWh: null, totalCents: 900_000, depositCents: 90_000, file: await stageUpload(Readable.from([pdf(`proposal ${orderId}`)]), 'proposal.pdf'), notes: '' });
console.log(JSON.stringify(quote));
await db.$disconnect();
