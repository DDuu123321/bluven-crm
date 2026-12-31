// Sends the e-mails customers get by themselves, the way the worker does every minute. The
// end-to-end tests run the application without the worker, so they call this when it is time.
// An e-mail that follows a step waits some minutes for the step to stand: with a number, the
// run is made as if that many minutes had passed.
import { systemCtx } from '@bluven/core';
import { createDb } from '@bluven/db';
import { sendCustomerNotices } from '@bluven/integrations';
import { E2E } from '../env';

const db = createDb(E2E.databaseUrl);
const later = Number(process.argv[2] ?? 0) * 60_000;
const result = await sendCustomerNotices(systemCtx(db, 'Operations e-mail', () => new Date(Date.now() + later)));
console.log(JSON.stringify(result));
await db.$disconnect();
