// Makes the CRM's invoices in Xero once, and takes out those that were voided, the way the worker
// does every minute. The end-to-end tests run the application without the worker, so they call this
// when they want it to happen. An argument sets the clock forward by that many minutes, for what is
// due later.
import { systemCtx } from '@bluven/core';
import { createDb } from '@bluven/db';
import { syncXeroInvoices } from '@bluven/integrations';
import { E2E } from '../env';

const later = Number(process.argv[2] ?? 0) * 60_000;
const db = createDb(E2E.databaseUrl);
const run = await syncXeroInvoices(systemCtx(db, 'Xero', () => new Date(Date.now() + later)));
console.log(JSON.stringify(run));
await db.$disconnect();
