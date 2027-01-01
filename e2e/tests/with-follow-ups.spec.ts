import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E } from '../env';
import { expectNothingCutOff, expectStage, openMore, openTab, runScript, shot, signIn, state, storyLine } from './helpers';

// Following a customer up, from the open job to the deposit. What is next with them, and on which
// day, stands on the order, in the list and on the workbench; one press says how it went, and the
// count, the step and the next day follow from it. Which day that is, and what counts as a
// follow-up, is tested on the rules (domain.followups.test.ts): a browser cannot wait for the
// days to pass, but a proposal can be marked as sent in the past.
test.describe.configure({ mode: 'serial' });

const person = (n: number, firstName: string, lastName: string) => ({ externalId: `follow-${n}`, firstName, lastName, phone: `0418 333 ${400 + n}`, email: `${firstName}.${lastName}@example.com`.toLowerCase(), address: `${n} Patience Rd`, suburb: 'Epping', state: 'NSW', postcode: '2121', components: ['Solar', 'Battery'], notes: '' });
const faye = person(1, 'Faye', 'Followed');
const piers = person(2, 'Piers', 'Proposal');
/** The order of Piers, whose proposal is followed up. */
let orderUrl = '';

const DAY = String.raw`\d+ \w+ \d{4}`;
const next = (page: Page) => page.locator('#next');
/** The ways a follow-up can go, each a button that says under it what follows. */
const results = (page: Page) => next(page).getByRole('group', { name: 'How it went' });
const result = (page: Page, name: string) => results(page).getByRole('button', { name: new RegExp(`^${name}`) });
const listed = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });
const onWorkbench = (page: Page, list: 'todo' | 'waiting', name: string): Locator => page.locator(`#${list}`).getByRole('listitem').filter({ hasText: name });
/** A new enquiry arrives from the website, and the salesperson takes it. Gives back where its order is. */
async function takeLead(page: Page, lead: typeof faye): Promise<string> {
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [lead] }) });
  expect(res.status).toBe(200);
  await page.goto('/orders/unassigned');
  await page.getByRole('main').getByRole('listitem').filter({ hasText: `${lead.firstName} ${lead.lastName}` }).getByRole('button', { name: 'Open job' }).click();
  await page.getByRole('dialog').getByLabel('Lead source').selectOption({ label: 'Bluven website' });
  await page.getByRole('dialog').getByRole('button', { name: 'Open job' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  return page.url().split('?')[0]!;
}

/** The day so many days from today where the business is, as a date field takes it. */
const dayFromToday = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() + days * 86_400_000));

