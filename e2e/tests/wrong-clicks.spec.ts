import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../env';
import { chooseModel, expectNothingCutOff, expectRefused, expectSaid, expectStage, jobLine, openMore, openTab, runScript, shot, signIn, state, storyLine, wholeStory } from './helpers';

// A click on the wrong order, or on the wrong button: every step that moves an order on is taken
// back where it was taken, by whoever took it. The salesperson withdraws a push and restores an
// order marked as lost; operations take back a refusal, an acceptance, "installation done" and a
// cancellation; finance sets a refund back. What a step did by itself goes with it: the e-mail
// that follows it waits ten minutes, and does not go once the step is taken back. The same for
// the smaller steps: goods said to be with the customer, and a proposal marked as sent or as
// accepted. (The check of a job's list is taken back in with-operations.spec.ts, where it is made.)
// And the slips that are caught before they are made: a delivery is marked line by line, with
// nothing ticked beforehand, and a wrong number on a purchase order is corrected where it stands.
test.describe.configure({ mode: 'serial' });

const lead = { externalId: 'undo-1', firstName: 'Uma', lastName: 'Undo', phone: '0415 222 333', email: 'uma.undo@example.com', address: '5 Mistake Ln', suburb: 'Ryde', state: 'NSW', postcode: '2112', components: ['Solar'], notes: '' };
const other = { ...lead, externalId: 'undo-2', firstName: 'Lena', lastName: 'Lost', phone: '0415 444 555', email: 'lena.lost@example.com', address: '7 Second Thought St' };
let orderId = '';
let orderNo = '';
/** Goods of this file's own, on a shelf of its own: what other files left in stock does not matter here. */
const ITEM = 'Undo 5 kW inverter';
const STORE = 'Undo store';
/** A second item, for an order with two lines. */
const SECOND = 'Undo 3 kW inverter';
const goodsCard = (page: Page) => page.locator('#equipment');
/** The card with what left the warehouses for the job and who checked its list: folded until somebody looks something up. */
const goodsRecord = (page: Page) => page.locator('section').filter({ has: page.getByText('Records of the goods', { exact: true }) });

/** The next question the browser asks ("Take … back?") is answered with yes. */
const yes = (page: Page) => page.once('dialog', (dialog) => void dialog.accept());
const notices = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'E-mails to the customer' }) });

/** A new enquiry arrives from the website and a manager gives it to Alex. */
async function leadForAlex(browser: Parameters<typeof signIn>[0], l: typeof lead): Promise<void> {
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [l] }) });
  expect(res.status).toBe(200);
  const manager = await signIn(browser, 'manager');
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Unassigned leads/ }).click();
  const name = `${l.firstName} ${l.lastName}`;
  await manager.page.getByLabel(`Select ${name}`).check();
  const alex = (await manager.page.getByLabel('Assign selected to').locator('option').allTextContents()).find((text) => text.startsWith('Alex Sales'))!;
  await manager.page.getByLabel('Assign selected to').selectOption({ label: alex });
  await manager.page.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(manager.page.getByLabel(`Select ${name}`)).toHaveCount(0);
  await manager.context.close();
}

