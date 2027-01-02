import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../env';
import { correctLeadSource, openMore, openTab, readMailboxes, shot, signIn, state, storyLine, wholeStory } from './helpers';

// Leads nobody has yet: salespeople take them by themselves, managers still hand them out, and
// whoever does both can do either.
test.describe.configure({ mode: 'serial' });

const LEADS = [
  { externalId: 'take-1', firstName: 'Tessa', lastName: 'Taken', phone: '0416 222 333', email: 'tessa.taken@example.com', address: '8 Quick St', suburb: 'Manly', state: 'NSW', postcode: '2095', components: ['Solar', 'Battery'], monthlyBill: 280 },
  { externalId: 'take-2', firstName: 'Hugo', lastName: 'Handed', phone: '0416 444 555', email: 'hugo.handed@example.com', address: '15 Slow Rd', suburb: 'Ryde', state: 'NSW', postcode: '2112', components: ['Solar'] },
  { externalId: 'take-3', firstName: 'Wendy', lastName: 'Waiting', phone: '0416 666 777', email: 'wendy.waiting@example.com', address: '3 Calm Cl', suburb: 'Mosman', state: 'NSW', postcode: '2088' },
];

const pool = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Unassigned leads/ });
const row = (page: Page, name: string) => page.getByRole('main').getByRole('listitem').filter({ hasText: name });

test('a salesperson takes a lead by opening the job, and of two the first one gets it', async ({ browser }) => {
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: LEADS }) });
  expect(res.status).toBe(200);

  // The manager's page is open from before anything is taken.
  const manager = await signIn(browser, 'manager');
  await pool(manager.page).click();
  await expect(manager.page.getByLabel('Select Tessa Taken')).toBeVisible();
  // A manager who does not sell hands leads out and takes none.
  await expect(manager.page.getByRole('main').getByRole('button', { name: 'Open job' })).toHaveCount(0);

  const alex = await signIn(browser, 'alex');
  await expect(pool(alex.page)).toContainText('3');
  await pool(alex.page).click();
  await expect(row(alex.page, 'Tessa Taken')).toContainText('Manly NSW 2095 · Solar, Battery · Bill about $280/month');
  await expect(row(alex.page, 'Tessa Taken')).toContainText('Bluven website');
  // How to reach the customer is not on the page, nor in what the page was sent.
  const source = (await alex.page.content()) + (await (await alex.context.request.get('/orders/unassigned')).text());
  for (const hidden of ['0416', '416222333', 'tessa.taken', 'Quick St', 'Slow Rd']) expect(source, hidden).not.toContain(hidden);
  await shot(alex.page, '48-leads-to-take');

  const sam = await signIn(browser, 'sam');
  await pool(sam.page).click();
  await row(sam.page, 'Tessa Taken').getByRole('button', { name: 'Open job' }).click();
  // The website brought the customer, so there is nothing to choose.
  await expect(sam.page.getByRole('dialog').getByText('Bluven website', { exact: true })).toBeVisible();
  await expect(sam.page.getByRole('dialog').getByRole('combobox')).toHaveCount(0);

  // Alex is faster, and knows better where the customer came from.
  await row(alex.page, 'Tessa Taken').getByRole('button', { name: 'Open job' }).click();
  const dialog = alex.page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Open the job of Tessa Taken' })).toBeVisible();
  await correctLeadSource(dialog, 'Referral from a customer', 'Jane Smith');
  await shot(alex.page, '49-take-a-lead');
  await dialog.getByRole('button', { name: 'Open job' }).click();
  await alex.page.waitForURL(/\/orders\/ord_/);
  await expect(alex.page.locator('h1')).toContainText('Tessa Taken');
  await expect(alex.page.locator('h1')).toContainText('Qualifying');
  await expect(alex.page.getByText('0416 222 333').filter({ visible: true }).first()).toBeVisible();
  await expect(alex.page.getByText('8 Quick St', { exact: false }).filter({ visible: true }).first()).toBeVisible();
  await expect(alex.page.getByText('Lead source: Referral from a customer (Jane Smith)', { exact: false }).filter({ visible: true }).first()).toBeVisible();
  await expect(alex.page.getByText('Claimed by Alex Sales')).toBeVisible();
  const taken = alex.page.url();

  await sam.page.getByRole('dialog').getByRole('button', { name: 'Open job' }).click();
  await expect(sam.page.getByRole('dialog').getByText('This lead can no longer be taken: a colleague was faster, or a manager is looking after it.')).toBeVisible();
  expect((await sam.page.goto(taken))!.status()).toBe(404);

  // The manager still sees all three. What Alex has taken stays with Alex.
  await manager.page.getByLabel('Select Tessa Taken').check();
  await manager.page.getByLabel('Select Hugo Handed').check();
  const toSam = (await manager.page.getByLabel('Assign selected to').locator('option').allTextContents()).find((text) => text.startsWith('Sam Sales'))!;
  await manager.page.getByLabel('Assign selected to').selectOption({ label: toSam });
  await manager.page.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(manager.page.getByText('1 order assigned. 1 had been taken by a salesperson in the meantime.')).toBeVisible();
  await expect(manager.page.getByLabel('Select Tessa Taken')).toHaveCount(0);
  await expect(manager.page.getByLabel('Select Hugo Handed')).toHaveCount(0);
  await expect(manager.page.getByLabel('Select Wendy Waiting')).toBeVisible();
  await manager.page.goto(taken);
  await expect(manager.page.getByText('Salesperson: Alex Sales', { exact: false })).toBeVisible();

  await sam.page.goto('/orders');
  await expect(sam.page.getByRole('link', { name: 'Hugo Handed' })).toBeVisible();
  await pool(sam.page).click();
  await expect(sam.page.getByRole('main').getByRole('listitem')).toHaveCount(1);
  for (const one of [manager, alex, sam]) await one.context.close();
});

