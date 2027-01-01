import http from 'node:http';
import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyUsers, resetConfigCache, setDailySummary, systemCtx } from '@bluven/core';
import { as, makeUser, resetDb, testDb } from '../../../packages/core/test/helpers';
import { describeMailSetup, sendDailySummaries, sendNotificationEmails, setMailSender } from '../src/mailer';
import { startScheduler } from '../src/scheduler';

const db = testDb();

describe('notification emails', () => {
  const sent: { to: unknown; subject?: string; text?: string }[] = [];
  let failNext = 0;

  beforeEach(async () => {
    await resetDb();
    sent.length = 0;
    failNext = 0;
    process.env.APP_URL = 'https://crm.example.com';
    process.env.MAIL_FROM = 'Bluven CRM <crm@example.com>';
    resetConfigCache();
    setMailSender(async (mail) => {
      if (failNext > 0) {
        failNext--;
        throw new Error('SMTP connection refused');
      }
      sent.push(mail);
    });
  });
  afterEach(() => {
    setMailSender(undefined);
    resetConfigCache();
  });

  const created = new Date('2026-11-10T01:00:00Z');
  const later = new Date('2026-11-10T01:05:00Z');
  const ctx = () => systemCtx(db, 'System', () => created);

  it('emails unread notifications after a short grace period, with a link back', async () => {
    const sam = await makeUser(['SALES'], 'Sam Sales');
    await notifyUsers(db, ctx(), [sam.id], { type: 'order.assigned', title: 'BLV-2026-00001 has been assigned to you', body: 'Jane Smith', href: '/orders/ord_1' });
    // Too fresh: the person may be looking at the app right now.
    expect(await sendNotificationEmails(db, new Date('2026-11-10T01:01:00Z'))).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(await sendNotificationEmails(db, later)).toEqual({ sent: 1, skipped: 0, failed: 0 });
    const note = await db.notification.findFirstOrThrow();
    expect(note.emailStatus).toBe('SENT');
    expect(sent[0]).toMatchObject({ to: { name: 'Sam Sales', address: sam.email }, subject: 'BLV-2026-00001 has been assigned to you' });
    expect(sent[0]!.text).toContain(`https://crm.example.com/notifications/${note.id}`);
    // Nothing is sent twice.
    expect(await sendNotificationEmails(db, later)).toEqual({ sent: 0, skipped: 0, failed: 0 });
  });

  it('skips what was already read in the app and people who have left', async () => {
    const sam = await makeUser(['SALES']);
    const gone = await makeUser(['SALES']);
    await notifyUsers(db, ctx(), [sam.id, gone.id], { type: 't', title: 'Hello' });
    await db.notification.updateMany({ where: { userId: sam.id }, data: { readAt: created } });
    await db.user.update({ where: { id: gone.id }, data: { isActive: false } });
    expect(await sendNotificationEmails(db, later)).toEqual({ sent: 0, skipped: 2, failed: 0 });
    expect(sent).toHaveLength(0);
  });

  it('retries a failed send after growing pauses and gives up after about a day', async () => {
    const sam = await makeUser(['SALES']);
    const after = (minutes: number) => new Date(later.getTime() + minutes * 60_000);
    const pending = (title: string) => db.notification.findFirstOrThrow({ where: { title } });
    await notifyUsers(db, ctx(), [sam.id], { type: 't', title: 'Hello' });
    failNext = 1;
    // The reason of the first failure comes back with the counts: the worker puts it in its log.
    expect(await sendNotificationEmails(db, later)).toEqual({ sent: 0, skipped: 0, failed: 1, firstError: 'SMTP connection refused' });
    expect(await pending('Hello')).toMatchObject({ emailStatus: 'PENDING', emailAttempts: 1, emailError: 'SMTP connection refused' });
    // Not hammered: a minute later nothing is tried, two minutes after the failure it goes out.
    expect(await sendNotificationEmails(db, after(1))).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(await sendNotificationEmails(db, after(2))).toEqual({ sent: 1, skipped: 0, failed: 0 });

    // A mail server that is down for hours. Attempts fall at 0, 2, 12, 42 and 162 minutes…
    await notifyUsers(db, systemCtx(db, 'System', () => new Date(later.getTime() - 5 * 60_000)), [sam.id], { type: 't', title: 'Outage' });
    failNext = 999;
    const tried: number[] = [];
    for (const minute of [0, 1, 2, 11, 12, 41, 42, 161, 162, 300, 521]) {
      if ((await sendNotificationEmails(db, after(minute))).failed) tried.push(minute);
    }
    expect(tried).toEqual([0, 2, 12, 42, 162]);
    expect(await pending('Outage')).toMatchObject({ emailStatus: 'PENDING', emailAttempts: 5 });
    // …and when it is back the message still goes out, hours later.
    failNext = 0;
    expect(await sendNotificationEmails(db, after(522))).toEqual({ sent: 1, skipped: 0, failed: 0 });

    // Only after seven attempts spread over about a day is a message given up on.
    await notifyUsers(db, systemCtx(db, 'System', () => new Date(later.getTime() - 5 * 60_000)), [sam.id], { type: 't', title: 'Never arrives' });
    failNext = 999;
    for (const minute of [0, 2, 12, 42, 162, 522, 1242]) await sendNotificationEmails(db, after(minute));
    expect(await pending('Never arrives')).toMatchObject({ emailStatus: 'FAILED', emailAttempts: 7 });
    expect(await sendNotificationEmails(db, after(5000))).toEqual({ sent: 0, skipped: 0, failed: 0 });
  });

  it('does not let messages that are waiting for their next attempt hold up the ones that are due', async () => {
    const sam = await makeUser(['SALES']);
    // An afternoon without a mail server: more failed messages than one round looks at, all waiting out their pause.
    const failedAt = new Date(later.getTime() - 60_000);
    await db.notification.createMany({
      data: Array.from({ length: 230 }, (_, i) => ({
        id: `ntf_waiting_${String(i).padStart(3, '0')}`,
        userId: sam.id,
        type: 't',
        title: `Waiting ${i}`,
        createdAt: new Date(created.getTime() - 3_600_000 + i * 1000),
        emailStatus: 'PENDING' as const,
        emailAttempts: 3,
        emailLastAttemptAt: failedAt,
        emailError: 'SMTP connection refused',
      })),
    });
    // The server is back, and something new has happened since.
    await notifyUsers(db, ctx(), [sam.id], { type: 't', title: 'New since the outage' });
    expect(await sendNotificationEmails(db, later)).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(sent.map((m) => m.subject)).toEqual(['New since the outage']);
    // The others follow when their pause is over (30 minutes after the third failure), oldest first.
    expect(await sendNotificationEmails(db, new Date(failedAt.getTime() + 29 * 60_000))).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(await sendNotificationEmails(db, new Date(failedAt.getTime() + 30 * 60_000))).toEqual({ sent: 200, skipped: 0, failed: 0 });
    expect(sent[1]!.subject).toBe('Waiting 0');
    expect(await sendNotificationEmails(db, new Date(failedAt.getTime() + 31 * 60_000))).toEqual({ sent: 30, skipped: 0, failed: 0 });
  });

  it('closes notifications out when no mail server is configured', async () => {
    setMailSender(null);
    const sam = await makeUser(['SALES']);
    await notifyUsers(db, ctx(), [sam.id], { type: 't', title: 'Hello' });
    expect(await sendNotificationEmails(db, later)).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect((await db.notification.findFirstOrThrow()).emailStatus).toBe('SKIPPED');
  });
});

