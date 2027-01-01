import { expect, test } from '@playwright/test';
import { E2E } from '../env';
import { messageText, openTab, runScript, sentByCrm, shot, signIn, state, storyLine, writeMessage } from './helpers';

// What keeps the CRM in order over time: ready-made e-mail texts, everybody's and a person's own,
// notifications by kind and the daily summary, the report with its export, and what happens to documents when their time is up.
test.describe.configure({ mode: 'serial' });

const lead = { externalId: 'keep-1', firstName: 'Rex', lastName: 'Retain', phone: '0415 777 888', email: 'rex.retain@example.com', address: '4 Archive Ave', suburb: 'Hornsby', state: 'NSW', postcode: '2077', components: ['Solar'] };
let orderUrl = '';

test('a manager adds an e-mail template and a salesperson writes from it', async ({ browser }) => {
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [lead] }) });
  expect(res.status).toBe(200);
  const manager = await signIn(browser, 'manager');
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Unassigned leads/ }).click();
  await manager.page.getByLabel('Select Rex Retain').check();
  const sam = (await manager.page.getByLabel('Assign selected to').locator('option').allTextContents()).find((text) => text.startsWith('Sam Sales'))!;
  await manager.page.getByLabel('Assign selected to').selectOption({ label: sam });
  await manager.page.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(manager.page.getByLabel('Select Rex Retain')).toHaveCount(0);

  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Administration' }).click();
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Email templates' }).click();
  // The texts to start from are there.
  await expect(manager.page.getByRole('cell', { name: 'First contact', exact: true })).toBeVisible();
  await manager.page.getByRole('button', { name: 'Add a template' }).click();
  const dialog = manager.page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Site visit');
  await dialog.getByLabel('Subject').fill('Your site visit at {{address}}');
  // A field that does not exist would reach the customer as it stands, so it is refused.
  await dialog.getByLabel('Text').fill('Hi {{firstname}},\n\nI will come by on [day].\n\n{{my_first_name}}');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByText('“{{firstname}}” is not a field')).toBeVisible();
  await dialog.getByLabel('Text').fill('Hi {{first_name}},\n\nI will come by on [day].\n\n{{my_first_name}}');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(manager.page.getByRole('cell', { name: 'Site visit', exact: true })).toBeVisible();
  await shot(manager.page, '21-email-templates');
  await manager.context.close();

  const { context, page } = await signIn(browser, 'sam');
  // Templates are a manager's to maintain.
  expect((await page.goto('/settings/email-templates'))!.status()).toBe(404);
  // The mailbox may have been connected by an earlier test of this run.
  await page.goto('/account/email');
  const connect = page.getByRole('link', { name: 'Connect Zoho Mail' });
  if (await connect.isVisible()) {
    await connect.click();
    await page.waitForURL(/\/account\/email\?connected=1/);
  }
  await page.goto('/orders');
  await page.getByRole('link', { name: 'Rex Retain' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  orderUrl = page.url().split('?')[0]!;
  // Writing to the customer is work on the job, so the job is opened first.
  await page.getByLabel('Lead source').selectOption({ label: 'Referral from a customer' });
  await page.getByRole('button', { name: 'Open job' }).click();
  await expect(page.locator('h1')).toContainText('Qualifying');
  await page.goto(`${orderUrl}?tab=email`);
  await page.getByRole('button', { name: 'Write an email' }).click();
  const compose = page.getByRole('dialog');
  await compose.getByLabel(/Start from a template/).selectOption({ label: 'Site visit' });
  await expect(compose.getByLabel('Subject', { exact: true })).toHaveValue('Your site visit at 4 Archive Ave, Hornsby NSW 2077');
  await expect.poll(() => messageText(compose.getByLabel('Message', { exact: true }))).toBe('Hi Rex,\n\nI will come by on [day].\n\nSam');
  await context.close();
});

