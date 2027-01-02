import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E } from '../env';
import { expectStage, openTab, readMailboxes, sentByCrm, shot, signIn, state, storyLine, writeMessage } from './helpers';

// After the sale: the mailbox customers write to opens requests, after-sales finds the customer
// and their orders, answers from there, passes on what others have to do, and everybody else sees
// what they may. Runs after the other files: it uses the finished order of the journey.
test.describe.configure({ mode: 'serial' });

const SUPPORT = E2E.supportMailbox;
const JANE = 'jane.smith@example.com';
const HOME = 'jsmith.home@example.net';
const SUBJECT = 'The battery shows an error';
let requestUrl = '';
let orderNo = '';

/** Somebody writes to the after-sales address, and the CRM reads its mailboxes. */
async function arrives(message: { from: string; fromName?: string; subject: string; html: string; inReplyToSubject?: string; replyTo?: string }): Promise<{ stored: number; failed: number }> {
  const res = await fetch(`${E2E.zohoUrl}/__test/receive`, { method: 'POST', body: JSON.stringify({ to: SUPPORT, ...message }) });
  expect(res.status).toBe(200);
  return readMailboxes();
}

const menu = (page: Page): Locator => page.getByRole('navigation', { name: 'Main' });
/** The page itself, without the notices that pop up about what has just arrived. */
const on = (page: Page): Locator => page.getByRole('main');
/** What was said and done on a request, as distinct from the note at the top that something is new. */
const said = (page: Page): Locator => page.locator('#said');
/** The state of the request, next to its title. */
const stateOf = (page: Page, name: string): Locator => page.locator('h1').getByText(name, { exact: true });

test('after-sales connects the mailbox customers write to', async ({ browser }) => {
  await fetch(`${E2E.zohoUrl}/__test/sign-in-to`, { method: 'POST', body: JSON.stringify({ address: SUPPORT }) });
  const { context, page } = await signIn(browser, 'support');
  // Signing in leads to what there is to do.
  await expect(page.getByRole('heading', { name: 'Requests', exact: true })).toBeVisible();
  await expect(page.getByText('No mailbox is connected for after-sales yet')).toBeVisible();
  await page.getByRole('link', { name: 'Set it up under “Your mailbox”' }).click();
  await page.getByRole('link', { name: 'Connect Zoho Mail' }).click();
  await page.waitForURL(/\/account\/email\?connected=1/);
  await expect(page.getByText(`What customers wrote to ${SUPPORT}`)).toBeVisible();

  // An address of that name, connected by somebody in after-sales, needs no setting. It could be another address, or none.
  const choice = page.locator('#after-sales');
  await expect(choice.getByLabel('Everything that arrives in this mailbox')).toBeChecked();
  const address = choice.getByLabel('The after-sales address');
  await expect(address).toBeHidden();
  await choice.getByLabel('Only what is sent to one address').check();
  await address.fill(state().users.alex.email);
  await choice.getByRole('button', { name: 'Save' }).click();
  await expect(choice.getByText('This is Alex Sales’s own address.').first()).toBeVisible();
  await choice.getByLabel('Everything that arrives in this mailbox').check();
  await choice.getByRole('button', { name: 'Save' }).click();
  await expect(choice.getByText('This is Alex Sales’s own address.')).toHaveCount(0);
  await shot(page, '40-after-sales-mailbox');
  await page.goto('/support');
  await expect(page.getByText('No mailbox is connected for after-sales yet')).toHaveCount(0);
  await expect(page.getByText('Nothing to do')).toBeVisible();
  await context.close();
});