interface SmtpDelivery {
  user: string;
  pass: string;
  from: string;
  to: string[];
  data: string;
}

/** A mail server just capable enough to accept a message, so the real SMTP path gets exercised. */
function startSmtpServer(): Promise<{ port: number; deliveries: SmtpDelivery[]; close: () => Promise<void> }> {
  const deliveries: SmtpDelivery[] = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let current: SmtpDelivery = { user: '', pass: '', from: '', to: [], data: '' };
    const reply = (line: string) => socket.write(`${line}\r\n`);
    reply('220 test ESMTP');
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          current.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          deliveries.push(current);
          current = { user: current.user, pass: current.pass, from: '', to: [], data: '' };
          reply('250 queued');
          continue;
        }
        const eol = buffer.indexOf('\r\n');
        if (eol === -1) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        const verb = line.toUpperCase();
        if (verb.startsWith('EHLO')) socket.write('250-test\r\n250-AUTH PLAIN\r\n250 OK\r\n');
        else if (verb.startsWith('AUTH PLAIN')) {
          const [, user = '', pass = ''] = Buffer.from(line.slice('AUTH PLAIN '.length), 'base64').toString('utf8').split('\0');
          current.user = user;
          current.pass = pass;
          reply('235 authenticated');
        } else if (verb.startsWith('MAIL FROM:')) {
          current.from = /<([^>]*)>/.exec(line)?.[1] ?? '';
          reply('250 ok');
        } else if (verb.startsWith('RCPT TO:')) {
          current.to.push(/<([^>]*)>/.exec(line)?.[1] ?? '');
          reply('250 ok');
        } else if (verb === 'DATA') {
          inData = true;
          reply('354 go ahead');
        } else if (verb === 'QUIT') {
          reply('221 bye');
          socket.end();
        } else reply('250 ok');
      }
    });
    socket.on('error', () => undefined);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      resolve({ port, deliveries, close: () => new Promise<void>((done) => server.close(() => done())) });
    });
  });
}

