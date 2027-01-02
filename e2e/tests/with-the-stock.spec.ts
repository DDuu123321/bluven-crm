import { expect, test, type Page } from '@playwright/test';
import { chooseModel, expectNothingCutOff, expectStage, openMore, runScript, shot, signIn, storyLine, wholeStory } from './helpers';

// The stock, model by model: how many there are, which job each of them is kept for, what is on
// its way, and a ledger with a row for everything that came and went. Goods that are on order for
// stock are kept for the jobs that wait for them before they are here, and come in for them. A
// job that cannot wait gets what another one has: where it was waiting for its own, the other one
// gets those instead. Every step can be taken back, and the ledger then has one more row.
test.describe.configure({ mode: 'serial' });

/** Goods and shelves of this file's own: what other files left in stock does not matter here. */
const STORE = 'Stock store';
const ITEM = 'Stock store 5 kW inverter';
const SUPPLIER = 'Stock store supply';
const PO = 'PO-STOCK-1';
const ann = { externalId: 'stock-1', firstName: 'Ann', lastName: 'Ample', phone: '0419 300 601', email: 'ann.ample@example.com', address: '3 Sample Close', suburb: 'Kellyville', state: 'NSW', postcode: '2155' };
const ben = { externalId: 'stock-2', firstName: 'Ben', lastName: 'Bright', phone: '0419 300 602', email: 'ben.bright@example.com', address: '5 Sample Close', suburb: 'Kellyville', state: 'NSW', postcode: '2155' };

interface Job {
  orderId: string;
  orderNo: string;
}
let first: Job = { orderId: '', orderNo: '' };
let second: Job = first;
let purchaseOrder = '';
let model = '';

