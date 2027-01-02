import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../env';
import { chooseModel, expectNothingCutOff, expectSaid, expectStage, jobLine, openMore, openTab, runScript, saveJobLine, shot, signIn, state, storyLine } from './helpers';

// Where a job is, and how its goods get there. The address that stands in Pylon is put on the
// order with one press. One warehouse has one of the two batteries a job needs, another at the
// other end of the country has more: what the first has is kept for the job by itself, and for the
// rest operations choose between having it brought over and ordering it. Goods at a warehouse are
// not with the customer: the delivery has a day of its own, and a person says when it is done.
// Only then are the electrician and the day of the installation what the job waits for.
test.describe.configure({ mode: 'serial' });

/** Goods and shelves of this file's own: what other files left in stock does not matter here. */
const WEST = 'Goods store west';
const EAST = 'Goods store east';
const BATTERY = 'Goods store 10 kWh battery';
const ELECTRICIAN = 'Wes Wiring Electrical';
const sita = { externalId: 'goods-1', firstName: 'Sita', lastName: 'Street', phone: '0419 300 501', email: 'sita.street@example.com', suburb: 'Fremantle', state: 'WA', postcode: '6160', components: ['Battery'], notes: '' };
const bram = { externalId: 'goods-2', firstName: 'Bram', lastName: 'Battery', phone: '0419 300 502', email: 'bram.battery@example.com', address: '8 Sample Way', suburb: 'Fremantle', state: 'WA', postcode: '6160' };
let job = { orderId: '', orderNo: '' };