describe('the daily summary', () => {
  const sent: { to: { address: string }; subject: string; text: string; html: string }[] = [];
  let failNext = 0;

  beforeEach(async () => {
    await resetDb();
    sent.length = 0;
    failNext = 0;
    process.env.APP_URL = 'https://crm.example.com';
    process.env.APP_TIMEZONE = 'Australia/Sydney';
    resetConfigCache();
    setMailSender(async (mail) => {
      if (failNext > 0) {
        failNext--;
        throw new Error('SMTP connection refused');
      }
      sent.push(mail);
    });
  });
  afterEach(() => {
    setMailSender(undefined);
    resetConfigCache();
  });

  // Sydney is eleven hours ahead of UTC in November: noon on the 10th, and the next morning.
  const noon = new Date('2026-11-10T01:00:00Z');
  const beforeSeven = new Date('2026-11-10T19:30:00Z');
  const afterSeven = new Date('2026-11-10T20:05:00Z');
  const nextMorning = new Date('2026-11-11T20:05:00Z');
  const at = (when: Date) => systemCtx(db, 'System', () => when);

  it('goes out once a morning with everything still unread, in place of an e-mail for each notification', async () => {
    const sam = await makeUser(['SALES'], 'Sam Sales');
    const alex = await makeUser(['SALES'], 'Alex Sales');
    await setDailySummary(as(sam), true);
    await notifyUsers(db, at(noon), [sam.id, alex.id], { type: 'order.assigned', title: 'BLV-2026-00001 has been assigned to you', href: '/orders/ord_1' });
    await notifyUsers(db, at(noon), [sam.id], { type: 'task.due', title: 'Reminder: call Jane back' });
    await notifyUsers(db, at(noon), [sam.id], { type: 'handoff.returned', title: 'Read already', href: '/orders/ord_2' });
    await db.notification.updateMany({ where: { title: 'Read already' }, data: { readAt: noon } });

    // Alex gets his e-mail as before; Sam's wait for the morning.
    expect(await sendNotificationEmails(db, new Date(noon.getTime() + 5 * 60_000))).toMatchObject({ sent: 1 });
    expect(sent.map((m) => m.to.address)).toEqual([alex.email]);
    expect(await sendDailySummaries(db, beforeSeven)).toEqual({ sent: 0, nothingToSay: 0, failed: 0 });

    expect(await sendDailySummaries(db, afterSeven)).toEqual({ sent: 1, nothingToSay: 0, failed: 0 });
    const summary = sent[1]!;
    expect(summary.to.address).toBe(sam.email);
    expect(summary.subject).toBe('Bluven CRM: 2 notifications waiting for you');
    expect(summary.text).toContain('Good morning Sam,');
    expect(summary.text).toContain('Leads & assignments\n- BLV-2026-00001 has been assigned to you');
    expect(summary.text).toContain('Reminders\n- Reminder: call Jane back\n  https://crm.example.com/notifications');
    expect(summary.text).not.toContain('Read already');
    expect(summary.html).toContain('<strong>Reminders</strong>');
    const notes = await db.notification.findMany({ where: { userId: sam.id }, orderBy: { title: 'asc' } });
    expect(notes.map((n) => [n.title, n.emailStatus, !!n.summarisedAt])).toEqual([
      ['BLV-2026-00001 has been assigned to you', 'SENT', true],
      ['Read already', 'SKIPPED', false],
      ['Reminder: call Jane back', 'SENT', true],
    ]);

    // Once a day: what arrives later the same day waits for the next morning.
    await notifyUsers(db, at(afterSeven), [sam.id], { type: 'deposit.gateway', title: 'The customer paid the deposit through Pylon' });
    expect(await sendDailySummaries(db, new Date(afterSeven.getTime() + 3 * 3_600_000))).toEqual({ sent: 0, nothingToSay: 0, failed: 0 });
    expect(await sendNotificationEmails(db, new Date(afterSeven.getTime() + 3 * 3_600_000))).toMatchObject({ sent: 0 });
    expect(await sendDailySummaries(db, nextMorning)).toEqual({ sent: 1, nothingToSay: 0, failed: 0 });
    expect(sent[2]).toMatchObject({ subject: 'Bluven CRM: 1 notification waiting for you' });
    expect(sent[2]!.text).toContain('Deposits & payments\n- The customer paid the deposit through Pylon');
  });

  it('is written in the language each person reads the CRM in, as are the single e-mails', async () => {
    const sam = await makeUser(['SALES'], 'Sam Sales');
    const alex = await makeUser(['SALES'], 'Alex Sales');
    await db.user.updateMany({ where: { id: { in: [sam.id, alex.id] } }, data: { language: 'zh' } });
    await setDailySummary(as(sam), true);
    await notifyUsers(db, at(noon), [sam.id, alex.id], { type: 'order.assigned', title: 'BLV-2026-00001 has been assigned to you', body: 'Jane Smith, 12 Sample St, Parramatta', href: '/orders/ord_1' });

    expect(await sendNotificationEmails(db, new Date(noon.getTime() + 5 * 60_000))).toMatchObject({ sent: 1 });
    expect(sent[0]).toMatchObject({ to: { address: alex.email }, subject: 'BLV-2026-00001 已分派给你' });
    expect(sent[0]!.text).toMatch(/^BLV-2026-00001 已分派给你\n\nJane Smith, 12 Sample St, Parramatta\n\n在 Bluven CRM 里打开: https:/);
    expect(sent[0]!.html).toContain('>在 Bluven CRM 里打开</a>');

    expect(await sendDailySummaries(db, afterSeven)).toMatchObject({ sent: 1 });
    expect(sent[1]!.subject).toMatch(/^Bluven CRM：.*1/);
    expect(sent[1]!.text).toContain('Sam，早上好：');
    expect(sent[1]!.text).toContain('线索和分派\n- BLV-2026-00001 已分派给你');
    // What is stored stays in English, for whoever reads it next.
    expect((await db.notification.findFirstOrThrow({ where: { userId: sam.id } })).title).toBe('BLV-2026-00001 has been assigned to you');
  });

  it('sends nothing when there is nothing unread, and tries again when sending fails', async () => {
    const sam = await makeUser(['SALES'], 'Sam Sales');
    await setDailySummary(as(sam), true);
    expect(await sendDailySummaries(db, afterSeven)).toEqual({ sent: 0, nothingToSay: 1, failed: 0 });
    expect(await sendDailySummaries(db, afterSeven)).toEqual({ sent: 0, nothingToSay: 0, failed: 0 });
    expect(sent).toHaveLength(0);

    await notifyUsers(db, at(afterSeven), [sam.id], { type: 'task.due', title: 'Reminder: send the quote' });
    failNext = 1;
    expect(await sendDailySummaries(db, nextMorning)).toEqual({ sent: 0, nothingToSay: 0, failed: 1 });
    expect((await db.notification.findFirstOrThrow({ where: { userId: sam.id } })).emailStatus).toBe('PENDING');
    expect(await sendDailySummaries(db, new Date(nextMorning.getTime() + 10 * 60_000))).toEqual({ sent: 1, nothingToSay: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    // People who have left get nothing.
    await db.user.update({ where: { id: sam.id }, data: { isActive: false } });
    await notifyUsers(db, at(nextMorning), [sam.id], { type: 'task.due', title: 'Too late' });
    expect(await sendDailySummaries(db, new Date(nextMorning.getTime() + 2 * 86_400_000))).toEqual({ sent: 0, nothingToSay: 0, failed: 0 });
  });
});

describe('notification emails through the website relay', () => {
  const saved = { MAIL_RELAY_URL: process.env.MAIL_RELAY_URL, MAIL_RELAY_KEY: process.env.MAIL_RELAY_KEY, SMTP_URL: process.env.SMTP_URL, APP_URL: process.env.APP_URL };
  let relay: http.Server;
  let received: { key: string | undefined; body: Record<string, unknown> }[];
  let answer = 200;

  beforeEach(async () => {
    await resetDb();
    received = [];
    answer = 200;
    // Answers like the website's /api/send-mail: shared key in a header, one recipient, HTML body.
    relay = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        received.push({ key: req.headers['x-relay-key'] as string | undefined, body: JSON.parse(raw) as Record<string, unknown> });
        res.writeHead(answer, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(answer === 200 ? { ok: true } : { error: 'unauthorized' }));
      });
    });
    await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', () => resolve()));
    process.env.MAIL_RELAY_URL = `http://127.0.0.1:${(relay.address() as net.AddressInfo).port}/api/send-mail`;
    process.env.MAIL_RELAY_KEY = 'relay-key-for-tests';
    // The relay wins over SMTP when both are set: on a host that blocks SMTP the direct route cannot work.
    process.env.SMTP_URL = 'smtp://127.0.0.1:1';
    process.env.APP_URL = 'https://crm.bluven.com.au';
    resetConfigCache();
    setMailSender(undefined);
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => relay.close(() => resolve()));
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    setMailSender(undefined);
    resetConfigCache();
  });

  it('hands the message to the relay with the shared key, and records a refusal as a failed attempt', async () => {
    const created = new Date('2026-11-10T01:00:00Z');
    const sam = await makeUser(['SALES'], 'Sam Sales');
    await notifyUsers(db, systemCtx(db, 'System', () => created), [sam.id], { type: 'order.assigned', title: 'BLV-2026-00009 has been assigned to you', body: 'Jane <Smith>', href: '/orders/ord_9' });
    expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'))).toEqual({ sent: 1, skipped: 0, failed: 0 });
    const note = await db.notification.findFirstOrThrow();
    expect(received).toHaveLength(1);
    expect(received[0]!.key).toBe('relay-key-for-tests');
    expect(received[0]!.body).toMatchObject({ to: sam.email, subject: 'BLV-2026-00009 has been assigned to you' });
    expect(received[0]!.body).not.toHaveProperty('from'); // the relay decides the sender
    expect(received[0]!.body.html).toContain('Jane &lt;Smith&gt;');
    expect(received[0]!.body.html).toContain(`https://crm.bluven.com.au/notifications/${note.id}`);

    answer = 401;
    await notifyUsers(db, systemCtx(db, 'System', () => created), [sam.id], { type: 't', title: 'Second' });
    expect(await sendNotificationEmails(db, new Date('2026-11-10T01:06:00Z'))).toEqual({ sent: 0, skipped: 0, failed: 1, firstError: 'mail relay answered 401: {"error":"unauthorized"}' });
    expect((await db.notification.findFirstOrThrow({ where: { title: 'Second' } })).emailError).toContain('mail relay answered 401');
  });
});