test('a customer’s e-mail opens a request with the customer and the order, and is answered from there', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'support');
  expect(await arrives({ from: JANE, fromName: 'Jane Smith', subject: SUBJECT, html: '<p>Hi,</p><p>The battery has been red since this morning. It says E-204.</p>' })).toMatchObject({ stored: 1, failed: 0 });
  await page.reload();
  await expect(menu(page).getByRole('link', { name: /After-sales/ })).toContainText('1');
  await shot(page, '41-requests');
  await on(page).getByRole('link', { name: SUBJECT }).click();
  await page.waitForURL(/\/support\/srq_/);
  requestUrl = page.url();

  await expect(stateOf(page, 'To do')).toBeVisible();
  await expect(said(page).getByText('It says E-204.')).toBeVisible();
  await expect(page.locator('#customer').getByText('Jane Smith')).toBeVisible();
  await expect(page.locator('#customer').getByRole('link', { name: '0412 345 678' })).toHaveAttribute('href', 'tel:0412345678');
  // Jane has one order, so there is no doubt which one it is about.
  await expect(page.locator('#orders').getByText('This request is about it')).toBeVisible();
  orderNo = (await page.locator('#orders').getByRole('link', { name: /^NSW-/ }).textContent())!;

  await page.getByRole('button', { name: 'Reply' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(`Sent from ${SUPPORT}.`)).toBeVisible();
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(JANE);
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue(`Re: ${SUBJECT}`);
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'Hi Jane,\n\nPlease switch it off and on again. Does the light turn green?\n\nSue');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  const sent = (await sentByCrm()).at(-1)!;
  expect(sent).toMatchObject({ from: SUPPORT, to: [JANE], subject: `Re: ${SUBJECT}` });
  expect(sent.replyTo).not.toBeNull();
  // The next step is the customer's: it is off the list until she answers.
  await expect(stateOf(page, 'Waiting for the customer')).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'After-sales', exact: true })).toBeVisible();

  expect(await arrives({ from: JANE, fromName: 'Jane Smith', subject: `Re: ${SUBJECT}`, inReplyToSubject: `Re: ${SUBJECT}`, html: '<p>No, it is still red.</p>' })).toMatchObject({ stored: 1, failed: 0 });
  await page.reload();
  await expect(stateOf(page, 'To do')).toBeVisible();
  await expect(said(page).getByText('No, it is still red.')).toBeVisible();

  // Then she is called, which is kept with the rest.
  await page.getByRole('radio', { name: 'Call' }).click();
  await page.getByLabel('What happened').fill('Told Jane how to reset the breaker.');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Told Jane how to reset the breaker.')).toHaveCount(1);
  await shot(page, '42-request');
  await context.close();
});

test('after-sales reads the whole order, without what it cost and earned', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'support');
  await page.goto(requestUrl);
  await page.locator('#orders').getByRole('link', { name: orderNo }).click();
  await page.waitForURL(/\/support\/orders\/ord_/);
  await expect(page.getByRole('heading', { name: 'What the customer bought' })).toBeVisible();
  // How far the order is stands first, in the words everybody reads for it: this one is finished.
  await expectStage(page, 'Completed');
  // The top of the page leads to what the customer asked about this order, and says how much of it is open.
  await expect(page.getByRole('navigation', { name: 'Related' }).getByRole('link', { name: /^Requests\s*1\s*1 open$/ })).toHaveAttribute('href', new URL(requestUrl).pathname);
  await expect(page.getByRole('list', { name: 'Order progress' }).getByRole('listitem')).toHaveCount(7);
  await expect(page.getByRole('list', { name: 'Order progress' }).locator('[aria-current=step]')).toHaveCount(0);
  await expect(page.locator('#requests').getByRole('link', { name: SUBJECT })).toBeVisible();
  await shot(page, '43-order-for-after-sales');
  const money = /Cost of the job|Gross profit|margin|Commission/i;
  await expect(page.locator('main')).not.toContainText(money);
  for (const tab of ['Invoice', 'Documents', 'Email', 'Timeline']) {
    await openTab(page, tab);
    await expect(page.locator('main')).not.toContainText(money);
  }
  // The conversation is on the order as well.
  await expect(storyLine(page, `Email from Jane Smith: ${SUBJECT}`)).toBeVisible();
  const orderId = /ord_\w+/.exec(page.url())![0];
  for (const closed of ['/costs', '/invoices', '/pricing', '/reports/delivery', '/finance', '/ops', '/ops/purchasing', '/ops/installers', '/orders', '/dashboard', '/team', '/audit', '/settings/users', '/settings/email', `/ops/orders/${orderId}`, `/finance/orders/${orderId}`]) {
    expect((await page.goto(closed))!.status(), closed).toBe(404);
  }
  await context.close();
});

