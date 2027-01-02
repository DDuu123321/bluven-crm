import { expect, test } from '@playwright/test';
import { expectNothingCutOff, expectSaid, runScript, shot, signIn } from './helpers';

// The schedule of installations: the jobs that have a day stand on a calendar, week by week, and
// the jobs that can be given one wait beside it. Operations book from there and move a booking
// there; the rules are those of the job's own page. When one electrician gets more on a day than
// an installer can claim certificates for, the calendar says so and stops nobody. The managers
// read it; a salesperson does not reach it.
test.describe.configure({ mode: 'serial' });

/** Goods of this file's own, on a shelf of its own: what other files left in stock does not matter here. */
const STORE = 'Schedule store';
const PANEL = 'Schedule 440 W panel';
const BATTERY = 'Schedule 10 kWh battery';
const ELECTRICIAN = 'Cal Endar Electrical';
const lead = (n: number, firstName: string, lastName: string) => ({ externalId: `schedule-${n}`, firstName, lastName, phone: `0416 300 30${n}`, email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`, address: `${n} Calendar Cres`, suburb: 'Epping', state: 'NSW', postcode: '2121' });

/** A day so many days from now, as the business counts its days: the way an input takes it, and the way the CRM writes it. */
function dayFromNow(days: number): { iso: string; words: string } {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() + days * 86_400_000));
  const words = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`));
  return { iso, words };
}
// Both lie within the four weeks the calendar starts with, whatever weekday today is.
const first = dayFromNow(9);
const second = dayFromNow(10);
let anna = { orderId: '', orderNo: '' };

test('a job with everything here waits beside the calendar, and is given its day from there', async ({ browser }) => {
  // Anna's job puts in panels and a battery, Ben's panels only. Everything both need is on the shelf.
  const made = runScript<{ orderId: string; orderNo: string; status: string }>('job-ready.ts', [JSON.stringify(lead(1, 'Anna', 'Agenda')), STORE, PANEL, BATTERY]);
  // It is at the warehouse. That it still has to be brought to the customer holds no day up.
  expect(made.status).toBe('TO_CUSTOMER');
  anna = made;
  expect(runScript<{ status: string }>('job-ready.ts', [JSON.stringify(lead(2, 'Ben', 'Booking')), STORE, PANEL]).status).toBe('TO_CUSTOMER');

  const { context, page } = await signIn(browser, 'ops');
  const menu = page.getByRole('navigation', { name: 'Main' });
  // The electrician is on the list before anybody is booked.
  await menu.getByRole('link', { name: 'Electricians' }).click();
  await page.getByRole('button', { name: 'Add electrician' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(ELECTRICIAN);
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('cell', { name: ELECTRICIAN })).toBeVisible();

  await menu.getByRole('link', { name: 'Schedule' }).click();
  await expect(page.getByRole('heading', { name: 'Schedule', level: 1 })).toBeVisible();
  const ready = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Ready for a day' }) });
  const annaRow = ready.getByRole('listitem').filter({ hasText: 'Anna Agenda' });
  // The row says which order and where; the window behind its button says it again.
  await expect(annaRow.getByText(`${anna.orderNo} · Epping NSW`).first()).toBeVisible();
  await expect(ready.getByRole('listitem').filter({ hasText: 'Ben Booking' })).toBeVisible();

  // ---- a day is needed; the electrician can wait
  await annaRow.getByRole('button', { name: 'Book' }).click();
  const booking = page.getByRole('dialog');
  await expect(booking.getByRole('heading', { name: 'Book Anna Agenda' })).toBeVisible();
  await booking.getByRole('button', { name: 'Book' }).click();
  await expect(booking.getByText('Choose the day.')).toBeVisible();
  await booking.getByLabel('Day of the installation').fill(first.iso);
  await booking.getByLabel('Electrician').selectOption({ label: ELECTRICIAN });
  await booking.getByRole('button', { name: 'Book' }).click();
  await expect(booking).toBeHidden();
  await expectSaid(page, `Booked for ${first.words}.`);

  // ---- it stands on its day, and no longer waits for one
  const cell = page.locator(`[data-day="${first.iso}"]`);
  await expect(cell.getByRole('button', { name: /Anna Agenda/ })).toBeVisible();
  await expect(annaRow).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'What the colours mean' }).getByText('Not agreed with the customer yet')).toBeVisible();

  // ---- a second job on the day: with Anna's panels and battery that is three installations for one electrician
  await ready.getByRole('listitem').filter({ hasText: 'Ben Booking' }).getByRole('button', { name: 'Book' }).click();
  await booking.getByLabel('Day of the installation').fill(first.iso);
  await booking.getByLabel('Electrician').selectOption({ label: ELECTRICIAN });
  await booking.getByRole('button', { name: 'Book' }).click();
  await expect(booking).toBeHidden();
  await expectSaid(page, `Booked for ${first.words}. ${ELECTRICIAN} now has 3 installations on that day: one installer can claim certificates for two a day.`);
  await expect(cell.getByText(`${ELECTRICIAN}: 3 installations on one day`)).toBeVisible();
  await expect(ready.getByText('Nothing waits for a day.')).toBeVisible();
  await shot(page, '96-schedule');
  await context.close();
});