describe('a relay address that is not valid', () => {
  const saved = { MAIL_RELAY_URL: process.env.MAIL_RELAY_URL, MAIL_RELAY_KEY: process.env.MAIL_RELAY_KEY, SMTP_URL: process.env.SMTP_URL };

  beforeEach(async () => {
    await resetDb();
    // The website's address without https:// in front: an easy slip when the variables are filled in.
    process.env.MAIL_RELAY_URL = 'www.bluven.example/api/send-mail';
    process.env.MAIL_RELAY_KEY = 'relay-key-for-tests';
    process.env.SMTP_URL = '';
    resetConfigCache();
    setMailSender(undefined);
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    setMailSender(undefined);
    resetConfigCache();
  });

  it('is described at start-up as not valid instead of stopping the worker, and a correct one by its host', () => {
    expect(describeMailSetup()).toBe('on, through the relay at an address that is not valid ("www.bluven.example/api/send-mail")');
    process.env.MAIL_RELAY_URL = 'https://www.bluven.example/api/send-mail';
    resetConfigCache();
    expect(describeMailSetup()).toBe('on, through the relay at www.bluven.example');
  });

  it('fails each e-mail with the reason, and tries again later, without stopping the run', async () => {
    const sam = await makeUser(['SALES']);
    await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
    await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Again' });
    expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'))).toEqual({ sent: 0, skipped: 0, failed: 2, firstError: 'Failed to parse URL from www.bluven.example/api/send-mail: Invalid URL' });
    const notes = await db.notification.findMany();
    expect(notes.map((n) => [n.emailStatus, n.emailAttempts])).toEqual([
      ['PENDING', 1],
      ['PENDING', 1],
    ]);
    expect(notes[0]!.emailError).toContain('Failed to parse URL from www.bluven.example/api/send-mail');
  });
});

