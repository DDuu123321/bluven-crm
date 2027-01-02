import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E } from '../env';
import { runScript, shot, signIn } from './helpers';

// Finance makes an invoice in the CRM, and it is in the company's accounts in Xero as well. Here
// are both sides of it: the people in the CRM, and the accounts, which a stand-in for Xero keeps
// (scripts/fake-xero.ts). What the connection does with every other answer of Xero is tested with
// the service (packages/integrations/test/xero.test.ts). The connection and the last invoice stay
// for the files that follow: every page is read in Chinese with them, and the clearing tells of them.
test.describe.configure({ mode: 'serial' });

const ORGANISATION = 'Sunny Side Solar Pty Ltd';
const lead = { externalId: 'in-xero-1', firstName: 'Xavier', lastName: 'Ledger', phone: '0416 300 501', email: 'xavier.ledger@example.com', address: '6 Bookkeeper Bend', suburb: 'Ryde', state: 'NSW', postcode: '2112' };
let orderId = '';
let orderNo = '';

interface InXero {
  InvoiceNumber: string;
  Status: string;
  Reference: string;
  Total: number;
  TotalTax: number;
  LineItems: { AccountCode: string; TaxType: string; UnitAmount: number }[];
  contactName: string;
}
const accounts = async (): Promise<InXero[]> => (await (await fetch(`${E2E.xeroUrl}/__test/invoices`)).json()) as InXero[];
/** Something a person does in Xero: see scripts/fake-xero.ts. */
const inXero = async (deed: string, what?: Record<string, unknown>): Promise<void> => {
  expect((await fetch(`${E2E.xeroUrl}/__test/${deed}`, { method: 'POST', ...(what ? { body: JSON.stringify(what) } : {}) })).status, deed).toBe(200);
};
/** What the worker does every minute, `later` minutes from now. */
const sync = (later = 0) => runScript<{ made: number; takenOut: number; waiting: number; stopped: number; trouble: string | null }>('sync-xero.ts', [String(later)]);

const invoicePage = () => `/finance/orders/${orderId}?tab=invoice`;
const card = (page: Page) => page.locator('#invoice');
const section = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
/** A question is asked before the button does anything, and is answered with yes. */
const agree = async (page: Page, button: Locator): Promise<void> => {
  page.once('dialog', (asked) => void asked.accept());
  await button.click();
};
const number = async (page: Page): Promise<string> => /INV-\d{4}-\d{5}/.exec((await card(page).getByRole('heading').first().textContent()) ?? '')![0];