test('a booking is opened on the calendar and moved there, and the job’s page asks about the new day', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto('/ops/schedule');
  await page.locator(`[data-day="${first.iso}"]`).getByRole('button', { name: /Anna Agenda/ }).click();
  const booking = page.getByRole('dialog');
  await expect(booking.getByRole('heading', { name: 'The installation for Anna Agenda' })).toBeVisible();
  await expect(booking).toContainText(anna.orderNo);
  await expect(booking.getByText('Panels and a battery')).toBeVisible();
  await expect(booking.getByText('Not agreed with the customer yet')).toBeVisible();
  await expectNothingCutOff(booking);
  await shot(page, '97-schedule-booking');

  await booking.getByLabel('Day of the installation').fill(second.iso);
  await booking.getByRole('button', { name: 'Save' }).click();
  await expect(booking).toBeHidden();
  await expectSaid(page, `Booked for ${second.words}.`);
  await expect(page.locator(`[data-day="${second.iso}"]`).getByRole('button', { name: /Anna Agenda/ })).toBeVisible();
  // Ben's panels alone are one installation: nothing is said about the day any more.
  await expect(page.locator(`[data-day="${first.iso}"]`).getByRole('button', { name: /Ben Booking/ })).toBeVisible();
  await expect(page.getByText('installations on one day')).toHaveCount(0);

  // ---- narrowed to one electrician, both are theirs
  await page.getByRole('link', { name: new RegExp(`^${ELECTRICIAN}`) }).click();
  await expect(page).toHaveURL(/who=ins_/);
  await expect(page.locator('[data-day]').getByRole('button', { name: /Agenda|Booking/ })).toHaveCount(2);

  // ---- an electrician who is switched off since stays on the job when its day is saved again
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Electricians' }).click();
  await page.getByRole('row').filter({ hasText: ELECTRICIAN }).getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByRole('checkbox').uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row').filter({ hasText: ELECTRICIAN }).getByText('Switched off')).toBeVisible();
  await page.goto('/ops/schedule');
  await page.locator(`[data-day="${second.iso}"]`).getByRole('button', { name: /Anna Agenda/ }).click();
  await expect(booking.getByLabel('Electrician').locator('option:checked')).toHaveText(`${ELECTRICIAN} (no longer on the list)`);
  await booking.getByRole('button', { name: 'Save' }).click();
  await expect(booking).toBeHidden();
  await expect(page.locator(`[data-day="${second.iso}"]`).getByRole('button', { name: /Anna Agenda/ })).toContainText(ELECTRICIAN);

  // ---- the job's own page has the day, and asks whether the customer agrees
  await page.locator(`[data-day="${second.iso}"]`).getByRole('button', { name: /Anna Agenda/ }).click();
  await booking.getByRole('link', { name: 'Go to the job' }).click();
  await expect(page).toHaveURL(new RegExp(`/ops/orders/${anna.orderId}`));
  await expect(page.locator('#job').getByText(`Has the customer agreed to ${second.words}?`)).toBeVisible();
  await context.close();
});

test('a manager reads the schedule and books nothing; a salesperson does not reach it', async ({ browser }) => {
  const manager = await signIn(browser, 'manager');
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Schedule' }).click();
  await expect(manager.page.getByRole('heading', { name: 'Schedule', level: 1 })).toBeVisible();
  await manager.page.locator(`[data-day="${second.iso}"]`).getByRole('button', { name: /Anna Agenda/ }).click();
  const booking = manager.page.getByRole('dialog');
  await expect(booking.getByText(ELECTRICIAN)).toBeVisible();
  await expect(booking.getByLabel('Day of the installation')).toHaveCount(0);
  // A manager reads the order, not the job's page of operations.
  await expect(booking.getByRole('link', { name: 'Go to the job' })).toHaveAttribute('href', `/orders/${anna.orderId}`);
  await manager.context.close();

  const alex = await signIn(browser, 'alex');
  await expect(alex.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Schedule' })).toHaveCount(0);
  expect((await alex.page.goto('/ops/schedule'))?.status()).toBe(404);
  await alex.context.close();
});