describe('a relay that is only half set up, and a reason that quotes a secret', () => {
  const saved = { MAIL_RELAY_URL: process.env.MAIL_RELAY_URL, MAIL_RELAY_KEY: process.env.MAIL_RELAY_KEY, SMTP_URL: process.env.SMTP_URL };
  const set = (values: { MAIL_RELAY_URL: string; MAIL_RELAY_KEY: string; SMTP_URL: string }) => {
    Object.assign(process.env, values);
    resetConfigCache();
    setMailSender(undefined);
  };

  beforeEach(async () => {
    await resetDb();
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    setMailSender(undefined);
    resetConfigCache();
  });

  it('says at start-up which of the two is missing, and that SMTP is used meanwhile', () => {
    const address = 'https://www.bluven.example/api/send-mail';
    set({ MAIL_RELAY_URL: address, MAIL_RELAY_KEY: '', SMTP_URL: '' });
    expect(describeMailSetup()).toBe('off (MAIL_RELAY_URL is set, MAIL_RELAY_KEY is not)');
    set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: 'relay-key-for-tests', SMTP_URL: '' });
    expect(describeMailSetup()).toBe('off (MAIL_RELAY_KEY is set, MAIL_RELAY_URL is not)');
    set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: 'relay-key-for-tests', SMTP_URL: 'smtp://127.0.0.1:1' });
    expect(describeMailSetup()).toBe('on, by SMTP (the relay is not used: MAIL_RELAY_KEY is set, MAIL_RELAY_URL is not)');
    // The key is never part of what is said.
    expect(describeMailSetup()).not.toContain('relay-key-for-tests');
    set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: 'smtp://127.0.0.1:1' });
    expect(describeMailSetup()).toBe('on, by SMTP');
    set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: '' });
    expect(describeMailSetup()).toBe('off (neither MAIL_RELAY_URL nor SMTP_URL is set)');
  });

  it('keeps the relay’s key out of the reason when the refusal repeats it', async () => {
    // A key pasted with a line break in the middle cannot go into a header. The request is refused
    // before it leaves, and the refusal quotes the key word for word.
    set({ MAIL_RELAY_URL: 'https://www.bluven.example/api/send-mail', MAIL_RELAY_KEY: 'first-half-of-the-key\nsecond-half-of-the-key', SMTP_URL: '' });
    const sam = await makeUser(['SALES']);
    await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
    const run = await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'));
    expect(run).toEqual({ sent: 0, skipped: 0, failed: 1, firstError: 'Headers.append: "[removed]" is an invalid header value.' });
    const note = await db.notification.findFirstOrThrow();
    expect(note).toMatchObject({ emailStatus: 'PENDING', emailAttempts: 1, emailError: 'Headers.append: "[removed]" is an invalid header value.' });
  });

  const unreadable = 'SMTP_URL is not a valid address. It has the form smtps://user:password@host:465 with nothing after the port, and an @ / ? # : or % in the user name or the password is written as %40 %2F %3F %23 %3A or %25.';

  it('says nothing of an SMTP address it cannot read, at start-up or when sending', async () => {
    // A password with a / and a # in it that were not written as %2F and %23. The address cannot be
    // read, and the error the mail library would throw for it carries all of it.
    set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: 'smtps://crm%40example.com.au:Ab/cd#123@smtp.example.com.au:465' });
    const reason = unreadable;
    expect(describeMailSetup()).toBe(`on, by SMTP, but nothing will go out: ${reason}`);
    const sam = await makeUser(['SALES']);
    await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
    // Each message fails with the reason and is tried again later, as with a server that refuses it.
    expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'))).toEqual({ sent: 0, skipped: 0, failed: 1, firstError: reason });
    expect(await db.notification.findFirstOrThrow()).toMatchObject({ emailStatus: 'PENDING', emailAttempts: 1, emailError: reason });
    set({ MAIL_RELAY_URL: 'https://www.bluven.example/api/send-mail', MAIL_RELAY_KEY: '', SMTP_URL: 'smtps://crm%40example.com.au:Ab/cd#123@smtp.example.com.au:465' });
    expect(describeMailSetup()).toBe(`on, by SMTP (the relay is not used: MAIL_RELAY_URL is set, MAIL_RELAY_KEY is not), but nothing will go out: ${reason}`);
  });

  it('takes an SMTP address only when it is read as it was written', async () => {
    // Each of these gets past the URL parser. nodemailer refuses some of them with an error that
    // repeats the whole address, and reads the others wrongly: a / # or ? in the password ends the
    // address early, and with an @ before it, the part of the password after the @ is taken for the
    // host and named when that host is not found.
    const refused = [
      'smtps://crm%40example.com.au:2026#Fake-pass-9@smtp.example.com.au:465',
      'smtps://crm%40example.com.au:#Fake-pass-9@smtp.example.com.au:465',
      'smtps://crm%40example.com.au:123/Fake-pass-9@smtp.example.com.au:465',
      'smtps://crm%40example.com.au:Fake-pass-9@smtp%2Fexample.com.au:465',
      'smtps://crm%40example.com.au:Solar@Fakehome#1@smtp.example.com.au:465',
      'smtps://crm%40example.com.au:Solar@Fakehome/1@smtp.example.com.au:465',
      'smtps://crm%40example.com.au:Solar@Fakehome?1@smtp.example.com.au:465',
      // Without the // after the scheme, which nodemailer puts back before it reads the address.
      'smtps:crm%40example.com.au:2026#Fake-pass-9@smtp.example.com.au:465',
      // Options after the port, which nodemailer would read into its settings. With these the
      // messages would count as sent and go nowhere, or go to another server.
      'smtp://crm%40example.com.au:Fake-pass-9@smtp.example.com.au:25?jsonTransport=true',
      'smtps://crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465?tls.host=127.0.0.1&tls.port=2525',
      'smtps://crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465?pool=true',
      // No host at all: nodemailer would try the machine it runs on.
      'smtp://',
      // Not the address of a mail server at all.
      'https://crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465',
    ];
    for (const address of refused) {
      await resetDb();
      set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: address });
      expect(describeMailSetup(), address).toBe(`on, by SMTP, but nothing will go out: ${unreadable}`);
      const sam = await makeUser(['SALES']);
      await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
      expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z')), address).toEqual({ sent: 0, skipped: 0, failed: 1, firstError: unreadable });
      expect((await db.notification.findFirstOrThrow()).emailError, address).toBe(unreadable);
    }
    // Written in one of the ways that nodemailer reads as meant, the address is taken.
    for (const address of [
      'smtps://crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465',
      'smtps://crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465/',
      'smtps:crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465',
      // Control characters around it, which nodemailer drops before it reads the address.
      '\x01smtps:crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465\x02',
      'SMTPS://crm@example.com.au:Sol@r:pass-9@smtp.example.com.au:465',
      'smtp://127.0.0.1:2525',
    ]) {
      set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: address });
      expect(describeMailSetup(), address).toBe('on, by SMTP');
    }
  });

  it('never hands nodemailer a proxy address to read, which Node would print with its password', () => {
    // A proxy whose port was mistyped. nodemailer reads it with Node's old URL parser, which warns
    // that the address is invalid and prints it in full, before nodemailer refuses it.
    const warnings = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    try {
      set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: 'smtps://crm%40example.com.au:Fake-pass-9@smtp.example.com.au:465?proxy=http%3A%2F%2Fcrm%3AFake-pass-9%40proxy.example.com%3A3128%3A' });
      expect(describeMailSetup()).toBe(`on, by SMTP, but nothing will go out: ${unreadable}`);
      expect(warnings).not.toHaveBeenCalled();
    } finally {
      warnings.mockRestore();
    }
  });

  it('finds the password to keep out also in an address without the //, and with control characters around it', async () => {
    for (const address of ['smtp:crm%40example.com.au:app-pass%2Fword@127.0.0.1:1', '\x01smtp:crm%40example.com.au:app-pass%2Fword@127.0.0.1:1\x02']) {
      await resetDb();
      set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: address });
      // A server that repeats the password when it refuses it, as written and as it was sent.
      setMailSender(async () => {
        throw new Error('535 Authentication failed for crm@example.com.au with password app-pass/word (app-pass%2Fword)');
      });
      const sam = await makeUser(['SALES']);
      await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
      const said = '535 Authentication failed for crm@example.com.au with password [removed] ([removed])';
      expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z')), address).toEqual({ sent: 0, skipped: 0, failed: 1, firstError: said });
      expect((await db.notification.findFirstOrThrow()).emailError, address).toBe(said);
    }
  });

  it('keeps the mail account’s password out of it too, and puts a long reason on one short line', async () => {
    set({ MAIL_RELAY_URL: '', MAIL_RELAY_KEY: '', SMTP_URL: 'smtp://crm%40example.com.au:app-pass%2Fword@127.0.0.1:1' });
    const detail = 'x'.repeat(600);
    setMailSender(async () => {
      throw new Error(`could not sign in with app-pass/word\n  at smtp://crm%40example.com.au:app-pass%2Fword@127.0.0.1:1 (written app-pass%2Fword)\n${detail}`);
    });
    const sam = await makeUser(['SALES']);
    await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
    await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Again' });
    const run = await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'));
    const said = 'could not sign in with [removed] at [removed] (written [removed]) ';
    expect(run).toEqual({ sent: 0, skipped: 0, failed: 2, firstError: (said + detail).slice(0, 300) });
    const stored = (await db.notification.findFirstOrThrow({ where: { title: 'Hello' } })).emailError!;
    expect(stored).toHaveLength(500);
    expect(stored.startsWith('could not sign in with [removed]\n  at [removed] (written [removed])\n')).toBe(true);
  });
});

