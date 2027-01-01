// Runs the background process's round of the goods once, as it does every few minutes: lines that
// wait to be matched are matched to the catalogue where there is no doubt, and what is free in
// stock is kept for the jobs that wait for it.
import { serveWaitingJobs } from '@bluven/core';
import { createDb } from '@bluven/db';
import { E2E } from '../env';

const db = createDb(E2E.databaseUrl);
console.log(JSON.stringify(await serveWaitingJobs(db)));
await db.$disconnect();
