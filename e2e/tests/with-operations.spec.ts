import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { E2E, zohoEnv } from '../env';
import { expectStage, shot, signIn } from './helpers';

// What operations does with the customer while an order is theirs: the welcome a customer gets
// can differ by state, and operations connect a mailbox of their own, write from the order and
// read the answer there. Runs after the other files: it uses the order one of them pushed, and
// takes over the one mailbox the stand-in for Zoho has.
test.describe.configure({ mode: 'serial' });

const CUSTOMER = 'ava.assist@example.com';
const SUBJECT = 'Your installation date';
const NSW_SUBJECT = 'Welcome to Bluven in New South Wales';
let orderUrl = '';

/** Reads the mailboxes once, as the worker does every minute. */
function readMailboxes(): { mailboxes: number; stored: number; failed: number } {
  const out = execFileSync('pnpm', ['exec', 'tsx', 'scripts/sync-mail.ts'], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    env: { ...process.env, DATABASE_URL: E2E.databaseUrl, STORAGE_DIR: E2E.storageDir, APP_URL: E2E.baseURL, ...zohoEnv },
    encoding: 'utf8',
  });
  return JSON.parse(out.trim().split('\n').pop()!) as { mailboxes: number; stored: number; failed: number };
}

const sentByCrm = async () => (await (await fetch(`${E2E.zohoUrl}/__test/sent`)).json()) as { to: string[]; subject: string; content: string; replyTo: string | null }[];

test('an administrator gives one state a welcome text of its own', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'admin');
  await page.goto('/settings/operations');
  const nsw = page.locator('details').filter({ hasText: 'Subject for NSW' });
  await expect(nsw.getByText('Uses the text above')).toBeVisible();
  await nsw.locator('summary').click();
  // Half a text is no text: a subject without the text is refused.
  await nsw.getByLabel('Subject for NSW').fill(NSW_SUBJECT);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(nsw.getByText('Enter the text, or clear the subject to use the general welcome.')).toBeVisible();
  await nsw.getByLabel('Text for NSW').fill('Hi {{first_name}},\n\nThank you for your order {{order_no}}. In New South Wales the next step is the application to your network.\n\nBluven Operations');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(nsw.getByText('Has its own text')).toBeVisible();
  await expect(page.locator('details').filter({ hasText: 'Subject for VIC' }).getByText('Uses the text above')).toBeVisible();
  await context.close();
});

