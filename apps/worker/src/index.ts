// The background process. It owns everything that happens without a person clicking:
// idle reminders, holds that end, task reminders, the day's follow-ups, the reminders after an installation and
// before a supplier is to be paid, stock kept for the jobs that wait for it, notification emails, the e-mails to
// customers, the invoices in Xero and Pylon events.
import { AI_KEY_VARIABLE, AI_PROVIDER_LABEL, getConfig, hostOf, libraryState, listsAreDue, missingOfPair, purgeExpiredSessions, purgePasswordLinks, registerOlderJobs, runDocumentRetention, runFollowUpReminders, runHoldExpiry, runIdleRules, runOperationsReminders, runPurchasingReminders, runTaskReminders, serveWaitingJobs, systemCtx } from '@bluven/core';
import { getDb } from '@bluven/db';
import { PylonClient, assistantModel, createPacer, mailApiFactory, pollPylonEvents, processPylonEvents, pullBluvenLeads, purgePylonEvents, readApprovedLists, readUnreadProjects, reconcilePylonEvents, runAssistantWork, sendCustomerNotices, setAsideCustomerNotices, syncAllMailboxes, syncXeroInvoices, takeInDesignEquipment, takeInPricedComponents, xeroSettings, zohoSettings } from '@bluven/integrations';
import { describeMailSetup, sendDailySummaries, sendNotificationEmails } from './mailer';
import { startScheduler, type Job } from './scheduler';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const db = getDb();
const config = getConfig();
const pylon = config.pylon.apiToken ? new PylonClient({ apiBase: config.pylon.apiBase, apiToken: config.pylon.apiToken }) : null;

const some = (parts: [number, string][]): string | void => {
  const text = parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(', ');
  return text || undefined;
};

const jobs: Job[] = [
  {
    name: 'pylon-events',
    everyMs: 20 * SECOND,
    run: async () => {
      const r = await processPylonEvents(systemCtx(db, 'Pylon'), pylon);
      return some([[r.processed, 'processed'], [r.ignored, 'needed no action'], [r.retrying, 'will be retried'], [r.failed, 'failed']]);
    },
  },
  {
    name: 'task-reminders',
    everyMs: MINUTE,
    run: async () => some([[(await runTaskReminders(db)).reminded, 'task reminders']]),
  },
  {
    name: 'notification-emails',
    everyMs: MINUTE,
    run: async () => {
      const r = await sendNotificationEmails(db);
      const done = some([[r.sent, 'emails sent'], [r.failed, 'emails failed']]);
      return done && r.firstError ? `${done}; the first that failed: ${r.firstError}` : done;
    },
  },
  {
    // One e-mail each morning for the people who chose that over an e-mail per notification.
    name: 'daily-summaries',
    everyMs: 10 * MINUTE,
    run: async () => {
      const r = await sendDailySummaries(db);
      return some([[r.sent, 'daily summaries sent'], [r.failed, 'daily summaries failed']]);
    },
  },
  {
    name: 'idle-rules',
    everyMs: 10 * MINUTE,
    run: async () => {
      const r = await runIdleRules(db);
      return some([[r.ownerReminders, 'salesperson reminders'], [r.managerReminders, 'manager reminders'], [r.returnedToPool, 'orders returned to the pool']]);
    },
  },
  {
    name: 'hold-expiry',
    everyMs: 10 * MINUTE,
    run: async () => some([[(await runHoldExpiry(db)).resumed, 'orders taken off hold']]),
  },
  {
    // Once each working morning: how many customers each salesperson is to follow up today.
    name: 'follow-ups',
    everyMs: 10 * MINUTE,
    run: async () => some([[(await runFollowUpReminders(db)).reminded, 'salespeople told of the day’s follow-ups']]),
  },
  {
    // After a job is done: operations is reminded to apply for the rebate, whoever sees the account is told the day
    // before a balance falls due, and a balance that is not paid by its day goes to the salesperson to collect.
    name: 'operations-reminders',
    everyMs: 10 * MINUTE,
    run: async () => {
      const r = await runOperationsReminders(db);
      return some([[r.rebateReminders, 'rebate reminders'], [r.balanceReminders, 'balance reminders'], [r.balancesToSales, 'balances handed to sales']]);
    },
  },
  {
    // Lines of jobs that had no entry in the catalogue are matched once there is one, and free stock is kept for the jobs that wait for it.
    name: 'stock-for-jobs',
    everyMs: 5 * MINUTE,
    run: async () => {
      const r = await serveWaitingJobs(db);
      return some([[r.matched, 'lines matched to the catalogue'], [r.kept, 'units kept for jobs']]);
    },
  },
  {
    // What jobs put in that were done before there was a register of installed equipment.
    name: 'installed-equipment',
    everyMs: 10 * MINUTE,
    run: async () => some([[await registerOlderJobs(systemCtx(db, 'Background process')), 'earlier jobs written into the register of installed equipment']]),
  },
  {
    // Every panel, inverter and battery on the official lists of approved products, for the catalogue. Read once a day.
    name: 'approved-products',
    everyMs: 10 * MINUTE,
    run: async () => {
      if (!listsAreDue(await libraryState(db), new Date())) return undefined;
      try {
        const r = await readApprovedLists(systemCtx(db, 'Approved products'));
        return some([[r.added, 'models added to the catalogue'], [r.recognised, 'entries of the catalogue recognised'], [r.ended, 'models no longer approved']]);
      } catch (e) {
        return `the official lists could not be read: ${e instanceof Error ? e.message : 'unknown error'}`;
      }
    },
  },
  {
    // The day before a supplier is to be paid, operations is reminded.
    name: 'purchasing-reminders',
    everyMs: 10 * MINUTE,
    run: async () => some([[(await runPurchasingReminders(db)).paymentReminders, 'reminders to pay a supplier']]),
  },
  {
    // Reminders before a retention period ends, the weekly reminder when nobody decides, automatic
    // deletion where an admin switched it on, and the removal of files 30 days after a deletion.
    name: 'document-retention',
    everyMs: HOUR,
    run: async () => {
      const r = await runDocumentRetention(db);
      return some([[r.reminders, 'retention reminders'], [r.repeatReminders, 'repeat reminders to managers'], [r.deleted, 'documents deleted at the end of retention'], [r.filesRemoved, 'files removed from storage']]);
    },
  },
  {
    name: 'session-cleanup',
    everyMs: 6 * HOUR,
    run: async () => some([[await purgeExpiredSessions(db), 'expired sessions removed'], [await purgePasswordLinks(db), 'old password links removed']]),
  },
];