test('somebody who writes from another address is matched to the customer, and advertising is let go', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'support');
  expect(await arrives({ from: HOME, fromName: 'J', subject: 'A cracked panel', html: `<p>Hello, this is about order ${orderNo}. One panel looks cracked.</p>` })).toMatchObject({ stored: 1, failed: 0 });
  expect(await arrives({ from: 'hello@ads.example', fromName: 'Top Ads', subject: 'More customers for you', html: '<p>We bring you to page one.</p>' })).toMatchObject({ stored: 1, failed: 0 });
  await page.goto('/support');
  await expect(page.getByRole('row').filter({ hasText: 'A cracked panel' }).getByText('Not matched to a customer yet')).toBeVisible();
  await on(page).getByRole('link', { name: 'A cracked panel' }).click();
  const who = page.locator('#who');
  await expect(who.getByText('The order number is in the message')).toBeVisible();
  await expect(who.getByLabel(`Put ${HOME} on their record as well`)).toBeChecked();
  await shot(page, '44-who-is-this');
  await who.getByRole('button', { name: 'It is them' }).click();
  await expect(page.locator('#customer').getByText(HOME)).toBeVisible();
  await expect(who).toHaveCount(0);

  await page.goto('/support');
  await on(page).getByRole('link', { name: 'More customers for you' }).click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'This is no customer' }).click();
  await page.waitForURL((url) => url.pathname === '/support');
  await expect(page.getByText('More customers for you')).toHaveCount(0);
  // What they write next stays in the mailbox, until somebody lets them in again.
  expect(await arrives({ from: 'hello@ads.example', fromName: 'Top Ads', subject: 'Still interested?', html: '<p>Page one!</p>' })).toMatchObject({ stored: 0, failed: 0 });
  await page.getByText('Mail from 1 address is left out').click();
  await page.getByRole('button', { name: 'Let in again' }).click();
  await expect(page.getByText('Mail from 1 address is left out')).toHaveCount(0);
  // Then what they wrote in the last two weeks comes in after all.
  expect(readMailboxes()).toMatchObject({ stored: 2, failed: 0 });
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'Top Ads' })).toBeVisible();
  await context.close();
});

