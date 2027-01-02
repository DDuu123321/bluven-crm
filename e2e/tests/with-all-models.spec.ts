import { expect, test } from '@playwright/test';
import { chooseModel, expectNothingCutOff, expectSaid, shot, signIn } from './helpers';

// Every approved panel, inverter and battery is in the catalogue, with nothing in stock. They come
// from the official lists, which the background process fetches once a day. Here somebody hands the
// files over, as they can where the server does not reach the regulator's site. The products are
// invented. So many models need a way through: words, makers and kinds narrow the list down, what
// the company works with comes first, and a count is kept while the list is leafed through.
test.describe.configure({ mode: 'serial' });

const STORE = 'Models store';
const WATTS = Array.from({ length: 60 }, (_, i) => 400 + i * 5);
const csv = (name: string, lines: string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`) });
const PANELS = csv('cec-approved-pv-modules-0.csv', ['Licensee/Certificate Holder,Model Number,CEC Approved Date,Expiry Date,Fire Tested', ...WATTS.map((w) => `"Altair Modules Co., Ltd",AX48D-${w}/LR (IEC 61215-2021),3/03/2026,3/03/2099,Yes`)]);
const INVERTERS = csv('cec-approved-inverters-0.csv', ['Manufacturer,Series,Model Number,AC Power (kW),Approval Date,Expiry date', 'Vega Power Pty Ltd,Vega Home,VH10-T2 (AS4777-2 2020),10,1/02/2025,1/02/2099', 'Nimbus Storage GmbH,One,NB-ONE-13,5,1/02/2025,1/02/2099']);
const BATTERIES = csv('cec-approved-solar-batteries-0.csv', ['Manufacturer/Certificate Holder Account,Brand Name,Series,Model Number,Nominal Battery Capacity (kWh),Usable Capacity (kWh),CEC Approved Date,CEC Expiry Date', 'Nimbus Storage GmbH,NIMBUS,One,NB-ONE-13,14.2,13.5,1/02/2026,1/06/2099', 'Nimbus Storage GmbH,NIMBUS,Stack,NB-STACK-10,10.24,10,1/02/2026,1/06/2099']);

test('the official lists fill the catalogue, and the ones the company uses stand first', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Equipment', exact: true }).click();
  await expect(page.getByText('The official lists of approved models have not been read yet.', { exact: false })).toBeVisible();
  // Something else than one of the lists is not taken for one.
  await page.getByRole('button', { name: 'Take the files in by hand' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('link', { name: /^List of/ })).toHaveCount(3);
  await expectNothingCutOff(dialog);
  await dialog.getByLabel('The saved files').setInputFiles([csv('notes.csv', ['a,b', '1,2'])]);
  await dialog.getByRole('button', { name: 'Take them in' }).click();
  await expect(dialog.getByText('“notes.csv” is none of the three lists.', { exact: false })).toBeVisible();
  await dialog.getByLabel('The saved files').setInputFiles([PANELS, INVERTERS, BATTERIES]);
  await dialog.getByRole('button', { name: 'Take them in' }).click();
  await expect(dialog).toBeHidden();
  // The battery with an inverter in it stands on two of the lists and is one thing.
  await expectSaid(page, 'The lists are read: 63 models, 63 of them new.');
  await expect(page.getByText('Based on Clean Energy Regulator material licensed under a Creative Commons Attribution 4.0 licence', { exact: false })).toBeVisible();

  // ---- found by its number, however it is typed
  const row = (name: string) => page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  await page.getByLabel('Search the models').fill('vh10t2');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(row('Vega Power VH10-T2')).toContainText('10 kW');
  await expect(page.getByRole('row').filter({ hasText: 'Altair' })).toHaveCount(0);
  // ---- the star makes it one of the models the company uses: it comes first from then on
  const star = page.getByRole('button', { name: 'One of the models we use: Vega Power VH10-T2' });
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Clear the search' }).click();
  await page.getByLabel('Only the models we use').check();
  await expect(row('Vega Power VH10-T2')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Altair' })).toHaveCount(0);
  await shot(page, '130-models-we-use');
  // ---- and narrowed down by kind and by maker
  await page.goto('/ops/purchasing/equipment');
  await page.getByRole('navigation', { name: 'Kind' }).getByRole('link', { name: /^Batteries/ }).click();
  await expect(row('Nimbus NB-ONE-13')).toContainText('13.5 kWh · 5 kW');
  await expect(row('Nimbus NB-STACK-10')).toBeVisible();
  await page.goto('/ops/purchasing/equipment');
  await page.getByLabel('Maker', { exact: true }).selectOption({ label: 'Altair Modules (60)' });
  await expect(page.getByText('60 results · page 1 of 2')).toBeVisible();
  await expect(row('Vega Power VH10-T2')).toHaveCount(0);

  // ---- nobody uses it after all
  await page.goto('/ops/purchasing/equipment?q=vh10');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await context.close();
});

test('a warehouse has all of them at nought, and a count is kept while the list is leafed through', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto('/ops/purchasing/stock');
  await page.getByRole('button', { name: 'Add a warehouse' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(STORE);
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('main').getByRole('listitem').filter({ has: page.getByRole('link', { name: STORE, exact: true }) }).getByRole('link', { name: 'Open and count' }).click();
  await expect(page.getByRole('heading', { level: 1, name: STORE })).toBeVisible();
  const warehouse = page.url();
  const counted = (name: string) => page.getByRole('textbox', { name: `Counted: ${name}`, exact: true });

  await page.goto(`${warehouse}?brand=Altair+Modules`);
  await expect(page.getByText('60 results · page 1 of 2')).toBeVisible();
  await counted('Altair Modules AX48D-400/LR').fill('12');
  // Down the list with Enter, which does not save a count that is not finished.
  await counted('Altair Modules AX48D-400/LR').press('Enter');
  await expect(counted('Altair Modules AX48D-405/LR')).toBeFocused();
  await page.getByRole('link', { name: 'Next' }).click();
  await expect(page.getByText('60 results · page 2 of 2')).toBeVisible();
  await expect(page.getByText('Also counted, on other pages of the list:')).toBeVisible();
  await counted('Altair Modules AX48D-695/LR').fill('7');
  // A reload does not lose it either.
  await page.reload();
  await expect(counted('Altair Modules AX48D-695/LR')).toHaveValue('7');
  await expect(page.getByText('2 models counted')).toBeVisible();
  await shot(page, '131-count-over-two-pages');
  await page.getByRole('button', { name: 'Save the count' }).click();
  await expect(page.getByText('2 items counted. 2 differed from the record, which now reads as counted.')).toBeVisible();

  await page.goto(`${warehouse}?only=1`);
  await expect(page.getByRole('textbox', { name: /^Counted: / })).toHaveCount(2);
  const shelf = page.getByRole('row').filter({ hasText: 'AX48D-400/LR' }).getByRole('cell');
  await expect(shelf.nth(2)).toHaveText('12');
  await expect(shelf.nth(4)).toHaveText('12');
  // All warehouses side by side: what is somewhere comes first.
  await page.goto('/ops/purchasing/stock?q=ax48d-695');
  // On the shelf, kept for jobs, free: nobody has any of them, so all seven are free.
  const everywhere = page.getByRole('row').filter({ hasText: 'Altair Modules AX48D-695/LR' }).getByRole('cell');
  await expect(everywhere.nth(1)).toHaveText('7');
  await expect(everywhere.nth(3)).toHaveText('7');
  await shot(page, '132-stock-of-all-models');
  await context.close();
});

test('what one costs is written on the purchase order, and can go into the catalogue from there', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  const dialog = page.getByRole('dialog');
  await page.goto('/ops/purchasing/suppliers');
  await page.getByRole('button', { name: 'Add supplier' }).click();
  await dialog.getByLabel('Name').fill('Models supply');
  await dialog.getByLabel('Days to pay').fill('30');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/ops/purchasing/new');
  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Models supply (30 days to pay)' });
  await page.getByLabel('Purchase order number').fill('PO-MODELS-1');
  await page.getByLabel('Supplier’s quote number').fill('MQ-1');
  await page.getByRole('button', { name: 'Enter the purchase order' }).click();
  await expect(page.getByRole('heading', { name: 'Purchase order PO-MODELS-1' })).toBeVisible();

  // Any model there is can be ordered, for stock as well.
  await page.getByRole('button', { name: 'Add a line' }).first().click();
  await chooseModel(dialog.getByLabel('Equipment', { exact: true }), 'Altair Modules AX48D-440/LR', 'ax48d 440');
  await dialog.getByLabel('How many').fill('10');
  await dialog.getByLabel('Price of one, without GST ($)').fill('112.50');
  await dialog.getByRole('button', { name: 'Add the line' }).click();
  await expect(dialog).toBeHidden();
  const line = page.getByRole('row').filter({ hasText: 'Altair Modules AX48D-440/LR' });
  await expect(line.getByText('$112.50')).toBeVisible();
  await expect(page.getByText('$1,125.00')).toBeVisible();

  // It was typed wrongly.
  await line.getByRole('button', { name: 'Change', exact: true }).click();
  await dialog.getByLabel('Price of one, without GST ($)').fill('108');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(line.getByText('$108.00')).toBeVisible();
  await expect(page.getByText('$1,080.00')).toBeVisible();
  // From now on one costs that wherever no order says otherwise.
  page.once('dialog', (d) => void d.accept());
  await line.getByRole('button', { name: 'Use it there too' }).click();
  await expect(line.getByText('The catalogue has none.', { exact: false })).toHaveCount(0);
  await shot(page, '133-prices-on-the-order');
  await page.goto('/ops/purchasing/equipment?q=ax48d-440');
  await expect(page.getByRole('row').filter({ hasText: 'Altair Modules AX48D-440/LR' }).getByText('$108.00')).toBeVisible();
  await context.close();
});