if (pylon) {
  jobs.push(
    {
      // What makes Pylon work with the API token alone: its event list is read every minute.
      // A webhook, once one is configured, only gets the same events here a little sooner.
      name: 'pylon-poll',
      everyMs: MINUTE,
      run: async () => {
        const r = await pollPylonEvents(systemCtx(db, 'Pylon'), pylon);
        if (r.error) return `could not read from Pylon: ${r.error}`;
        return some([[r.added, 'new Pylon events']]);
      },
    },
    {
      // What the designs say besides the price: the address of the site, and the equipment for the catalogue.
      name: 'pylon-projects',
      everyMs: MINUTE,
      run: async () => {
        const ctx = systemCtx(db, 'Pylon');
        const { read } = await readUnreadProjects(ctx, pylon);
        const { added, recognised } = await takeInDesignEquipment(ctx, pylon);
        return some([[read, 'Pylon projects read in full'], [added.length, 'items added to the catalogue from Pylon'], [recognised.length, 'items of the catalogue recognised in Pylon']]);
      },
    },
    {
      // What the company has given a price in Pylon is what it works with.
      name: 'pylon-prices',
      everyMs: 24 * HOUR,
      run: async () => {
        const r = await takeInPricedComponents(systemCtx(db, 'Pylon'), pylon);
        const done = some([[r.added, 'models with a price in Pylon added to the catalogue'], [r.recognised, 'items of the catalogue recognised in Pylon'], [r.prices, 'purchase prices taken from Pylon']]);
        return [done, r.error ? `the prices in Pylon could not be read: ${r.error}` : ''].filter(Boolean).join('; ') || undefined;
      },
    },
    {
      // The thorough pass: three days back, for anything the short reads did not see.
      name: 'pylon-reconcile',
      everyMs: 24 * HOUR,
      run: async () => {
        const ctx = systemCtx(db, 'Pylon');
        const found = await reconcilePylonEvents(ctx, pylon);
        const purged = await purgePylonEvents(ctx);
        return some([[found.added, 'missed Pylon events recovered'], [purged.removed, 'old unrelated Pylon events removed']]);
      },
    },
  );
}

const mail = zohoSettings();
if (mail) {
  // Zoho blocks an application that asks more than 30 times a minute, for a time it does not
  // disclose. One pacer for every mailbox keeps the reading well under that, evenly spread.
  const pace = createPacer(config.zoho.requestsPerMinute);
  jobs.push({
    // Connected mailboxes are read in turn, round after round; only mail with known customers is kept.
    name: 'mail-sync',
    everyMs: MINUTE,
    run: async () => {
      const r = await syncAllMailboxes(systemCtx(db, 'Mail'), mailApiFactory(db, { pace }));
      const done = some([[r.stored, 'e-mails added to timelines'], [r.leads, 'enquiries taken over from the website’s chat'], [r.failed, 'mailboxes could not be read'], [r.removed, 'mailboxes disconnected because their owner may no longer have one']]);
      return [done, r.pausedUntil && r.failed ? `reading is paused until ${r.pausedUntil.toISOString()}` : ''].filter(Boolean).join('; ') || undefined;
    },
  });
  jobs.push({
    // The welcome, the dates and the thank-you that operations' steps queue for the customer.
    name: 'customer-notices',
    everyMs: MINUTE,
    run: async () => {
      const r = await sendCustomerNotices(systemCtx(db, 'Operations e-mail'), { pace });
      return r ? some([[r.sent, 'e-mails to customers sent'], [r.waiting, 'will be tried again'], [r.stopped, 'could not be sent']]) : undefined;
    },
  });
} else {
  jobs.push({
    // Without customer e-mail nothing can go out: what is queued is set aside, with the reason, for operations to see.
    name: 'customer-notices',
    everyMs: MINUTE,
    run: async () => some([[await setAsideCustomerNotices(systemCtx(db, 'Operations e-mail')), 'e-mails to customers set aside: customer e-mail is not set up']]),
  });
}

