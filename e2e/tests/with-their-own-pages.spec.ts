import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { expectNothingCutOff, expectSaid, jobLine, openMore, openTab, runScript, saveJobLine, shot, signIn } from './helpers';

// Two pages are opened without signing in, each by an address nobody can guess: the customer's,
// with how far their order is, and the electrician's, with everything about one visit. What they
// answer there reaches the people it concerns, and nothing about suppliers, costs or our notes is
// on either. The same job goes through what comes with them: a change to what was sold, what is
// settled with others, the register of what was installed, and a visit sent out from a request.
test.describe.configure({ mode: 'serial' });

const STORE = 'Pages store';
const PANEL = 'Pages 440 W panel';
const BATTERY = 'Pages 10 kWh battery';
const ELECTRICIAN = 'Lin Ladder Electrical';
const paula = { externalId: 'pages-1', firstName: 'Paula', lastName: 'Page', phone: '0416 500 501', email: 'paula.page@example.com', address: '3 Sample Row', suburb: 'Toowoomba', state: 'QLD', postcode: '4350', comments: 'A battery for the evening.' };
let job = { orderId: '', orderNo: '' };
/** Where the two pages are, as the addresses the CRM gave out say. */
const pages = { customer: '', electrician: '' };

/** A day so many days from now, as the business counts its days: the way an input takes it, the way the CRM writes it, and the way the pages do. */
function dayFromNow(days: number): { iso: string; words: string; long: string } {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() + days * 86_400_000));
  const at = new Date(`${iso}T00:00:00Z`);
  const words = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(at);
  const long = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(at);
  return { iso, words, long };
}
const today = dayFromNow(0);
const nextWeek = dayFromNow(7);
const later = dayFromNow(9);