test('operations connect a mailbox of their own and write to the customer from the order', async ({ browser }) => {
  // The stand-in for Zoho has one mailbox. The salesperson who had it gives it up first.
  const sam = await signIn(browser, 'sam');
  await sam.page.goto('/account/email');
  sam.page.on('dialog', (d) => d.accept());
  await sam.page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(sam.page.getByRole('heading', { name: 'No mailbox connected' })).toBeVisible();
  await sam.context.close();

  const { context, page } = await signIn(browser, 'ops');
  await page.getByRole('row').filter({ hasText: 'Ava Assist' }).getByRole('link', { name: 'Review' }).click();
  await page.getByRole('button', { name: 'Accept order' }).click();
  const accept = page.getByRole('dialog');
  await accept.getByLabel(/^The deposit of .* has arrived in the account$/).check();
  await accept.getByRole('button', { name: 'Accept order' }).click();
  await expectStage(page, 'With operations');
  orderUrl = page.url().split('#')[0]!;

  // The installation is in New South Wales: the welcome that was written is that state's.
  const notices = page.locator('section').filter({ has: page.getByRole('heading', { name: 'E-mails to the customer' }) });
  await notices.getByText('Read it').click();
  await expect(notices.getByText(NSW_SUBJECT)).toBeVisible();
  await expect(notices.getByText('In New South Wales the next step is the application to your network.', { exact: false })).toBeVisible();

  // Without a mailbox the order offers the way to connect one.
  const mail = page.locator('#mail');
  await expect(mail.getByRole('button', { name: 'Write an email' })).toHaveCount(0);
  await mail.getByRole('link', { name: 'Connect your mailbox' }).click();
  await page.getByRole('link', { name: 'Connect Zoho Mail' }).click();
  await page.waitForURL(/\/account\/email\?connected=1/);
  await expect(page.getByRole('heading', { name: E2E.mailbox })).toBeVisible();
  await expect(page.getByText('Only e-mail with customers whose order operations has accepted', { exact: false })).toBeVisible();
  // What the mailbox already holds is looked through once, before anything new is written.
  expect(readMailboxes()).toMatchObject({ mailboxes: 1, failed: 0 });

  await page.goto(orderUrl);
  const before = (await sentByCrm()).length;
  await mail.getByRole('button', { name: 'Write an email' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(CUSTOMER);
  await dialog.getByLabel('Subject', { exact: true }).fill(SUBJECT);
  await dialog.getByLabel('Message', { exact: true }).fill('Hi Ava,\n\nWould the 14th suit you for the installation?\n\nOlly');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  const written = mail.locator('li').filter({ hasText: SUBJECT }).first();
  await expect(written.getByText('From operations')).toBeVisible();
  await expect(written.getByText('Would the 14th suit you for the installation?')).toBeVisible();
  const sent = await sentByCrm();
  expect(sent).toHaveLength(before + 1);
  expect(sent.at(-1)).toMatchObject({ to: [CUSTOMER], subject: SUBJECT, replyTo: null });
  await context.close();
});

test('the customer’s answer arrives on the order, and operations answer it from there', async ({ browser }) => {
  const received = await fetch(`${E2E.zohoUrl}/__test/receive`, {
    method: 'POST',
    body: JSON.stringify({ from: CUSTOMER, fromName: 'Ava Assist', subject: `Re: ${SUBJECT}`, inReplyToSubject: SUBJECT, html: '<div>Hi Olly,</div><div>The 14th is fine. Mornings please.</div>' }),
  });
  expect(received.status).toBe(200);
  expect(readMailboxes()).toMatchObject({ mailboxes: 1, failed: 0 });

  const { context, page } = await signIn(browser, 'ops');
  // Operations is told in the CRM, with the way to the order as they see it.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Notifications/ }).click();
  await page.getByRole('link', { name: /email from Ava Assist/ }).first().click();
  await page.waitForURL(/\/ops\/orders\/ord_.*#mail/);

  const mail = page.locator('#mail');
  const answer = mail.locator('li').filter({ hasText: `Re: ${SUBJECT}` }).first();
  await expect(answer.getByText('From the customer')).toBeVisible();
  await expect(answer.getByText('The 14th is fine. Mornings please.')).toBeVisible();
  await shot(page, '25-ops-email');

  await answer.getByRole('button', { name: 'Reply' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue(`Re: ${SUBJECT}`);
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(CUSTOMER);
  await dialog.getByLabel('Message', { exact: true }).fill('Thank you, Ava. The morning of the 14th it is.');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  const sent = await sentByCrm();
  // Sent as an answer to the customer's message, so both mail programs keep the thread together.
  expect(sent.at(-1)).toMatchObject({ to: [CUSTOMER], subject: `Re: ${SUBJECT}` });
  expect(sent.at(-1)!.replyTo).not.toBeNull();
  await context.close();

  // A manager reads the same correspondence on the order, and sees who wrote what.
  const salesUrl = orderUrl.replace('/ops/orders/', '/orders/');
  const manager = await signIn(browser, 'manager');
  await manager.page.goto(`${salesUrl}?tab=email`);
  await expect(manager.page.getByText(`Re: ${SUBJECT}`).first()).toBeVisible();
  await expect(manager.page.getByText('From Olly Ops to', { exact: false }).first()).toBeVisible();
  await manager.context.close();

  // The salesperson does not: what operations and the customer write to each other is not theirs to follow.
  const sam = await signIn(browser, 'sam');
  await sam.page.goto(`${salesUrl}?tab=email`);
  const sections = sam.page.getByRole('navigation', { name: 'Sections' });
  await expect(sections.getByRole('link', { name: 'Email' })).toHaveAttribute('aria-current', 'page');
  await expect(sam.page.getByText(SUBJECT, { exact: false })).toHaveCount(0);
  await expect(sam.page.getByText('From Olly Ops to', { exact: false })).toHaveCount(0);
  // Nor is there an Operations tab, or the welcome operations sent, on the timeline.
  await sam.page.goto(salesUrl);
  await expect(sections.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(sections.getByRole('link', { name: 'Operations' })).toHaveCount(0);
  await expect(sam.page.getByText('Accepted by operations', { exact: false }).first()).toBeVisible();
  await expect(sam.page.getByText(NSW_SUBJECT, { exact: false })).toHaveCount(0);
  await sam.context.close();
});