test('on a phone the button is there without scrolling sideways', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'alex');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/orders/unassigned');
  const button = row(page, 'Wendy Waiting').getByRole('button', { name: 'Open job' });
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, '50-leads-to-take-phone');
  await context.close();
});

test('whoever manages and sells hands leads out and takes them, from the list and from the lead', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'owner');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await pool(page).click();
  const lead = page.getByRole('row').filter({ hasText: 'Wendy Waiting' });
  await expect(lead.getByRole('checkbox')).toBeVisible();
  await expect(lead.getByRole('button', { name: 'Open job' })).toBeVisible();
  // Loaded afresh as well: what the server sends and what the browser builds agree.
  await page.reload();
  await shot(page, '51-unassigned-hand-out-or-take');

  await lead.getByRole('link', { name: 'Wendy Waiting' }).click();
  await expect(page.getByText('Assign it to a salesperson, or open the job and it is yours.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assign', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open job' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Open job' }).click();
  await expect(page.locator('h1')).toContainText('Qualifying');
  await expect(page.getByText('Salesperson: Olive Owner', { exact: false })).toBeVisible();
  await pool(page).click();
  await expect(page.getByText('The pool is empty')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('whoever left the website’s chat only an e-mail address comes in by e-mail, and is written to', async ({ browser }) => {
  // The website writes to the office, in the mailbox that Sam has connected. The message is one its own code made.
  const { enquiry } = JSON.parse(readFileSync(new URL('../../packages/integrations/test/fixtures/website-mails.json', import.meta.url), 'utf8')) as { enquiry: { subject: string; replyTo: string; html: string } };
  const res = await fetch(`${E2E.zohoUrl}/__test/receive`, { method: 'POST', body: JSON.stringify({ from: 'website@bluven.example', fromName: 'Bluven Energy', ...enquiry }) });
  expect(res.status).toBe(200);
  expect(readMailboxes()).toMatchObject({ leads: 1, stored: 0, failed: 0 });

  const manager = await signIn(browser, 'manager');
  await pool(manager.page).click();
  const listed = manager.page.getByRole('row').filter({ hasText: 'Nora Jane Nash' });
  await expect(listed).toContainText('No phone number');
  await expect(listed).toContainText('nora@home.example');
  await manager.context.close();

  const { context, page } = await signIn(browser, 'alex');
  await pool(page).click();
  await expect(row(page, 'Nora Jane Nash')).toContainText('Rockingham WA 6168 · E-mail address only, no phone number');
  expect(await page.content()).not.toContain('nora@home.example');
  await shot(page, '52-lead-without-a-number');
  await row(page, 'Nora Jane Nash').getByRole('button', { name: 'Open job' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Open job' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  await expect(page.getByRole('link', { name: 'nora@home.example' }).filter({ visible: true }).first()).toBeVisible();
  // What they asked for is behind the line of the enquiry, from before the job was opened.
  await wholeStory(page);
  await storyLine(page, 'Lead received via').click();
  await expect(page.getByText('Wants a battery added to a 6.6 kW system from 2021 & backup for the fridge.', { exact: false }).filter({ visible: true }).first()).toBeVisible();
  await shot(page, '53-job-without-a-number');

  // The name can be put right without a number. Operations gets the order only with one.
  const dialog = page.getByRole('dialog', { name: 'Edit customer' });
  const save = async (fill: () => Promise<void>) => {
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
    await fill();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
  };
  await save(() => dialog.getByLabel('Last name').fill('Nash'));
  await expect(page.locator('h1')).toContainText('Nora Nash');
  await openTab(page, 'Handoff');
  const missing = page.getByRole('listitem').filter({ hasText: 'Customer’s phone number' });
  await expect(missing).toContainText('Operations has to be able to call the customer.');
  await missing.getByRole('link', { name: 'Fix' }).click();
  await save(() => dialog.getByLabel('Phone 1').fill('0491 570 156'));
  await openTab(page, 'Handoff');
  await expect(page.getByText('Installation address').first()).toBeVisible();
  await expect(missing).toHaveCount(0);
  await context.close();

  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/settings/intake-channels');
  await expect(admin.page.getByText(/Chat visitors who leave an e-mail address .* Last one received /)).toBeVisible();
  await shot(admin.page, '54-intake-channels');
  await admin.context.close();
});

test('the company says which lead source is filled in by itself, and where nothing is, the salesperson chooses', async ({ browser }) => {
  const manager = await signIn(browser, 'manager');
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Administration' }).click();
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Lead sources' }).click();
  const card = manager.page.locator('#by-itself');
  const website = card.getByLabel(/^Bluven website(?!, from partners)/);
  const chosen = (select: typeof website) => select.evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]!.text);
  await expect.poll(() => chosen(website)).toBe('Bluven website');
  await expect.poll(() => chosen(card.getByLabel(/^Bluven website, from partners/))).toBe('Partner');
  await expect.poll(() => chosen(card.getByLabel(/^Manual entry/))).toBe('The salesperson chooses');
  await shot(manager.page, '120-lead-source-by-itself');
  await website.selectOption({ label: 'The salesperson chooses' });
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText('Saved.')).toBeVisible();

  // It counts from now on: what comes in gets no source, and whoever opens the job has to say it.
  const late = { externalId: 'take-4', firstName: 'Cleo', lastName: 'Chosen', phone: '0416 888 999', email: 'cleo.chosen@example.com', address: '5 Late Ln', suburb: 'Ryde', state: 'NSW', postcode: '2112' };
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [late] }) });
  expect(res.status).toBe(200);
  const { context, page } = await signIn(browser, 'alex');
  await pool(page).click();
  await row(page, 'Cleo Chosen').getByRole('button', { name: 'Open job' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Open job' }).click();
  await expect(dialog.getByText('Choose where this customer came from.')).toBeVisible();
  await dialog.getByLabel('Lead source', { exact: true }).selectOption({ label: 'Referral from a customer' });
  await dialog.getByRole('button', { name: 'Open job' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  await expect(page.getByText('Lead source: Referral from a customer', { exact: false }).filter({ visible: true }).first()).toBeVisible();
  // Corrected later, behind More.
  await (await openMore(page)).getByRole('button', { name: 'Lead source' }).click();
  const correct = page.getByRole('dialog', { name: 'Where this customer came from' });
  await correct.getByLabel('Lead source', { exact: true }).selectOption({ label: 'Bluven website' });
  await correct.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Lead source: Bluven website', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await context.close();

  await manager.page.reload();
  await expect.poll(() => chosen(website)).toBe('The salesperson chooses');
  await website.selectOption({ label: 'Bluven website' });
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText('Saved.')).toBeVisible();
  await manager.page.reload();
  await expect.poll(() => chosen(website)).toBe('Bluven website');
  await manager.context.close();
});