test('the salesperson takes a push back, and pushes again when the order is ready', async ({ browser }) => {
  await leadForAlex(browser, lead);
  const { context, page } = await signIn(browser, 'alex');
  await page.getByRole('link', { name: 'Uma Undo' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  orderId = page.url().split('?')[0]!.split('/').pop()!;
  expect(runScript('push-order.ts', [orderId, 'alex'])).toMatchObject({ version: 1 });

  await page.goto(`/orders/${orderId}?tab=handoff`);
  await expectStage(page, 'Pushed to Ops');
  orderNo = (await page.locator('h1').innerText()).match(/NSW-\d{4}/)![0];
  await expect(page.getByText('Waiting for operations to accept it.', { exact: false })).toBeVisible();
  await shot(page, '74-push-can-be-withdrawn');
  yes(page);
  await page.getByRole('button', { name: 'Withdraw the push' }).click();
  await expectSaid(page, 'Taken back. Operations has been told.');
  // The order is the salesperson's again, as it was before the push.
  await expectStage(page, 'Deposit paid');
  const first = page.getByRole('listitem').filter({ hasText: 'Submission 1' });
  await expect(first.getByText('Withdrawn', { exact: true })).toBeVisible();
  await expect(first.getByText(/withdrawn .+ by Alex Sales/)).toBeVisible();

  // Operations no longer has it to decide, and is told where it went.
  const ops = await signIn(browser, 'ops');
  await ops.page.goto(`/ops/orders/${orderId}`);
  await expect(ops.page.getByText('Sales took this order back before a decision was made on it.', { exact: false })).toBeVisible();
  await expect(ops.page.getByRole('button', { name: 'Accept order' })).toHaveCount(0);
  await ops.context.close();

  await page.getByRole('button', { name: 'Push to operations' }).click();
  await expectStage(page, 'Pushed to Ops');
  await expect(page.getByText('Submission 2').first()).toBeVisible();
  await context.close();
});

test('operations take a refusal back, and an acceptance with the welcome that had not gone out', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${orderId}`);

  // ---- refused by mistake
  await page.getByRole('button', { name: 'Refuse' }).click();
  const refuse = page.getByRole('dialog');
  await refuse.getByLabel('Why do you refuse it?').fill('The proposal on file is for a different address.');
  await refuse.getByRole('button', { name: 'Refuse' }).click();
  await expectStage(page, 'Returned by Ops');
  await expect(page.getByRole('button', { name: 'Take the refusal back' })).toBeVisible();
  await shot(page, '75-refusal-can-be-taken-back');
  yes(page);
  await page.getByRole('button', { name: 'Take the refusal back' }).click();
  await expectSaid(page, 'Taken back. The order is with operations again.');
  await expectStage(page, 'Pushed to Ops');

  // ---- accepted by mistake: the welcome waits ten minutes, so the customer has not heard of it
  await page.getByRole('button', { name: 'Accept order' }).click();
  const accept = page.getByRole('dialog');
  await expect(accept.getByText('the customer gets the welcome e-mail, which goes out in 10 minutes', { exact: false })).toBeVisible();
  await accept.getByLabel(/^The deposit of .* has arrived in the account$/).check();
  await accept.getByRole('button', { name: 'Accept order' }).click();
  await expectStage(page, 'Not ordered yet');
  await page.goto(`/ops/orders/${orderId}?tab=email`);
  await expect(notices(page).getByText('On its way')).toBeVisible();
  await expect(notices(page).getByText(/^Goes out .+\. Until then the step it follows can be taken back, and it does not go\./)).toBeVisible();
  // What takes a step back is rarely needed: it stands behind "More", out of the way of the step that follows.
  await expect(page.getByRole('button', { name: 'Not accepted after all' })).toBeHidden();
  const back = await openMore(page);
  await expect(back.getByRole('button', { name: 'Not accepted after all' })).toBeVisible();
  await shot(page, '76-acceptance-can-be-taken-back');
  yes(page);
  await back.getByRole('button', { name: 'Not accepted after all' }).click();
  await expectSaid(page, 'The acceptance is taken back. The welcome e-mail had not gone out, and does not go.');
  await expectStage(page, 'Pushed to Ops');
  // The welcome is held back for good: nobody can send it from here.
  await page.goto(`/ops/orders/${orderId}?tab=email`);
  await expect(notices(page).getByText('Not sent', { exact: true })).toBeVisible();
  await expect(notices(page).getByText('Operations took the acceptance of the order back before this went out.')).toBeVisible();
  await expect(notices(page).getByRole('button', { name: 'Send again' })).toHaveCount(0);

  // The salesperson sees that the deposit is not confirmed after all.
  const alex = await signIn(browser, 'alex');
  await alex.page.goto(`/orders/${orderId}`);
  await expectStage(alex.page, 'Pushed to Ops');
  await alex.context.close();

  // ---- accepted for good: a new welcome is written
  await page.getByRole('button', { name: 'Accept order' }).click();
  await accept.getByLabel(/^The deposit of .* has arrived in the account$/).check();
  await accept.getByRole('button', { name: 'Accept order' }).click();
  await expectStage(page, 'Not ordered yet');
  await page.goto(`/ops/orders/${orderId}?tab=email`);
  await expect(notices(page).getByText('On its way')).toHaveCount(1);
  await expect(notices(page).getByText('Not sent', { exact: true })).toHaveCount(1);
  await context.close();
});

test('operations take "installation done" back, and a cancellation, and finance a refund marked as paid', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${orderId}`);

  // ---- done by mistake
  await (await openMore(page)).getByRole('button', { name: 'Installation done' }).click();
  const done = page.getByRole('dialog');
  await done.getByRole('button', { name: 'Installation done' }).click();
  await expectSaid(page, 'The installation is marked as done.');
  await expectStage(page, 'Installed, balance due');
  const undo = await openMore(page);
  await expect(undo.getByRole('button', { name: 'Not done after all' })).toBeVisible();
  await shot(page, '77-job-done-can-be-taken-back');
  yes(page);
  await undo.getByRole('button', { name: 'Not done after all' }).click();
  await expectSaid(page, 'The job is open again. The thank-you e-mail had not gone out, and does not go.');
  await expectStage(page, 'Not ordered yet');
  const again = await openMore(page);
  await expect(again.getByRole('button', { name: 'Installation done' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(again).toBeHidden();
  await page.goto(`/ops/orders/${orderId}?tab=email`);
  await expect(notices(page).getByText('The job was marked as not done after all before this went out.')).toBeVisible();

  // ---- cancelled by mistake
  await (await openMore(page)).getByRole('button', { name: 'Cancel order' }).click();
  const cancel = page.getByRole('dialog');
  await cancel.getByLabel('Why is the order being cancelled?').fill('Cancelled the wrong job.');
  await cancel.getByLabel('Deposit refund').selectOption({ label: 'Refund to be paid (finance will be notified)' });
  await cancel.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText('This order was cancelled')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take the cancellation back' })).toBeVisible();
  // Nothing goes to the customer of a cancelled order: the welcome that was waiting is held back.
  await expect(notices(page).getByText('The order was cancelled before this went out.')).toBeVisible();
  await shot(page, '78-cancellation-can-be-taken-back');

  // ---- finance marks the refund as paid, on the wrong order
  const fin = await signIn(browser, 'fin');
  // Among the deposits received, this one is not simply received any more: its row says that the order is cancelled, and how the refund stands.
  await fin.page.goto('/finance');
  const received = fin.page.getByRole('row').filter({ hasText: orderNo });
  await expect(received.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(received.getByText('Refund to be paid', { exact: true })).toBeVisible();
  await fin.page.goto('/finance?tab=refunds');
  const toPay = fin.page.getByRole('row').filter({ hasText: orderNo });
  // Listed as a refund to pay where none is due: finance takes it off the list, and puts it back from the deposit's own page.
  yes(fin.page);
  await toPay.getByRole('button', { name: 'No refund is due' }).click();
  await expectSaid(fin.page, 'Taken off the list: no refund is due.');
  await expect(toPay).toHaveCount(0);
  await fin.page.goto('/finance');
  // A row is opened by the name it starts with.
  await received.getByRole('link', { name: 'Uma Undo' }).click();
  await fin.page.waitForURL(/\/finance\/deposits\//);
  await expect(fin.page.getByText('No refund needed', { exact: true })).toBeVisible();
  yes(fin.page);
  await fin.page.getByRole('button', { name: 'A refund is due after all' }).click();
  await expectSaid(fin.page, 'It is listed under “Refunds to pay” now.');
  await expect(fin.page.getByText('Refund to be paid', { exact: true })).toBeVisible();
  await fin.page.goto('/finance?tab=refunds');
  yes(fin.page);
  await toPay.getByRole('button', { name: 'Mark as refunded' }).click();
  await expectSaid(fin.page, 'Marked as refunded. It is listed below, where it can be set back.');
  const refunded = fin.page.locator('section').filter({ has: fin.page.getByRole('heading', { name: 'Refunded', exact: true }) });
  await expect(refunded.getByRole('row').filter({ hasText: orderNo }).getByRole('button', { name: 'Not refunded after all' })).toBeVisible();
  await shot(fin.page, '79-refund-can-be-set-back');
  // While the money counts as paid back, the order stays cancelled.
  await page.reload();
  await expect(page.getByText('The deposit is marked as refunded, so the order stays cancelled.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take the cancellation back' })).toHaveCount(0);
  yes(fin.page);
  await refunded.getByRole('row').filter({ hasText: orderNo }).getByRole('button', { name: 'Not refunded after all' }).click();
  await expectSaid(fin.page, 'Set back: the refund is to be paid.');
  await expect(fin.page.getByRole('row').filter({ hasText: orderNo }).getByRole('button', { name: 'Mark as refunded' })).toBeVisible();

  // ---- and the cancellation is taken back: the job is where it was, and no refund is owed
  await page.reload();
  yes(page);
  await page.getByRole('button', { name: 'Take the cancellation back' }).click();
  // The welcome was still waiting its ten minutes when the order was cancelled. It goes after all.
  await expectSaid(page, 'The order is open again. What was on its way to the customer when it was cancelled goes out in a few minutes.');
  await expectStage(page, 'Not ordered yet');
  await expect(page.getByText('This order was cancelled')).toHaveCount(0);
  await page.goto(`/ops/orders/${orderId}?tab=email`);
  await expect(notices(page).getByText('On its way')).toHaveCount(1);
  await expect(notices(page).getByText('The order was cancelled before this went out.')).toHaveCount(0);
  await page.goto(`/ops/orders/${orderId}`);
  await fin.page.reload();
  await expect(fin.page.getByRole('row').filter({ hasText: orderNo })).toHaveCount(0);
  await fin.context.close();

  // All of it is on the order's timeline.
  await openTab(page, 'Timeline');
  await wholeStory(page);
  for (const entry of ['Refusal taken back by operations', 'Acceptance taken back by operations', 'Job marked as not done after all', 'Cancellation taken back: the order is open again']) {
    await expect(storyLine(page, entry)).toBeVisible();
  }
  await context.close();
});

test('finance corrects a deposit that was confirmed with the wrong amount, and operations read it on the job', async ({ browser }) => {
  const fin = await signIn(browser, 'fin');
  await fin.page.goto('/finance');
  const row = fin.page.getByRole('row').filter({ hasText: orderNo });
  // The order is open again: its deposit is a deposit received like the others.
  await expect(row.getByText('Cancelled', { exact: true })).toHaveCount(0);
  await row.getByRole('link', { name: 'Uma Undo' }).click();
  await fin.page.waitForURL(/\/finance\/deposits\//);
  await fin.page.getByRole('button', { name: 'Correct the deposit' }).click();
  const correct = fin.page.getByRole('dialog');
  await expect(correct.getByLabel('Amount received ($)')).toHaveValue('900.00');
  // An amount that cannot be is refused, and the window stays open with what was typed.
  await correct.getByLabel('Amount received ($)').fill('0');
  await correct.getByRole('button', { name: 'Save' }).click();
  await expect(correct.getByText('Enter the amount that arrived.')).toBeVisible();
  await correct.getByLabel('Amount received ($)').fill('950');
  await correct.getByLabel('Bank reference').fill('NAB 5512');
  await correct.getByLabel('Why it is corrected').fill('The transfer was for 950.');
  await correct.getByRole('button', { name: 'Save' }).click();
  await expectSaid(fin.page, 'The deposit is corrected.');
  const stands = fin.page.locator('section').filter({ has: fin.page.getByRole('heading', { name: 'Where it stands', exact: true }) });
  await expect(stands.getByText('Corrected', { exact: true })).toBeVisible();
  await expect(stands.getByText(/by Fay Finance$/)).toBeVisible();
  await expect(fin.page.getByText('$950.00').first()).toBeVisible();
  await shot(fin.page, '93-deposit-corrected');
  await fin.context.close();

  // On the job, what arrived is what counts. What sales recorded stays beside it, and the balance follows.
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${orderId}?tab=customer`);
  const sold = page.locator('section').filter({ has: page.getByRole('heading', { name: 'What was sold', exact: true }) });
  await expect(sold.getByText('$950.00', { exact: false })).toBeVisible();
  await expect(sold.getByText('$900.00, corrected since')).toBeVisible();
  await expect(sold.getByText('$8,050.00')).toBeVisible();
  // Operations sees the account as well, and may correct it from here.
  await expect(sold.getByRole('button', { name: 'Correct the deposit' })).toBeVisible();
  await openTab(page, 'Timeline');
  await wholeStory(page);
  await expect(storyLine(page, 'Deposit corrected: $950.00 received on')).toBeVisible();
  await context.close();

  // The salesperson reads what arrived beside what they recorded.
  const alex = await signIn(browser, 'alex');
  await alex.page.goto(`/orders/${orderId}?tab=deal`);
  await expect(alex.page.getByText('$950.00, as corrected against the account')).toBeVisible();
  await alex.context.close();
});

test('the salesperson restores an order they marked as lost', async ({ browser }) => {
  await leadForAlex(browser, other);
  const { context, page } = await signIn(browser, 'alex');
  await page.getByRole('link', { name: 'Lena Lost' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  // Giving an order up is not a step of every day: it stands behind "More", with putting it on hold and where the customer came from.
  await (await openMore(page)).getByRole('button', { name: 'Mark as lost' }).click();
  const lost = page.getByRole('dialog');
  await lost.getByLabel('Reason').selectOption({ index: 1 });
  await lost.getByRole('button', { name: 'Mark as lost' }).click();
  await expect(page.getByText(/^Lost: /)).toBeVisible();
  // It was the wrong order: whoever marked it puts it back, without waiting for a manager. That is the one step of a lost order, and stands in the open.
  await page.getByRole('button', { name: 'Restore' }).click();
  await expectSaid(page, 'The order is open again.');
  await expect(page.getByText(/^Lost: /)).toHaveCount(0);
  await expect((await openMore(page)).getByRole('button', { name: 'Mark as lost' })).toBeVisible();
  await context.close();
});

test('a one-click step says why it is refused, and goods that had not left the warehouse are taken back', async ({ browser }) => {
  runScript('count-shelf.ts', [ITEM, STORE, '3']);
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${orderId}?tab=goods`);
  const list = goodsCard(page);

  // ---- what is free is the job's as soon as the job lists it: nobody takes it from the shelf by hand
  await (await openMore(page, 'Add an item')).getByRole('button', { name: 'Goods from the catalogue' }).click();
  const add = page.getByRole('dialog');
  expect(await chooseModel(add.getByLabel('Goods', { exact: true }), ITEM)).toContain('3 free');
  await add.getByLabel('How many').fill('2');
  await add.getByRole('button', { name: 'Add to this job' }).click();
  await expect(list.getByText(`2 × ${ITEM}`, { exact: true })).toBeVisible();
  await expect(list.getByText(`2 on the shelf at ${STORE}`)).toBeVisible();

  // ---- a person may decide it themselves: then the line says so, and what is free is offered with one click
  const more = () => openMore(page, `More on ${ITEM}`);
  await list.getByRole('listitem').filter({ has: page.getByText(`2 × ${ITEM}`, { exact: true }) }).getByRole('button', { name: 'Change source' }).click();
  const change = page.getByRole('dialog');
  await change.getByLabel('I say how many, and from where').check();
  await change.getByRole('textbox', { name: `On the shelf at ${STORE}` }).fill('0');
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toBeHidden();
  await expect(list.getByText('2 missing', { exact: true })).toBeVisible();
  await expect(list.getByText('Where they come from was set by hand, so nothing is kept by itself.')).toBeVisible();
  const take = list.getByRole('button', { name: `Take 2 from ${STORE}` });
  await expect(take).toBeVisible();
  // The shelf is counted in the meantime and holds nothing: this page is out of date.
  runScript('count-shelf.ts', [ITEM, STORE, '0']);
  await take.click();
  // A button has no fields to correct: it says what is wrong.
  await expect(list.getByText(`None are free at ${STORE}.`)).toBeVisible();
  await expect(list.getByText('Please correct the highlighted fields.')).toHaveCount(0);
  runScript('count-shelf.ts', [ITEM, STORE, '3']);
  await page.reload();
  await list.getByRole('button', { name: `Take 2 from ${STORE}` }).click();
  const held = list.getByText(`2 on the shelf at ${STORE}`);
  await expect(held).toBeVisible();

  // ---- said to be with the customer already, on the wrong job
  await (await more()).getByRole('button', { name: 'Some went to the customer already' }).click();
  const sent = page.getByRole('dialog');
  await sent.getByRole('button', { name: 'They are with the customer' }).click();
  await expect(sent).toBeHidden();
  await expect(list.getByText('2 with the customer', { exact: true })).toBeVisible();
  await expect(held).toHaveCount(0);
  // What left the warehouse for the job is that entry of the catalogue: the line cannot be made another, and the menu's step says why.
  await (await more()).getByRole('button', { name: 'Not this entry' }).click();
  await expectRefused(page, 'Some of these left a warehouse for this job, so the line stays that entry.');
  const record = goodsRecord(page);
  await record.getByText('Records of the goods', { exact: true }).click();
  await expect(record.getByText(`2 × ${ITEM} from ${STORE}, delivered to the customer`, { exact: false })).toBeVisible();
  await shot(page, '81-goods-not-sent-after-all');
  yes(page);
  await record.getByRole('button', { name: 'Not with the customer after all' }).click();
  await expectSaid(page, `They are held for the job at ${STORE} again.`);
  await expect(record.getByText('Gone out of the warehouses', { exact: true })).toHaveCount(0);
  await expect(held).toBeVisible();

  // ---- written off, on the wrong job: it needs one more, until that is taken back
  await (await more()).getByRole('button', { name: 'Damaged or lost' }).click();
  const lost = page.getByRole('dialog');
  await lost.getByLabel('What happened?').fill('Dropped in the yard.');
  await lost.getByRole('button', { name: 'Write them off' }).click();
  await expect(lost).toBeHidden();
  await expect(list.getByText('1 damaged or lost', { exact: true })).toBeVisible();
  await expect(list.getByText('1 missing', { exact: true })).toBeVisible();
  await expect(record.getByText(`1 × ${ITEM} from ${STORE}, damaged or lost. Dropped in the yard.`, { exact: false })).toBeVisible();
  yes(page);
  await record.getByRole('button', { name: 'Not lost after all' }).click();
  await expectSaid(page, `They are held for the job at ${STORE} again.`);
  await expect(list.getByText('1 missing', { exact: true })).toHaveCount(0);
  await expect(record.getByText('Gone out of the warehouses', { exact: true })).toHaveCount(0);

  // Both are on the job's timeline, on operations' side.
  await openTab(page, 'Timeline');
  await wholeStory(page);
  for (const entry of ['Goods not brought to the customer after all', 'Goods not damaged or lost after all']) await expect(storyLine(page, entry)).toBeVisible();
  await context.close();
});

test('a job that is done no longer says what is to order', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${orderId}?tab=goods`);
  const list = goodsCard(page);
  // The job needs five after all, and takes two from stock: three are missing.
  await (await openMore(page, `More on ${ITEM}`)).getByRole('button', { name: 'Change' }).click();
  const change = page.getByRole('dialog');
  await expectNothingCutOff(change);
  await change.getByLabel('How many the job needs').fill('5');
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toBeHidden();
  await expect(list.getByText('To order', { exact: true })).toBeVisible();
  await expect(list.getByText('3 missing', { exact: true })).toBeVisible();

  // Installed all the same, with goods that never went through the CRM.
  await page.goto(`/ops/orders/${orderId}`);
  await (await openMore(page)).getByRole('button', { name: 'Installation done' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Installation done' }).click();
  await expectSaid(page, 'The installation is marked as done.');
  await expectStage(page, 'Installed, balance due');
  // Nobody orders for a job that is done: its goods are settled, and the list says how they came.
  await page.goto(`/ops/orders/${orderId}?tab=goods`);
  await expect(list.getByText(`5 × ${ITEM}`, { exact: true })).toBeVisible();
  await expect(list.getByText('2 with the customer', { exact: true })).toBeVisible();
  await expect(list.getByText('To order', { exact: true })).toHaveCount(0);
  await expect(list.getByText('3 missing', { exact: true })).toHaveCount(0);
  await shot(page, '82-done-job-goods-settled');
  // Nor is ordering among what is left to do.
  await page.goto(`/ops/orders/${orderId}`);
  await expect(jobLine(page, 'certificate')).toContainText('File the certificate of compliance');
  await expect(page.locator('#job')).not.toContainText('Order the goods');
  await context.close();

  // A manager reads the same on the order: the goods are settled, not open.
  const manager = await signIn(browser, 'manager');
  await manager.page.goto(`/orders/${orderId}?tab=operations`);
  await expect(manager.page.getByText('Settled when the job was marked done', { exact: true })).toBeVisible();
  await expect(manager.page.getByText(`5 × ${ITEM}`, { exact: true })).toBeVisible();
  await expect(manager.page.getByText('To order', { exact: true })).toHaveCount(0);
  await expect(manager.page.getByText('3 missing', { exact: true })).toHaveCount(0);
  await manager.context.close();
});

test('the salesperson takes back "sent" and "accepted" on a proposal', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'alex');
  await page.getByRole('link', { name: 'Lena Lost' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  const lenaId = page.url().split('?')[0]!.split('/').pop()!;
  runScript('draft-quote.ts', [lenaId, 'alex']);
  await page.goto(`/orders/${lenaId}?tab=deal`);
  const row = page.getByRole('row').filter({ hasText: 'v1' }).first();

  // ---- marked as sent, but it had not gone out
  await row.getByRole('button', { name: 'Mark as sent' }).click();
  const sent = page.getByRole('dialog');
  await sent.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(sent).toBeHidden();
  await expectStage(page, 'Proposal sent');
  await expect(row.getByText(/^Sent /)).toBeVisible();
  await expect(row.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await shot(page, '83-proposal-not-sent-after-all');
  yes(page);
  await row.getByRole('button', { name: 'Not sent after all' }).click();
  await expectSaid(page, 'The version is not sent after all, and can be changed again.');
  await expect(row.getByText('Not sent', { exact: true })).toBeVisible();
  await expect(page.locator('h1')).not.toContainText('Proposal sent');
  // It is a draft again.
  await expect(row.getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Mark as sent' })).toBeVisible();

  // ---- marked as accepted, on the wrong version
  yes(page);
  await row.getByRole('button', { name: 'Customer accepted' }).click();
  await expect(row.getByText('Accepted by customer', { exact: true })).toBeVisible();
  // From then on the order only waits for the deposit, and says so.
  await expectStage(page, 'Accepted, deposit due');
  await expect(page.locator('#next').getByText(/^The customer said yes on \d+ \w+ \d{4}\.$/)).toBeVisible();
  yes(page);
  await row.getByRole('button', { name: 'Customer has not accepted' }).click();
  await expectSaid(page, 'No version is marked as accepted now.');
  await expect(row.getByText('Accepted by customer', { exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Customer accepted' })).toBeVisible();

  // Both are on the order's timeline.
  await page.goto(`/orders/${lenaId}`);
  await wholeStory(page);
  for (const entry of ['marked as not sent after all', 'marked as not accepted after all']) await expect(storyLine(page, entry)).toBeVisible();
  await context.close();
});

test('a delivery is marked line by line with nothing ticked beforehand, and a wrong number on a line is corrected', async ({ browser }) => {
  // The second item is put in the catalogue by counting none of it.
  runScript('count-shelf.ts', [SECOND, STORE, '0']);
  const { context, page } = await signIn(browser, 'ops');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Suppliers' }).click();
  await page.getByRole('button', { name: 'Add supplier' }).click();
  const supplier = page.getByRole('dialog');
  await supplier.getByLabel('Name').fill('Undo Supply');
  await supplier.getByLabel('Days to pay').fill('30');
  await supplier.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(supplier).toBeHidden();

  // ---- an order for stock
  await page.goto('/ops/purchasing/new');
  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Undo Supply (30 days to pay)' });
  await page.getByLabel('Purchase order number').fill('PO-UNDO-1');
  await page.getByLabel('Supplier’s quote number').fill('SQ-UNDO-1');
  await page.getByRole('button', { name: 'Enter the purchase order' }).click();
  await expect(page.getByRole('heading', { name: 'Purchase order PO-UNDO-1' })).toBeVisible();
  const addLine = async (item: string, quantity: string) => {
    await page.getByRole('button', { name: 'Add a line' }).click();
    const line = page.getByRole('dialog');
    await chooseModel(line.getByLabel('Equipment'), item);
    await line.getByLabel('How many').fill(quantity);
    await line.getByRole('button', { name: 'Add the line' }).click();
    await expect(line).toBeHidden();
  };
  const all = page.getByRole('checkbox', { name: 'Tick every line that is still to come' });
  await addLine(ITEM, '4');
  // One line waits: there is nothing to tell apart, so it is ticked.
  await expect(page.getByRole('checkbox', { name: `4 × ${ITEM} has arrived` })).toBeChecked();
  await expect(all).toHaveCount(0);
  await addLine(SECOND, '2');

  // ---- two lines wait: what is marked as arrived is what somebody ticked
  const first = page.getByRole('checkbox', { name: `4 × ${ITEM} has arrived` });
  const second = page.getByRole('checkbox', { name: `2 × ${SECOND} has arrived` });
  await expect(second).not.toBeChecked();
  await expect(first).not.toBeChecked();
  await page.getByRole('button', { name: 'Mark the ticked lines as arrived' }).click();
  await expect(page.getByText('Tick what has arrived.')).toBeVisible();
  await expect(page.getByText('0 of 6 here')).toBeVisible();
  // The box at the top ticks them all, and says what is ticked below it.
  await all.check();
  await expect(first).toBeChecked();
  await expect(second).toBeChecked();
  await second.uncheck();
  await expect(all).not.toBeChecked();
  await second.check();
  await expect(all).toBeChecked();
  await all.uncheck();
  await expect(first).not.toBeChecked();
  await expect(second).not.toBeChecked();

  // ---- four was a slip of the finger: the supplier confirmed three
  const row = page.getByRole('row').filter({ hasText: ITEM });
  await row.getByRole('button', { name: 'Change' }).click();
  const change = page.getByRole('dialog');
  await expect(change.getByRole('heading', { name: `Change 4 × ${ITEM}` })).toBeVisible();
  // The window opens from a table cell whose text does not wrap. Its own text does: nothing of it is cut off.
  await expectNothingCutOff(change);
  await shot(page, '95-purchase-line-number');
  await change.getByLabel('How many').fill('0');
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change.getByText('Enter how many, as a whole number from 1.')).toBeVisible();
  await change.getByLabel('How many').fill('3');
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toBeHidden();
  await expectSaid(page, 'The line is changed.');
  await expect(page.getByText(`3 × ${ITEM}`, { exact: true })).toBeVisible();
  await expect(page.getByText('0 of 5 here')).toBeVisible();
  await shot(page, '94-purchase-lines-ticked-by-hand');

  // ---- the delivery brings the first line only
  await page.getByRole('checkbox', { name: `3 × ${ITEM} has arrived` }).check();
  await page.getByLabel('For stock', { exact: true }).selectOption({ label: STORE });
  await page.getByRole('button', { name: 'Mark the ticked lines as arrived' }).click();
  await expect(page.getByText('3 of 5 here')).toBeVisible();
  // Of what has arrived only the price is changed, which often comes with the bill. One line is left: it is ticked, and there is no box for "all".
  await expect(row.getByRole('button', { name: 'Change', exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Change the price' })).toBeVisible();
  await expect(second).toBeChecked();
  await expect(all).toHaveCount(0);
  await context.close();
});
