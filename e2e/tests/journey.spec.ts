import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../env';
import { chooseModel, correctLeadSource, expectSaid, expectStage, file, folder, jobLine, logActivity, openMore, openTab, pdf, png, saveJobLine, shot, signIn, state, timeline, wholeStory } from './helpers';

// One lead, followed from the Bluven website all the way to the closed job: opened by the
// salesperson, proposal, deposit, pushed to operations, installed, final payment.
test.describe.configure({ mode: 'serial' });

let orderUrl = '';
let orderNo = '';

const lead = {
  externalId: 'bluven-1042',
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  sourceDetail: 'website/quote-form',
  firstName: 'Jane',
  lastName: 'Smith',
  phone: '0412 345 678',
  email: 'jane.smith@example.com',
  address: '12 Sample St',
  suburb: 'Parramatta',
  state: 'NSW',
  postcode: '2150',
  propertyType: 'House',
  components: ['Solar', 'Battery'],
  monthlyBill: 350,
  timeline: '1-month',
  bestTime: 'afternoon',
  notes: 'Wants backup for blackouts.',
};

function post(body: unknown, token: string) {
  return fetch(`${E2E.baseURL}/api/intake/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

test('the Bluven website forwards a lead over the API', async () => {
  const token = state().intakeToken;

  expect((await fetch(`${E2E.baseURL}/api/intake/health`)).status).toBe(200);
  expect((await post({ leads: [lead] }, 'blv_not-a-real-token')).status).toBe(401);
  expect((await post({ leads: [] }, token)).status).toBe(400);
  expect((await post({ nope: true }, token)).status).toBe(400);

  // A dry run validates without saving.
  const dry = await (await post({ leads: [lead], dryRun: true }, token)).json();
  expect(dry).toMatchObject({ received: 1, created: 1, results: [{ index: 0, ok: true, status: 'created', id: null }] });

  const first = await post({ leads: [lead, { ...lead, externalId: 'bad-1', state: 'New South Wales' }] }, token);
  expect(first.status).toBe(200);
  const body = await first.json();
  expect(body).toMatchObject({ received: 2, created: 1, failed: 1 });
  expect(body.results[0]).toMatchObject({ ok: true, status: 'created' });
  expect(body.results[0].orderNo).toMatch(/^NSW-0001$/);
  expect(body.results[1]).toEqual({ index: 1, ok: false, error: 'state: must be one of NSW, VIC, QLD, SA, WA, TAS, ACT, NT' });
  orderNo = body.results[0].orderNo;

  // Sending it again changes nothing.
  const again = await (await post({ leads: [lead] }, token)).json();
  expect(again.results[0]).toMatchObject({ status: 'already_received', id: body.results[0].id });

  // A second enquiry from the same person at the same address joins the open order.
  const repeat = await (await post({ leads: [{ ...lead, externalId: 'bluven-1043', phone: '+61 412 345 678', notes: 'Please call after 3pm.' }] }, token)).json();
  expect(repeat.results[0]).toMatchObject({ status: 'duplicate', id: body.results[0].id });

  // Oversized bodies are refused.
  expect((await post({ leads: [{ ...lead, notes: 'x'.repeat(120_000) }] }, token)).status).toBe(413);
});

test('a lead in the pool is not among a salesperson’s orders', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByText('No orders here')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search orders' }).fill('Jane');
  await page.keyboard.press('Enter');
  await expect(page.getByText('No orders match your search')).toBeVisible();
  await context.close();
});

test('the manager assigns the lead', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'manager');
  await expect(page).toHaveURL(/\/dashboard$/);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: /Unassigned leads\s*1/ })).toBeVisible();

  await nav.getByRole('link', { name: /Unassigned leads/ }).click();
  await expect(page.getByRole('link', { name: 'Jane Smith' })).toBeVisible();
  await shot(page, '01-unassigned-pool');

  await page.getByLabel('Select Jane Smith').check();
  await page.getByLabel('Assign selected to').selectOption({ label: 'Sam Sales (0 open)' });
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(page.getByText('The pool is empty')).toBeVisible();
  await context.close();
});

test('the salesperson opens the job and works it up to the deposit', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Notifications\s*1/ })).toBeVisible();
  await page.getByRole('link', { name: 'Jane Smith' }).click();
  await expect(page.locator('h1')).toContainText(orderNo);
  orderUrl = page.url();
  await expectStage(page, 'New');

  // The repeat enquiry is on the timeline, and the address came through.
  await expect(page.getByText('Repeat enquiry received via Bluven website')).toBeVisible();
  await expect(page.getByText('12 Sample St, Parramatta NSW 2150').first()).toBeVisible();

  // ---- until the job is opened it is only a lead: nothing can be recorded on it
  // The step that moves an order on stands in one place: on the card at the top, under the
  // milestones and whose move it is.
  const next = page.locator('#next');
  await expect(next.getByRole('heading', { name: 'Open this job' })).toBeVisible();
  await expect(page.locator('section').filter({ has: page.getByRole('list', { name: 'Order progress' }) }).locator('#next')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Log activity' })).toHaveCount(0);
  await page.goto(`${orderUrl}?tab=documents`);
  await expect(page.locator('input[type=file]')).toHaveCount(0);
  await page.goto(orderUrl);

  // ---- it came from the website, so its lead source is there. Here it is wrong, and is corrected: New -> Qualifying
  await expect(next.getByText('Bluven website', { exact: true })).toBeVisible();
  await expect(next.getByText('Partners are paid by this. Correct it when it turns out to be wrong.')).toBeVisible();
  await expect(page.getByLabel('Lead source', { exact: true })).toHaveCount(0);
  await correctLeadSource(page, 'Partner', 'Northside Electrical');
  await page.getByRole('button', { name: 'Open job' }).click();
  await expectStage(page, 'Qualifying');
  // Under the customer's name: where, whose order it is, and where the customer came from.
  const top = page.locator('header').filter({ has: page.locator('h1') });
  await expect(top.getByText('Salesperson: Sam Sales', { exact: true })).toBeVisible();
  await expect(top.getByText('Lead source: Partner (Northside Electrical)', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open this job' })).toHaveCount(0);
  // Opened, the same place says what is next with the customer and on which day, with one press for each way it can go.
  await expect(next.getByText('Contact the customer today.')).toBeVisible();
  await expect(next.getByText('Find out what the customer needs: their bill, photos of the site, and whether they want a proposal.', { exact: false })).toBeVisible();
  await expect(next.getByRole('group', { name: 'How it went' }).getByRole('button')).toHaveText([/^Could not reach them/, /^Spoke, will talk again/, /^Not now, later/, /^Not going ahead/, /^The customer wants a proposal/]);
  // A field that is empty does not take a row: the empty ones are named in one line.
  const property = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Property', exact: true }) });
  await expect(property.locator('dt')).toHaveText(['Address', 'Type']);
  await expect(property.getByText('Not filled in: NMI, Retailer, Supply, Roof, Storeys, Notes')).toBeVisible();

  // ---- log a call: the customer was contacted, and the day of the next contact sets itself
  const story = timeline(page);
  await logActivity(page, 'Call', 'Talked through a 6.6 kW system with a battery. Sending a proposal today.');
  await expect(story.getByText('Outgoing call: spoke with customer')).toBeVisible();
  await expect(page.getByText('Contacted once', { exact: true })).toBeVisible();
  await expect(next.getByText(/^Contact the customer again on \d+ \w+ \d{4}\.$/)).toBeVisible();
  await expectStage(page, 'Qualifying');
  // The story has a line for each step and is open at the one the order is at: what happened there,
  // a line each. The steps before it are one press away, and so is what was said, and by whom.
  const line = (words: string) => story.locator('summary').filter({ hasText: words }).last();
  await expect(story.locator('details[data-story=latest] > summary')).toContainText('Qualifying');
  await expect(line('Assigned to Sam Sales')).toBeHidden();
  await line('Outgoing call: spoke with customer').click();
  await expect(story.getByText('Sending a proposal today.', { exact: false }).filter({ visible: true })).toBeVisible();
  await expect(story.getByText(/^Sam Sales · /).filter({ visible: true })).toBeVisible();
  await wholeStory(page);
  await expect(line('Assigned to Sam Sales')).toBeVisible();
  // Newest first: the call just logged sits above the assignment that came before it.
  const entries = await story.locator('summary').allTextContents();
  const at = (words: string) => entries.findIndex((e) => e.includes(words));
  expect(at('Outgoing call: spoke with customer')).toBeGreaterThan(-1);
  expect(at('Outgoing call: spoke with customer')).toBeLessThan(at('Assigned to Sam Sales'));
  await story.getByRole('button', { name: 'Fold', exact: true }).click();
  await expect(line('Assigned to Sam Sales')).toBeHidden();

  // ---- a reminder of one's own
  await page.getByRole('button', { name: 'Add reminder' }).click();
  await page.getByRole('dialog').getByLabel('What to remind you of').fill('Send the proposal');
  await page.getByRole('dialog').getByRole('button', { name: 'Add reminder' }).click();
  await expect(page.getByText('Send the proposal', { exact: true })).toBeVisible();
  await shot(page, '02-order-overview');

  // ---- the customer wants a proposal: Qualifying -> Design
  await next.getByRole('button', { name: 'The customer wants a proposal' }).click();
  await expectStage(page, 'Design');
  await expect(next.getByText('The proposal is being made. Design the system in Pylon and send it to the customer.')).toBeVisible();
  await expect(next.getByRole('link', { name: 'Design and proposal' })).toBeVisible();

  // ---- a quote version keeps the stage, sending it moves to Proposal sent
  await openTab(page, 'Proposal & deposit');
  await expect(page.getByRole('link', { name: 'Design in Pylon' })).toHaveAttribute('href', new RegExp(`reference_number=${orderNo}`));
  await page.getByRole('button', { name: 'Add quote version' }).click();
  const quote = page.getByRole('dialog');
  await quote.getByLabel('Short description').fill('6.6 kW solar with 13.5 kWh battery');
  await quote.getByLabel('Solar size (kW)').fill('6.6');
  await quote.getByLabel('Battery (kWh)').fill('13.5');
  await quote.getByLabel('Total price').fill('18,500');
  await quote.getByLabel('Deposit ($)').fill('1850');
  await quote.getByLabel('Quote file (PDF)').setInputFiles(file('Proposal - Jane Smith.pdf', pdf('proposal v1'), 'application/pdf'));
  await quote.getByRole('button', { name: 'Add version' }).click();
  await expect(page.getByRole('cell', { name: '6.6 kW + 13.5 kWh battery' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '$18,500.00' })).toBeVisible();
  await expectStage(page, 'Design');

  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark as sent' }).click();
  await expectStage(page, 'Proposal sent');
  // With the customer now, and nobody has to remember when to ask again: the first follow-up has its day.
  await expect(page.getByText('Just sent, waiting for an answer', { exact: true })).toBeVisible();
  await expect(next.getByText(/^Follow-up 1 on \d+ \w+ \d{4}\.$/)).toBeVisible();

  // ---- the deposit needs no contract and nobody's confirmation; the amount is pre-filled from the proposal
  await expect(page.getByLabel('Amount paid ($)')).toHaveValue('1850.00');
  await page.getByLabel('Payment screenshot, receipt or finance approval').setInputFiles(file('transfer.png', png(1), 'image/png'));
  await page.locator('#deposit-note').fill('Paid from J Smith, reference SOLAR12.');
  await page.getByRole('button', { name: 'Record deposit' }).click();
  await expectStage(page, 'Deposit paid');
  await expect(page.getByText('Recorded, to be confirmed by operations')).toBeVisible();
  // Recording it says which proposal the customer went ahead with.
  await expect(page.getByText('Accepted by customer')).toBeVisible();
  await shot(page, '03-proposal-and-deposit');

  // ---- pushing is not possible until the folder is complete, and the card at the top says what is missing
  await expect(next.getByText('The deposit is paid.', { exact: true })).toBeVisible();
  await expect(next.getByText('Before the order can go to operations, this is still missing: Electricity bill, Installation location photos, Meter box / switchboard photos.')).toBeVisible();
  await expect(next.getByRole('link', { name: 'Complete the folder' })).toBeVisible();
  await openTab(page, 'Handoff');
  await expect(page.getByText('4 to go')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Push to operations' })).toBeDisabled();
  await context.close();
});

test('operations cannot see the order before it is pushed', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await expect(page).toHaveURL(/\/ops$/);
  await expect(page.getByText('Nothing is waiting')).toBeVisible();
  // A real 404, not a streamed page that only looks like one.
  const response = await page.goto(orderUrl);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: /does not exist, or it is not yours to see/ })).toBeVisible();
  await expect(page.getByText(orderNo)).toHaveCount(0);
  const opsPage = await page.goto(orderUrl.replace('/orders/', '/ops/orders/'));
  expect(opsPage?.status()).toBe(404);
  // The salespeople's list is not theirs either, and says so the same way rather than failing.
  expect((await page.goto('/orders'))?.status()).toBe(404);
  await context.close();
});

test('finance sees the deposit and has nothing to decide', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await expect(page).toHaveURL(/\/finance$/);
  const recorded = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Recorded by sales, not confirmed yet' }) });
  await expect(recorded.getByRole('cell', { name: orderNo })).toBeVisible();
  await expect(recorded.getByRole('cell', { name: '$1,850.00' })).toBeVisible();
  await expect(page.getByText('No deposit has been confirmed yet')).toBeVisible();
  // The row starts with whose deposit it is, and that is the way to it.
  await recorded.getByRole('link', { name: 'Jane Smith' }).click();

  await expect(page.getByText('Paid from J Smith, reference SOLAR12.')).toBeVisible();
  await expect(page.getByText('transfer.png')).toBeVisible();
  await expect(page.getByText('There is nothing to decide here.', { exact: false })).toBeVisible();
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0); // nothing on this page decides anything
  await shot(page, '04-finance-deposit');

  // Finance sees the money of an order, not the rest of it.
  const orderPage = await page.context().request.get(orderUrl, { maxRedirects: 0 });
  expect(orderPage.status()).toBe(307);
  await context.close();
});

test('the salesperson completes the folder and pushes to operations', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(orderUrl);
  await expectStage(page, 'Deposit paid');

  await openTab(page, 'Documents');
  await folder(page, 'Electricity bill').locator('input[type=file]').last().setInputFiles(file('AGL bill Oct 2026.pdf', pdf('bill'), 'application/pdf'));
  await expect(folder(page, 'Electricity bill').getByText('AGL bill Oct 2026.pdf')).toBeVisible();
  await folder(page, 'Installation location photos').locator('input[type=file]').last().setInputFiles([file('garage-wall.png', png(2), 'image/png'), file('roof-north.png', png(3), 'image/png')]);
  await expect(folder(page, 'Installation location photos').getByText('roof-north.png')).toBeVisible();
  await folder(page, 'Meter box / switchboard photos').locator('input[type=file]').last().setInputFiles(file('meter-box.png', png(4), 'image/png'));
  await expect(folder(page, 'Meter box / switchboard photos').getByText('meter-box.png')).toBeVisible();
  await expect(folder(page, 'Meter box / switchboard photos').getByText('Required · done')).toBeVisible();
  // Thumbnails are generated for images.
  await expect(folder(page, 'Meter box / switchboard photos').locator('img')).toHaveCount(1);
  await shot(page, '05-documents');

  // The same file cannot be uploaded twice into the same folder.
  await folder(page, 'Meter box / switchboard photos').locator('input[type=file]').last().setInputFiles(file('meter-box-again.png', png(4), 'image/png'));
  await expect(folder(page, 'Meter box / switchboard photos').getByText(/already been uploaded here/)).toBeVisible();

  // Nothing is missing any more: the one step left is to push.
  const next = page.locator('#next');
  await expect(next.getByText('The deposit is paid and the folder is complete.')).toBeVisible();
  await next.getByRole('link', { name: 'Push to operations' }).click();
  await expect(page).toHaveURL(/\?tab=handoff$/);
  // The files are all there. One answer is still owed: whether the job comes with a rebate.
  await expect(page.getByText('1 to go')).toBeVisible();
  await page.getByLabel('Notes for operations').fill('Customer prefers mornings. Friendly dog in the back yard.');
  await page.getByRole('button', { name: 'Push to operations' }).click();
  await expect(page.getByText('Choose one. Operations plans what follows the installation by it.')).toBeVisible();
  await page.getByLabel('Does this job come with a rebate?').selectOption({ label: 'Yes, there is a rebate to apply for' });
  await shot(page, '06-handoff-ready');
  await page.getByRole('button', { name: 'Push to operations' }).click();
  await expectStage(page, 'Pushed to Ops');

  // Read-only while operations has it.
  await openTab(page, 'Documents');
  await expect(page.locator('input[type=file]')).toHaveCount(0);
  await context.close();
});

test('operations returns the order with a reason', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await expect(page.getByRole('cell', { name: orderNo })).toBeVisible();
  await page.getByRole('link', { name: 'Review' }).click();

  await expect(page.locator('h1')).toContainText('Jane Smith');
  await expect(page.getByText('Customer prefers mornings. Friendly dog in the back yard.').first()).toBeVisible();
  await expect(page.getByText('6.6 kW + 13.5 kWh battery').first()).toBeVisible();
  await expect(page.getByText('$16,650.00')).toBeVisible(); // balance to collect after the deposit
  await expect(page.getByText('To be confirmed when you accept')).toBeVisible();
  await shot(page, '07-ops-review');
  await openTab(page, 'Documents');
  await expect(page.getByText('meter-box.png').first()).toBeVisible();

  // Operations can open the files of a pushed order.
  const href = await page.getByRole('link', { name: 'AGL bill Oct 2026.pdf' }).first().getAttribute('href');
  const download = await page.context().request.get(href!);
  expect(download.status()).toBe(200);
  expect(download.headers()['content-type']).toBe('application/pdf');

  await page.getByRole('button', { name: 'Refuse' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Why do you refuse it?').fill('The customer does not answer our calls. Please check the best time and the number with her.');
  await dialog.getByLabel('Meter box / switchboard photos').check();
  await dialog.getByRole('button', { name: 'Refuse' }).click();
  await expect(page.getByText(/^Refused /).first()).toBeVisible();
  await page.goto('/ops');
  await expect(page.getByText('Nothing is waiting')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /Back with sales\s*1/ })).toBeVisible();
  await context.close();
});

test('the salesperson sorts it out and pushes the order again', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(orderUrl);
  await expectStage(page, 'Returned by Ops');
  await expect(page.getByText('The customer does not answer our calls.', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Refused by operations: sort it out and push again').first()).toBeVisible(); // the task
  await shot(page, '08-returned-to-sales');

  await openTab(page, 'Documents');
  await folder(page, 'Meter box / switchboard photos').locator('input[type=file]').last().setInputFiles(file('meter-box-door-open.png', png(5), 'image/png'));
  await expect(folder(page, 'Meter box / switchboard photos').getByText('meter-box-door-open.png')).toBeVisible();

  await openTab(page, 'Handoff');
  await page.getByRole('button', { name: 'Push to operations again' }).click();
  await expectStage(page, 'Pushed to Ops');
  await expect(page.getByText('Submission 2').first()).toBeVisible();
  await context.close();
});

test('operations accepts the order, arranges the job and marks it as done', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.getByRole('link', { name: 'Review' }).click();
  await expect(page.getByText('Back with sales 1 time before')).toBeVisible();
  await expect(page.getByText('Submission 1, refused:')).toBeVisible();
  // The first section has what the decision is made by. The files have a section of their own.
  await expect(page.getByRole('heading', { name: 'What was sold' })).toBeVisible();
  await expect(page.getByText('meter-box-door-open.png')).toHaveCount(0);
  await openTab(page, 'Documents');
  await expect(page.getByText('meter-box-door-open.png').first()).toBeVisible();
  await openTab(page, 'Overview');

  // ---- accepting is confirming that the deposit has arrived
  await page.getByRole('button', { name: 'Accept order' }).click();
  const accept = page.getByRole('dialog');
  await expect(accept.getByText('transfer.png')).toBeVisible();
  await accept.getByLabel('The deposit of $1,850.00 has arrived in the account').check();
  await accept.getByRole('button', { name: 'Accept order' }).click();
  await expect(page.getByText(/^Accepted /).first()).toBeVisible();
  // The job reads what everybody reads for it from here on: the status, and the milestones it has passed.
  await expectStage(page, 'Not ordered yet');
  const line = page.getByRole('list', { name: 'Order progress' });
  await expect(line.getByRole('listitem')).toHaveText([/^Lead/, /^Proposal/, /^Deposit/, /^Handover/, /Goods$/, /Installation$/, /Balance$/]);
  await expect(line.locator('[aria-current=step]')).toHaveText(/Goods$/);
  // The job is a few lines that run side by side. Each says how it stands and what there is to do on it now; what has to wait says so.
  const job = page.locator('#job');
  await expect(job.getByRole('heading', { name: 'The job, line by line' })).toBeVisible();
  await expect(jobLine(page, 'ca').getByText('Apply for the connection approval')).toBeVisible();
  await expect(jobLine(page, 'stc').getByText('Assign the job for the certificates')).toBeVisible();
  await expect(job.getByText('Choose the electrician')).toHaveCount(0);
  await expect(jobLine(page, 'install').getByText('Booked once the goods are here')).toBeVisible();
  // Nothing is asked about the delivery while the goods are still to come.
  await expect(jobLine(page, 'delivery').getByText('Not arranged yet')).toBeVisible();
  await expect(job.getByText('3 to do', { exact: true })).toBeVisible();
  await expect(job.getByText('1 waiting', { exact: true })).toBeVisible();
  // What is rarely done is behind "More", and so is that the installation is done, until its day has come: at the top it would read as how the job stands.
  await expect(page.getByRole('button', { name: 'Installation done' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Cancel order' })).toBeHidden();
  const more = await openMore(page);
  await expect(more.getByRole('button')).toHaveText(['Installation done', 'Return to sales', 'Not accepted after all', 'Cancel order']);
  await shot(page, '08a-ops-to-do');
  await page.keyboard.press('Escape');
  await expect(more).toBeHidden();
  await openTab(page, 'Customer & sale');
  await expect(page.getByText('Confirmed as received', { exact: true })).toBeVisible();
  // The customer is welcomed by an e-mail that is written at this moment.
  await openTab(page, 'Email');
  const notices = page.locator('section').filter({ has: page.getByRole('heading', { name: 'E-mails to the customer' }) });
  await expect(notices.getByText('Welcome', { exact: true })).toBeVisible();
  await expect(notices.getByText('to jane.smith@example.com', { exact: false })).toBeVisible();
  await openTab(page, 'Overview');

  // ---- every line is settled from its own window, which saves that line and nothing else
  // The goods come first: until they are here, there is no electrician to book and no date to set.
  await expect(jobLine(page, 'install').getByRole('button')).toHaveCount(0);
  await saveJobLine(page, 'ca', 'Update', async (window) => {
    await window.getByLabel('Connection approval').selectOption({ label: 'Approved' });
    await window.locator('#job-ca-ref').fill('CA-2026-0042');
  });
  await expectSaid(page, 'Saved.');
  await expect(jobLine(page, 'ca').getByText('Approved (CA-2026-0042)')).toBeVisible();
  await saveJobLine(page, 'stc', 'Record the platform', (window) => window.getByLabel('Job assigned on').selectOption({ label: 'Formbay' }));
  await saveJobLine(page, 'delivery', 'Arrange the delivery', (window) => window.getByLabel('Delivery', { exact: true }).selectOption({ label: 'The electrician picks it up' }));
  await expect(job.getByText('1 to do', { exact: true })).toBeVisible();
  await expect(jobLine(page, 'ca').getByText('Apply for the connection approval')).toHaveCount(0);
  // A line that is settled is changed from the same window, which now says no more than that.
  await expect(jobLine(page, 'ca').getByRole('button', { name: 'Change', exact: true })).toBeVisible();

  // ---- the lists for ordering are set up once: what is ordered, and from whom
  const jobUrl = page.url();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Equipment', exact: true }).click();
  // With what one costs without GST, and what it weighs: the price goes into what a job costs, the weight shares out the freight.
  for (const [kind, name, price, weight] of [
    ['Panels', 'Helio 440 W panel', '145', '22'],
    ['Inverters', 'Corona 6 kW inverter', '980', '15.5'],
  ] as const) {
    await page.getByRole('button', { name: 'Add equipment' }).click();
    const entry = page.getByRole('dialog');
    await entry.getByLabel('Kind').selectOption({ label: kind });
    await entry.getByLabel('Make and model').fill(name);
    await entry.getByLabel('Price of one, without GST ($)').fill(price);
    await entry.getByLabel('Weight of one (kg)').fill(weight);
    await entry.getByRole('button', { name: 'Add', exact: true }).click();
    // What is added by hand is what the company works with: it stands first and has the star.
    await expect(page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: `One of the models we use: ${name}` })).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.getByRole('row').filter({ hasText: 'Corona 6 kW inverter' }).getByText('15.5 kg')).toBeVisible();
  // The warehouse is added once, and its shelves counted: the first count is the opening stock.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stock' }).click();
  await page.getByRole('button', { name: 'Add a warehouse' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Main warehouse');
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('link', { name: 'Open and count' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Stock and count' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('textbox', { name: 'Counted: Corona 6 kW inverter' }).fill('3');
  await page.getByLabel('Note').fill('Opening stock');
  await page.getByRole('button', { name: 'Save the count' }).click();
  await expect(page.getByText('1 item counted. 1 differed from the record, which now reads as counted.')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Corona 6 kW inverter' }).getByRole('cell').nth(2)).toHaveText('3');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Suppliers' }).click();
  await page.getByRole('button', { name: 'Add supplier' }).click();
  const supplier = page.getByRole('dialog');
  await supplier.getByLabel('Name').fill('Southern Supply');
  await supplier.getByLabel('Days to pay').fill('30');
  await supplier.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Southern Supply' }).getByText('30 days')).toBeVisible();

  // ---- what the job needs: the panels are to be ordered, the inverter is on the shelf, and the backup circuit is work on site
  await page.goto(jobUrl);
  // The line of the goods says what is to do on it, and leads to where that is done.
  await expect(jobLine(page, 'goods').getByText('List what the job needs')).toBeVisible();
  await jobLine(page, 'goods').getByRole('link', { name: 'See the goods' }).click();
  await expect(page).toHaveURL(/\?tab=goods#equipment$/);
  const equipment = page.locator('#equipment');
  await expect(equipment.getByRole('heading', { name: 'What this job needs', exact: true })).toBeVisible();
  await expect(equipment.getByText('Nothing is listed yet.', { exact: false })).toBeVisible();
  for (const [name, needed] of [['Helio 440 W panel', '15'], ['Corona 6 kW inverter', '1']] as const) {
    await (await openMore(page, 'Add an item')).getByRole('button', { name: 'Goods from the catalogue' }).click();
    const need = page.getByRole('dialog');
    // Typed as it is written on the box, not as the catalogue has it. The list says what is free on the shelves.
    const reads = await chooseModel(need.getByLabel('Goods', { exact: true }), name, name.toLowerCase().replace(' ', '-'));
    expect(reads.includes('3 free')).toBe(name === 'Corona 6 kW inverter');
    await need.getByLabel('How many').fill(needed);
    // Nothing is filled in about stock: what is free on a shelf is kept for the job by the CRM itself.
    await expect(need.getByText(/from stock|warehouse/i)).toHaveCount(0);
    await need.getByRole('button', { name: 'Add to this job' }).click();
    await expect(equipment.getByText(`${needed} × ${name}`, { exact: true })).toBeVisible();
  }
  // An inverter was on the shelf: it is the job's without anybody taking it, and only the panels are to order.
  await expect(equipment.getByText('1 on the shelf at Main warehouse')).toBeVisible();
  await (await openMore(page, 'Add an item')).getByRole('button', { name: 'Work, a fee or other goods' }).click();
  const work = page.getByRole('dialog');
  await work.getByLabel('What it is').selectOption({ label: 'Work on site' });
  await work.getByLabel('Description').fill('Backup circuit for the fridge');
  await work.getByRole('button', { name: 'Add to this job' }).click();
  // Work and fees are nothing to bring, so they stand folded under the goods.
  await expect(equipment.getByText('1 × Backup circuit for the fridge', { exact: true })).toBeHidden();
  await equipment.getByText('Work and fees on the quote: 1 line').click();
  await expect(equipment.getByText('1 × Backup circuit for the fridge', { exact: true })).toBeVisible();
  // The badge on the line, not the choices of the forms that change it.
  await expect(equipment.getByText('Work on site', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(equipment.getByText('15 missing', { exact: true })).toBeVisible();
  await expect(equipment.getByText('To order', { exact: true })).toBeVisible();
  await shot(page, '09a-ops-equipment');

  // ---- the order placed with the supplier is entered, for what this job is missing
  await page.locator('#outlook').getByRole('link', { name: 'Order what is missing' }).click();
  await expect(page.getByRole('heading', { name: 'Enter a purchase order' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: `${orderNo}: 15 × Helio 440 W panel` })).toBeChecked();
  // The menu says how many jobs still need something ordered.
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Purchasing\s*1$/ })).toBeVisible();
  await page.getByLabel('Purchase order number').fill('PO-1001');
  await page.getByLabel('Supplier’s quote number').fill('SQ-4471');
  // The day the supplier gives for the goods: the job shows it while it waits, and so does the salesperson's view.
  await page.getByLabel(/^Goods expected on/).fill('2030-03-04');
  await page.getByRole('button', { name: 'Enter the purchase order' }).click();
  await expect(page.getByRole('heading', { name: 'Purchase order PO-1001' })).toBeVisible();
  await expect(page.getByText('0 of 15 here')).toBeVisible();
  await expect(page.getByText(/^Pay by \d/).first()).toBeVisible();
  await expect(page.getByText('4 Mar 2030', { exact: true })).toBeVisible();
  // Ordered is not here: the job still waits.
  await page.goto('/ops?tab=jobs');
  const waitingRow = page.getByRole('row').filter({ hasText: orderNo });
  await expect(waitingRow.getByText('On the way to the warehouse', { exact: true })).toBeVisible();
  await expect(waitingRow.getByText('Expected 4 Mar 2030')).toBeVisible();
  await expect(waitingRow.getByText('Next move: The supplier')).toBeVisible();
  // The salesperson reads that the goods are on order, and when they are expected: nothing more.
  const waiting = await signIn(browser, 'sam');
  await waiting.page.goto(orderUrl);
  await expectStage(waiting.page, 'On the way to the warehouse');
  await expect(waiting.page.getByText('Expected 4 Mar 2030').first()).toBeVisible();
  await expect(waiting.page.getByText('Next move: The supplier')).toBeVisible();
  await waiting.page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Progress' }).click();
  await expect(waiting.page.getByRole('listitem').filter({ hasText: '15 × Helio 440 W panel' }).getByText('On the way', { exact: true })).toBeVisible();
  await expect(waiting.page.getByRole('listitem').filter({ hasText: '1 × Corona 6 kW inverter' }).getByText('In the warehouse', { exact: true })).toBeVisible();
  await expect(waiting.page.getByText('What is on the way is expected by 4 Mar 2030.')).toBeVisible();
  await expect(waiting.page.getByText('PO-1001')).toHaveCount(0);
  await expect(waiting.page.getByRole('navigation', { name: 'Related' }).getByRole('link', { name: /Purchase orders/ })).toHaveCount(0);
  await shot(waiting.page, '70-sales-progress-waiting');
  await waiting.context.close();
  // The top of the job's page leads to the purchase order, and says that it has still to come.
  await page.goto(jobUrl);
  await page.getByRole('navigation', { name: 'Related' }).getByRole('link', { name: /^Purchase orders\s*1\s*1 not in yet$/ }).click();
  await expect(page.getByRole('heading', { name: 'Purchase order PO-1001' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Purchasing' }).click();
  await expect(page.getByText('Nothing is waiting to be ordered')).toBeVisible();
  await page.getByRole('link', { name: 'Purchase orders' }).click();
  // A list has no button that only opens a row: the purchase order is opened by its number.
  await page.getByRole('link', { name: 'PO-1001', exact: true }).click();

  // ---- the goods arrive, at the warehouse, with what it cost to bring them in
  await expect(page.getByRole('checkbox', { name: '15 × Helio 440 W panel has arrived' })).toBeChecked();
  await page.getByLabel(`For ${orderNo}, Jane Smith`).selectOption({ label: 'Main warehouse' });
  await page.locator('#arrived-freight').fill('120');
  await page.getByRole('button', { name: 'Mark the ticked lines as arrived' }).click();
  await expect(page.getByText('All here')).toBeVisible();
  await expect(page.getByText('$120.00')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Helio 440 W panel' }).getByText('Main warehouse')).toBeVisible();
  // The supplier is paid at the bank. Here it is noted, which ends the reminder.
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark as paid' }).click();
  await expect(page.getByText(/^Paid \d/)).toBeVisible();
  await shot(page, '09b-purchase-order');

  // ---- everything is here: now the electrician and the customer can be booked
  await page.goto(`${jobUrl}?tab=goods`);
  await expect(page.getByRole('navigation', { name: 'Related' }).getByRole('link', { name: /^Purchase orders\s*1\s*all in$/ })).toBeVisible();
  // At the warehouse is not with the customer, and is not said to be.
  await expect(equipment.getByText('In the warehouse', { exact: true })).toBeVisible();
  await expect(equipment.getByText('15 on the shelf at Main warehouse')).toBeVisible();
  const coming = page.locator('#purchase-orders');
  await expect(coming.getByRole('link', { name: 'PO PO-1001' })).toBeVisible();
  await expect(coming.getByText(/^came in .* at Main warehouse$/)).toBeVisible();
  await expect(page.locator('#delivery').getByText('The electrician picks it up', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await openTab(page, 'Overview');
  // They were waiting for the goods. Now the line of the installation asks for both, and has the window to book them.
  const install = jobLine(page, 'install');
  await expect(job.getByText('2 to do', { exact: true })).toBeVisible();
  await expect(install.getByText('Choose the electrician')).toBeVisible();
  await expect(install.getByText('Book the installation date')).toBeVisible();
  // The electrician is chosen from a list, and nobody is on it yet.
  await install.getByRole('button', { name: 'Book the installation' }).click();
  const booking = page.getByRole('dialog');
  await expect(booking.getByLabel('Installer', { exact: true }).locator('option')).toHaveCount(1);
  await booking.getByLabel('Installation date').fill('2027-01-12');
  await booking.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(booking).toBeHidden();
  await expect(install.getByText('Has the customer agreed to 12 Jan 2027?')).toBeVisible();
  // One who is not on the list yet is added from the job, and is on the job at once.
  await install.getByRole('button', { name: 'Add an electrician' }).click();
  const electrician = page.getByRole('dialog');
  await electrician.locator('#new-installer-name').fill('Joe Volt');
  await electrician.locator('#new-installer-contact').fill('0400 111 222');
  await electrician.getByRole('button', { name: 'Add to the list and to this job' }).click();
  await expect(electrician).toBeHidden();
  // The name stands on the line. The same name is a choice in the window, which is closed.
  await expect(install.getByText('Joe Volt', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(job.getByText('1 to do', { exact: true })).toBeVisible();
  // The window to move the day or change the electrician has them as they stand now.
  await install.getByRole('button', { name: 'Move or change' }).click();
  await expect(booking.getByLabel('Installer', { exact: true }).locator('option:checked')).toHaveText('Joe Volt');
  await expect(booking.getByLabel('Installation date')).toHaveValue('2027-01-12');
  await booking.getByRole('button', { name: 'Cancel' }).click();
  // ---- the customer is asked about the date once: by the dates e-mail, or another way
  page.on('dialog', (d) => d.accept());
  const dates = install.locator('#job-dates');
  await expect(install.getByText('Confirm the date with the customer')).toBeVisible();
  await expect(install.getByText('Not confirmed yet', { exact: true })).toBeVisible();
  await expect(dates.getByRole('button', { name: 'Send the dates to the customer' })).toBeVisible();
  // Asked another way, and they agreed: the date counts as settled, and nothing asks for an e-mail on top.
  await dates.getByRole('button', { name: 'The customer has confirmed the date' }).click();
  await expect(job.getByText('All settled')).toBeVisible();
  await expect(install.getByText('Confirmed by the customer', { exact: true })).toBeVisible();
  await expect(dates.getByText('The customer has agreed, so no dates e-mail is needed. It can still be sent.')).toBeVisible();
  await expect(install).not.toContainText('Tell the customer');
  await shot(page, '62-date-agreed-no-email');
  // The other way round: the e-mail asks them, and their answer is waited for.
  await dates.getByRole('button', { name: 'Not confirmed after all' }).click();
  await expect(dates.getByText('Has the customer agreed to 12 Jan 2027?')).toBeVisible();
  await shot(page, '63-date-to-confirm');
  await dates.getByRole('button', { name: 'Send the dates to the customer' }).click();
  await expect(dates.getByText('The dates e-mail has gone out. Mark the date as confirmed once the customer agrees.')).toBeVisible();
  await expect(dates.getByRole('button', { name: 'Send the dates to the customer' })).toHaveCount(0);
  // Nothing is to do meanwhile: the line waits, and the job says that one thing is waited for.
  await expect(install.getByText('Waiting for the customer’s answer on the date')).toBeVisible();
  await expect(job.getByText('1 waiting', { exact: true })).toBeVisible();
  await expect(job.getByText(/^\d+ to do$/)).toHaveCount(0);
  await dates.getByRole('button', { name: 'The customer has confirmed the date' }).click();
  await expect(job.getByText('All settled')).toBeVisible();
  await expect(dates.getByText('The customer has been told the dates as they stand now.')).toBeVisible();
  await expect(dates.getByRole('button', { name: 'Send the dates to the customer' })).toHaveCount(0);
  await expect(install).not.toContainText('answer on the date');
  await openTab(page, 'Email');
  await expect(notices.getByText('Installation and delivery dates')).toBeVisible();

  // ---- what operations gets from the customer or the installer goes into the folder too
  await openTab(page, 'Documents');
  await page.locator('#folder-approvals input[type=file]').setInputFiles(file('connection-approval.pdf', pdf('connection approval'), 'application/pdf'));
  await expect(page.locator('#folder-approvals').getByText('connection-approval.pdf')).toBeVisible();
  // A file from sales stays as it is; their own they can take back.
  await expect(page.locator('#folder-meter_box').getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await expect(page.locator('#folder-approvals').getByRole('button', { name: 'Remove' })).toHaveCount(1);

  // ---- a note about the job, for operations and the managers
  await openTab(page, 'Overview');
  await page.getByLabel('Add a note').fill('Steep roof: two installers booked.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Steep roof: two installers booked.').first()).toBeVisible();
  await shot(page, '09-ops-job');

  // ---- job done: one letter thanks the customer and asks for the balance, which is the total less the deposit
  await (await openMore(page)).getByRole('button', { name: 'Installation done' }).click();
  const done = page.getByRole('dialog');
  await expect(done.getByText('The customer is thanked by e-mail and asked for the balance in the same letter', { exact: false })).toBeVisible();
  await expect(done.locator('#done-balance')).toHaveValue('16650.00');
  await shot(page, '64-job-done-dialog');
  await done.getByRole('button', { name: 'Installation done' }).click();
  // What was done is said on the page, so that nobody wonders whether it was taken.
  await expectSaid(page, 'The installation is marked as done.');
  await expectStage(page, 'Installed, balance due');
  // The list of things to do goes on with what follows the installation.
  await expect(jobLine(page, 'rebate').getByText('Apply for the rebate')).toBeVisible();
  await expect(jobLine(page, 'certificate').getByText('File the certificate of compliance')).toBeVisible();
  // The installation is behind the job: its line says when it was done and by whom, and the step at the top is the balance now.
  await expect(install.getByText(/^Done \d/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Installation done' })).toHaveCount(0);
  await openTab(page, 'Email');
  await expect(notices.getByText('Thank you and balance', { exact: true })).toBeVisible();
  await openTab(page, 'Overview');
  const balance = jobLine(page, 'balance');
  await expect(balance.getByText(/^\$16,650\.00, due by /)).toBeVisible();
  await expect(balance.getByText('The customer has been asked')).toBeVisible();
  await expect(balance.getByText('Waiting for the balance')).toBeVisible();
  await page.getByRole('button', { name: 'Rebate applied for' }).click();
  const rebate = page.getByRole('dialog');
  await rebate.locator('#rebate-amount').fill('3200');
  await rebate.locator('#rebate-method').selectOption({ label: 'Next day' });
  await rebate.getByRole('button', { name: 'Rebate applied for' }).click();
  await expect(page.getByText(/^Applied for on .* · \$3,200\.00 · next day/)).toBeVisible();
  await expect(page.getByText('Not received yet', { exact: true })).toBeVisible();
  await expect(jobLine(page, 'rebate').getByText('Waiting for the rebate')).toBeVisible();
  await page.getByRole('button', { name: 'Rebate received' }).click();
  await expect(jobLine(page, 'rebate').getByText(/^Received \d/)).toBeVisible();

  // ---- the balance does not wait for the certificate of compliance: it goes to the salesperson by
  // itself on its day, and operations can hand it over before. A handover made by mistake is taken back.
  await expect(jobLine(page, 'rebate').getByText('Apply for the rebate')).toHaveCount(0);
  await expect(page.locator('#folder-compliance_certificate')).toHaveCount(0); // not on this tab, and not filed yet
  await page.getByRole('button', { name: 'Hand to sales now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Hand to sales now' }).click();
  await expect(balance.getByText(/^With the salesperson since /)).toBeVisible();
  // Taking it back is rare, so it stands behind the line's own "more". The question whether to is answered with yes: this page accepts its questions, see above.
  await (await openMore(page, 'More on the balance')).getByRole('button', { name: 'Take back from sales' }).click();
  await expect(balance.getByText('The customer has been asked')).toBeVisible();
  await page.getByRole('button', { name: 'Hand to sales now' }).click();
  await page.getByRole('dialog').locator('#chase-note').fill('$16,650.00 is still open.');
  await page.getByRole('dialog').getByRole('button', { name: 'Hand to sales now' }).click();
  await expect(balance.getByText(/^With the salesperson since /)).toBeVisible();

  // ---- the certificate of compliance is filed when it is ready
  await expect(jobLine(page, 'certificate').getByText('Not filed yet', { exact: true })).toBeVisible();
  await jobLine(page, 'certificate').getByRole('link', { name: 'File it' }).click();
  await expect(page.locator('#folder-compliance_certificate')).toBeInViewport();
  await page.locator('#folder-compliance_certificate input[type=file]').setInputFiles(file('certificate-of-compliance.pdf', pdf('certificate of compliance'), 'application/pdf'));
  await expect(page.locator('#folder-compliance_certificate').getByText('certificate-of-compliance.pdf')).toBeVisible();
  await openTab(page, 'Overview');
  await expect(jobLine(page, 'certificate').getByText('File the certificate of compliance')).toHaveCount(0);
  await expect(jobLine(page, 'certificate').getByText('On file', { exact: true })).toBeVisible();
  await expect(jobLine(page, 'certificate').getByRole('link', { name: 'Open the folder' })).toBeVisible();
  await shot(page, '10-ops-after-installation');

  await page.goto('/ops?tab=installed');
  await expect(page.getByRole('cell', { name: orderNo })).toBeVisible();
  await expect(page.getByText('Received', { exact: true })).toBeVisible();
  // The balance reads as it does for the salesperson and for finance.
  await expect(page.getByRole('row').filter({ hasText: orderNo }).getByText('Balance with sales', { exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: orderNo }).getByText('Next move: Sales')).toBeVisible();
  // The list of electricians has the one who was added from the job.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Electricians' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Joe Volt' }).getByText('0400 111 222')).toBeVisible();
  await context.close();
});

test('the salesperson collects the balance, and reads how the job stands without what operations noted', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  // The order is back among the salesperson's own, where it says what is theirs to do.
  await page.goto('/orders');
  const mine = page.getByRole('row').filter({ hasText: 'Jane Smith' });
  await expect(mine.getByText('Balance with sales')).toBeVisible();
  await expect(mine.getByText('Collect the balance from the customer')).toBeVisible();
  await page.getByRole('link', { name: /^Balance to collect/ }).click();
  await expect(page.getByRole('link', { name: 'Jane Smith' })).toBeVisible();
  await shot(page, '65-sales-list-status');
  await page.goto(orderUrl);
  await expectStage(page, 'Balance with sales');
  // What is theirs to do stands where the next step always stands: on the card at the top.
  await expect(page.locator('#next').getByRole('heading', { name: 'The balance is with you to collect' })).toBeVisible();
  await expect(page.getByText(/^The customer was asked for \$16,650\.00 by /)).toBeVisible();
  await expect(page.getByText('Ask the customer for the balance').first()).toBeVisible(); // the task
  await expect(page.getByText('$16,650.00 is still open.').first()).toBeVisible();
  // The task is not ticked off: it is done when the money is there.
  await expect(page.getByRole('button', { name: 'The customer says it is paid' }).first()).toBeVisible();
  await shot(page, '66-sales-order-balance');
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  // Notes are still possible while operations has the order.
  await logActivity(page, 'Note', 'Rang Jane about the balance. She pays on Friday.');
  await expect(timeline(page).getByText('Rang Jane about the balance.', { exact: false }).first()).toBeVisible();

  // What operations noted, ordered and paid is theirs: no tab for it, and nothing of it on the timeline.
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await expect(sections.getByRole('link', { name: 'Operations' })).toHaveCount(0);
  const told = await wholeStory(page);
  await expect(told.locator('summary').filter({ hasText: 'Accepted by operations' }).last()).toBeVisible();
  await expect(told.locator('summary').filter({ hasText: 'Installation done' }).last()).toBeVisible();
  const theirs = ['Operations updated the job', 'Steep roof: two installers booked.', 'CA-2026-0042', 'connection-approval.pdf', 'Equipment ordered', 'Goods arrived', 'PO-1001', 'Main warehouse', 'What this job costs us'];
  for (const text of [...theirs, 'Joe Volt', 'Helio 440 W panel']) await expect(page.getByText(text, { exact: false })).toHaveCount(0);
  // Asking for their tab by its address shows the overview instead.
  await page.goto(`${orderUrl}?tab=operations`);
  await expect(sections.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  // How the job stands is for the salesperson to read, so that they can answer the customer: the goods
  // and whether they are here, the electrician and the date, the certificate, the rebate, the balance.
  await sections.getByRole('link', { name: 'Progress' }).click();
  // They read it line by line, as operations does, with the light each line has there.
  await expect(jobLine(page, 'goods').getByRole('listitem').filter({ hasText: '15 × Helio 440 W panel' }).getByText('At the customer’s', { exact: true })).toBeVisible();
  await expect(jobLine(page, 'goods').getByText('Settled', { exact: true })).toBeAttached();
  await expect(jobLine(page, 'install').getByText('Joe Volt')).toBeVisible();
  await expect(jobLine(page, 'ca').getByText('Approved', { exact: true })).toBeVisible();
  await expect(jobLine(page, 'certificate').getByText('On file, under Documents')).toBeVisible();
  await expect(jobLine(page, 'rebate').getByText(/^Received \d/)).toBeVisible();
  await expect(jobLine(page, 'balance').getByText('With the salesperson to collect')).toBeVisible();
  // The balance is theirs to collect: its line says so, and the card counts it as theirs.
  await expect(jobLine(page, 'balance').getByText('Yours to do', { exact: true })).toBeAttached();
  await expect(page.locator('#job').getByText('1 for you to do', { exact: true })).toBeVisible();
  // What the platform for the certificates is called is operations' business.
  await expect(page.locator('#job-item-stc')).toHaveCount(0);
  for (const text of theirs) await expect(page.getByText(text, { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await shot(page, '67-sales-progress');
  // The certificate of compliance is the one file of theirs the salesperson gets: it is for the customer.
  await openTab(page, 'Documents');
  await expect(folder(page, 'Certificate of compliance').getByText('certificate-of-compliance.pdf')).toBeVisible();
  await expect(page.getByText('connection-approval.pdf')).toHaveCount(0);
  await expect(page.locator('input[type=file]')).toHaveCount(0);
  await context.close();

  // A manager still reads all of it, and changes none of it.
  const manager = await signIn(browser, 'manager');
  await manager.page.goto(orderUrl);
  // The top of the salesperson's page leads a manager to finance's page of the same order. A purchase order is for operations to open.
  const around = manager.page.getByRole('navigation', { name: 'Related' });
  await expect(around.getByRole('link', { name: 'Invoice and cost' })).toHaveAttribute('href', /^\/finance\/orders\/ord_\w+$/);
  await expect(around.getByRole('link', { name: /Purchase orders/ })).toHaveCount(0);
  await openTab(manager.page, 'Operations');
  await expect(manager.page.getByText('Joe Volt', { exact: true }).first()).toBeVisible();
  await expect(manager.page.getByText('Approved (CA-2026-0042)')).toBeVisible();
  // The equipment too: what the job needed, and the order it came on.
  await expect(manager.page.getByText('15 × Helio 440 W panel').first()).toBeVisible();
  await expect(manager.page.getByText('15 with the customer', { exact: true })).toBeVisible();
  await expect(manager.page.getByText('PO PO-1001', { exact: false }).first()).toBeVisible();
  // And what the job costs, without GST: the goods at the catalogue's price, the freight that brought the panels in, nothing yet for the installation.
  const cost = manager.page.locator('section').filter({ has: manager.page.getByRole('heading', { name: 'What this job costs us' }) });
  await expect(cost.getByText('Freight in: PO PO-1001')).toBeVisible();
  await expect(cost.getByText('$3,275.00')).toBeVisible();
  await expect(cost.getByText('No installation cost entered.')).toBeVisible();
  await expect(manager.page.getByText('Steep roof: two installers booked.')).toBeVisible();
  await expect(manager.page.getByText('Thank you and balance', { exact: true })).toBeVisible();
  await expect(manager.page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await shot(manager.page, '11-order-operations-tab');
  await openTab(manager.page, 'Documents');
  await expect(folder(manager.page, 'Approvals and certificates').getByText('connection-approval.pdf')).toBeVisible();
  await manager.context.close();
});

test('finance enters what the jobs cost in one place, and makes the invoice', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  const menu = page.getByRole('navigation', { name: 'Main' });

  // ---- the cost of every job, on a page of its own
  await menu.getByRole('link', { name: 'Costs' }).click();
  await expect(page.getByRole('heading', { name: 'Costs', exact: true })).toBeVisible();
  const job = page.getByRole('row').filter({ hasText: orderNo });
  await expect(job.getByText('$3,275.00', { exact: true })).toBeVisible();
  await expect(job.getByText('No installation cost entered.')).toBeVisible();
  await job.getByRole('button', { name: 'Enter a cost' }).click();
  const cost = page.getByRole('dialog', { name: `Enter a cost of ${orderNo}` });
  await cost.getByLabel('For', { exact: true }).selectOption({ label: 'Installation' });
  await cost.getByLabel('Amount, without GST').fill('1450');
  await cost.getByRole('button', { name: 'Enter the cost' }).click();
  await expect(job.getByText('$4,725.00', { exact: true })).toBeVisible();
  await expect(job.getByText('No installation cost entered.')).toHaveCount(0);
  await shot(page, '30-costs');

  // ---- the invoice waits for the company's details
  await menu.getByRole('link', { name: /^Invoices\s*1$/ }).click();
  await expect(page.getByText('The company’s details are missing')).toBeVisible();
  const waiting = page.getByRole('row').filter({ hasText: orderNo });
  await expect(waiting.getByText('The company’s details for invoices are not filled in yet.', { exact: false })).toBeVisible();

  const admin = await signIn(browser, 'admin');
  // The settings are folded away in the menu until somebody opens them.
  const settings = admin.page.getByRole('navigation', { name: 'Main' });
  await expect(settings.getByRole('link', { name: 'Company details' })).toHaveCount(0);
  await settings.getByRole('button', { name: 'Administration' }).click();
  await settings.getByRole('link', { name: 'Company details' }).click();
  await admin.page.getByLabel('Registered name of the company').fill('Sunny Example Pty Ltd');
  await admin.page.getByLabel('ABN').fill('51 824 753 557');
  await admin.page.getByLabel('BSB').fill('062-000');
  await admin.page.getByLabel('Account number').fill('1234 5678');
  await admin.page.getByRole('button', { name: 'Save' }).click();
  await expect(admin.page.getByText('This number is not a valid one.', { exact: false })).toBeVisible();
  await admin.page.getByLabel('ABN').fill('51 824 753 556');
  await admin.page.getByRole('button', { name: 'Save' }).click();
  await expect(admin.page.getByText('Saved.')).toBeVisible();
  await shot(admin.page, '31-company-details');
  await admin.context.close();

  // ---- with a rebate, somebody has to say what was taken off the price for it
  await page.reload();
  await expect(page.getByText('The company’s details are missing')).toHaveCount(0);
  await expect(waiting.getByText('The job comes with a rebate', { exact: false })).toBeVisible();
  await shot(page, '32-invoices-to-make');
  await waiting.getByRole('link', { name: 'Make the invoice' }).click();
  await expect(page.getByLabel('What the customer pays in all, including GST ($)')).toHaveValue('18500.00');
  await expect(page.getByText('Noted for the rebate of this job: $3,200.00.', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Invoice to')).toHaveValue('Jane Smith');
  await page.getByLabel('STC discount already taken off that price ($)').fill('3200');
  await page.getByRole('button', { name: 'Make the invoice' }).click();
  const invoice = page.locator('#invoice');
  await expect(invoice.getByText('Not sent yet')).toBeVisible();
  await expect(invoice.getByText('$21,700.00')).toBeVisible();
  // The GST is in the price before the discount: 21,700 ÷ 11.
  await expect(invoice.getByText('$1,972.73')).toBeVisible();
  await expect(invoice.getByText('$16,650.00')).toBeVisible();
  const pdfFile = await context.request.get((await invoice.getByRole('link', { name: 'Open the PDF' }).getAttribute('href'))!);
  expect(pdfFile.headers()['content-type']).toContain('application/pdf');
  expect((await pdfFile.body()).subarray(0, 5).toString()).toBe('%PDF-');

  // ---- one that is wrong is not changed: it is voided, and the new one has a number of its own
  await page.getByRole('button', { name: 'Replace it' }).click();
  const again = page.getByRole('dialog');
  await again.getByLabel(/^What is wrong with INV-/).fill('The discount was 3,300');
  await again.getByLabel('STC discount already taken off that price ($)').fill('3300');
  await again.getByRole('button', { name: /^Void INV-\d{4}-00001 and make the new one$/ }).click();
  await expect(invoice.getByRole('heading', { name: /INV-\d{4}-00002/ })).toBeVisible();
  await expect(page.getByText('The discount was 3,300', { exact: false })).toBeVisible();
  // What the customer pays stands next to it, and what the job costs is one step away.
  const payments = page.locator('section').filter({ has: page.getByRole('heading', { name: 'What the customer pays' }) });
  await expect(payments.getByText('$18,500.00')).toBeVisible();
  await expect(payments.getByRole('link', { name: 'Balances due' })).toBeVisible();
  await shot(page, '33-invoice');
  await openTab(page, 'Cost');
  await expect(page.getByText('$4,725.00')).toBeVisible();
  await page.getByRole('button', { name: 'Enter a cost' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot(page, '34-finance-cost');
  await context.close();

  // ---- operations read both, and change neither
  const ops = await signIn(browser, 'ops');
  await expect(ops.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Costs' })).toHaveCount(0);
  await ops.page.goto(orderUrl.replace('/orders/', '/ops/orders/'));
  await openTab(ops.page, 'Invoice');
  await expect(ops.page.locator('#invoice').getByRole('heading', { name: /INV-\d{4}-00002/ })).toBeVisible();
  await expect(ops.page.getByText('Finance makes, sends and replaces the invoice.')).toBeVisible();
  await expect(ops.page.getByRole('button', { name: 'Replace it' })).toHaveCount(0);
  await openTab(ops.page, 'Cost');
  await expect(ops.page.getByText('$4,725.00')).toBeVisible();
  await expect(ops.page.getByRole('button', { name: 'Enter a cost' })).toHaveCount(0);
  await ops.context.close();
});

test('finance confirms the final payment and the job is closed', async ({ browser }) => {
  const fin = await signIn(browser, 'fin');
  // The deposit was confirmed by operations; finance was told.
  const received = fin.page.locator('section').filter({ has: fin.page.getByRole('heading', { name: 'Received', exact: true }) });
  await expect(received.getByRole('cell', { name: orderNo })).toBeVisible();
  await expect(fin.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Notifications\s*1/ })).toBeVisible();

  const finSections = fin.page.getByRole('navigation', { name: 'Sections' });
  await finSections.getByRole('link', { name: /Balances due\s*1/ }).click();
  const due = fin.page.getByRole('row').filter({ hasText: orderNo });
  await expect(due.getByText('Balance with sales', { exact: true })).toBeVisible();
  await expect(fin.page.getByText('$16,650.00').first()).toBeVisible();
  // What is still owed stands in one place as well: the report finance and the managers read.
  await fin.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Delivery and collections' }).click();
  await expect(fin.page.getByRole('heading', { name: 'Delivery and collections' })).toBeVisible();
  const owed = fin.page.locator('section').filter({ has: fin.page.getByRole('heading', { name: 'Balances customers still owe' }) });
  await expect(owed.getByRole('row').filter({ hasText: orderNo })).toContainText('$16,650.00');
  await expect(owed.getByRole('row').filter({ hasText: orderNo })).toContainText('Sales: Sam Sales');
  // The rebate came in on the day it was applied for: none is open, and its wait is timed with the other parts.
  await expect(fin.page.getByText('No rebate is open')).toBeVisible();
  const timed = fin.page.locator('section').filter({ has: fin.page.getByRole('heading', { name: 'How long each part takes' }) });
  await expect(timed.getByRole('row').filter({ hasText: 'From applying for the rebate until it arrives' }).getByRole('cell')).toHaveText(['From applying for the rebate until it arrives', '1', '0', '', '0']);
  await expect(timed.getByRole('row').filter({ hasText: 'From the installation to the final payment' }).getByRole('cell').nth(1)).toHaveText('0');
  await shot(fin.page, '100-delivery-and-collections');
  // The customer's name leads to the row where the payment is confirmed.
  await owed.getByRole('link', { name: 'Jane Smith' }).click();
  await expect(fin.page).toHaveURL(/\/finance\?tab=final#ord_\w+$/);
  // The order's own page says the same, with the milestones that are behind it.
  await fin.page.goto(orderUrl.replace('/orders/', '/finance/orders/'));
  await expectStage(fin.page, 'Balance with sales');
  const finLine = fin.page.getByRole('list', { name: 'Order progress' });
  await expect(finLine.locator('[aria-current=step]')).toHaveText(/Balance$/);
  await expect(finLine.getByRole('listitem').filter({ hasText: 'Installation' })).toContainText(/\d{4}/);
  await shot(fin.page, '89-finance-reads-the-status');
  await fin.page.goto('/finance?tab=final');

  // ---- the customer tells the salesperson that the money is on its way: accounts are asked to look
  const teller = await signIn(browser, 'sam');
  await teller.page.goto(orderUrl);
  await teller.page.getByRole('button', { name: 'The customer says it is paid' }).first().click();
  await teller.page.getByRole('dialog').getByLabel(/^What the customer told you/).fill('Paid by transfer this morning.');
  await teller.page.getByRole('dialog').getByRole('button', { name: 'Ask for the account to be checked' }).click();
  await expectSaid(teller.page, 'Noted. Operations and finance have been asked to check the account.');
  await expect(teller.page.getByText(/^Said to be paid on .*: being checked$/)).toBeVisible();
  await expectStage(teller.page, 'Balance to check');
  // The order has left the salesperson's list of things to do, and is still theirs to read.
  await teller.page.goto('/orders');
  await expect(teller.page.getByRole('link', { name: 'Jane Smith' })).toHaveCount(0);
  await teller.context.close();

  await fin.page.reload();
  await expect(due.getByText('Balance to check', { exact: true })).toBeVisible();
  await expect(due.getByText('The salesperson says it is paid')).toBeVisible();
  await shot(fin.page, '68-finance-balance-to-check');
  await due.getByRole('button', { name: 'Final payment received' }).click();
  const dialog = fin.page.getByRole('dialog');
  await expect(dialog.getByText(/^The customer gets the invoice INV-\d{4}-00002 by e-mail, with this payment on it\.$/)).toBeVisible();
  // The amount the customer was asked for stands there already: what arrived is what counts.
  await expect(dialog.getByLabel(/^Amount received/)).toHaveValue('16650.00');
  await dialog.getByLabel(/^Amount received/).fill('16,560');
  await dialog.getByLabel(/^Note/).fill('NAB 2027');
  await dialog.getByRole('button', { name: 'Confirm and close the job' }).click();
  await expectSaid(fin.page, 'Final payment confirmed. The job is closed.');
  await expect(fin.page.getByText('No balance is due')).toBeVisible();
  await finSections.getByRole('link', { name: 'Final payments received' }).click();
  const paidRow = fin.page.getByRole('row').filter({ hasText: orderNo });
  await expect(paidRow.getByRole('cell', { name: '$16,560.00' })).toBeVisible();

  // ---- a slip of the finger is put right: the amount and the note
  await paidRow.getByRole('button', { name: 'Correct the payment' }).click();
  const correct = fin.page.getByRole('dialog');
  await expect(correct.getByLabel(/^Amount received/)).toHaveValue('16560.00');
  await correct.getByLabel(/^Amount received/).fill('16650');
  await correct.getByLabel(/^Note/).fill('NAB 20270115-7731');
  await correct.getByRole('button', { name: 'Save' }).click();
  await expectSaid(fin.page, 'The payment is corrected.');
  await expect(paidRow.getByRole('cell', { name: '$16,650.00' })).toBeVisible();
  await expect(paidRow.getByRole('cell', { name: 'NAB 20270115-7731' })).toBeVisible();

  // ---- and a payment confirmed for the wrong order is taken back: the job is open again, and confirmed anew
  await paidRow.getByRole('button', { name: 'Take the payment back' }).click();
  const back = fin.page.getByRole('dialog');
  await back.getByLabel(/^Why it is taken back/).fill('Confirmed for the wrong order.');
  await back.getByRole('button', { name: 'Take it back and reopen the job' }).click();
  await expectSaid(fin.page, 'The payment is taken back. The job is open again.');
  await expect(fin.page.getByText('No final payment has been received yet')).toBeVisible();
  await finSections.getByRole('link', { name: /Balances due\s*1/ }).click();
  await due.getByRole('button', { name: 'Final payment received' }).click();
  await dialog.getByLabel(/^Note/).fill('NAB 20270115-7731');
  await dialog.getByRole('button', { name: 'Confirm and close the job' }).click();
  await expect(fin.page.getByText('No balance is due')).toBeVisible();
  await finSections.getByRole('link', { name: 'Final payments received' }).click();
  await expect(fin.page.getByRole('cell', { name: orderNo })).toBeVisible();
  await expect(fin.page.getByRole('cell', { name: 'NAB 20270115-7731' })).toBeVisible();
  await shot(fin.page, '12-finance-final-payments');
  // The invoice is on its way to the customer, paid in full.
  await fin.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Invoices' }).click();
  const paid = fin.page.getByRole('row').filter({ hasText: /INV-\d{4}-00002/ });
  await expect(paid.getByText('Paid in full')).toBeVisible();
  await expect(paid.getByText('On its way')).toBeVisible();
  await expect(fin.page.getByRole('row').filter({ hasText: /INV-\d{4}-00001/ }).getByText('Void', { exact: true })).toBeVisible();
  const opened = await fin.context.request.get((await paid.getByRole('link', { name: 'Open the PDF' }).getAttribute('href'))!);
  expect(opened.status()).toBe(200);
  await fin.page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Jobs without an invoice' }).click();
  await expect(fin.page.getByText('Every finished job has its invoice')).toBeVisible();
  await fin.context.close();

  const sam = await signIn(browser, 'sam');
  await sam.page.goto(orderUrl);
  await expectStage(sam.page, 'Completed');
  await expect(sam.page.getByText(/The final payment arrived and the job was closed on/)).toBeVisible();
  // The task to collect the balance is done with it.
  await expect(sam.page.getByRole('button', { name: 'Done' })).toHaveCount(1); // only the task Sam added himself is still open
  // Ticked by mistake, it is opened again. The task the final payment closed has no such button: it opens with the payment.
  await sam.page.getByRole('button', { name: 'Done' }).click();
  const ticked = sam.page.getByRole('listitem').filter({ hasText: 'Send the proposal' });
  await expect(ticked.getByRole('button', { name: 'Open it again' })).toBeVisible();
  await expect(sam.page.getByRole('button', { name: 'Open it again' })).toHaveCount(1);
  await ticked.getByRole('button', { name: 'Open it again' }).click();
  await expect(sam.page.getByRole('button', { name: 'Done' })).toHaveCount(1);
  await expect(sam.page.getByRole('button', { name: 'Open it again' })).toHaveCount(0);
  await sam.page.goto('/orders?view=completed');
  await expect(sam.page.getByRole('link', { name: 'Jane Smith' })).toBeVisible();
  await sam.context.close();
});

test('another salesperson cannot reach the order or its files', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'alex');
  const response = await page.goto(orderUrl);
  expect(response?.status()).toBe(404);

  // Entering the same contact tells Alex only that it is taken.
  await page.goto('/orders/new');
  await page.getByLabel('First name').fill('Jane');
  await page.getByLabel('Phone').fill('0412 345 678');
  await expect(page.getByText('This contact already exists in the CRM and is not assigned to you.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Save lead' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'not assigned to you' })).toBeVisible();
  await expect(page.getByText('Sam Sales')).toHaveCount(0);
  await context.close();
});

test('the manager sees the whole story in the dashboard and the audit log', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'manager');
  await expect(page.getByText('New leads', { exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Bluven website' })).toBeVisible();
  // Where the customer came from, as it was corrected when the job was opened: what partners are paid by.
  const bySource = page.locator('section').filter({ has: page.getByRole('heading', { name: 'By lead source' }) });
  await expect(bySource.getByRole('row').filter({ hasText: 'Partner' }).getByRole('cell')).toHaveText(['Partner', '1', '1', '$18,500.00', '1']);
  await shot(page, '13-dashboard');

  // The other report: the job is paid, so no balance is owed, and the time from the installation to the payment is counted.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Delivery and collections' }).click();
  await expect(page.getByText('No balance is open')).toBeVisible();
  const timed = page.locator('section').filter({ has: page.getByRole('heading', { name: 'How long each part takes' }) });
  await expect(timed.getByRole('row').filter({ hasText: 'From the installation to the final payment' }).getByRole('cell').nth(1)).toHaveText('1');

  // Fetching a file in pieces is still an access that gets logged, and a HEAD request gets headers only.
  await page.goto(`${orderUrl}?tab=documents`);
  const fileUrl = (await page.locator('a[href^="/api/documents/"]').first().getAttribute('href'))!.split('?')[0]!;
  const head = await page.context().request.fetch(fileUrl, { method: 'HEAD', headers: { Range: 'bytes=1-' } });
  expect(head.status()).toBe(206);
  expect((await head.body()).length).toBe(0);
  const part = await page.context().request.get(fileUrl, { headers: { Range: 'bytes=1-' } });
  expect(part.status()).toBe(206);
  expect(part.headers()['content-range']).toMatch(/^bytes 1-\d+\/\d+$/);

  await page.goto(`${orderUrl}?tab=history`);
  for (const action of ['order.create', 'order.assign', 'order.open', 'quote.sent', 'deposit.submit', 'handoff.push', 'handoff.return', 'handoff.accept', 'deposit.confirm', 'ops.update', 'ops.job_done', 'ops.final_payment', 'document.view']) {
    await expect(page.getByText(action, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole('row').filter({ hasText: 'document.view' }).filter({ hasText: 'Morgan Manager' })).toHaveCount(1);

  await page.goto('/audit');
  await page.getByLabel('Order number').fill(orderNo);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('cell', { name: /Fay Finance/ }).first()).toBeVisible();
  await shot(page, '14-audit-log');

  const csv = await page.context().request.get(`/api/audit/export?order=${orderNo}`);
  expect(csv.status()).toBe(200);
  expect(await csv.text()).toContain('deposit.confirm');
  await context.close();
});

test('Pylon events are accepted only with a valid signature', async ({ browser }) => {
  const send = (body: string, headers: Record<string, string>) => fetch(`${E2E.baseURL}/api/webhooks/pylon`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  const sign = (body: string, secret: string) => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    return { 'Pylon-Webhook-Timestamp': timestamp, 'Pylon-Webhook-Signature': `hs256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`, 'Pylon-Webhook-Version': '2021-07' };
  };
  const body = JSON.stringify({
    data: {
      type: 'events',
      id: 'evt_e2e_1',
      attributes: { name: 'solar_projects.created', created_at: new Date().toISOString(), project_reference_number: orderNo, project_in_app_url: 'https://app.getpylon.com/projects/prj_e2e' },
      relationships: { solar_project: { data: { type: 'solar_projects', id: 'prj_e2e' } } },
    },
  });

  expect((await send(body, {})).status).toBe(401);
  expect((await send(body, sign(body, 'the-wrong-secret'))).status).toBe(401);
  // A signature for one body does not cover another.
  expect((await send(body.replace(orderNo, 'NSW-9999'), sign(body, E2E.pylonWebhookSecret))).status).toBe(401);

  // Too large is refused before anything else is looked at.
  expect((await send('x'.repeat(1024 * 1024 + 1), sign('x', E2E.pylonWebhookSecret))).status).toBe(413);

  const accepted = await send(body, sign(body, E2E.pylonWebhookSecret));
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toEqual({ ok: true, duplicate: false });
  // Pylon retries deliveries: the same event is stored once.
  expect(await (await send(body, sign(body, E2E.pylonWebhookSecret))).json()).toEqual({ ok: true, duplicate: true });

  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/settings/pylon');
  await expect(admin.page.getByRole('cell', { name: 'solar_projects.created' })).toHaveCount(1);
  await expect(admin.page.getByText('Waiting', { exact: true })).toBeVisible();
  await shot(admin.page, '15-pylon-settings');
  await admin.context.close();

  // Not for other roles.
  const manager = await signIn(browser, 'manager');
  expect((await manager.page.goto('/settings/pylon'))?.status()).toBe(404);
  await manager.context.close();
});

test('an admin can add a user who must change their password at first sign-in', async ({ browser }) => {
  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/settings/users');
  await admin.page.getByRole('button', { name: 'Add user' }).click();
  const dialog = admin.page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Nina New');
  await dialog.getByLabel('Email').fill('nina@bluven.test');
  await dialog.getByLabel('Temporary password').fill('Temporary-pass-1');
  await dialog.getByRole('button', { name: 'Add user' }).click();
  await expect(admin.page.getByRole('cell', { name: 'nina@bluven.test' })).toBeVisible();
  await expect(admin.page.getByText('Temporary password').first()).toBeVisible();
  await admin.context.close();

  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill('nina@bluven.test');
  await page.getByLabel('Password').fill('Temporary-pass-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account\/password$/);
  // Nothing else is reachable until the password is changed.
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/account\/password$/);
  await page.getByLabel('Current password').fill('Temporary-pass-1');
  await page.getByLabel('New password', { exact: true }).fill('My-own-password-22');
  await page.getByLabel('New password again').fill('My-own-password-22');
  await page.getByRole('button', { name: 'Change password' }).click();
  // Like everybody who sells, she starts on the workbench.
  await expect(page).toHaveURL(/\/work$/);

  // Deleting her ends what she has open and takes her off the list. Nobody can delete themselves.
  const again = await signIn(browser, 'admin');
  await again.page.goto('/settings/users');
  await expect(again.page.getByRole('row').filter({ hasText: 'admin@bluven.test' }).getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await again.page.getByRole('row').filter({ hasText: 'nina@bluven.test' }).getByRole('button', { name: 'Delete' }).click();
  const confirm = again.page.getByRole('dialog', { name: 'Delete Nina New?' });
  await expect(confirm.getByText('This cannot be undone.', { exact: false })).toBeVisible();
  await shot(again.page, '17-delete-user');
  await confirm.getByRole('button', { name: 'Delete user' }).click();
  await expect(again.page.getByRole('cell', { name: 'nina@bluven.test' })).toHaveCount(0);
  await again.context.close();
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/login/);
  await context.close();
});