test('a salesperson keeps texts of their own, one of them from a letter they are writing', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  // Under the person's name, next to the mailbox.
  await page.locator('header summary').click();
  await page.getByRole('link', { name: 'My templates', exact: true }).click();
  await expect(page.getByText('No templates yet')).toBeVisible();
  await page.getByRole('button', { name: 'Add a template' }).click();
  const dialog = page.getByRole('dialog');
  // The same name as one for everybody is fine: this one is only theirs.
  await dialog.getByLabel('Name').fill('Winter output');
  await dialog.getByLabel('Text').fill('Hi {{first_name}},\n\nIn winter the days are shorter, so the panels make less.\n\n{{my_first_name}}');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('cell', { name: 'Winter output', exact: true })).toBeVisible();

  // A letter to a customer that could go to others as well is kept from where it is written.
  await page.goto(`${orderUrl}?tab=email`);
  await page.getByRole('button', { name: 'Write an email' }).click();
  await dialog.getByLabel('Subject', { exact: true }).fill('Your meter box');
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'Hi Rex,\n\nCould you take a photo of the meter box at 4 Archive Ave, Hornsby NSW 2077?\n\nSam');
  await dialog.getByRole('button', { name: 'Keep as my template' }).click();
  const keep = dialog.getByRole('group', { name: 'Keep as my template' });
  // What it says about this customer has become fields, which the next customer's details fill.
  await expect(keep.getByLabel('Name of the template')).toHaveValue('Your meter box');
  await expect(keep.getByLabel('Text')).toHaveValue('Hi {{first_name}},\n\nCould you take a photo of the meter box at {{address}}?\n\n{{my_first_name}}');
  await shot(page, '113-keep-as-template');
  await keep.getByLabel('Name of the template').fill('winter output');
  await keep.getByRole('button', { name: 'Save the template' }).click();
  await expect(keep.getByText('You have a template with this name. Choose another name, or change that one.')).toBeVisible();
  await keep.getByLabel('Name of the template').fill('Photo of the meter box');
  // Enter keeps the template. It does not send the letter.
  const before = (await sentByCrm()).length;
  await keep.getByLabel('Name of the template').press('Enter');
  await expect(dialog.getByText('Kept among your templates: “Photo of the meter box”.')).toBeVisible();
  await expect(keep).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(await sentByCrm()).toHaveLength(before);

  // Both are in the list to start from, apart from the ones for everybody.
  const list = dialog.getByLabel(/Start from a template/);
  await expect(list.locator('optgroup').first()).toHaveAttribute('label', 'My templates');
  await expect(list.locator('optgroup').first().locator('option')).toHaveText(['Photo of the meter box', 'Winter output']);
  await expect(list.locator('optgroup').last().locator('option', { hasText: 'Site visit' })).toHaveCount(1);
  page.once('dialog', (d) => void d.accept());
  await list.selectOption({ label: 'Winter output' });
  await expect.poll(() => messageText(dialog.getByLabel('Message', { exact: true }))).toBe('Hi Rex,\n\nIn winter the days are shorter, so the panels make less.\n\nSam');
  await dialog.getByRole('button', { name: 'Cancel' }).last().click();
  await expect(dialog).toBeHidden();

  // Changed and taken away where they are listed.
  await page.goto('/account/templates');
  const row = page.getByRole('row').filter({ hasText: 'Winter output' });
  page.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'Photo of the meter box', exact: true })).toBeVisible();
  await shot(page, '114-my-templates');
  await context.close();

  // A colleague has none of them, and a manager does not see them among the ones for everybody.
  const alex = await signIn(browser, 'alex');
  await alex.page.goto('/account/templates');
  await expect(alex.page.getByText('No templates yet')).toBeVisible();
  await alex.context.close();
  const manager = await signIn(browser, 'manager');
  await manager.page.goto('/settings/email-templates');
  await expect(manager.page.getByRole('cell', { name: 'Site visit', exact: true })).toBeVisible();
  await expect(manager.page.getByText('Photo of the meter box')).toHaveCount(0);
  await manager.context.close();
});

