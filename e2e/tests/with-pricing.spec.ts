import { expect, test, type Locator, type Page } from '@playwright/test';
import { shot, signIn } from './helpers';

// The pricing calculator, for the managers and finance: the standard figures come from a file, a
// calculation answers as it is typed, a job that adds a battery has a commission of its own, a
// model chosen from the catalogue fills in its figures, and every order can be looked at like this
// and keeps the figures it was saved with. Runs after the other files and uses the orders and the
// catalogue they left behind. Every figure in here is made up.
test.describe.configure({ mode: 'serial' });

const FIGURES = {
  pvWatts: 6000, batteryKwh: 20, pvRetail: 0.9, batteryRetail: 9000, retailBasis: 'NET',
  pvStcPrice: 35, batteryStcPrice: 36, policy: 'PROPOSED', zone: 2,
  pvCost: 0.3, batteryCost: 6000, inverterCost: 1000, installationCost: 1800, logisticsCost: 200, otherCost: 400,
  commissionNew: 700, commissionBatteryAdded: 300, commissionGst: 'NONE', leadCost: 100, warrantyCost: 150, overheadCost: 250,
  targetProfit: 2000, minMargin: 15, gstMode: 'COMBINED', gst: 10, directCredit: 100, sellingCredit: 100,
};

const sections = (page: Page) => page.getByRole('navigation', { name: 'Sections' });
/** One of the four figures on top: the amount that stands under its name. */
const headline = (page: Page, name: string): Locator => page.getByText(name, { exact: true }).locator('xpath=following-sibling::p[1]');

test('finance fills in the standard figures from a file, once', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Pricing' }).click();
  await expect(page.getByRole('heading', { name: 'Pricing', exact: true })).toBeVisible();
  // Nothing can be worked out before the company's own figures are there.
  await expect(page.getByText('Some standard figures are not entered yet')).toBeVisible();
  await expect(headline(page, 'Price for the customer')).toHaveText('–');

  await sections(page).getByRole('link', { name: 'Standard figures' }).click();
  await page.getByLabel('File with the standard figures').setInputFiles({ name: 'figures.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(FIGURES)) });
  await expect(page.getByText('27 figures are filled in. Look them over, then save.')).toBeVisible();
  // A margin of 100% would leave no price to ask for.
  await page.getByLabel('Least gross margin (%)').fill('100');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Enter a figure from 0 to 99.99.')).toBeVisible();
  await page.getByLabel('Least gross margin (%)').fill('15');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Commission, new installation ($ per job)')).toHaveValue('700');
  await expect(page.getByLabel('Commission, battery added ($ per job)')).toHaveValue('300');
  await shot(page, '29-pricing-standard-figures');
  await context.close();
});

test('the calculator answers as the figures are typed, with a commission for each kind of job', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await page.goto('/pricing');
  // By hand: 46 + 119 certificates, $5,894. Costs of 12,400 and 2,000 to be left make 14,400, or 15,840 with GST.
  await expect(page.getByText('Some standard figures are not entered yet')).toHaveCount(0);
  await page.getByLabel('When it is installed').selectOption('2026-12');
  await expect(headline(page, 'Price for the customer')).toHaveText('$9,946.00');
  await expect(headline(page, 'Contribution')).toHaveText('$2,000.00');
  await expect(headline(page, 'Gross profit, ex GST')).toHaveText('$3,200.00');
  await expect(headline(page, 'Gross margin')).toHaveText('22.22%');

  // A battery for a system that is there already: no panels, and the other commission.
  await page.getByLabel('Battery added to an existing system').check();
  await expect(page.getByLabel('Commission for sales ($ per job)')).toHaveValue('300');
  await expect(page.getByLabel('Panels (W DC)')).toHaveValue('0');
  await expect(page.getByText('Not counted: this job has no panels.').first()).toBeVisible();
  await expect(headline(page, 'Price for the customer')).toHaveText('$9,136.00');
  // Every cost goes straight into the price.
  await page.getByLabel('Installation, contracted out ($)').fill('2,800');
  await expect(headline(page, 'Price for the customer')).toHaveText('$10,236.00');
  // With the price given, it shows what is left.
  await page.getByLabel('How the price comes about').selectOption('TOTAL');
  await page.getByLabel('Price for the whole job ($)').fill('7000');
  await expect(headline(page, 'Contribution')).toHaveText('-$941.82');
  await expect(page.getByText('The price is below the lowest advised one.')).toBeVisible();
  await page.getByLabel('Price for the whole job ($)').fill('seven');
  await expect(page.getByText('Fill in every figure: none below zero', { exact: false })).toBeVisible();
  await expect(headline(page, 'Contribution')).toHaveText('–');

  await page.getByRole('button', { name: 'Back to the standard figures' }).click();
  await expect(page.getByLabel('New installation')).toBeChecked();
  await expect(page.getByLabel('Installation, contracted out ($)')).toHaveValue('1800');

  // A model of the catalogue brings its figures with it: what a watt costs at once, $145 over 440 W, and the size with the number of panels.
  await page.getByLabel('Panels', { exact: true }).selectOption({ label: 'Helio 440 W panel' });
  await expect(page.getByLabel('Panels, purchase price ($/W)')).toHaveValue('0.329545');
  await page.getByLabel('Panels: how many').fill('15');
  await expect(page.getByLabel('Panels (W DC)')).toHaveValue('6600');
  await expect(page.getByText('From the catalogue: Helio 440 W panel')).toHaveCount(2);
  // A postcode chooses the zone.
  await page.getByLabel('Postcode').fill('2000');
  await expect(page.getByLabel('STC zone of the panels')).toHaveValue('3');
  await expect(page.getByText('From postcode 2000')).toBeVisible();
  await shot(page, '30-pricing-calculator');
  // Typed over, a figure stays as typed and no longer says where it is from.
  await page.getByLabel('Panels (W DC)').fill('7000');
  await expect(page.getByText('From the catalogue: Helio 440 W panel')).toHaveCount(1);
  await context.close();
});