describe('notification emails over SMTP', () => {
  const saved = { SMTP_URL: process.env.SMTP_URL, MAIL_FROM: process.env.MAIL_FROM, APP_URL: process.env.APP_URL };

  beforeEach(async () => {
    await resetDb();
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    setMailSender(undefined);
    resetConfigCache();
  });

  it('signs in with the account from SMTP_URL and delivers a readable message', async () => {
    const smtp = await startSmtpServer();
    try {
      // The address is written the way the deployment guide says: "@" as "%40".
      process.env.SMTP_URL = `smtp://crm%40example.com.au:app-pass%2Fword@127.0.0.1:${smtp.port}`;
      process.env.MAIL_FROM = 'Bluven CRM <crm@example.com.au>';
      process.env.APP_URL = 'https://crm.example.com.au';
      resetConfigCache();
      setMailSender(undefined);

      const created = new Date('2026-11-10T01:00:00Z');
      const sam = await makeUser(['SALES'], 'Sam Sales');
      await notifyUsers(db, systemCtx(db, 'System', () => created), [sam.id], {
        type: 'handoff.returned',
        title: 'BLV-2026-00007 was returned by operations',
        body: 'Meter box photo is blurry <retake it>.\nSecond line.',
        href: '/orders/ord_7',
      });
      expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'))).toEqual({ sent: 1, skipped: 0, failed: 0 });

      expect(smtp.deliveries).toHaveLength(1);
      const mail = smtp.deliveries[0]!;
      expect(mail).toMatchObject({ user: 'crm@example.com.au', pass: 'app-pass/word', from: 'crm@example.com.au', to: [sam.email] });
      expect(mail.data).toContain('From: Bluven CRM <crm@example.com.au>');
      expect(mail.data).toContain(`To: Sam Sales <${sam.email}>`);
      expect(mail.data).toContain('Subject: BLV-2026-00007 was returned by operations');
      const note = await db.notification.findFirstOrThrow();
      expect(note.emailStatus).toBe('SENT');
      // Both the plain-text and the HTML part carry the link; the HTML part escapes the body.
      const decoded = mail.data.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      expect(decoded).toContain(`Open in Bluven CRM: https://crm.example.com.au/notifications/${note.id}`);
      expect(decoded).toContain('Meter box photo is blurry &lt;retake it&gt;.');
      expect(decoded).toContain(`<a href="https://crm.example.com.au/notifications/${note.id}">Open in Bluven CRM</a>`);
    } finally {
      await smtp.close();
    }
  });

  it('reads the address as nodemailer does: without the // after the scheme, and with an @ and a : left in the password', async () => {
    const smtp = await startSmtpServer();
    try {
      process.env.SMTP_URL = `smtp:crm@example.com.au:Sol@r:pass@127.0.0.1:${smtp.port}`;
      process.env.MAIL_FROM = 'Bluven CRM <crm@example.com.au>';
      resetConfigCache();
      setMailSender(undefined);
      expect(describeMailSetup()).toBe('on, by SMTP');
      const sam = await makeUser(['SALES']);
      await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
      expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'))).toEqual({ sent: 1, skipped: 0, failed: 0 });
      expect(smtp.deliveries[0]).toMatchObject({ user: 'crm@example.com.au', pass: 'Sol@r:pass', to: [sam.email] });
    } finally {
      await smtp.close();
    }
  });

  it('keeps the notification for a later try when the mail server is unreachable', async () => {
    const smtp = await startSmtpServer();
    const port = smtp.port;
    await smtp.close(); // nothing listens on this port any more
    process.env.SMTP_URL = `smtp://127.0.0.1:${port}`;
    resetConfigCache();
    setMailSender(undefined);
    const sam = await makeUser(['SALES']);
    await notifyUsers(db, systemCtx(db, 'System', () => new Date('2026-11-10T01:00:00Z')), [sam.id], { type: 't', title: 'Hello' });
    expect(await sendNotificationEmails(db, new Date('2026-11-10T01:05:00Z'))).toEqual({ sent: 0, skipped: 0, failed: 1, firstError: expect.stringMatching(/ECONNREFUSED|connect/i) });
    const note = await db.notification.findFirstOrThrow();
    expect(note).toMatchObject({ emailStatus: 'PENDING', emailAttempts: 1 });
    expect(note.emailError).toMatch(/ECONNREFUSED|connect/i);
  });
});