test('a customer to contact: one press says how it went, and the day of the next contact sets itself', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  const fayes = await takeLead(page, faye);

  // Nobody has been in touch: that is for today, and the list says so as well.
  await expectStage(page, 'Qualifying');
  await expect(next(page).getByText('Contact the customer today.')).toBeVisible();
  await page.goto('/orders');
  await expect(listed(page, 'Faye Followed').getByText('Not contacted yet', { exact: true })).toBeVisible();
  await expect(listed(page, 'Faye Followed').getByText('Contact the customer', { exact: true })).toBeVisible();
  await expect(listed(page, 'Faye Followed').getByText('Today', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^To follow up today/ }).click();
  await expect(page).toHaveURL(/\/orders\?due=1$/);
  await expect(listed(page, 'Faye Followed')).toBeVisible();

  // Nobody answered the telephone. She is not to be called again today, so she leaves that list.
  await page.goto(fayes);
  await expect(result(page, 'Could not reach them')).toContainText(/Again on \d+ \w+$/);
  await result(page, 'Could not reach them').click();
  await expect(next(page).getByText(new RegExp(`^Contact the customer again on ${DAY}\\.$`))).toBeVisible();
  await expect(page.getByText('Contacted once · no answer yet', { exact: true })).toBeVisible();
  await expect(next(page).getByText(/^Recorded last: Followed up: no answer · Sam Sales/)).toBeVisible();
  await page.goto('/orders?due=1');
  await expect(page.getByRole('link', { name: 'Clear filters' })).toBeVisible();
  await expect(listed(page, 'Faye Followed')).toHaveCount(0);

  // It was the wrong order. Taken back, she is to be contacted today again, and the timeline keeps both.
  await page.goto(fayes);
  await next(page).getByRole('button', { name: 'Take it back' }).click();
  await expect(next(page).getByText('Contact the customer today.')).toBeVisible();
  await expect(next(page).getByRole('button', { name: 'Take it back' })).toHaveCount(0);
  await expect(storyLine(page, 'Followed up: no answer · taken back')).toBeVisible();

  // She was reached and wants to be rung on a certain day.
  await result(page, 'Spoke, will talk again').click();
  const dialog = page.getByRole('dialog');
  await expectNothingCutOff(dialog);
  await dialog.getByLabel('What they said').fill('Has to ask her brother about the roof.');
  await dialog.getByLabel('Next contact').fill(dayFromToday(1));
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Contacted once', { exact: true })).toBeVisible();
  await expect(storyLine(page, 'Has to ask her brother about the roof.')).toBeVisible();
  await shot(page, '103-following-up-qualifying');
  await page.goto('/work');
  await expect(onWorkbench(page, 'todo', 'Faye Followed')).toHaveCount(0);
  await expect(onWorkbench(page, 'waiting', 'Faye Followed').getByText(new RegExp(`Planned: Contact the customer again, ${DAY}`))).toBeVisible();

  // Later than the rules allow is not a follow-up but a hold: the same card leads to that, and the order comes back from it.
  await page.goto(fayes);
  await result(page, 'Not now, later').click();
  await dialog.getByLabel('Follow up on').fill(dayFromToday(40));
  await dialog.getByRole('button', { name: 'Put on hold' }).click();
  await expectStage(page, 'On hold');
  await expect(results(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Take off hold' }).click();
  await expectStage(page, 'Qualifying');
  await expect(next(page).getByText(new RegExp(`^Contact the customer again on ${DAY}\\.$`))).toBeVisible();

  // She wants a proposal: on to the design.
  await result(page, 'The customer wants a proposal').click();
  await expectStage(page, 'Design');
  await expect(results(page)).toHaveCount(0);
  await context.close();
});

test('a proposal without an answer comes up by itself, and after three follow-ups it is for the salesperson to decide', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  orderUrl = await takeLead(page, piers);
  runScript('draft-quote.ts', [orderUrl.split('/').pop()!, 'sam']);
  await page.goto(orderUrl);
  await expect(page.getByText('The proposal is not sent yet', { exact: true })).toBeVisible();
  await expect(next(page).getByText('The proposal is on record and has not gone to the customer yet.', { exact: false })).toBeVisible();
  await next(page).getByRole('link', { name: 'Design and proposal' }).click();
  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await page.getByRole('dialog').getByLabel('When was it sent?').fill(`${dayFromToday(-10)}T10:00`);
  await page.getByRole('dialog').getByRole('button', { name: 'Mark as sent' }).click();
  await expectStage(page, 'Proposal sent');

  // The days to answer have passed: the order is back among what is to be done, without anybody having planned it.
  await expect(page.getByText('No answer for 10 days', { exact: true })).toBeVisible();
  await expect(next(page).getByText('Follow-up 1 today.')).toBeVisible();
  await shot(page, '104-following-up-proposal');
  await page.goto('/work');
  await expect(onWorkbench(page, 'todo', 'Piers Proposal').getByText('Follow-up 1', { exact: true })).toBeVisible();
  await expect(onWorkbench(page, 'todo', 'Piers Proposal').getByText('No answer for 10 days', { exact: true })).toBeVisible();

  // The three steps between the job and the deposit are one group in the list, with each of them in it.
  await page.goto('/orders');
  const group = page.getByRole('group', { name: 'Following up' });
  await expect(group.getByRole('link')).toHaveText([/^Following up\s*\d+$/, /^Qualifying\s*\d+$/, /^Design\s*\d+$/, /^Proposal sent\s*\d+$/]);
  const counted = (await group.getByRole('link').allInnerTexts()).map((text) => Number(/(\d+)\s*$/.exec(text)![1]));
  expect(counted[0]).toBe(counted[1]! + counted[2]! + counted[3]!);
  await group.getByRole('link', { name: /^Following up/ }).click();
  await expect(page).toHaveURL(/\/orders\?stage=FOLLOWING_UP$/);
  await expect(listed(page, 'Piers Proposal').getByText('Follow-up 1', { exact: true })).toBeVisible();
  await shot(page, '105-orders-following-up');

  // Each press counts. What the next one leads to is said before it is made.
  await page.goto(orderUrl);
  await result(page, 'Could not reach them').click();
  await expect(page.getByText('No answer for 10 days · followed up once', { exact: true })).toBeVisible();
  await expect(next(page).getByText(new RegExp(`^Follow-up 2 on ${DAY}\\.$`))).toBeVisible();
  await result(page, 'Could not reach them').click();
  await expect(page.getByText('No answer for 10 days · followed up 2 times', { exact: true })).toBeVisible();
  await expect(result(page, 'Could not reach them')).toContainText(/Yours to decide on \d+ \w+$/);
  await result(page, 'Could not reach them').click();
  await expect(page.getByText('No answer for 10 days · followed up 3 times', { exact: true })).toBeVisible();
  await expect(next(page).getByText(/^From \d+ \w+ \d{4} it is for you to decide: go on, put it on hold or give it up\.$/)).toBeVisible();

  // Three ways on: another round, a hold, or giving it up.
  await expect(results(page).getByRole('button')).toHaveText([/^Keep following up/, /^Still thinking/, /^Wants changes/, /^Not now, later/, /^Not going ahead/, /^Said yes/]);
  await shot(page, '106-following-up-decide');
  const dialog = page.getByRole('dialog');
  for (const [name, heading] of [
    ['Still thinking', 'The customer is still thinking'],
    ['Wants changes', 'The customer wants changes'],
    ['Not now, later', 'Put this order on hold'],
    ['Not going ahead', 'Mark this order as lost'],
  ] as const) {
    await result(page, name).click();
    await expect(dialog.getByRole('heading', { name: heading })).toBeVisible();
    await expectNothingCutOff(dialog);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  }
  await result(page, 'Keep following up').click();
  await expect(next(page).getByText(new RegExp(`^Follow-up 4 on ${DAY}\\.$`))).toBeVisible();
  await expect(result(page, 'Could not reach them')).toBeVisible();
  // That too can be taken back.
  await next(page).getByRole('button', { name: 'Take it back' }).click();
  await expect(result(page, 'Keep following up')).toBeVisible();

  // In Chinese the same place is in Chinese.
  await context.addCookies([{ name: 'language', value: 'zh', url: E2E.baseURL }]);
  await page.goto(orderUrl);
  await expect(page.getByText('10 天没回复 · 跟进过 3 次', { exact: true })).toBeVisible();
  await expect(next(page).getByRole('group', { name: '联系的结果' }).getByRole('button')).toHaveText([/^继续跟进/, /^还在考虑/, /^要改方案/, /^过一阵再说/, /^不做了/, /^同意了/]);
  await shot(page, '107-following-up-chinese');
  await context.close();
});

