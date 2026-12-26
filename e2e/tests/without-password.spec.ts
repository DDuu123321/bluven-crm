import { expect, test } from '@playwright/test';
import { E2E } from '../env';
import { sentByCrm, shot, signIn } from './helpers';

// Somebody forgot their password: asking for the link on the sign-in page, the e-mail, the new
// password. A person of her own is made for it, so that nobody else's sign-in changes.

const FERN = 'fern@bluven.test';
const SUBJECT = 'Choose a new password for Bluven CRM';

/** The link in the newest e-mail of that subject to an address, or null while there is none. */
async function linkSentTo(address: string): Promise<string | null> {
  const mail = (await sentByCrm()).filter((m) => m.to.includes(address) && m.subject === SUBJECT).at(-1);
  return mail ? (/href="([^"]+\/login\/reset\?token=[A-Za-z0-9_-]+)"/.exec(mail.content)?.[1] ?? null) : null;
}

test('with no mailbox to send a link from, the sign-in page says who helps', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await expect(page.getByText('Forgot your password? Ask an administrator to reset it.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Forgot your password?' })).toHaveCount(0);
  // The page itself says the same to somebody who kept its address.
  await page.goto('/login/forgot');
  await expect(page.getByText('The CRM cannot send the link at the moment. Ask an administrator to reset your password.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send me the link' })).toHaveCount(0);
  await context.close();
});

test('somebody who forgot their password gets a link by e-mail and chooses a new one', async ({ browser }) => {
  // An administrator adds her, and connects a mailbox of their own: that is where the links go out from.
  await fetch(`${E2E.zohoUrl}/__test/sign-in-to`, { method: 'POST', body: JSON.stringify({ address: E2E.adminMailbox }) });
  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/settings/users');
  await admin.page.getByRole('button', { name: 'Add user' }).click();
  const dialog = admin.page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Fern Forgetful');
  await dialog.getByLabel('Email').fill(FERN);
  await dialog.getByLabel('Temporary password').fill('Temporary-pass-7');
  await dialog.getByRole('button', { name: 'Add user' }).click();
  await expect(admin.page.getByRole('cell', { name: FERN })).toBeVisible();
  await admin.page.goto('/account/email');
  await admin.page.getByRole('link', { name: 'Connect Zoho Mail' }).click();
  await admin.page.waitForURL(/\/account\/email\?connected=1/);
  await fetch(`${E2E.zohoUrl}/__test/sign-in-to`, { method: 'POST', body: JSON.stringify({ address: E2E.mailbox }) });

  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  await shot(page, '55-forgot-password');

  // An address nobody has an account for is answered like any other, and is sent nothing.
  await page.getByLabel('Email').fill('nobody@bluven.test');
  await page.getByRole('button', { name: 'Send me the link' }).click();
  await expect(page.getByText('If that address has an account here, an e-mail with a link is on its way.')).toBeVisible();
  await page.goto('/login/forgot');
  await page.getByLabel('Email').fill(FERN.toUpperCase());
  await page.getByRole('button', { name: 'Send me the link' }).click();
  await expect(page.getByText('If that address has an account here, an e-mail with a link is on its way.')).toBeVisible();
  await expect(page.getByText('The link works once, for 60 minutes.')).toBeVisible();
  await shot(page, '56-forgot-password-sent');

  await expect.poll(() => linkSentTo(FERN), { timeout: 20_000 }).not.toBeNull();
  const link = (await linkSentTo(FERN))!;
  expect(link.startsWith(`${E2E.baseURL}/login/reset?token=`)).toBe(true);
  const sent = await sentByCrm();
  expect(sent.filter((m) => m.subject === SUBJECT).map((m) => [m.from, m.to])).toEqual([[E2E.adminMailbox, [FERN]]]);
  expect(sent.at(-1)!.content).toContain('Hello Fern Forgetful,');

  // The link leads to the page for her account. What will not do as a password is said; then it is set.
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await expect(page.getByText(`For the account ${FERN}`)).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill('Something-of-my-own-4');
  await page.getByLabel('New password again').fill('Something-else-5');
  await page.getByRole('button', { name: 'Set the password' }).click();
  await expect(page.getByText('The two new passwords do not match.')).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill('aaaaaaaaaaaa');
  await page.getByLabel('New password again').fill('aaaaaaaaaaaa');
  await page.getByRole('button', { name: 'Set the password' }).click();
  await expect(page.getByText('Use a less repetitive password.')).toBeVisible();
  await shot(page, '57-new-password');
  await page.getByLabel('New password', { exact: true }).fill('Something-of-my-own-4');
  await page.getByLabel('New password again').fill('Something-of-my-own-4');
  await page.getByRole('button', { name: 'Set the password' }).click();
  await expect(page).toHaveURL(/\/login\?changed/);
  await expect(page.getByText('Your new password is set. Sign in with it.')).toBeVisible();

  // The temporary password is gone, the new one lets her in, and there is nothing more to change.
  await page.getByLabel('Email').fill(FERN);
  await page.getByLabel('Password').fill('Temporary-pass-7');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
  await page.getByLabel('Password').fill('Something-of-my-own-4');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  expect(new URL(page.url()).pathname).not.toBe('/account/password');
  await context.close();

  // The link worked once. Whoever opens it again is told so, and where to get another.
  const later = await browser.newContext();
  const again = await later.newPage();
  await again.goto(link);
  await expect(again.getByRole('alert').filter({ hasText: 'This link no longer works' })).toBeVisible();
  await expect(again.getByRole('button', { name: 'Set the password' })).toHaveCount(0);
  await again.getByRole('link', { name: 'Ask for a new link' }).click();
  await expect(again.getByRole('button', { name: 'Send me the link' })).toBeVisible();
  // In Chinese like the rest of the CRM.
  await again.getByRole('button', { name: '中文' }).click();
  await expect(again.getByRole('heading', { name: '忘了密码？' })).toBeVisible();
  await expect(again.getByRole('button', { name: '把链接发给我' })).toBeVisible();
  await shot(again, '58-forgot-password-chinese');
  await again.goto(link);
  await expect(again.getByRole('alert').filter({ hasText: '这个链接已经不能用了' })).toBeVisible();
  await later.close();

  // The administrator reads in the audit log what was sent and what came of it.
  await admin.page.goto('/audit');
  await expect(admin.page.getByText(`A link to choose a new password was sent to ${FERN}, from ${E2E.adminMailbox}`).first()).toBeVisible();
  await expect(admin.page.getByText(`Fern Forgetful chose a new password by the link sent to ${FERN}`).first()).toBeVisible();
  await admin.context.close();
});