/** The day the goods are expected, the way an input takes it and the way the CRM writes a day that is near. */
const nextWeek = (() => {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() + 7 * 86_400_000));
  return { iso, words: new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00Z`)) };
})();

/** The item's row on a job, and where its units are. The windows of the row say the same while they are closed, so only what can be seen counts. */
const line = (page: Page) => page.locator('#equipment').getByRole('listitem').filter({ has: page.getByText(ITEM) });
const units = (page: Page, words: string) => line(page).getByText(words).filter({ visible: true });
/** A job on the page of the model, told by its link, and what it has there. */
const holder = (page: Page, job: Job) => page.locator('#jobs').getByRole('listitem').filter({ has: page.getByRole('link', { name: job.orderNo }) });
const has = (page: Page, job: Job, words: string) => holder(page, job).getByText(words).filter({ visible: true });

test('goods on order for stock are kept for the jobs that wait for them, before they are here', async ({ browser }) => {
  runScript('count-shelf.ts', [ITEM, STORE, '1']);
  first = runScript<Job>('job-ready.ts', [JSON.stringify(ann)]);
  second = runScript<Job>('job-ready.ts', [JSON.stringify(ben)]);
  const { context, page } = await signIn(browser, 'ops');
  const dialog = page.getByRole('dialog');
  const needs = async (job: Job, quantity: string) => {
    await page.goto(`/ops/orders/${job.orderId}?tab=goods`);
    await (await openMore(page, 'Add an item')).getByRole('button', { name: 'Goods from the catalogue' }).click();
    await chooseModel(dialog.getByLabel('Goods', { exact: true }), ITEM);
    await dialog.getByLabel('How many').fill(quantity);
    await dialog.getByRole('button', { name: 'Add to this job' }).click();
    await expect(dialog).toBeHidden();
  };
  // The job accepted first has the one on the shelf, and misses another. The second one has nothing.
  await needs(first, '2');
  await expect(units(page, `1 on the shelf at ${STORE}`)).toBeVisible();
  await expect(line(page).getByText('1 missing', { exact: true })).toBeVisible();
  await needs(second, '1');
  await expect(line(page).getByText('1 missing', { exact: true })).toBeVisible();
  await expectStage(page, 'Not ordered yet');

  // Three are ordered for stock. Nobody says which job they are for.
  await page.goto('/ops/purchasing/suppliers');
  await page.getByRole('button', { name: 'Add supplier' }).click();
  await dialog.getByLabel('Name').fill(SUPPLIER);
  await dialog.getByLabel('Days to pay').fill('30');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/ops/purchasing/new');
  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: `${SUPPLIER} (30 days to pay)` });
  await page.getByLabel('Purchase order number').fill(PO);
  await page.getByLabel('Supplier’s quote number').fill('SSQ-1');
  await page.getByLabel(/^Goods expected on/).fill(nextWeek.iso);
  await page.getByLabel(/^The goods go to/).selectOption({ label: STORE });
  await page.getByRole('button', { name: 'Enter the purchase order' }).click();
  await expect(page.getByRole('heading', { name: `Purchase order ${PO}` })).toBeVisible();
  purchaseOrder = page.url();
  await page.getByRole('button', { name: 'Add a line' }).first().click();
  await chooseModel(dialog.getByLabel('Equipment', { exact: true }), ITEM);
  await dialog.getByLabel('How many').fill('3');
  await dialog.getByRole('button', { name: 'Add the line' }).click();
  await expect(dialog).toBeHidden();
  // The CRM does: one for each of the two jobs, and one is to spare.
  const ordered = page.getByRole('row').filter({ hasText: ITEM });
  await expect(ordered.getByText(`1 kept for ${first.orderNo}, Ann Ample`)).toBeVisible();
  await expect(ordered.getByText(`1 kept for ${second.orderNo}, Ben Bright`)).toBeVisible();
  await expect(ordered.getByText('1 nobody waits for')).toBeVisible();
  await shot(page, '153-order-for-stock-kept-for-jobs');

  // So nothing is to be ordered for them any more, and each says when its goods come.
  await page.goto(`/ops/orders/${first.orderId}?tab=goods`);
  await expect(units(page, `1 on the way, PO ${PO}, expected ${nextWeek.words}`)).toBeVisible();
  await expect(line(page).getByText('1 missing', { exact: true })).toHaveCount(0);
  await expectStage(page, 'On the way to the warehouse');
  await expect(page.locator('#outlook')).toContainText(`Everything is on its way, and expected here by ${nextWeek.words}`);
  await shot(page, '154-goods-from-two-places');
  await page.goto(`/ops/orders/${second.orderId}?tab=goods`);
  await expectStage(page, 'On the way to the warehouse');
  await context.close();
});

test('the page of a model says whom its goods are for, and a job that cannot wait gets what another one has', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  const dialog = page.getByRole('dialog');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stock', exact: true }).click();
  await page.getByLabel('Search the models').fill(ITEM);
  await page.getByLabel('Search the models').press('Enter');
  const row = page.getByRole('row').filter({ hasText: ITEM });
  // On the shelf, kept for jobs, free and on the way, side by side.
  for (const [column, number] of [[1, /^1$/], [2, /^1$/], [3, /^0$/], [4, /^3\D/]] as const) await expect(row.getByRole('cell').nth(column)).toHaveText(number);
  await row.getByRole('link', { name: ITEM }).click();
  await expect(page.getByRole('heading', { level: 1, name: ITEM })).toBeVisible();
  model = page.url();
  await expect(has(page, first, `1 on the shelf at ${STORE}`)).toBeVisible();
  await expect(has(page, first, `1 on the way, PO ${PO}`)).toBeVisible();
  await expect(has(page, second, `1 on the way, PO ${PO}`)).toBeVisible();
  await expect(page.locator('#coming').getByText('1 free', { exact: true })).toBeVisible();

  // Ben cannot wait. His job gets the one that is here, and Ann's the one that was coming for his.
  await holder(page, first).getByRole('button', { name: 'Pass to another job' }).click();
  await expect(dialog.getByText(`1 on the shelf at ${STORE}`)).toBeVisible();
  await expect(dialog.getByText(`${second.orderNo} Ben Bright`)).toBeVisible();
  await expect(dialog.getByLabel('How many')).toHaveValue('1');
  await expect(dialog.getByText(`An exchange for 1: ${second.orderNo} waits for its own, and ${first.orderNo} gets those instead once they come.`)).toBeVisible();
  await expectNothingCutOff(dialog);
  await shot(page, '155-pass-to-another-job');
  await dialog.getByRole('button', { name: 'Pass them on' }).click();
  await expect(dialog).toBeHidden();
  await expect(has(page, second, `1 on the shelf at ${STORE}`)).toBeVisible();
  await expect(has(page, first, `2 on the way, PO ${PO}`)).toBeVisible();
  await page.goto(`/ops/orders/${second.orderId}?tab=history`);
  await wholeStory(page);
  await expect(storyLine(page, `Goods had from ${first.orderNo}`)).toContainText(`Passed on to ${first.orderNo} in exchange`);
  await expectStage(page, 'On the way to the customer');
  await page.goto(`/ops/orders/${first.orderId}?tab=history`);
  await wholeStory(page);
  await expect(storyLine(page, `Goods passed on to ${second.orderNo}`)).toContainText(`Had from ${second.orderNo} in exchange`);

  // He can after all: the job gives it back, from its own page, and each has what it had.
  await page.goto(`/ops/orders/${second.orderId}?tab=goods`);
  await (await openMore(page, `More on ${ITEM}`)).getByRole('button', { name: 'Pass to another job' }).click();
  await expect(dialog.getByText(`${first.orderNo} Ann Ample`)).toBeVisible();
  await dialog.getByLabel('How many').fill('1');
  await dialog.getByRole('button', { name: 'Pass them on' }).click();
  await expect(dialog).toBeHidden();
  await expect(units(page, `1 on the way, PO ${PO}, expected ${nextWeek.words}`)).toBeVisible();
  await page.goto(`/ops/orders/${first.orderId}?tab=goods`);
  await expect(units(page, `1 on the shelf at ${STORE}`)).toBeVisible();
  await expect(units(page, `1 on the way, PO ${PO}, expected ${nextWeek.words}`)).toBeVisible();
  await context.close();
});

test('what comes in is there for the jobs it was kept for, and every step is a row of the ledger', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  // The head of the table is the first row.
  const ledger = (n: number) => page.locator('#ledger').getByRole('row').nth(n);
  const expectRow = async (n: number, words: string, change: string, balance: string) => {
    await expect(ledger(n)).toContainText(words);
    await expect(ledger(n).getByRole('cell').nth(3)).toHaveText(change);
    await expect(ledger(n).getByRole('cell').nth(4)).toHaveText(balance);
  };
  await page.goto(purchaseOrder);
  await page.getByRole('button', { name: 'Mark the ticked lines as arrived' }).click();
  await expect(page.getByText('All here')).toBeVisible();
  await page.goto(`/ops/orders/${first.orderId}?tab=goods`);
  await expect(units(page, `2 on the shelf at ${STORE}`)).toBeVisible();
  await expectStage(page, 'On the way to the customer');
  await page.goto(model);
  await expectRow(1, `Came in, PO ${PO}`, '+3', '4');
  await expectRow(2, 'Stock count', '+1', '1');
  await expect(has(page, second, `1 on the shelf at ${STORE}`)).toBeVisible();
  await shot(page, '156-stock-of-one-model');

  // It was another delivery. The jobs wait again, and the ledger has both steps.
  await page.goto(purchaseOrder);
  page.once('dialog', (asked) => void asked.accept());
  await page.getByRole('button', { name: 'Not arrived after all' }).click();
  await expect(page.getByText('0 of 3 here')).toBeVisible();
  await page.goto(`/ops/orders/${first.orderId}?tab=goods`);
  await expect(units(page, `1 on the shelf at ${STORE}`)).toBeVisible();
  await expect(units(page, `1 on the way, PO ${PO}, expected ${nextWeek.words}`)).toBeVisible();
  await page.goto(model);
  await expectRow(1, 'Not arrived after all', '−3', '1');
  await expectRow(2, `Came in, PO ${PO}`, '+3', '4');
  await expectRow(3, 'Stock count', '+1', '1');

  // On a telephone the two numbers of a row stay in sight, with the day and the warehouse under what it was.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(ledger(1).getByRole('cell')).toHaveCount(3);
  await ledger(1).scrollIntoViewIfNeeded();
  await expect(ledger(1).getByRole('cell').nth(2)).toBeInViewport({ ratio: 1 });
  await expect(ledger(1).getByRole('cell').first()).toContainText(STORE);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, '157-stock-on-a-telephone');
  await context.close();
});
