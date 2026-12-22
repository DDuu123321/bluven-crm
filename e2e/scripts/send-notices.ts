// Sends the e-mails customers get by themselves, the way the worker does every minute. The
// end-to-end tests run the application without the worker, so they call this when it is time.
import { systemCtx } from '@bluven/core';
import { createDb } from '@bluven/db';
import { sendCustomerNotices } from '@bluven/integrations';
import { E2E } from '../env';

const db = createDb(E2E.databaseUrl);
const result = await sendCustomerNotices(systemCtx(db, 'Operations e-mail'));
console.log(JSON.stringify(result));
await db.$disconnect();