test('an administrator connects Xero and says where the invoices are booked', async ({ browser }) => {
  for (const who of ['manager', 'fin'] as const) {
    const other = await signIn(browser, who);
    expect((await other.page.goto('/settings/xero'))?.status(), who).toBe(404);
    await other.context.close();
  }

  const { context, page } = await signIn(browser, 'admin');
  const menu = page.getByRole('navigation', { name: 'Main' });
  await menu.getByRole('button', { name: 'Administration' }).click();
  await menu.getByRole('link', { name: 'Xero', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No organisation is connected' })).toBeVisible();

  // ---- whoever says no in Xero comes back to this page, and nothing is connected
  await inXero('refuse');
  await page.getByRole('link', { name: 'Connect Xero' }).click();
  await expect(page.getByText('Access was not allowed in Xero. Nothing was connected.')).toBeVisible();

  // ---- with access, the page shows the organisation, and asks for the two accounts
  await page.getByRole('link', { name: 'Connect Xero' }).click();
  await expect(page.getByText('Connected. Choose below where the invoices are booked. Until then none goes over.')).toBeVisible();
  await expect(section(page, ORGANISATION).getByText('Accounts not chosen')).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Nothing was saved. Look at the fields that are marked.')).toBeVisible();
  // An account brings its tax rate along.
  const price = page.getByRole('group', { name: 'The price of the system' });
  const discount = page.getByRole('group', { name: 'The discount for the STCs' });
  await price.getByLabel('Account').selectOption({ label: '200 Sales' });
  await expect(price.getByLabel('Tax rate').locator('option:checked')).toHaveText('GST on Income');
  await discount.getByLabel('Account').selectOption({ label: '210 STC Discounts' });
  await expect(discount.getByLabel('Tax rate').locator('option:checked')).toHaveText('GST Free Income');
  await expect(page.getByRole('radio', { name: 'As a draft' })).toBeChecked();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();

  await page.goto('/settings/xero');
  await expect(section(page, ORGANISATION).getByText('Connected', { exact: true })).toBeVisible();
  await expect(price.getByLabel('Account').locator('option:checked')).toHaveText('200 Sales');
  await expect(discount.getByLabel('Account').locator('option:checked')).toHaveText('210 STC Discounts');
  await shot(page, '150-xero-connected');
  await context.close();
});

test('an invoice that finance makes is in Xero too, and says there what it says here', async ({ browser }) => {
  ({ orderId, orderNo } = runScript<{ orderId: string; orderNo: string }>('job-ready.ts', [JSON.stringify(lead)]));
  const { context, page } = await signIn(browser, 'fin');
  await page.goto(invoicePage());
  await page.getByLabel('What the customer pays in all, including GST ($)').fill('18500');
  await page.getByLabel('STC discount already taken off that price ($)').fill('3200');
  await expect(page.getByRole('checkbox', { name: 'Make it in Xero as well' })).toBeChecked();
  await page.getByRole('button', { name: 'Make the invoice' }).click();
  await expect(card(page).getByText('On its way', { exact: true })).toBeVisible();

  expect(sync()).toEqual({ made: 1, takenOut: 0, waiting: 0, stopped: 0, trouble: null });
  await page.reload();
  await expect(card(page).getByText('Draft', { exact: true })).toBeVisible();
  await expect(card(page).getByRole('link', { name: 'Open in Xero' })).toHaveAttribute('href', /^https:\/\/go\.xero\.com\//);
  await shot(page, '151-invoice-in-xero');

  const there = await accounts();
  expect(there).toHaveLength(1);
  // The GST is in the price before the discount: 21,700 ÷ 11.
  expect(there[0]).toMatchObject({ InvoiceNumber: await number(page), Status: 'DRAFT', Reference: orderNo, Total: 18_500, TotalTax: 1_972.73, contactName: 'Xavier Ledger' });
  expect(there[0]!.LineItems.map((l) => [l.AccountCode, l.TaxType, l.UnitAmount])).toEqual([
    ['200', 'OUTPUT', 21_700],
    ['210', 'EXEMPTOUTPUT', -3_200],
  ]);

  // ---- operations read where it stands, and have nothing to do with it
  const ops = await signIn(browser, 'ops');
  await ops.page.goto(`/ops/orders/${orderId}?tab=invoice`);
  await expect(card(ops.page).getByText('Draft', { exact: true })).toBeVisible();
  await expect(card(ops.page).getByRole('link', { name: 'Open in Xero' })).toHaveCount(0);
  await expect(card(ops.page).getByRole('button', { name: 'Take it out of Xero' })).toHaveCount(0);
  await ops.context.close();

  // ---- the accountant approves it in Xero, and the CRM hears of it within half an hour
  await inXero('change', { number: there[0]!.InvoiceNumber, Status: 'AUTHORISED' });
  sync(31);
  await page.reload();
  await expect(card(page).getByText('Approved', { exact: true })).toBeVisible();
  await context.close();
});

test('one that is replaced leaves Xero and the new one goes in, and finance can take it out and put it back', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await page.goto(invoicePage());
  const first = await number(page);
  await page.getByRole('button', { name: 'Replace it' }).click();
  const again = page.getByRole('dialog');
  await again.getByLabel(/^What is wrong with INV-/).fill('The discount was 3,300');
  await again.getByLabel('STC discount already taken off that price ($)').fill('3300');
  await expect(again.getByRole('checkbox', { name: 'Make it in Xero as well' })).toBeChecked();
  await again.getByRole('button', { name: `Void ${first} and make the new one` }).click();
  await expect(card(page).getByRole('heading').first()).not.toContainText(first);
  const second = await number(page);
  expect(sync()).toMatchObject({ made: 1, takenOut: 1, trouble: null });
  expect((await accounts()).map((i) => [i.InvoiceNumber, i.Status, i.Total])).toEqual([
    [first, 'VOIDED', 18_500],
    [second, 'DRAFT', 18_500],
  ]);

  // ---- out of Xero, for an invoice that somebody had typed there already; here it stays valid
  await page.reload();
  await agree(page, card(page).getByRole('button', { name: 'Take it out of Xero' }));
  await expect(card(page).getByText('Being taken out')).toBeVisible();
  expect(sync()).toMatchObject({ takenOut: 1, trouble: null });
  await page.reload();
  await expect(card(page).getByText('Taken out', { exact: true })).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Send it to the customer' })).toBeVisible();

  // ---- and back again: Xero does not give a number out twice, so the new one there has "-2" after it
  await agree(page, card(page).getByRole('button', { name: 'Make it in Xero' }));
  await expect(card(page).getByText('On its way', { exact: true })).toBeVisible();
  expect(sync()).toMatchObject({ made: 1, trouble: null });
  await page.reload();
  await expect(card(page).getByText(`as ${second}-2`)).toBeVisible();
  expect((await accounts()).map((i) => [i.InvoiceNumber, i.Status])).toEqual([
    [first, 'VOIDED'],
    [second, 'DELETED'],
    [`${second}-2`, 'DRAFT'],
  ]);
  await context.close();
});

test('an invoice that cannot leave Xero stands on finance’s workbench until it can', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await page.goto(invoicePage());
  const mine = await number(page);
  // Somebody has recorded a payment on it in Xero. Xero voids nothing that has been paid.
  await inXero('change', { number: `${mine}-2`, Status: 'AUTHORISED', AmountPaid: 1850 });
  await page.getByRole('button', { name: 'Void it' }).click();
  await page.getByRole('dialog').getByLabel('Why').fill('Made for the wrong customer');
  await page.getByRole('dialog').getByRole('button', { name: 'Void it' }).click();
  await expect(page.getByRole('heading', { name: 'No invoice yet' })).toBeVisible();
  expect(sync()).toMatchObject({ takenOut: 0, stopped: 1, trouble: null });

  await page.goto('/invoices?tab=made');
  await expect(page.getByText('1 invoice is not right in Xero')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: mine }).getByText('Still there')).toBeVisible();
  await shot(page, '152-invoice-stuck-in-xero');
  await page.goto('/work?side=finance');
  const todo = page.locator('#todo').getByRole('listitem').filter({ hasText: 'Xavier Ledger' });
  await expect(todo.getByText('Take the invoice out of Xero')).toBeVisible();

  // ---- the payment is removed there, and finance has it tried again
  await inXero('change', { number: `${mine}-2`, AmountPaid: 0 });
  await page.goto(invoicePage());
  const voided = section(page, 'Voided invoices');
  await expect(voided.getByText('Still there')).toBeVisible();
  await voided.getByRole('button', { name: 'Try again' }).click();
  await expect(voided.getByText('Being taken out')).toBeVisible();
  expect(sync()).toMatchObject({ takenOut: 1, stopped: 0, trouble: null });
  await page.goto('/invoices?tab=made');
  await expect(page.getByRole('row').filter({ hasText: mine }).getByText('Taken out', { exact: true })).toBeVisible();
  await expect(page.getByText('not right in Xero')).toHaveCount(0);
  await context.close();
});