test('what a customer writes on the website is their request, not the website’s', async ({ browser }) => {
  // The mail the website's own code sends to the team. The address in it is new to us, the telephone number is Jane's.
  const { form } = JSON.parse(readFileSync(new URL('../../packages/integrations/test/fixtures/website-mails.json', import.meta.url), 'utf8')) as { form: { subject: string; replyTo: string; html: string } };
  const { context, page } = await signIn(browser, 'support');
  expect(await arrives({ ...form, from: 'website@bluven.example', fromName: 'Bluven Energy', html: form.html.replaceAll('0491 570 158', '0412 345 678') })).toMatchObject({ stored: 1, failed: 0 });
  await page.goto('/support');
  await expect(page.getByRole('row').filter({ hasText: 'Battery issue' }).getByText('On the website')).toBeVisible();
  await on(page).getByRole('link', { name: 'Battery issue' }).click();
  await expect(page.getByText('From the website')).toBeVisible();
  await expect(said(page).getByText('The battery stops at 40%.')).toBeVisible();
  const who = page.locator('#who');
  await expect(who.getByText('Same phone number')).toBeVisible();
  await shot(page, '48-request-from-the-website');
  await who.getByRole('button', { name: 'It is them' }).click();
  await expect(page.locator('#customer').getByText('Jane Smith')).toBeVisible();

  await page.getByRole('button', { name: 'Reply' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(form.replyTo);
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue('Re: Battery issue');
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'We come on Monday.');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  // What the website sent us stays with us.
  expect((await sentByCrm()).at(-1)).toMatchObject({ from: SUPPORT, to: [form.replyTo], subject: 'Re: Battery issue', replyTo: null });

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByLabel('What was done').fill('A visit is booked.');
  await page.getByRole('button', { name: 'Close the request' }).click();
  await expect(stateOf(page, 'Closed')).toBeVisible();
  await context.close();
});

test('a call is taken down on the customer’s page, goes to operations, and comes back done', async ({ browser }) => {
  const sue = await signIn(browser, 'support');
  await menu(sue.page).getByRole('link', { name: 'Customers' }).click();
  await expect(sue.page.getByRole('link', { name: 'Jane Smith' })).toBeVisible();
  await shot(sue.page, '45-customers');
  await sue.page.getByLabel('Search', { exact: true }).fill('0412345678');
  await sue.page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(sue.page.getByRole('row')).toHaveCount(2);
  await sue.page.getByRole('link', { name: 'Jane Smith' }).click();
  await sue.page.waitForURL(/\/customers\/cus_/);
  await expect(sue.page.locator('#requests').getByRole('link', { name: 'A cracked panel' })).toBeVisible();
  await shot(sue.page, '46-customer');

  await sue.page.getByRole('button', { name: 'Enter a request' }).click();
  const enter = sue.page.getByRole('dialog');
  await enter.getByLabel('What it is about').fill('The app shows no production');
  await enter.getByLabel('What they said').fill('Nothing in the app since Monday.');
  await enter.getByRole('button', { name: 'Enter the request' }).click();
  await sue.page.waitForURL(/\/support\/srq_/);
  await expect(sue.page.getByText('Customer called: The app shows no production')).toBeVisible();
  const requestNo = /SR-\d{4}-\d+/.exec((await sue.page.locator('h1').textContent())!)![0];
  await sue.page.getByRole('button', { name: 'Pass on' }).click();
  const pass = sue.page.getByRole('dialog');
  await pass.getByLabel('To', { exact: true }).selectOption({ label: 'Operations' });
  await pass.getByLabel('What they should know').fill('Please look at the data logger.');
  await pass.getByRole('button', { name: 'Pass on' }).click();
  await expect(pass).toBeHidden();
  await expect(sue.page.getByText('with Operations')).toBeVisible();

  const ops = await signIn(browser, 'ops');
  await expect(menu(ops.page).getByRole('link', { name: /After-sales/ })).toContainText('1');
  await menu(ops.page).getByRole('link', { name: /After-sales/ }).click();
  await on(ops.page).getByRole('link', { name: 'The app shows no production' }).click();
  await expect(on(ops.page).getByText('Please look at the data logger.')).toBeVisible();
  await ops.page.getByRole('button', { name: 'Close', exact: true }).click();
  await ops.page.getByLabel('What was done').fill('Restarted the data logger; it shows production again.');
  await ops.page.getByRole('button', { name: 'Close the request' }).click();
  await expect(stateOf(ops.page, 'Closed')).toBeVisible();
  await ops.context.close();

  // Whoever entered it hears about it.
  await sue.page.goto('/notifications');
  await expect(on(sue.page).getByText(`Request ${requestNo} is closed`)).toBeVisible();
  await sue.context.close();
});

test('somebody who is still with sales is found by their number, and passed on to who looks after them', async ({ browser }) => {
  const sue = await signIn(browser, 'support');
  await menu(sue.page).getByRole('link', { name: 'Customers' }).click();
  const search = async (q: string) => {
    await sue.page.getByLabel('Search', { exact: true }).fill(q);
    await sue.page.getByRole('button', { name: 'Search', exact: true }).click();
  };
  // Mia has not bought and has not been in touch: she is in no list, and her name leads nowhere.
  await sue.page.getByRole('link', { name: /^Everyone/ }).click();
  await sue.page.waitForURL(/view=all/);
  await expect(sue.page.getByRole('link', { name: 'Jane Smith' })).toBeVisible();
  await expect(sue.page.getByText('Mia Mailer')).toHaveCount(0);
  await search('Mia Mailer');
  await expect(sue.page.getByText('No customer matches your search')).toBeVisible();
  await expect(sue.page.getByText('To find somebody who is still with sales, enter their whole phone number, e-mail address or order number.')).toBeVisible();
  await shot(sue.page, '46b-customer-still-with-sales');

  // She calls, and says her number.
  await search('0413 222 333');
  await sue.page.getByRole('link', { name: 'Mia Mailer' }).click();
  await sue.page.waitForURL(/\/customers\/cus_/);
  await sue.page.getByRole('button', { name: 'Enter a request' }).click();
  const enter = sue.page.getByRole('dialog');
  await enter.getByLabel('What it is about').fill('Would like the quote with a bigger battery');
  await enter.getByRole('button', { name: 'Enter the request' }).click();
  await sue.page.waitForURL(/\/support\/srq_/);
  await sue.page.getByRole('button', { name: 'Pass on' }).click();
  const pass = sue.page.getByRole('dialog');
  await pass.getByLabel('To', { exact: true }).selectOption({ label: 'Alex Sales (salesperson on their latest order)' });
  await pass.getByRole('button', { name: 'Pass on' }).click();
  await expect(pass).toBeHidden();
  await expect(sue.page.getByText('with Alex Sales')).toBeVisible();

  const alex = await signIn(browser, 'alex');
  await menu(alex.page).getByRole('link', { name: /After-sales/ }).click();
  await on(alex.page).getByRole('link', { name: 'Would like the quote with a bigger battery' }).click();
  await alex.page.getByRole('button', { name: 'Close', exact: true }).click();
  await alex.page.getByLabel('What was done').fill('Rang her; a new proposal is on its way.');
  await alex.page.getByRole('button', { name: 'Close the request' }).click();
  await expect(stateOf(alex.page, 'Closed')).toBeVisible();
  await alex.context.close();

  // From now on after-sales knows her by her name as well.
  await sue.page.goto('/customers');
  await search('Mia Mailer');
  await expect(sue.page.getByRole('link', { name: 'Mia Mailer' })).toBeVisible();
  await sue.context.close();
});

test('everybody else sees what is theirs to see', async ({ browser }) => {
  const requestPath = new URL(requestUrl).pathname;
  // A salesperson finds the customers of their own orders. What comes after the push is not theirs to follow.
  expect(await arrives({ from: 'ava.assist@example.com', fromName: 'Ava Assist', subject: 'Which day will it be?', html: '<p>Can you tell me the day yet?</p>' })).toMatchObject({ stored: 1, failed: 0 });
  const sales = await signIn(browser, 'alex');
  await menu(sales.page).getByRole('link', { name: 'Customers' }).click();
  await expect(sales.page.getByRole('link', { name: 'Ava Assist' })).toBeVisible();
  await expect(sales.page.getByText('Jane Smith')).toHaveCount(0);
  await sales.page.getByRole('link', { name: 'Ava Assist' }).click();
  await expect(sales.page.locator('#requests').getByText('None that you work on or entered.')).toBeVisible();
  await openTab(sales.page, 'Email');
  await expect(sales.page.getByText('Which day will it be?')).toHaveCount(0);
  expect((await sales.page.goto(requestPath))!.status()).toBe(404);
  await sales.context.close();

  const finance = await signIn(browser, 'fin');
  await expect(menu(finance.page).getByRole('link', { name: 'Customers' })).toHaveCount(0);
  for (const path of ['/customers', '/support', requestPath]) expect((await finance.page.goto(path))!.status(), path).toBe(404);
  await finance.context.close();

  const manager = await signIn(browser, 'manager');
  await manager.page.goto(requestPath);
  await expect(manager.page.getByRole('button', { name: 'Reply' }).first()).toBeVisible();
  await manager.page.goto('/settings/email');
  await expect(manager.page.getByRole('row').filter({ hasText: SUPPORT }).getByText('For after-sales')).toBeVisible();
  await manager.context.close();
});
