import { expect, test } from '@playwright/test';
import { E2E } from '../env';
import { shot, signIn, state } from './helpers';

// Starting over, which is why this file comes last: where the server permits it, an administrator
// empties the CRM, and everybody goes on working in it as if it were new. What goes and what stays
// is tested table by table with the service (packages/core/test/clear-data.test.ts).
test.describe.configure({ mode: 'serial' });

const COUNTED = ['Customers', 'Orders', 'E-mails', 'Purchase orders', 'Stock entries', 'Invoices', 'After-sales requests', 'Files'];
/** An order that somebody has open while the data is cleared. */
let openOrder = '';

test('an administrator clears the data once the word is typed, and nobody else is offered to', async ({ browser }) => {
  const alex = await signIn(browser, 'alex');
  await alex.page.locator('table a[href^="/orders/ord_"]').first().click();
  await alex.page.waitForURL(/\/orders\/ord_/);
  openOrder = alex.page.url();

  const manager = await signIn(browser, 'manager');
  await manager.context.addCookies([{ name: 'navfolded', value: 'none', url: E2E.baseURL }]);
  await manager.page.reload();
  await expect(manager.page.getByRole('link', { name: 'Audit log' })).toBeVisible();
  await expect(manager.page.getByRole('link', { name: 'Clear the data' })).toHaveCount(0);
  expect((await manager.page.goto('/settings/clear-data'))?.status()).toBe(404);
  await manager.context.close();

  const { context, page } = await signIn(browser, 'admin');
  await page.goto('/settings/clear-data');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Clear the data' })).toHaveAttribute('aria-current', 'page');
  const row = (what: string) => page.locator('dl > div').filter({ has: page.locator('dt').getByText(what, { exact: true }) }).locator('dd');
  for (const what of COUNTED) await expect(row(what), what).toHaveText(/^[1-9]/);
  const clear = async (word: string) => {
    await page.getByLabel('Type “clear” to confirm').fill(word);
    await page.getByRole('button', { name: 'Clear the data' }).click();
  };
  await clear('yes');
  await expect(page.getByText('Type the word exactly as it is shown.')).toBeVisible();
  for (const what of COUNTED) await expect(row(what), what).toHaveText(/^[1-9]/);
  // What the CRM has made in Xero is not its own to take away.
  await expect(page.getByText('1 invoice in Xero. Remove it there by hand')).toBeVisible();
  await shot(page, '101-clear-the-data');

  await clear('clear');
  await expect(page.getByRole('status').getByText(/^Cleared\. Orders: [1-9]/)).toBeVisible();
  for (const what of COUNTED) await expect(row(what), what).toHaveText('0');
  await expect(page.getByText(/^Last cleared /)).toBeVisible();
  await context.close();

  // The order that was open is gone, and the person who had it open is still signed in.
  expect((await alex.page.goto(openOrder))?.status()).toBe(404);
  await alex.page.goto('/orders');
  await expect(alex.page.getByText('No orders here')).toBeVisible();
  await alex.context.close();
});

test('from then on it is a system without orders that takes new ones, with the accounts and the lists it had', async ({ browser }) => {
  const ops = await signIn(browser, 'ops');
  await ops.page.goto('/ops/purchasing/equipment');
  await expect(ops.page.getByText('Undo 5 kW inverter', { exact: true })).toBeVisible();
  await ops.context.close();

  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` },
    // The enquiry of a customer who was there before, sent again: nothing is left that it could be a second copy of.
    body: JSON.stringify({ leads: [{ externalId: 'undo-1', firstName: 'Uma', lastName: 'Undo', phone: '0415 222 333', email: 'uma.undo@example.com', address: '5 Mistake Ln', suburb: 'Ryde', state: 'NSW', postcode: '2112', components: ['Solar'], notes: '' }] }),
  });
  expect(res.status).toBe(200);
  const { page, context } = await signIn(browser, 'manager');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Unassigned leads/ }).click();
  await expect(page.getByLabel(/^Select /)).toHaveCount(1);
  await expect(page.getByLabel('Select Uma Undo')).toBeVisible();
  await page.goto('/audit');
  await expect(page.getByText('Cleared all orders and customers', { exact: true })).toBeVisible();
  await context.close();
});