test('a signature stands under every message a person starts, and a template goes above it', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto('/account/email');
  const card = page.locator('#signature');
  const own = card.getByLabel('Signature', { exact: true });
  await expect(own).toHaveText('');
  // Taken over as it is kept in the mail service: line by line, without its picture.
  await card.getByRole('button', { name: 'Take the one from Zoho Mail' }).click();
  await expect(card.getByText('Taken from Zoho Mail. Pictures are left out. Change it here as you like.')).toBeVisible();
  await expect.poll(() => messageText(own)).toBe('Sam Sales\nSolar consultant');
  await expect(own.locator('strong')).toHaveText('Sam Sales');
  // Changed by hand. Lines of a signature stand close together, however they were typed.
  await own.click();
  await own.press('ControlOrMeta+End');
  await own.press('Enter');
  await page.keyboard.insertText('1300 000 000');
  await card.getByRole('button', { name: 'Save signature' }).click();
  await expect(card.getByText('Saved. It is under every e-mail you start from now on.')).toBeVisible();
  await expect.poll(() => messageText(own)).toBe('Sam Sales\nSolar consultant\n1300 000 000');
  await shot(page, '59-signature');

  await page.goto(`${orderUrl}?tab=email`);
  const before = (await sentByCrm()).length;
  await page.getByRole('button', { name: 'Write an email' }).click();
  const compose = page.getByRole('dialog');
  const message = compose.getByLabel('Message', { exact: true });
  await expect.poll(() => messageText(message)).toBe('Sam Sales\nSolar consultant\n1300 000 000');
  // The signature alone is not a message.
  await compose.getByLabel('Subject', { exact: true }).fill('Hello');
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose.getByText('Write the message.')).toBeVisible();
  // The first click goes to the line above the signature, wherever it lands.
  await message.getByText('Solar consultant').click();
  await page.keyboard.insertText('Hello Rex,');
  await expect.poll(() => messageText(message)).toBe('Hello Rex,\n\nSam Sales\nSolar consultant\n1300 000 000');
  // A template replaces what was written, not the signature, and does not sign with the name a second time.
  page.once('dialog', (dialog) => void dialog.accept());
  await compose.getByLabel(/Start from a template/).selectOption({ label: 'Site visit' });
  await expect.poll(() => messageText(message)).toBe('Hi Rex,\n\nI will come by on [day].\n\nSam Sales\nSolar consultant\n1300 000 000');
  await shot(page, '60-message-with-signature');
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose).toBeHidden();

  const sent = await sentByCrm();
  expect(sent).toHaveLength(before + 1);
  const out = sent.at(-1)!;
  expect(out).toMatchObject({ to: [lead.email], subject: 'Your site visit at 4 Archive Ave, Hornsby NSW 2077' });
  expect(out.content).toContain('<p style="margin:0 0 12px">I will come by on [day].</p><p style="margin:0 0 12px"><strong>Sam Sales</strong><br>Solar consultant<br>1300 000 000</p>');
  expect(out.content.match(/Sam/g)).toHaveLength(1);

  // The next message starts with the signature again, and nothing else.
  await page.getByRole('button', { name: 'Write an email' }).click();
  await expect.poll(() => messageText(message)).toBe('Sam Sales\nSolar consultant\n1300 000 000');
  await expect(compose.getByLabel(/Start from a template/)).toHaveValue('');

  // Taken away by leaving it empty: messages start empty as before.
  await page.goto('/account/email');
  await own.click();
  await own.press('ControlOrMeta+a');
  await own.press('Delete');
  await card.getByRole('button', { name: 'Save signature' }).click();
  await expect(card.getByText('Saved. No signature is added to your e-mails.')).toBeVisible();
  await page.goto(`${orderUrl}?tab=email`);
  await page.getByRole('button', { name: 'Write an email' }).click();
  await expect(message).toHaveText('');
  await compose.getByLabel(/Start from a template/).selectOption({ label: 'Site visit' });
  await expect.poll(() => messageText(message)).toBe('Hi Rex,\n\nI will come by on [day].\n\nSam');
  // The letter goes on with the one sent before, so it keeps that subject. As a new e-mail it takes the template's.
  await expect(compose.getByLabel('Subject', { exact: true })).toHaveValue('Re: Your site visit at 4 Archive Ave, Hornsby NSW 2077');
  await compose.getByLabel('Goes on with').selectOption({ label: 'Nothing: start a new e-mail' });
  await expect(compose.getByLabel('Subject', { exact: true })).toHaveValue('Your site visit at 4 Archive Ave, Hornsby NSW 2077');
  await context.close();
});

test('notifications are filtered by kind, and the daily summary is each person’s choice', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Notifications/ }).click();
  const filter = page.getByRole('navigation', { name: 'Filter' });
  await expect(filter.getByRole('link', { name: 'All', exact: true })).toHaveAttribute('aria-current', 'true');
  // Sam has been assigned leads in this run; nothing from Pylon has been addressed to him.
  await filter.getByRole('link', { name: /Leads & assignments/ }).click();
  await expect(page).toHaveURL(/kind=leads/);
  await expect(page.getByText(/has been assigned to you/).first()).toBeVisible();
  await expect(page.getByText(/email from/i)).toHaveCount(0);
  await expect(filter.getByRole('link', { name: /Pylon/ })).toHaveCount(0);
  await shot(page, '22-notifications');

  const summary = page.getByLabel('Send me one summary each morning instead of an e-mail for every notification');
  await expect(summary).not.toBeChecked();
  await summary.check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your first summary comes tomorrow morning.')).toBeVisible();
  await page.reload();
  await expect(summary).toBeChecked();
  await summary.uncheck();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('You get an e-mail for each notification again.')).toBeVisible();
  await context.close();
});