/** Somebody with a telephone and the address, and no account. */
async function onTheirPhone(browser: Browser, address: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.on('dialog', (d) => void d.accept());
  await page.goto(address);
  return { context, page };
}
/** Opens the window of one of the two pages, makes the page if no letter has made it yet, and gives back its address. */
async function makePage(page: Page, words: string): Promise<string> {
  await page.getByRole('button', { name: words, exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const make = dialog.getByRole('button', { name: 'Make the page' });
  await expect(make.or(dialog.getByLabel('The address alone'))).toBeVisible();
  if (await make.isVisible()) await make.click();
  await expect(dialog.getByLabel('The address alone')).toHaveValue(/^https?:\/\/\S+\/[cj]\/[\w-]{20,}$/);
  const address = await dialog.getByLabel('The address alone').inputValue();
  await expect(dialog.getByLabel('A message to send')).toHaveValue(new RegExp(address.split('/').pop()!));
  await expectNothingCutOff(dialog);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  return new URL(address).pathname;
}

test('a change to what was sold is put to the customer on their own page, and the list follows once they agree', async ({ browser }) => {
  job = runScript<{ orderId: string; orderNo: string; status: string }>('job-ready.ts', [JSON.stringify(paula), STORE, PANEL, BATTERY]);
  const { context, page } = await signIn(browser, 'ops');
  page.on('dialog', (d) => void d.accept());
  await page.goto(`/ops/orders/${job.orderId}?tab=goods`);
  pages.customer = await makePage(page, 'The customer’s page');

  const changes = page.locator('#variations');
  await changes.getByRole('button', { name: 'Record a change' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('What changes').fill('Two more panels on the garage roof');
  await dialog.getByLabel(PANEL).fill('3');
  await dialog.getByLabel('What it does to the price, GST included ($)').fill('520');
  await expectNothingCutOff(dialog);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(changes.getByRole('paragraph').filter({ hasText: 'Two more panels on the garage roof' })).toBeVisible();
  // Nothing follows it yet: the customer has not answered.
  const list = page.locator('#equipment');
  await expect(list.getByText(`1 × ${PANEL}`, { exact: true })).toBeVisible();

  // ---- the customer, on their telephone, without an account
  const customer = await onTheirPhone(browser, pages.customer);
  const asked = customer.page.locator('#change-1');
  await expect(asked.getByRole('heading', { name: 'A change to your order' })).toBeVisible();
  await expect(asked).toContainText('Two more panels on the garage roof');
  await expect(asked).toContainText('520');
  // Not a word of what is ours alone.
  const shown = await customer.page.locator('body').innerText();
  for (const ours of [STORE, 'purchase', 'supplier', 'margin', 'commission', 'Kept', 'warehouse']) expect(shown.toLowerCase()).not.toContain(ours.toLowerCase());
  await shot(customer.page, '140-customers-page-change');
  await asked.getByRole('button', { name: 'I agree' }).click();
  const agree = customer.page.getByRole('dialog');
  await agree.getByRole('button', { name: 'I agree' }).click();
  await expect(agree).toBeVisible();
  await agree.getByLabel('Your full name').fill('Paula Page');
  await agree.getByRole('button', { name: 'I agree' }).click();
  await expectSaid(customer.page, 'Thank you. You have agreed to the change.');
  await expect(asked).toHaveCount(0);
  await expect(customer.page.locator('#changes')).toContainText('You agreed to it');

  // ---- the list asks for three panels now, and the change says who agreed and how
  await page.reload();
  await expect(list.getByText(`3 × ${PANEL}`, { exact: true })).toBeVisible();
  await expect(list.getByText('2 missing', { exact: true })).toBeVisible();
  await expect(changes).toContainText('Paula Page');
  await shot(page, '141-change-agreed');
  // ---- it was a mistake: everything goes back to what it was, and the customer is asked no more
  await (await openMore(page, 'More on change 1')).getByRole('button', { name: 'They did not agree after all' }).click();
  await expect(list.getByText(`1 × ${PANEL}`, { exact: true })).toBeVisible();
  await (await openMore(page, 'More on change 1')).getByRole('button', { name: 'Withdraw it' }).click();
  await expect(changes.getByText('Withdrawn', { exact: true })).toBeVisible();
  await customer.page.reload();
  await expect(asked).toHaveCount(0);
  await customer.context.close();
  await context.close();
});

test('the electrician reads everything about the day on a page of their own, and asks for another one there', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  page.on('dialog', (d) => void d.accept());
  await page.goto('/ops/installers');
  await page.getByRole('button', { name: 'Add electrician' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(ELECTRICIAN);
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('cell', { name: ELECTRICIAN })).toBeVisible();
  await page.goto(`/ops/orders/${job.orderId}`);
  await saveJobLine(page, 'install', 'Book the installation', async (window) => {
    await window.getByLabel('Installer', { exact: true }).selectOption({ label: ELECTRICIAN });
    await window.getByLabel('Installation date').fill(nextWeek.iso);
  });
  const install = jobLine(page, 'install');
  pages.electrician = await makePage(page, 'The electrician’s page');

  const electrician = await onTheirPhone(browser, pages.electrician);
  const day = electrician.page.locator('#day');
  await expect(day).toContainText(nextWeek.long);
  await expect(electrician.page.locator('#where')).toContainText('3 Sample Row');
  await expect(electrician.page.locator('#goods')).toContainText(PANEL);
  // What things cost is nobody's business there.
  expect(await electrician.page.locator('body').innerText()).not.toContain('$');
  await shot(electrician.page, '142-electricians-page');
  await day.getByRole('button', { name: 'I need another day' }).click();
  const other = electrician.page.getByRole('dialog');
  await other.getByLabel('Which day would suit you?').fill(later.iso);
  await other.getByLabel(/^Why this day does not suit/).fill('We are on another roof.');
  await other.getByRole('button', { name: 'Send' }).click();
  await expectSaid(electrician.page, 'Thank you. We will get back to you about the day.');
  await expect(day).toContainText(`You asked for ${later.long}`);

  // ---- operations read it on the job and move the day: the day they asked for is filled in
  await page.reload();
  await expect(install.getByText('The electrician asks for another day').first()).toBeVisible();
  await expect(install).toContainText('We are on another roof.');
  await shot(page, '143-another-day-asked-for');
  await install.getByRole('button', { name: 'Move or change' }).click();
  const move = page.getByRole('dialog');
  await expect(move.getByLabel('Installation date')).toHaveValue(later.iso);
  await move.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(move).toBeHidden();
  await expect(install.getByText('The electrician asks for another day')).toHaveCount(0);
  await expect(install.getByText('Moved once')).toBeVisible();

  await electrician.page.reload();
  await expect(day).toContainText(later.long);
  await day.getByRole('button', { name: 'I will be there' }).click();
  await expectSaid(electrician.page, 'Thank you. We know that you will be there.');
  await page.reload();
  await expect(install.getByText('The electrician comes', { exact: true })).toBeVisible();

  // ---- the customer is asked on their page whether the day suits, and says so there
  const customer = await onTheirPhone(browser, pages.customer);
  const visit = customer.page.locator('#visit-install');
  await expect(visit).toContainText(later.long);
  await visit.getByRole('button', { name: 'Yes, this day suits me' }).click();
  await expectSaid(customer.page, 'Thank you. We have noted that the day suits you.');
  await expect(visit).toContainText('You have agreed to this day.');
  await shot(customer.page, '144-customers-page-day');
  await page.reload();
  await expect(install.getByText('Confirmed by the customer', { exact: false }).first()).toBeVisible();
  await customer.context.close();
  await electrician.context.close();
  await context.close();
});

test('the electrician says the work is finished, and what was installed goes onto the register', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  page.on('dialog', (d) => void d.accept());
  await page.goto(`/ops/orders/${job.orderId}`);
  await saveJobLine(page, 'install', 'Move or change', (window) => window.getByLabel('Installation date').fill(today.iso));
  const electrician = await onTheirPhone(browser, pages.electrician);
  await electrician.page.locator('#day').getByRole('button', { name: 'The work is finished' }).click();
  const finished = electrician.page.getByRole('dialog');
  await expect(finished.getByLabel('The day the system was switched on')).toHaveValue(today.iso);
  await finished.getByLabel('Anything we should know').fill('The switchboard was full, we added a small one.');
  await finished.getByRole('button', { name: 'Send' }).click();
  await expectSaid(electrician.page, 'Thank you. We have it and will look at it.');
  await expect(electrician.page.locator('#day')).toContainText('You told us that the work is finished.');
  await shot(electrician.page, '145-electrician-finished');

  // ---- a person looks at it, and ends the installation
  await page.reload();
  await expect(jobLine(page, 'install').getByText('The electrician says the work is finished.').first()).toBeVisible();
  await expect(jobLine(page, 'install')).toContainText('The switchboard was full, we added a small one.');
  await page.getByRole('button', { name: 'Installation done' }).filter({ visible: true }).first().click();
  const done = page.getByRole('dialog');
  await expect(done.getByLabel('Switched on')).toHaveValue(today.iso);
  await done.getByRole('button', { name: 'Installation done' }).click();
  await expect(done).toBeHidden();
  await electrician.page.reload();
  await expect(electrician.page.locator('#day')).toContainText('This visit is finished. Thank you.');
  await electrician.context.close();

  // ---- the register has what the job put in, and takes the serial numbers
  await openTab(page, 'Goods');
  const register = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Installed equipment' }) });
  await expect(register.getByText(BATTERY, { exact: true }).filter({ visible: true })).toBeVisible();
  await register.getByRole('button', { name: 'Serial numbers' }).click();
  const serials = page.getByRole('dialog');
  await serials.getByLabel(new RegExp(BATTERY)).fill('BT-26-0001');
  await serials.getByRole('button', { name: 'Save' }).click();
  await expect(serials).toBeHidden();
  await expect(register.getByText('BT-26-0001').filter({ visible: true }).first()).toBeVisible();
  // ---- anybody who looks for the number finds whose it is
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Installed equipment' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Installed equipment' })).toBeVisible();
  await page.getByRole('main').getByRole('searchbox', { name: 'Search' }).fill('bt-26-0001');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('row').filter({ hasText: 'BT-26-0001' })).toContainText('Paula Page');
  await shot(page, '146-installed-equipment');

  // ---- what Queensland asks for besides is on the list by itself, and its turn has come
  await page.goto(`/ops/orders/${job.orderId}?tab=formalities`);
  const ewr = page.locator('#formalities').getByRole('row').filter({ hasText: 'Electrical work request' });
  await expect(ewr.getByText('To apply for', { exact: true }).filter({ visible: true })).toBeVisible();
  await ewr.getByRole('button', { name: 'Applied for' }).click();
  const applied = page.getByRole('dialog');
  await applied.getByRole('combobox', { name: 'With' }).fill('The network');
  await applied.getByLabel('Their number').fill('EWR-77');
  await applied.getByRole('button', { name: 'Save' }).click();
  await expect(applied).toBeHidden();
  await expect(ewr.getByText('Applied for', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(ewr).toContainText('EWR-77');
  await expect(ewr.getByText(/^Expected by /)).toBeVisible();
  await shot(page, '147-formalities');
  await context.close();
});

test('a question on the customer’s page becomes a request, and an electrician is sent from it', async ({ browser }) => {
  const customer = await onTheirPhone(browser, pages.customer);
  const ask = customer.page.locator('#ask');
  await expect(ask.getByRole('heading', { name: 'Something not right, or a question?' })).toBeVisible();
  await ask.getByLabel('What it is about').selectOption({ label: BATTERY });
  await ask.getByLabel('What is the matter?').fill('The battery hums at night. It started on Sunday.');
  await ask.getByRole('button', { name: 'Send' }).click();
  // The form stays on the page, so the answer stands in it.
  await expect(ask.getByText(/^Thank you\. We have it under the number SR-/)).toBeVisible();
  await expect(ask).toContainText('The battery hums at night.');
  await shot(customer.page, '148-customers-page-question');

  const { context, page } = await signIn(browser, 'support');
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('link', { name: /The battery hums at night\./ }).first().click();
  await expect(page.locator('#device')).toContainText(BATTERY);
  await expect(page.locator('#device')).toContainText('BT-26-0001');
  const visits = page.locator('#visits');
  await visits.getByRole('button', { name: 'Arrange a visit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('What is to be done there').fill('Listen to the battery and measure its fan.');
  await dialog.getByLabel(/^Day/).fill(nextWeek.iso);
  await dialog.getByLabel('Electrician').selectOption({ label: ELECTRICIAN });
  await expectNothingCutOff(dialog);
  await dialog.getByRole('button', { name: 'Arrange the visit' }).click();
  await expect(dialog).toBeHidden();
  await expect(visits).toContainText('Listen to the battery and measure its fan.');
  await shot(page, '149-visit-from-a-request');

  // ---- it stands on the same calendar as the installations, and on the customer's page
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Schedule' }).click();
  await expect(page.locator(`[data-day="${nextWeek.iso}"]`).getByRole('button', { name: /Paula Page/ })).toBeVisible();
  await customer.page.reload();
  await expect(customer.page.locator('#visit-service')).toContainText(nextWeek.long);

  // ---- the electrician can come today already: what came of it is asked for once the day is there
  await page.goBack();
  await expect(visits.getByRole('button', { name: 'What came of it' })).toHaveCount(0);
  await visits.getByRole('button', { name: 'Move or change' }).click();
  await dialog.getByLabel(/^Day/).fill(today.iso);
  await dialog.getByText('Why the day is moved').click();
  await dialog.getByLabel(/^Reason/).selectOption({ label: 'The electrician asked for it' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(visits).toContainText('Moved once');
  await visits.getByRole('button', { name: 'What came of it' }).click();
  await dialog.getByLabel('What was found and done').fill('A loose screw in the fan. Tightened, and it is quiet.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(visits.getByText(`Done on ${today.words}`)).toBeVisible();
  await expect(visits).toContainText('Tightened, and it is quiet.');
  await context.close();

  // ---- once nobody is to read the page any more, it is switched off
  const ops = await signIn(browser, 'ops');
  ops.page.on('dialog', (d) => void d.accept());
  await ops.page.goto(`/ops/orders/${job.orderId}`);
  await ops.page.getByRole('button', { name: 'The customer’s page', exact: true }).first().click();
  await ops.page.getByRole('dialog').getByRole('button', { name: 'Switch the page off' }).click();
  await expect(ops.page.getByRole('dialog').getByText('The page was switched off.', { exact: false })).toBeVisible();
  await customer.page.reload();
  await expect(customer.page.getByRole('heading', { name: 'This page is no longer in use' })).toBeVisible();
  await ops.context.close();
  await customer.context.close();
});