test('a customer who wants changes sends the order back to the design, and one who says yes leads on to the deposit', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  page.on('dialog', (d) => d.accept());
  await page.goto(orderUrl);
  await result(page, 'Wants changes').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('What is to be changed').fill('A second battery, and the panels on the garage.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expectStage(page, 'Design');
  await expect(page.getByText('The customer wants changes: version 2', { exact: true })).toBeVisible();
  await expect(next(page).getByText('The customer wants changes. Change the design in Pylon and send them version 2.')).toBeVisible();
  await expect(next(page).getByText('What is to be changed: A second battery, and the panels on the garage.')).toBeVisible();
  // They had a proposal, so they are not asked anew whether they want one.
  await expect(next(page).getByRole('button', { name: 'Back to qualifying' })).toHaveCount(0);
  await shot(page, '108-following-up-changes');
  await page.goto('/orders?stage=DESIGN');
  await expect(listed(page, 'Piers Proposal').getByText('Finish version 2 and send it to the customer')).toBeVisible();

  // The changed proposal went out from Pylon, under the link the customer had: one press puts it on record, and the days to answer begin anew.
  await page.goto(orderUrl);
  await next(page).getByRole('button', { name: 'The changed proposal is sent' }).click();
  await expectStage(page, 'Proposal sent');
  await expect(page.getByText('Just sent, waiting for an answer', { exact: true })).toBeVisible();
  await expect(next(page).getByText(new RegExp(`^Follow-up 1 on ${DAY}\\.$`))).toBeVisible();
  await expect(result(page, 'Wants changes')).toContainText('Back to the design: version 3');
  await openTab(page, 'Proposal & deposit');
  await expect(page.getByRole('row').filter({ hasText: 'v2' }).getByText(/^Sent /)).toBeVisible();

  // And then a yes: the same press leads to where the deposit is recorded.
  await openTab(page, 'Overview');
  await result(page, 'Said yes').click();
  await expect(page).toHaveURL(/\?tab=deal#deposit$/);
  await expect(page.getByLabel('Amount paid ($)')).toHaveValue('900.00');

  // Until it is paid the order waits for that and for nothing else: nobody asks any more how the customer likes the proposal.
  await expectStage(page, 'Accepted, deposit due');
  await expect(page.getByText(new RegExp(`^Said yes on ${DAY}$`))).toBeVisible();
  await expect(next(page).getByText(new RegExp(`^The customer said yes on ${DAY}\\.$`))).toBeVisible();
  await expect(next(page).getByText(new RegExp(`^Ask about it on ${DAY} if it has not come\\.$`))).toBeVisible();
  await expect(next(page).getByRole('link', { name: 'Record the deposit' })).toHaveAttribute('href', /\?tab=deal#deposit$/);
  await expect(results(page)).toHaveCount(0);
  await shot(page, '109-following-up-said-yes');

  // What else can happen is in a small menu. They were asked and have not paid: the day moves on, and it can be taken back.
  const other = await openMore(page, 'Something else happened');
  await other.getByRole('button', { name: /^Asked, not paid yet: again on \d+ \w+$/ }).click();
  await expect(page.getByText(new RegExp(`^Said yes on ${DAY} · followed up once$`))).toBeVisible();
  await next(page).getByRole('button', { name: 'Take it back' }).click();
  await expect(page.getByText(new RegExp(`^Said yes on ${DAY}$`))).toBeVisible();
  // They want changes after all: back to the design, where a changed proposal takes its place.
  await (await openMore(page, 'Something else happened')).getByRole('button', { name: 'They want changes after all' }).click();
  await dialog.getByLabel('What is to be changed').fill('Without the second battery after all.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expectStage(page, 'Design');
  await expect(page.getByText('The customer wants changes: version 3', { exact: true })).toBeVisible();
  await next(page).getByRole('button', { name: 'The changed proposal is sent' }).click();
  await expectStage(page, 'Proposal sent');
  await result(page, 'Said yes').click();
  await expectStage(page, 'Accepted, deposit due');
  await context.close();
});

test('there is no page of tasks any more: what is to be done is on the workbench, with the reminders somebody wrote', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks' })).toHaveCount(0);
  await page.goto('/tasks');
  await expect(page).toHaveURL(/\/work$/);

  // A reminder for a day that has come puts the order among what is to be done, and stands on its card until it is ticked.
  await page.goto(orderUrl);
  await page.getByRole('button', { name: 'Add reminder' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('What to remind you of').fill('Ask for a photo of the switchboard');
  await dialog.getByLabel('When').fill(`${dayFromToday(0)}T00:01`);
  await dialog.getByRole('button', { name: 'Add reminder' }).click();
  await expect(dialog).toBeHidden();
  const today = page.getByRole('list', { name: 'Reminders for today' });
  await expect(today.getByText('Ask for a photo of the switchboard')).toBeVisible();
  await page.goto('/work');
  await expect(onWorkbench(page, 'todo', 'Piers Proposal').getByText('Ask for a photo of the switchboard')).toBeVisible();
  await page.goto('/orders');
  await expect(listed(page, 'Piers Proposal').getByText('Ask for a photo of the switchboard')).toBeVisible();
  await page.goto(orderUrl);
  await shot(page, '110-reminder-for-today');
  await today.getByRole('button', { name: 'Done' }).click();
  await expect(today).toHaveCount(0);
  await page.goto('/work');
  await expect(onWorkbench(page, 'todo', 'Piers Proposal')).toHaveCount(0);
  await expect(onWorkbench(page, 'waiting', 'Piers Proposal').getByText(new RegExp(`Planned: Ask about the deposit, ${DAY}`))).toBeVisible();
  await context.close();
});