test('a manager looks at an order like this and keeps the figures with it', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'manager');
  await page.goto('/pricing?tab=orders');
  const row = page.getByRole('row').filter({ hasText: 'Mia Mailer' });
  await expect(row.getByText('$8,400.00')).toBeVisible();
  await expect(row.getByText('Standard figures')).toBeVisible();
  await row.getByRole('link').first().click();
  await expect(sections(page).getByRole('link', { name: 'Pricing' })).toHaveAttribute('aria-current', 'page');

  // The size and the price of the proposal, the zone of the address.
  await expect(page.getByText('Not saved yet. It begins with the standard figures and what is known of the order.')).toBeVisible();
  await expect(page.getByLabel('Price for the whole job ($)')).toHaveValue('8400');
  await expect(page.getByLabel('Panels (W DC)')).toHaveValue('8000');
  // Her signed copy is on file (mail.spec.ts), so it is the one she accepted.
  await expect(page.getByText('Accepted proposal: version 1').first()).toBeVisible();
  await expect(page.getByLabel('STC zone of the panels')).toHaveValue('3');
  await expect(page.getByText('The address has postcode 2112.')).toBeVisible();

  await page.getByLabel('When it is installed').selectOption('2026-12');
  await page.getByLabel('Installation, contracted out ($)').fill('2500');
  await expect(page.getByText('Changed and not saved yet.')).toBeVisible();
  await expect(headline(page, 'Contribution')).toHaveText('$1,686.36');
  await page.getByRole('button', { name: 'Save for this order' }).click();
  await expect(page.getByText(/^Saved by Morgan Manager on /)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Installation, contracted out ($)')).toHaveValue('2500');
  await expect(headline(page, 'Contribution')).toHaveText('$1,686.36');
  await shot(page, '31-order-pricing');

  await page.goto('/pricing?tab=orders&q=mailer');
  await expect(row.getByText(/^Saved \d/)).toBeVisible();
  await expect(row.getByText('$1,686.36')).toBeVisible();
  await expect(row.getByText('The price is below it')).toBeVisible();
  await context.close();
});

test('finance has it next to the invoice and the cost of an order; sales and operations have none of it', async ({ browser }) => {
  const fin = await signIn(browser, 'fin');
  await fin.page.goto('/pricing?tab=orders');
  // Finance sees an order from its deposit on.
  await expect(fin.page.getByRole('row').filter({ hasText: 'Mia Mailer' })).toHaveCount(0);
  await fin.page.getByRole('row').filter({ hasText: 'Jane Smith' }).getByRole('link').first().click();
  await expect(sections(fin.page).getByRole('link', { name: 'Pricing' })).toHaveAttribute('aria-current', 'page');
  await expect(fin.page.getByLabel('Price for the whole job ($)')).toHaveValue('18500');
  await expect(fin.page.getByText('Accepted proposal: version 1').first()).toBeVisible();
  // What the job really cost is one button away.
  await fin.page.getByRole('button', { name: 'Use the costs on record' }).click();
  await expect(fin.page.getByRole('status').filter({ hasText: /costs on record are filled in|Not on record yet/ })).toBeVisible();
  await sections(fin.page).getByRole('link', { name: 'Cost' }).click();
  await expect(sections(fin.page).getByRole('link', { name: 'Cost' })).toHaveAttribute('aria-current', 'page');
  await fin.context.close();

  for (const who of ['alex', 'ops'] as const) {
    const { context, page } = await signIn(browser, who);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Pricing' })).toHaveCount(0);
    expect((await page.goto('/pricing'))?.status(), who).toBe(404);
    // The report on how long jobs take and on what is owed is for the same two groups.
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Delivery and collections' })).toHaveCount(0);
    expect((await page.goto('/reports/delivery'))?.status(), who).toBe(404);
    await context.close();
  }
});