describe('scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs jobs on their interval, never overlapping, and survives failures', async () => {
    const log: string[] = [];
    let slowRuns = 0;
    let release!: () => void;
    let failing = 0;
    const scheduler = startScheduler(
      [
        { name: 'slow', everyMs: 1_000, run: () => new Promise<string>((resolve) => { slowRuns++; release = () => resolve('done'); }) },
        { name: 'broken', everyMs: 1_000, run: async () => { failing++; throw new Error('boom'); } },
      ],
      (line) => log.push(line),
    );
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await vi.advanceTimersByTimeAsync(5_000);
    // The slow job is still on its first run; its later turns were skipped rather than stacked up.
    expect(slowRuns).toBe(1);
    // The broken job keeps being tried and never takes the loop down.
    expect(failing).toBeGreaterThanOrEqual(4);
    expect(errors).toHaveBeenCalled();

    release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(slowRuns).toBe(2);
    expect(log.some((l) => l.includes('slow: done'))).toBe(true);

    release();
    await scheduler.stop();
    const runsAtStop = slowRuns;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(slowRuns).toBe(runsAtStop);
    errors.mockRestore();
  });

  it('keeps jobs with the same period apart on every turn, not only the first', async () => {
    const started = Date.now();
    const runs: Record<string, number[]> = { first: [], second: [], third: [] };
    const scheduler = startScheduler(
      Object.keys(runs).map((name) => ({
        name,
        everyMs: 60_000,
        run: async () => {
          runs[name]!.push(Date.now() - started);
        },
      })),
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(3 * 60_000 + 5_000);
    await scheduler.stop();
    // Each job's minute counts from its own first run, so the half second between them stays.
    expect(runs.first).toEqual([1_000, 61_000, 121_000, 181_000]);
    expect(runs.second).toEqual([1_500, 61_500, 121_500, 181_500]);
    expect(runs.third).toEqual([2_000, 62_000, 122_000, 182_000]);
  });
});