const assistant = assistantModel();

/** The service and the model the assistant uses, or why it is off. */
function describeAssistant(): string {
  const { provider, problem } = config.ai;
  if (!provider) return 'off (AI_PROVIDER is set to something other than gemini or anthropic)';
  // The key is there but cannot be one. The message names the variable, never its value.
  if (problem) return `off (${problem})`;
  return assistant ? `${AI_PROVIDER_LABEL[provider]}, ${assistant.name}` : `off (${AI_KEY_VARIABLE[provider]} not set)`;
}
if (assistant) {
  jobs.push({
    // Briefs for orders just pushed and the quotes they were sold on, a look at new attachments, new bills, summaries after a customer wrote.
    name: 'assistant',
    everyMs: MINUTE,
    run: async () => {
      const r = await runAssistantWork(systemCtx(db, 'Assistant'), assistant);
      if (!r) return undefined;
      if (r.setupProblem) return `not working, waiting for the key or the account to be fixed: ${r.setupProblem}`;
      if (r.serviceDown && r.failed === 0) return undefined; // waiting out an outage that was reported when it was found
      const done = some([[r.briefs, 'briefs for operations'], [r.quotes, 'quotes read'], [r.attachments, 'attachments looked at'], [r.bills, 'bills read'], [r.summaries, 'summaries rewritten'], [r.failed, 'requests failed']]);
      return [done, r.serviceDown ? `the service could not be reached, waiting a few minutes: ${r.serviceDown}` : '', r.allowanceUsedUp ? 'the day’s allowance for automatic requests is used up' : ''].filter(Boolean).join('; ') || undefined;
    },
  });
}

const xero = xeroSettings();
if (xero) {
  jobs.push({
    // The invoices of the CRM in the company's accounts in Xero: the new ones made, the voided ones taken out.
    name: 'xero-invoices',
    everyMs: MINUTE,
    run: async () => {
      const r = await syncXeroInvoices(systemCtx(db, 'Xero'));
      if (!r) return undefined;
      const done = some([[r.made, 'invoices made in Xero'], [r.takenOut, 'invoices taken out of Xero'], [r.waiting, 'will be tried again'], [r.stopped, 'have to be looked at by finance']]);
      return [done, r.trouble ?? ''].filter(Boolean).join('; ') || undefined;
    },
  });
}

const website = config.bluvenLeads;
if (website.url && website.key) {
  jobs.push({
    name: 'website-leads',
    everyMs: MINUTE,
    run: async () => {
      const r = await pullBluvenLeads(systemCtx(db, 'Bluven website'), { url: website.url, key: website.key, since: website.since });
      return r ? some([[r.created, 'new leads from the website'], [r.duplicates, 'repeat enquiries'], [r.failed, 'leads rejected']]) : undefined;
    },
  });
}

console.log(`[${new Date().toISOString()}] worker started (${jobs.map((j) => j.name).join(', ')})`);
console.log(
  `  time zone: ${config.timeZone} · notification emails: ${describeMailSetup()} · Pylon API: ${pylon ? 'on' : 'off (PYLON_API_TOKEN not set)'} · customer e-mail: ${
    mail ? `Zoho (${hostOf(mail.mailUrl)})` : `off (${missingOfPair(['ZOHO_CLIENT_ID', config.zoho.clientId], ['ZOHO_CLIENT_SECRET', config.zoho.clientSecret])})`
  } · assistant: ${describeAssistant()} · website leads: ${
    website.url && website.key ? `pulled from ${hostOf(website.url)}` : `not pulled (${missingOfPair(['BLUVEN_LEADS_URL', website.url], ['BLUVEN_LEADS_KEY', website.key])})`
  } · Xero: ${xero ? `on (${hostOf(xero.apiUrl)})` : `off (${missingOfPair(['XERO_CLIENT_ID', config.xero.clientId], ['XERO_CLIENT_SECRET', config.xero.clientSecret])})`}`,
);

const scheduler = startScheduler(jobs);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[${new Date().toISOString()}] ${signal} received, finishing the jobs in progress`);
  await scheduler.stop();
  await db.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