test('the report shows twelve months and idle orders by one measure, and exports the orders behind it', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'manager');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Reports' }).click();
  const months = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Last twelve months' }) });
  await expect(months.locator('tbody tr')).toHaveCount(12);
  const thisMonth = new Intl.DateTimeFormat('en-AU', { month: 'short', year: 'numeric', timeZone: 'Australia/Sydney' }).format(new Date());
  await expect(months.locator('tbody tr').last()).toContainText(thisMonth);
  // Three tiers of the same count, each a link to exactly the orders it counts.
  for (const [label, href] of [['Idle 5+ days', '/orders?idle=1'], ['Idle 8+ days', '/orders?idle=2'], ['Idle 10+ days', '/orders?idle=3']] as const) {
    await expect(page.getByRole('link', { name: label })).toHaveAttribute('href', href);
  }
  await expect(page.getByRole('columnheader', { name: 'Days to deposit' })).toBeVisible();
  // Where customers came from, as the salespeople recorded it.
  const bySource = page.locator('section').filter({ has: page.getByRole('heading', { name: 'By lead source' }) });
  await expect(bySource.getByRole('link', { name: 'Referral from a customer' })).toHaveAttribute('href', /\/orders\?view=all&origin=lor_/);
  await shot(page, '23-report');

  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export orders (CSV)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^bluven-orders-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await (await context.request.get(await page.getByRole('link', { name: 'Export orders (CSV)' }).getAttribute('href').then((h) => h!))).text();
  const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
  expect(lines[0]).toContain('"Order","Customer","Address","Lead source","Lead source note","Came in through","Salesperson","Stage"');
  expect(lines.some((l) => l.includes('"Rex Retain","4 Archive Ave, Hornsby NSW 2077","Referral from a customer","","Bluven website","Sam Sales","Qualifying"'))).toBe(true);
  // The export is on record.
  await page.goto('/audit?action=report.export');
  await expect(page.getByText(/Exported \d+ orders? with enquiries from/).first()).toBeVisible();
  await context.close();

  // A salesperson exports their own orders only; finance has no such report.
  const sam = await signIn(browser, 'sam');
  const own = await (await sam.context.request.get('/api/reports/orders?from=2020-01-01&to=2099-01-01')).text();
  expect(own).toContain('Rex Retain');
  expect(own).not.toContain('Alex Sales');
  await sam.context.close();
  const fin = await signIn(browser, 'fin');
  expect((await fin.context.request.get('/api/reports/orders')).status()).toBe(403);
  await fin.context.close();
});

test('documents near the end of their retention period wait for a decision', async ({ browser }) => {
  const orderId = orderUrl.split('/').pop()!;
  // Lost two years ago all but ten days: the two-year period ends in ten days.
  expect(runScript('lose-and-age.ts', [orderId, String(2 * 365 - 10)])).toMatchObject({ ok: true });

  const manager = await signIn(browser, 'manager');
  const nav = manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Documents to review/ });
  await expect(nav).toContainText('1');
  await nav.click();
  await expect(manager.page.getByText('1 order waiting for a decision')).toBeVisible();
  const row = manager.page.locator('tr').filter({ hasText: 'Rex Retain' });
  await expect(row).toContainText('Soon');
  await expect(row).toContainText('Lost');
  await row.getByRole('link').click();
  await manager.page.waitForURL(/tab=documents/);
  const card = manager.page.locator('#retention');
  await expect(card).toContainText('1 document reaches the end of its retention period on');
  await expect(card).toContainText('old-bill.pdf');
  await expect(card).toContainText('Nothing is deleted until someone decides.');
  await shot(manager.page, '24-retention');
  await card.getByRole('button', { name: 'Keep for another year' }).click();
  await expect(manager.page.locator('#retention')).toHaveCount(0);
  await expect(manager.page.getByText(/Its documents are kept until at least/)).toBeVisible();
  await manager.page.goto('/retention');
  await expect(manager.page.getByText('Nothing to review')).toBeVisible();
  // The decision is on the order's timeline.
  await manager.page.goto(orderUrl);
  await openTab(manager.page, 'Overview');
  await expect(storyLine(manager.page, 'Kept 1 document for another year, until')).toBeVisible();
  await manager.context.close();

  // The period and the automatic-delete switch are an administrator's to set.
  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/settings/rules');
  await expect(admin.page.getByLabel('Keep documents for')).toHaveValue('2');
  await admin.page.getByLabel('Keep documents for').fill('0');
  await admin.page.getByRole('button', { name: 'Save rules' }).click();
  await expect(admin.page.getByText('Enter a whole number of years between 1 and 50.')).toBeVisible();
  await admin.page.getByLabel('Keep documents for').fill('3');
  await admin.page.getByRole('button', { name: 'Save rules' }).click();
  await expect(admin.page.getByText('Rules saved.')).toBeVisible();
  await admin.page.reload();
  await expect(admin.page.getByLabel('Keep documents for')).toHaveValue('3');
  await admin.context.close();
});
