import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../env';
import { openTab, runScript, shot, signIn, state, wholeStory } from './helpers';

// The numbers of the orders: each begins with the state of the site and counts up within it, and
// finance says with which one a state goes on, gives an order another one, and replaces the kind
// of number there was before. Runs after the other files and brings its own customers.
test.describe.configure({ mode: 'serial' });

const customer = (n: number, firstName: string, over: Record<string, string> = {}) => ({ externalId: `number-${n}`, firstName, lastName: 'Numbered', phone: `0417 300 10${n}`, email: `${firstName.toLowerCase()}@example.com`, ...over });
async function arrive(lead: ReturnType<typeof customer>): Promise<{ id: string; orderNo: string }> {
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [lead] }) });
  const body = (await res.json()) as { results: { ok: boolean; id: string; orderNo: string }[] };
  expect(body.results[0]).toMatchObject({ ok: true });
  return body.results[0]!;
}
const row = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });
const next = (page: Page, state: string) => page.locator('#next').getByLabel(state, { exact: true });

let nina: { id: string; orderNo: string };

test('finance says with which number a state goes on, and the next lead of that state gets it', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Order numbers' }).click();
  await expect(page.getByRole('heading', { name: 'Order numbers', level: 1 })).toBeVisible();
  await expect(next(page, 'TAS')).toHaveValue('TAS-0001');
  await expect(next(page, 'NSW')).toHaveValue(/^NSW-00\d\d$/);

  // The company had used the numbers up to 43 before. The number alone is enough.
  await next(page, 'TAS').fill('none');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Enter a number from 1 to 999999.')).toBeVisible();
  await next(page, 'TAS').fill('44');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved. New orders go on with these numbers.')).toBeVisible();
  await expect(next(page, 'TAS')).toHaveValue('TAS-0044');

  nina = await arrive(customer(1, 'Nina', { suburb: 'Hobart', state: 'TAS', postcode: '7000' }));
  expect(nina.orderNo).toBe('TAS-0044');
  await page.reload();
  await expect(next(page, 'TAS')).toHaveValue('TAS-0045');
  await expect(page.locator('#next').getByText('Highest so far TAS-0044')).toBeVisible();
  await shot(page, '121-order-numbers');
  await context.close();
});

test('finance gives an order another number, and it is still found by the one it had', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await page.goto('/finance/numbers');
  await page.getByLabel('Search', { exact: true }).fill('Nina');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('row')).toHaveCount(2);
  // An order without a deposit does not concern finance: its number is all there is of it here.
  await expect(row(page, 'Nina Numbered').getByRole('link')).toHaveCount(0);

  await row(page, 'Nina Numbered').getByRole('button', { name: 'Change' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change the order number' });
  await expect(dialog.getByLabel('Order number')).toHaveValue('TAS-0044');
  await dialog.getByLabel('Order number').fill('43');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Enter the state and the number, like WA-0043.')).toBeVisible();
  await dialog.getByLabel('Order number').fill('NSW-1');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('The order of Jane Smith has the number NSW-0001 already.')).toBeVisible();
  await shot(page, '122-change-a-number');
  await dialog.getByLabel('Order number').fill('tas 43');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, 'Nina Numbered')).toContainText('TAS-0043');
  await expect(row(page, 'Nina Numbered')).toContainText('before: TAS-0044');
  await context.close();

  // Nobody else has the page. Who works on orders finds this one by either number.
  const manager = await signIn(browser, 'manager');
  expect((await manager.page.goto('/finance/numbers'))!.status()).toBe(404);
  await expect(manager.page.getByRole('link', { name: 'Order numbers' })).toHaveCount(0);
  for (const typed of ['TAS-0044', 'tas43']) {
    await manager.page.goto(`/orders?view=all&q=${encodeURIComponent(typed)}`);
    await expect(row(manager.page, 'Nina Numbered')).toContainText('TAS-0043');
    await expect(manager.page.getByRole('row')).toHaveCount(2);
  }
  await manager.page.goto(`/orders/${nina.id}`);
  await expect(manager.page.locator('h1')).toContainText('TAS-0043');
  await expect(manager.page.getByText('Earlier number: TAS-0044', { exact: true })).toBeVisible();
  await wholeStory(manager.page);
  await expect(manager.page.getByText('Order number changed from TAS-0044 to TAS-0043')).toBeVisible();
  await manager.context.close();
});

test('a lead without an address gets the number of its state with the address', async ({ browser }) => {
  const otto = await arrive(customer(2, 'Otto'));
  expect(otto.orderNo).toMatch(/^AU-\d{4}$/);
  const { context, page } = await signIn(browser, 'alex');
  await page.goto('/orders/unassigned');
  await page.getByRole('main').getByRole('listitem').filter({ hasText: 'Otto Numbered' }).getByRole('button', { name: 'Open job' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Open job' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  await expect(page.locator('h1')).toContainText(otto.orderNo);
  const property = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Property', exact: true }) });
  await property.getByRole('button', { name: /Edit|Add/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Street address').fill('7 Number St');
  await dialog.getByLabel('Suburb').fill('Launceston');
  await dialog.getByLabel('State').selectOption('TAS');
  await dialog.getByLabel('Postcode').fill('7250');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('h1')).toContainText('TAS-0045');
  await context.close();
});

test('finance replaces the numbers of the old kind in one go', async ({ browser }) => {
  runScript('old-number.ts', [nina.id, 'BLV-2026-00901']);
  const { context, page } = await signIn(browser, 'fin');
  await page.goto('/finance/numbers');
  await expect(page.getByText('1 order has a number of the old kind, which begins with BLV')).toBeVisible();
  await page.getByLabel('Begins with').selectOption('BLV');
  await expect(row(page, 'Nina Numbered')).toContainText('BLV-2026-00901');
  await expect(page.getByRole('row')).toHaveCount(2);
  await shot(page, '123-old-numbers');
  page.once('dialog', (asked) => void asked.accept());
  await page.getByRole('button', { name: 'Give them new numbers' }).click();
  await expect(page.getByText('1 order has a new number.')).toBeVisible();
  await expect(page.getByText('of the old kind, which begins with BLV')).toHaveCount(0);

  await page.goto('/finance/numbers?q=BLV-2026-00901');
  await expect(row(page, 'Nina Numbered')).toContainText('TAS-0046');
  await expect(row(page, 'Nina Numbered')).toContainText('before: BLV-2026-00901');

  // On an order that finance opens, the same window is at the top of its page.
  await page.goto('/finance/numbers?q=Jane%20Smith');
  await row(page, 'Jane Smith').getByRole('link', { name: 'Jane Smith' }).click();
  await page.waitForURL(/\/finance\/orders\/ord_/);
  await page.getByRole('button', { name: 'Change the order number' }).click();
  await expect(page.getByRole('dialog').getByLabel('Order number')).toHaveValue('NSW-0001');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await context.close();
});