/** A day so many days from now, as the business counts its days: the way an input takes it, and the way the CRM writes it. */
function dayFromNow(days: number): { iso: string; words: string } {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() + days * 86_400_000));
  const words = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`));
  return { iso, words };
}
const today = dayFromNow(0);
const tomorrow = dayFromNow(1);
const nextWeek = dayFromNow(7);
/** What the status of the order says beside it, at the top of its page. */
const detail = (page: Page, words: string) => page.locator('main').getByText(words, { exact: true }).first();
/** The battery's row on the job. */
const battery = (page: Page) => page.locator('#equipment').getByRole('listitem').filter({ has: page.getByText(`2 × ${BATTERY}`, { exact: true }) });

test('the address that stands in Pylon is put on the order with one press, or corrected first', async ({ browser }) => {
  // An enquiry that says which suburb, and not which street.
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [sita] }) });
  expect(res.status).toBe(200);
  const { context, page } = await signIn(browser, 'alex');
  await page.goto('/orders/unassigned');
  await page.getByRole('main').getByRole('listitem').filter({ hasText: 'Sita Street' }).getByRole('button', { name: 'Open job' }).click();
  await page.getByRole('dialog').getByLabel('Lead source').selectOption({ label: 'Bluven website' });
  await page.getByRole('dialog').getByRole('button', { name: 'Open job' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  const order = page.url().split('?')[0]!;
  const orderId = order.split('/').pop()!;
  const property = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Property', exact: true }) });
  await expect(property.getByText('Fremantle WA 6160', { exact: true })).toBeVisible();
  await expect(property.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);

  // The salesperson made the project in Pylon with the whole address, and it comes back with it.
  runScript('address-in-pylon.ts', [orderId, '12 Sample Way', 'Fremantle', 'WA', '6160']);
  await page.reload();
  await expect(property.getByText('Found in Pylon')).toBeVisible();
  await expect(property.getByText('12 Sample Way, Fremantle WA 6160', { exact: true })).toBeVisible();
  await shot(page, '115-address-found');
  // It is offered where the order is made ready for operations as well.
  await openTab(page, 'Handoff');
  const missing = page.getByRole('listitem').filter({ hasText: 'Installation address' });
  await expect(missing.getByText('12 Sample Way, Fremantle WA 6160')).toBeVisible();
  await missing.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(missing.getByText('Found in Pylon')).toHaveCount(0);
  await openTab(page, 'Overview');
  await expect(property.getByText('Found in Pylon')).toHaveCount(0);
  await expect(property.getByText('12 Sample Way, Fremantle WA 6160', { exact: true })).toBeVisible();

  // The project is corrected in Pylon later: another house is never taken over without a question.
  runScript('address-in-pylon.ts', [orderId, '14 Sample Way', 'Fremantle', 'WA', '6160']);
  await page.reload();
  await expect(property.getByText('14 Sample Way, Fremantle WA 6160', { exact: true })).toBeVisible();
  // It can be changed before it is taken.
  await property.getByRole('button', { name: 'Change it first' }).click();
  const change = page.getByRole('dialog');
  await expect(change.getByLabel('Street address')).toHaveValue('14 Sample Way');
  await change.getByRole('button', { name: 'Cancel' }).click();
  const asked: string[] = [];
  page.once('dialog', (dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  });
  await property.getByRole('button', { name: 'Use this one' }).click();
  await expect(property.getByText('Found in Pylon')).toHaveCount(0);
  expect(asked.join()).toContain('14 Sample Way, Fremantle WA 6160');
  await expect(property.getByText('14 Sample Way, Fremantle WA 6160', { exact: true })).toBeVisible();
  await context.close();
});

test('a warehouse serves the jobs of as many states as are ticked', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stock', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const add = async (name: string, states: string[]) => {
    await page.getByRole('button', { name: 'Add a warehouse' }).click();
    await dialog.getByLabel('Name').fill(name);
    for (const s of states) await dialog.getByLabel(s, { exact: true }).check();
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  await add(WEST, ['WA']);
  await add(EAST, ['NSW', 'ACT']);
  const card = (name: string) => page.getByRole('main').getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
  await expect(card(EAST).getByText('Serves jobs in NSW, ACT')).toBeVisible();
  // One more state for the one in the west, on its own page.
  await card(WEST).getByRole('link', { name: 'Open and count' }).click();
  await page.getByRole('button', { name: 'Edit the warehouse' }).click();
  await expect(dialog.getByLabel('WA', { exact: true })).toBeChecked();
  await dialog.getByLabel('SA', { exact: true }).check();
  await shot(page, '116-warehouse-serves-states');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Serves jobs in SA, WA')).toBeVisible();
  await context.close();
});

test('what the nearest warehouse has is kept for the job, and the rest is brought over from another', async ({ browser }) => {
  runScript('count-shelf.ts', [BATTERY, WEST, '1']);
  runScript('count-shelf.ts', [BATTERY, EAST, '2']);
  const made = runScript<{ orderId: string; orderNo: string; status: string }>('job-ready.ts', [JSON.stringify(bram)]);
  expect(made.status).toBe('TO_ORDER');
  job = made;

  const { context, page } = await signIn(browser, 'ops');
  const dialog = page.getByRole('dialog');
  // Somebody to order from.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Suppliers' }).click();
  await page.getByRole('button', { name: 'Add supplier' }).click();
  await dialog.getByLabel('Name').fill('Goods store supply');
  await dialog.getByLabel('Days to pay').fill('30');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.goto(`/ops/orders/${job.orderId}`);
  await expectStage(page, 'Not ordered yet');
  await jobLine(page, 'goods').getByRole('link', { name: 'See the goods' }).click();
  await (await openMore(page, 'Add an item')).getByRole('button', { name: 'Goods from the catalogue' }).click();
  // The list says where each of them is free before anything is chosen.
  expect(await chooseModel(dialog.getByLabel('Goods', { exact: true }), BATTERY)).toContain('3 free');
  await dialog.getByLabel('How many').fill('2');
  await dialog.getByRole('button', { name: 'Add to this job' }).click();
  await expect(dialog).toBeHidden();

  // The one in the west is the job's at once. Of the other two ways only one has to be chosen for the one that is missing.
  const row = battery(page);
  await expect(row.getByText(`1 at ${WEST}, kept for this job`)).toBeVisible();
  await expect(row.getByText('1 missing', { exact: true })).toBeVisible();
  await expectStage(page, 'Not ordered yet');
  await shot(page, '117-one-missing');
  // To order it means to order that one, not both.
  await row.getByRole('link', { name: 'Order 1', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: `${job.orderNo}: 1 × ${BATTERY}` })).toBeChecked();
  await page.goBack();

  // Brought over: from the warehouse that has it free, to the one that serves the job, one of them.
  await row.getByRole('button', { name: `Bring 1 over from ${EAST}` }).click();
  await expect(dialog.getByText(`${EAST} (2 free)`)).toBeVisible();
  await expect(dialog.getByLabel('To', { exact: true }).locator('option:checked')).toHaveText(WEST);
  await expect(dialog.getByLabel('How many')).toHaveValue('1');
  await dialog.getByLabel(/^Expected there on/).fill(tomorrow.iso);
  await dialog.getByLabel(/^Note/).fill('With the Monday truck.');
  await expectNothingCutOff(dialog);
  await shot(page, '118-bring-over');
  await dialog.getByRole('button', { name: 'Send them on their way' }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByText(`1 on the way from ${EAST}, expected ${tomorrow.words}`)).toBeVisible();
  await expect(row.getByText('1 missing', { exact: true })).toHaveCount(0);
  await expectStage(page, 'On the way to the warehouse');
  await expect(detail(page, `Expected ${tomorrow.words}`)).toBeVisible();
  const coming = page.locator('#purchase-orders');
  await expect(coming.getByText(`Brought over from ${EAST} to ${WEST}`)).toBeVisible();
  await expect(coming.getByText('With the Monday truck.')).toBeVisible();
  await shot(page, '119-on-the-way-to-the-warehouse');
  // The stock page says the same: it has left the one shelf and is not on the other.
  await page.goto('/ops/purchasing/stock');
  await expect(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Brought over, on the way' }) }).getByText(`1 × ${BATTERY}`, { exact: true })).toBeVisible();

  // It arrives. Both are at the warehouse, and that is not yet with the customer.
  await page.goto(`/ops/orders/${job.orderId}?tab=goods`);
  await coming.getByRole('button', { name: 'Arrived' }).click();
  await dialog.getByRole('button', { name: 'Arrived' }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByText(`2 at ${WEST}, kept for this job`)).toBeVisible();
  await expect(page.locator('#equipment').getByText('In the warehouse', { exact: true })).toBeVisible();
  await expectStage(page, 'On the way to the customer');
  await expect(detail(page, 'In the warehouse, delivery not arranged yet')).toBeVisible();
  await page.goto(`/ops/orders/${job.orderId}?tab=history`);
  await expect(storyLine(page, 'Goods brought over from another warehouse')).toBeVisible();
  await context.close();
});

test('goods at a warehouse wait for their delivery, and a person says when they are with the customer', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${job.orderId}`);
  const line = jobLine(page, 'delivery');
  await expect(line.getByText('Arrange the delivery to the customer', { exact: true })).toBeVisible();
  await saveJobLine(page, 'delivery', 'Arrange the delivery', async (window) => {
    await expect(window.getByLabel('Delivery', { exact: true }).locator('option:checked')).toHaveText('We bring it to the customer');
    await window.getByLabel(/^The day they are delivered/).fill(tomorrow.iso);
    await expectNothingCutOff(window);
  });
  // A day that is set is not the delivery.
  await expectStage(page, 'On the way to the customer');
  await expect(detail(page, `To be delivered on ${tomorrow.words}`)).toBeVisible();
  // The list of operations and the salesperson read the same, each on their own page.
  await page.goto('/ops?tab=jobs');
  await expect(page.getByRole('row').filter({ hasText: 'Bram Battery' }).getByText('On the way to the customer', { exact: true })).toBeVisible();
  const alex = await signIn(browser, 'alex');
  await alex.page.goto(`/orders/${job.orderId}`);
  await expectStage(alex.page, 'On the way to the customer');
  await expect(detail(alex.page, `To be delivered on ${tomorrow.words}`)).toBeVisible();
  await alex.context.close();

  // It went a day early.
  await page.goto(`/ops/orders/${job.orderId}`);
  await line.getByRole('button', { name: 'Delivered', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Delivered on')).toHaveValue(today.iso);
  await dialog.getByRole('button', { name: 'Delivered', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expectStage(page, 'To install, no electrician booked');
  await openTab(page, 'Goods');
  await expect(battery(page).getByText('2 with the customer', { exact: true })).toBeVisible();
  await shot(page, '120-with-the-customer');

  // The wrong job: taken back, they are on the shelf again, held for the job.
  page.once('dialog', (d) => void d.accept());
  await page.locator('#delivery').getByRole('button', { name: 'Not delivered after all' }).click();
  await expectStage(page, 'On the way to the customer');
  await expect(battery(page).getByText(`2 at ${WEST}, kept for this job`)).toBeVisible();
  await page.locator('#delivery').getByRole('button', { name: 'Delivered', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delivered', exact: true }).click();
  await expectStage(page, 'To install, no electrician booked');
  await context.close();
});

test('with the goods there, the job says whether an electrician is booked, and that it is being installed on its day', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${job.orderId}`);
  await expect(detail(page, 'Electrician and date to book')).toBeVisible();
  await jobLine(page, 'install').getByRole('button', { name: 'Add an electrician' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(ELECTRICIAN);
  await dialog.getByRole('button', { name: 'Add to the list and to this job' }).click();
  await expect(dialog).toBeHidden();
  await expect(detail(page, 'The date is still to be set')).toBeVisible();
  await saveJobLine(page, 'install', 'Book the installation', (window) => window.getByLabel('Installation date').fill(nextWeek.iso));
  await expectStage(page, 'To install, electrician booked');
  await expect(detail(page, `${nextWeek.words}, not confirmed yet`)).toBeVisible();
  // Until the day has come the last step is out of the way.
  await expect(page.getByRole('button', { name: 'Installation done' }).filter({ visible: true })).toHaveCount(0);

  // The day is today.
  await saveJobLine(page, 'install', 'Move or change', (window) => window.getByLabel('Installation date').fill(today.iso));
  await expectStage(page, 'Being installed');
  await expect(detail(page, `Booked for ${today.words}`)).toBeVisible();
  await shot(page, '121-being-installed');
  // The workbench lists it too, after what is more pressing: nobody has asked the customer about a day that is today.
  await page.goto('/work');
  const mine = page.locator('#todo').getByRole('listitem').filter({ hasText: 'Bram Battery' });
  await expect(mine.getByText('Being installed', { exact: true })).toBeVisible();
  await expect(mine).toContainText('Confirm the date with the customer');
  await expect(mine).toContainText('Mark the installation as done');
  await page.goto(`/ops/orders/${job.orderId}`);
  await page.getByRole('button', { name: 'Installation done' }).click();
  await dialog.getByRole('button', { name: 'Installation done' }).click();
  await expectSaid(page, 'The installation is marked as done.');
  await expectStage(page, 'Installed, balance due');
  await context.close();
});