test('when Xero takes the permission back, the invoices wait until an administrator connects it again', async ({ browser }) => {
  await inXero('take-back');
  const { context, page } = await signIn(browser, 'fin');
  await page.goto(invoicePage());
  await page.getByLabel('What the customer pays in all, including GST ($)').fill('18500');
  await page.getByLabel('STC discount already taken off that price ($)').fill('3300');
  await page.getByRole('button', { name: 'Make the invoice' }).click();
  await expect(card(page).getByText('On its way', { exact: true })).toBeVisible();
  const third = await number(page);
  expect(sync()).toMatchObject({ made: 0, trouble: expect.stringContaining('no longer has access') });
  await page.goto('/invoices?tab=made');
  await expect(page.getByText('No invoice goes to Xero at the moment')).toBeVisible();

  // ---- the administrators are told, and one of them connects it again
  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/notifications');
  await admin.page.locator('main').getByText('Xero has to be connected again').first().click();
  await admin.page.waitForURL(/\/settings\/xero/);
  await expect(section(admin.page, ORGANISATION).getByText('Needs connecting again')).toBeVisible();
  await admin.page.getByRole('link', { name: 'Connect again' }).click();
  // The accounts that were chosen are still chosen.
  await expect(admin.page.getByText('Connected. What was waiting goes over within a few minutes.')).toBeVisible();
  expect(sync()).toMatchObject({ made: 1, waiting: 0, trouble: null });
  await page.reload();
  await expect(page.getByText('No invoice goes to Xero at the moment')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: third }).getByText('Draft', { exact: true })).toBeVisible();

  // ---- disconnected, the CRM makes its invoices as it did before there was Xero
  await admin.page.goto('/settings/xero');
  await agree(admin.page, admin.page.getByRole('button', { name: 'Disconnect' }));
  await expect(admin.page.getByRole('heading', { name: 'No organisation is connected' })).toBeVisible();
  await page.goto(invoicePage());
  await page.getByRole('button', { name: 'Replace it' }).click();
  await expect(page.getByRole('dialog').getByLabel('Invoice to')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Make it in Xero as well' })).toHaveCount(0);
  await admin.page.getByRole('link', { name: 'Connect Xero' }).click();
  await expect(section(admin.page, ORGANISATION).getByText('Connected', { exact: true })).toBeVisible();
  await admin.context.close();
  await context.close();
});
